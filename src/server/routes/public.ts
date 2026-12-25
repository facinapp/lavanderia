/**
 * Rotas públicas — pedido de coleta, sem login.
 *
 * Tudo aqui é público por natureza: serviços, planos, janelas e o pedido
 * em si. O tenant vem de `?tenant=` (vitrine) ou do host. Nada aqui toca
 * dado do dono.
 *
 *  - Lavanderia que não existe (sem linha em `tenants`, fora o piloto
 *    `default`): 404 antes de ler plano ou criar qualquer linha.
 *  - Pedir coleta: no máximo 30 por hora por IP em cada lavanderia
 *    (LIMITE_PUBLICO), contados só depois de o pedido passar na validação,
 *    com teto de itens e de quantidade por pedido. Não há teto global por
 *    lavanderia: ele deixaria qualquer um travar a loja.
 *  - Consultar e cancelar exigem o código aleatório do pedido E o telefone,
 *    20 por 15 min por IP em cada lavanderia (LIMITE_CONSULTA). Só o
 *    telefone não lista nada. Pedido antigo (sem código) não se consulta
 *    pela vitrine: a resposta manda falar com a lavanderia.
 *    A resposta é só o resumo (número, datas, janelas e status): nunca
 *    endereço, nome, observações ou valores.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId, DEFAULT_TENANT } from "../lib/tenancy.ts";
import {
  LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, mensagemBloqueio,
} from "../core/limite.ts";
import { getSettings, listTaxasBairro, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking } from "../lib/create-booking.ts";
import { getBookingByIdentifier, listPedidoItens } from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, cancelarFilaPendente } from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";
import { marcaFacinVisivel, podeCriarPedido, ERRO_LIMITE_PUBLICO } from "../lib/plano-facin.ts";

export const publicRoutes = new Hono();

/** Teto do pedido público: itens diferentes e quantidade (peças ou kg) por item. */
export const MAX_ITENS_PEDIDO_PUBLICO = 20;
export const MAX_QUANTIDADE_ITEM_PUBLICO = 100;

const CODIGO_RE = /^[A-Z0-9]{6,16}$/;
/** Número do pedido (PED-N) no lugar do código: pedido antigo, sem código aleatório. */
const NUMERO_PEDIDO_RE = /^PED\d+$/;
const ERRO_CODIGO_ANTIGO = "Este pedido é de antes do código de acesso. Para consultar ou cancelar, fale com a lavanderia.";

/** A lavanderia existe? O piloto `default` sempre; as outras, com linha em `tenants`. */
async function lojaExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  return Boolean(await get<{ x: number }>("SELECT 1 AS x FROM tenants WHERE tenant_id = ?", [tenant]));
}

// auth-config e tenant só devolvem o nome para a tela de login.
const SEM_CONFERIR_LOJA = ["/api/public/auth-config", "/api/public/tenant"];

publicRoutes.use("/api/public/*", async (c, next) => {
  if (SEM_CONFERIR_LOJA.includes(c.req.path)) return next();
  if (!(await lojaExiste(tenantId(c)))) return c.json({ error: "Lavanderia não encontrada." }, 404);
  return next();
});

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const nome = settings.nome || row?.nome || nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  return c.json({
    tenant,
    nome,
    whatsapp: settings.whatsapp || row?.whatsapp || "",
    endereco: settings.endereco,
    horarios: settings.horarios,
    janelas_coleta: settings.janelas_coleta,
    pix: {
      configurado: pixDaLoja(settings, tenant, c.env as Record<string, unknown> | undefined, nome) !== null,
    },
    marca_facin: await marcaFacinVisivel(tenant),
  });
});

publicRoutes.get("/api/public/servicos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, description, price, cobranca FROM servicos WHERE tenant_id = ? AND ativo = 1 ORDER BY cobranca, name",
    [tenant],
  );
  return c.json({ servicos: rows });
});

publicRoutes.get("/api/public/planos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, nome, kg_inclusos, preco, validade_dias FROM planos WHERE tenant_id = ? AND ativo = 1 ORDER BY preco",
    [tenant],
  );
  return c.json({ planos: rows });
});

publicRoutes.get("/api/public/taxas-bairro", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await listTaxasBairro(tenant);
  return c.json({ taxas: rows });
});

