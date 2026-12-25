/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que a lavanderia ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todas as lavanderias, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` deste tenant e traz
 * este tenant no claim.
 */
import { get, query, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret } from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/**
 * Garante a linha `owner_auth` do tenant com um jwt_secret estável.
 * pin_hash vazio = conta sem PIN (o painel usa o token da conta).
 * Idempotente: se a linha já existe, devolve o segredo atual. Só é chamado
 * depois de a conta provar quem é (cadastro, senha ou Google conferido).
 */
export async function ensureOwnerAuthSecret(tenant: string): Promise<string> {
  const existing = await getOwnerAuth(tenant);
  if (existing?.jwt_secret) return existing.jwt_secret;
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, generateJwtSecret()],
  );
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) {
    throw new Error("Não foi possível criar o segredo da conta.");
  }
  return row.jwt_secret;
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/**
 * Primeiro PIN do tenant piloto (`default`), só numa instalação nova, quando
 * ainda não existe nenhuma linha em `owner_auth`, e só pelo suporte (header
 * `x-facin-suporte` igual a FACIN_SUPORTE_TOKEN). Antes, o primeiro visitante
 * de um banco vazio virava dono do piloto. Lavanderias de verdade nascem no
 * cadastro já com a linha criada, então nunca passam por aqui.
 */
export async function podeCriarPrimeiroPin(tenant: string, peloSuporte = false): Promise<boolean> {
  if (tenant !== DEFAULT_TENANT || !peloSuporte) return false;
  const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
  return (any?.count ?? 0) === 0;
}

function mesmoTexto(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** O pedido traz o segredo do suporte (FACIN_SUPORTE_TOKEN)? Sem a env, nunca. */
export function pedidoDoSuporte(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): boolean {
  const segredo = String(c.env?.FACIN_SUPORTE_TOKEN ?? "");
  const enviado = c.req?.header?.("x-facin-suporte") ?? "";
  return Boolean(segredo) && mesmoTexto(enviado, segredo);
}

const ERRO_PIN_NOVO = "PIN inválido. Use de 6 a 8 dígitos.";

/**
 * Cria o PIN do dono do piloto. `status` 404 quando o tenant não pode criar
 * PIN por aqui (inclusive o piloto sem o segredo do suporte), 409 quando já
 * existe acesso, 400 quando o PIN é inválido. Nunca sobrescreve uma linha
 * existente de `owner_auth`.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
  peloSuporte = false,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso desta lavanderia já está criado — entre com o PIN ou com a conta." };
  if (!(await podeCriarPrimeiroPin(tenant, peloSuporte))) {
    return { ok: false, status: 404, error: "Lavanderia não encontrada. Para criar a sua, faça o cadastro com e-mail e senha." };
  }
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso desta lavanderia já está criado — entre com o PIN ou com a conta." };
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta lavanderia." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do tenant do pedido passa: um token
 * de outra lavanderia (com `?tenant=`/`x-facin-tenant` apontando para cá)
 * não confere com o segredo daqui.
 */
export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  return { tenant, iss: "facin" };
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * Cria ou troca o PIN do painel, já logado (token do dono). O token sozinho
 * não basta quando há como confirmar: com PIN já criado, pede o PIN atual
 * OU a senha da conta; sem PIN, pede a senha da conta quando ela existe
 * (conta só Google, sem senha nem PIN, cria com o token). Assim um token
 * roubado não planta um PIN que dura mais que ele. PIN novo: 6 a 8 dígitos.
 * Depois da troca, o `jwt_secret` muda (tokens antigos param de valer) e
 * sai um token novo.
 */
export async function definirPinDaConta(
  tenant: string,
  pin: string,
  confirmacao: { senha?: string; pinAtual?: string },
): Promise<{ ok: boolean; status?: 400 | 401; error?: string; token?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  const contas = await query<{ senha_hash: string }>(
    "SELECT senha_hash FROM tenant_contas WHERE tenant_id = ? AND senha_hash <> ''", [tenant],
  );
  const senha = String(confirmacao.senha ?? "");
  const pinAtual = String(confirmacao.pinAtual ?? "");
  let confirmado = false;
  if (row.pin_hash && pinAtual && isValidPin(pinAtual) && (await verifyPin(pinAtual, row.pin_hash))) confirmado = true;
  if (!confirmado && senha) {
    for (const conta of contas) {
      if (await verifyPin(senha, conta.senha_hash)) { confirmado = true; break; }
    }
  }
  if (!confirmado && !row.pin_hash && contas.length === 0) confirmado = true;
  if (!confirmado) {
    return {
      ok: false, status: 401,
      error: row.pin_hash ? "Confirme com o PIN atual ou com a senha da conta." : "Confirme com a senha da conta.",
    };
  }
  const segredo = generateJwtSecret();
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ?",
    [await hashPin(pin), segredo, tenant, row.pin_hash],
  );
  if (!res.changes) return { ok: false, status: 401, error: "O PIN mudou enquanto isso. Entre de novo." };
  return { ok: true, token: await signOwnerToken(segredo, tenant, 24 * 60 * 60) };
}
