/**
 * Rotas públicas — pedido de coleta, sem login.
 *
 * Tudo aqui é público por natureza: serviços, planos, janelas e o pedido
 * em si. O tenant vem de `?tenant=` (vitrine) ou do host. Nada aqui toca
 * dado do dono.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, listTaxasBairro } from "../lib/settings.ts";
import { createBooking, cancelBooking } from "../lib/create-booking.ts";
import { getBookingByIdentifier, listBookingsForCliente, listPedidoItens } from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, cancelarFilaPendente } from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";
import { marcaFacinVisivel, podeCriarPedido, ERRO_LIMITE_PUBLICO } from "../lib/plano-facin.ts";

export const publicRoutes = new Hono();

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const nome =
    settings.nome ||
    row?.nome ||
    (tenant === "default" ? ((c.env?.FACIN_SHOP_NAME as string) || "Lavanderia Piloto") : tenant);
  return c.json({
    tenant,
    nome,
    whatsapp: settings.whatsapp || row?.whatsapp || "",
    endereco: settings.endereco,
    horarios: settings.horarios,
    janelas_coleta: settings.janelas_coleta,
    pix: {
      configurado: Boolean(c.env?.FACIN_PIX_CHAVE && c.env?.FACIN_PIX_NOME && c.env?.FACIN_PIX_CIDADE),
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
  if (!(await podeCriarPedido(tenant))) {
    return c.json({ error: ERRO_LIMITE_PUBLICO, codigo: "lavanderia_sem_novos_pedidos" }, 403);
  }
  const itens = (body.itens ?? []).map((i) => ({
    servicoId: Number(i.servico_id ?? 0),
    quantidade: Number(i.quantidade ?? 0),
  }));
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
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) return c.json({ error: result.error }, 400);
  const settings = await getSettings(tenant);
  const shopName = (c.env?.FACIN_SHOP_NAME as string) || settings.nome || "Lavanderia Piloto";
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  const booking = await getBookingByIdentifier(tenant, result.identifier!);
  const pedidoItens = await listPedidoItens(tenant, result.bookingId!);
  return c.json({
    ok: true,
    identifier: result.identifier,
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

publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = digitsOnly(c.req.query("telefone") ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const cliente = await get<{ id: number }>(
    "SELECT id FROM clientes WHERE tenant_id = ? AND phone = ?", [tenant, telefone],
  );
  if (!cliente) return c.json({ pedidos: [] });
  const rows = await listBookingsForCliente(tenant, cliente.id);
  return c.json({ pedidos: rows });
});

publicRoutes.post("/api/public/pedidos/:id/cancelar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const identifier = c.req.param("id");
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.cliente_phone !== telefone) {
    return c.json({ error: "Pedido não encontrado." }, 404);
  }
  if (booking.status === "entregue" || booking.status === "cancelado" || booking.status === "lavando" || booking.status === "pronto") {
    return c.json({ error: "Este pedido não pode ser cancelado." }, 400);
  }
  await cancelBooking(tenant, booking.id);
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
    shopName: settings.nome || (c.env?.FACIN_SHOP_NAME as string) || "Lavanderia Piloto",
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});