publicRoutes.post("/api/public/pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string;
    endereco?: string; bairro?: string;
    data_coleta?: string; janela_coleta?: string;
    janela_entrega?: string; data_entrega?: string;
    observacoes?: string;
    itens?: Array<{ servico_id?: number; quantidade?: number }>;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const brutos = Array.isArray(body.itens) ? body.itens : [];
  if (brutos.length > MAX_ITENS_PEDIDO_PUBLICO) {
    return c.json({ error: `No máximo ${MAX_ITENS_PEDIDO_PUBLICO} serviços por pedido.` }, 400);
  }
  const itens = brutos.map((i) => ({
    servicoId: Number(i?.servico_id ?? 0),
    quantidade: Number(i?.quantidade ?? 0),
  }));
  if (itens.some((i) => i.quantidade > MAX_QUANTIDADE_ITEM_PUBLICO)) {
    return c.json({ error: `No máximo ${MAX_QUANTIDADE_ITEM_PUBLICO} por serviço. Para mais, fale com a lavanderia.` }, 400);
  }
  if (!(await podeCriarPedido(tenant))) {
    return c.json({ error: ERRO_LIMITE_PUBLICO, codigo: "lavanderia_sem_novos_pedidos" }, 403);
  }
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      endereco: body.endereco ?? "",
      bairro: body.bairro ?? "",
      dataColeta: String(body.data_coleta ?? ""),
      janelaColeta: String(body.janela_coleta ?? ""),
      janelaEntrega: body.janela_entrega,
      dataEntrega: body.data_entrega,
      itens,
      observacoes: body.observacoes ?? "",
      origem: "pedido_publico",
      // Conta só o pedido que passou na validação (erro de formulário não
      // gasta tentativa), antes de gravar: rajada em paralelo não passa.
      antesDeGravar: () => tentar([[`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO]]),
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) {
    if (result.esperaSegundos) return c.json({ error: mensagemBloqueio(result.esperaSegundos) }, 429);
    return c.json({ error: result.error }, 400);
  }
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  // Só o que a tela de confirmação usa: nada do cadastro do cliente (o
  // telefone de outra pessoa não pode revelar o nome dela).
  const pedidoSalvo = await getBookingByIdentifier(tenant, result.identifier!);
  const booking = pedidoSalvo ? {
    identifier: pedidoSalvo.identifier,
    status: pedidoSalvo.status,
    data_coleta: pedidoSalvo.data_coleta,
    janela_coleta: pedidoSalvo.janela_coleta,
    data_entrega: pedidoSalvo.data_entrega ?? "",
    janela_entrega: pedidoSalvo.janela_entrega ?? "",
    total: pedidoSalvo.total,
  } : null;
  const pedidoItens = await listPedidoItens(tenant, result.bookingId!);
  return c.json({
    ok: true,
    identifier: result.identifier,
    codigo: result.codigoAcesso,
    credito_origem: result.creditoOrigem,
    total: result.total,
    peso_kg: result.pesoKg,
    saldo_debitado_kg: result.saldoDebitadoKg,
    taxa_bairro: result.taxaBairro,
    sinal_valor: result.sinalValor,
    sinal_pix: result.sinalPix ?? "",
    pix_payload: result.pixPayload ?? "",
    booking,
    itens: pedidoItens,
  }, 201);
});

/** Pedido pelo código aleatório E pelo telefone do cliente; null se não bate. */
async function pedidoPorCodigo(tenant: string, codigo: string, telefone: string) {
  if (!CODIGO_RE.test(codigo)) return null;
  const row = await get<{ identifier: string }>(
    `SELECT b.identifier FROM pedidos b
     JOIN clientes cl ON cl.id = b.cliente_id AND cl.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.codigo_acesso = ? AND b.codigo_acesso <> '' AND cl.phone = ?`,
    [tenant, codigo, telefone],
  );
  return row ? getBookingByIdentifier(tenant, row.identifier) : null;
}

function codigoDe(v: unknown): string {
  return String(v ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = digitsOnly(c.req.query("telefone") ?? "");
  const codigo = codigoDe(c.req.query("codigo"));
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!codigo) return c.json({ error: "Informe o código do pedido." }, 400);
  // Por lavanderia e IP: clientes atrás do mesmo IP numa loja não travam as outras.
  const espera = await tentar([[`consulta:${tenant}:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  // Rota aberta: quem tem o código e o telefone vê só o necessário para
  // acompanhar ou cancelar. Nada de endereço, nome, observações, valores ou Pix.
  const r = await pedidoPorCodigo(tenant, codigo, telefone);
  if (!r && NUMERO_PEDIDO_RE.test(codigo)) return c.json({ error: ERRO_CODIGO_ANTIGO, codigo: "pedido_antigo" }, 400);
  return c.json({
    pedidos: r ? [{
      identifier: r.identifier,
      status: r.status,
      data_coleta: r.data_coleta,
      janela_coleta: r.janela_coleta,
      data_entrega: r.data_entrega ?? "",
      janela_entrega: r.janela_entrega ?? "",
    }] : [],
  });
});

publicRoutes.post("/api/public/pedidos/:id/cancelar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = c.req.param("id");
  const body = await c.req.json().catch(() => null) as { telefone?: string; codigo?: string } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  const codigo = codigoDe(body?.codigo);
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!codigo) return c.json({ error: "Informe o código do pedido." }, 400);
  // Por lavanderia e IP: clientes atrás do mesmo IP numa loja não travam as outras.
  const espera = await tentar([[`consulta:${tenant}:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const booking = await pedidoPorCodigo(tenant, codigo, telefone);
  if (!booking && NUMERO_PEDIDO_RE.test(codigo)) return c.json({ error: ERRO_CODIGO_ANTIGO, codigo: "pedido_antigo" }, 400);
  if (!booking || booking.identifier !== identifier) {
    return c.json({ error: "Pedido não encontrado." }, 404);
  }
  if (booking.status === "entregue" || booking.status === "cancelado" || booking.status === "lavando" || booking.status === "pronto") {
    return c.json({ error: "Este pedido não pode ser cancelado." }, 400);
  }
  if (!(await cancelBooking(tenant, booking.id))) return c.json({ error: "Este pedido não pode ser cancelado." }, 400);
  await cancelarFilaPendente(tenant, booking.id);
  return c.json({ ok: true });
});

publicRoutes.get("/api/public/auth-config", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    google: true,
    emailSenha: true,
    pin: true,
    shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});
