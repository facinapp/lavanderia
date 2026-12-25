/**
 * Auth de tenants — cadastro de lavanderias, login e Google (Fase 3).
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta da lavanderia (e-mail + senha),
 *     o tenant com slug único, o seed próprio e a linha owner_auth com
 *     jwt_secret (pin_hash vazio). Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta por google_sub ou e-mail, cria o tenant quando é a primeira vez.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant.
 *
 * Saíram: o login pelo Cloudflare Access (/api/auth/access/*) e o
 * /api/auth/tenants, que devolvia o tenant de qualquer e-mail (e criava
 * conta para e-mail de terceiros). O painel não usava nenhum dos dois.
 *
 * Limites (core/limite.ts): login com 5 erros por e-mail ou 20 por IP em
 * 15 min bloqueia; cadastro (e-mail ou Google) no máximo 5 por IP por hora.
 *
 * O token da conta é SEMPRE assinado com o jwt_secret de owner_auth do
 * tenant. Não há segredo derivado de e-mail.
 */
import { Hono } from "hono";
import { get, run, batch } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar,
  limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { ensureOwnerAuthSecret, requireOwner } from "../lib/auth.ts";
import { obterPlanoTenant } from "../lib/plano-facin.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function issueToken(tenant: string): Promise<string> {
  const secret = await ensureOwnerAuthSecret(tenant);
  return signOwnerToken(secret, tenant, 24 * 60 * 60);
}

/**
 * Todas as tabelas com `tenant_id`. A troca de endereço move todas, e um
 * endereço só está livre quando nenhuma delas tem linha dele.
 */
const TABELAS_DO_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes",
  "servicos", "clientes", "planos", "planos_clientes", "taxas_bairro",
  "pedidos", "pedido_itens", "lembretes_fila", "mensagens_agendadas",
  "mensagem_envios", "facin_plano_tenant", "facin_uso_mensal", "facin_uso_registros",
];

/**
 * O endereço está em uso? "ocupado" quando existe linha em `tenants` OU em
 * qualquer tabela do tenant: uma lavanderia antiga (setup de PIN antigo,
 * modo piloto) tem `owner_auth`, clientes e pedidos sem ter linha em
 * `tenants`, e não pode ser tomada nem apagada por quem chega depois.
 * "solto" quando a única linha é o plano grátis criado sozinho por uma
 * sincronização (`facin_plano_tenant`), que pode ser descartado.
 */
async function situacaoDoEndereco(slug: string): Promise<"livre" | "solto" | "ocupado"> {
  if (slug === DEFAULT_TENANT) return "ocupado";
  const temLinha = async (sql: string): Promise<boolean> =>
    Boolean(await get<{ x: number }>(sql, [slug]));
  if (await temLinha("SELECT 1 AS x FROM tenants WHERE tenant_id = ? LIMIT 1")) return "ocupado";
  // Endereço que uma lavanderia largou ao trocar: reservado para sempre (os
  // links, o QR e o cartão antigos apontam para ele).
  if (await temLinha("SELECT 1 AS x FROM slugs_antigos WHERE slug = ? LIMIT 1")) return "ocupado";
  for (const tabela of TABELAS_DO_TENANT.filter((t) => t !== "facin_plano_tenant")) {
    if (await temLinha(`SELECT 1 AS x FROM ${tabela} WHERE tenant_id = ? LIMIT 1`)) return "ocupado";
  }
  if (await temLinha("SELECT 1 AS x FROM facin_plano_tenant WHERE tenant_id = ? AND (plano <> 'gratis' OR registrado_por <> '') LIMIT 1")) {
    return "ocupado";
  }
  if (await temLinha("SELECT 1 AS x FROM facin_plano_tenant WHERE tenant_id = ? LIMIT 1")) return "solto";
  return "livre";
}

class EnderecoOcupado extends Error {}
class EmailEmUso extends Error {}

/**
 * Cria a lavanderia de um e-mail novo, num endereço que ninguém usa. O
 * segredo do token é sempre novo: nunca reaproveita o `owner_auth` de
 * outra lavanderia (isso daria a quem se cadastra os dados dela).
 */
async function criarTenantParaEmail(
  email: string, nomeLavanderia: string, googleSub?: string, senhaHash = "",
): Promise<{ tenant: string; secret: string }> {
  let slug = slugifyTenant(nomeLavanderia) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(`${slug}-2`)) slug = `lavanderia-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  while (!isValidTenantSlug(candidate) || (await situacaoDoEndereco(candidate)) !== "livre") {
    candidate = `${slug}-${n++}`;
  }
  const secret = generateJwtSecret();
  // Conta, tenant e acesso numa transação só: dois cadastros em paralelo com
  // o mesmo e-mail ou no mesmo endereço não deixam metade criada (antes,
  // sobrava um endereço preso sem conta). Qual chave bateu decide o 409.
  try {
    await batch([
      ["INSERT INTO tenants (tenant_id, nome, whatsapp, conta_id) VALUES (?, ?, '', ?)",
        [candidate, nomeLavanderia, crypto.randomUUID()]],
      ["INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)", [candidate, secret]],
      ["INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, ?, ?)",
        [candidate, email, nomeLavanderia, senhaHash, googleSub ?? ""]],
    ]);
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message ?? e))) {
      if (await get("SELECT 1 AS x FROM tenant_contas WHERE email = ?", [email])) throw new EmailEmUso();
      throw new EnderecoOcupado();
    }
    throw e;
  }
  await seedTenant(candidate);
  return { tenant: candidate, secret };
}

const ERRO_ENDERECO_OCUPADO = "Este endereço já está em uso. Tente de novo com outro nome.";

authRoutes.post("/api/auth/cadastro", async (c) => {
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_estudio?: string; nome_lavanderia?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeLavanderia = String(body?.nome_lavanderia ?? body?.nome_estudio ?? body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nomeLavanderia.length < 2) return c.json({ error: "Informe o nome da lavanderia." }, 400);
  // Conta antes de criar (e antes de responder se o e-mail já tem conta):
  // uma rajada em paralelo não passa do limite.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  );
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  let criado: { tenant: string; secret: string };
  try {
    criado = await criarTenantParaEmail(email, nomeLavanderia, "", await hashPin(senha));
  } catch (e) {
    if (e instanceof EmailEmUso) return c.json({ error: "Este e-mail já tem conta." }, 409);
    if (e instanceof EnderecoOcupado) return c.json({ error: ERRO_ENDERECO_OCUPADO }, 409);
    throw e;
  }
  const token = await signOwnerToken(criado.secret, criado.tenant, 24 * 60 * 60);
  return c.json({ ok: true, token, tenant: criado.tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  // Conta a tentativa ANTES de conferir a senha (core/limite.ts `tentar`).
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  );
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_estudio?: string; nome_lavanderia?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // Só o google_sub liga o Google a uma conta. Pelo e-mail, não: o cadastro
  // por e-mail e senha não confirma o e-mail, então quem cadastrou
  // vitima@gmail.com antes continuaria entrando com a senha dele na conta
  // que a vítima passaria a usar.
  const porSub = claims.sub
    ? await get<{ tenant_id: string; email: string }>(
      "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
    )
    : null;
  if (porSub) {
    // O código antigo gravava o google_sub de um token sem assinatura em
    // qualquer conta: um id plantado só vale se o e-mail conferido pelo
    // Google for o da própria conta.
    if (String(porSub.email ?? "").trim().toLowerCase() !== String(claims.email ?? "").trim().toLowerCase()) {
      return c.json({
        error: "Esta conta Google não confere com o e-mail da lavanderia. Entre com e-mail e senha ou fale com o suporte.",
        codigo: "google_nao_confere",
      }, 409);
    }
    const token = await issueToken(porSub.tenant_id);
    return c.json({ ok: true, token, tenant: porSub.tenant_id });
  }
  const porEmail = await get<{ senha_hash: string }>(
    "SELECT senha_hash FROM tenant_contas WHERE email = ?", [claims.email],
  );
  if (porEmail) {
    return c.json({
      error: porEmail.senha_hash
        ? "Este e-mail já tem conta com senha. Entre com e-mail e senha."
        : "Este e-mail já tem conta. Fale com o suporte facin para entrar.",
      codigo: "entrar_com_senha",
    }, 409);
  }
  // Primeira entrada pelo Google cria a lavanderia: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeLavanderia = String(body?.nome_lavanderia ?? body?.nome_estudio ?? claims.nome ?? "").trim() || "Minha lavanderia";
  let criado: { tenant: string; secret: string };
  try {
    criado = await criarTenantParaEmail(claims.email, nomeLavanderia, claims.sub);
  } catch (e) {
    if (e instanceof EmailEmUso) return c.json({ error: "Este e-mail já tem conta. Entre com e-mail e senha." }, 409);
    if (e instanceof EnderecoOcupado) return c.json({ error: ERRO_ENDERECO_OCUPADO }, 409);
    throw e;
  }
  const token = await signOwnerToken(criado.secret, criado.tenant, 24 * 60 * 60);
  return c.json({ ok: true, token, tenant: criado.tenant, created: true }, 201);
});

/**
 * Troca o endereço (slug) da lavanderia. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão e anúncio, e quem troca é o
 * suporte. Move TODAS as tabelas do tenant, inclusive plano, uso do mês e
 * configurações. O endereço novo tem de estar livre em TODAS as tabelas:
 * nunca apaga nada de uma lavanderia que já usa o endereço (409).
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço da lavanderia." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  if ((await obterPlanoTenant(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  const situacao = await situacaoDoEndereco(slug);
  if (situacao === "ocupado") return c.json({ error: "Este endereço já está em uso." }, 409);
  if (situacao === "solto") {
    // Só o plano grátis criado sozinho, sem nenhum outro dado: pode sair
    // para não bater na chave primária no meio da troca.
    await run("DELETE FROM facin_plano_tenant WHERE tenant_id = ? AND plano = 'gratis' AND registrado_por = ''", [slug]);
  }
  // Uma transação só: o endereço antigo fica reservado (chave primária em
  // `slugs_antigos`, então duas trocas em paralelo não passam as duas), o
  // tenant muda (chave primária: se outra lavanderia pegou o endereço novo
  // no meio, nada muda) e todas as tabelas vão juntas.
  try {
    await batch([
      ["INSERT INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, slug]],
      ["UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''", [slug, tenant]],
      ...TABELAS_DO_TENANT.map((table): [string, unknown[]] => [`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]]),
    ]);
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message ?? e))) {
      return c.json({ error: "Este endereço já está em uso, ou a troca já foi feita. Recarregue a página." }, 409);
    }
    throw e;
  }
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
