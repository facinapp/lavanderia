/**
 * Criação de pedido de coleta — a regra de negócio central da lavanderia.
 *
 * Valida: nome, telefone com DDD, itens (serviço + quantidade), endereço,
 * bairro, data e janela de coleta. Resolve o cliente pelo telefone (cria
 * quando não existe). Calcula total por peça e por kg; plano mensal debita
 * o peso do saldo. Sinal via Pix conforme as configurações (sem
 * FACIN_PIX_CHAVE, o pedido segue com sinal_status=isento).
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidPhoneBR } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, janelaById, taxaDoBairro, type Settings } from "./settings.ts";
import { calcularTotais } from "./bookings.ts";
import { calcularSinal } from "./retencao.ts";
import { buildPixPayload } from "./pix.ts";

export interface PedidoItemInput {
  servicoId: number;
  quantidade: number;
}

export interface CreateBookingInput {
  tenant: string;
  nome: string;
  telefone: string;
  email?: string;
  endereco: string;
  bairro: string;
  dataColeta: string;
  janelaColeta: string;
  janelaEntrega?: string;
  dataEntrega?: string;
  itens: PedidoItemInput[];
  observacoes?: string;
  origem?: string;
}

export interface CreateBookingResult {
  ok: boolean;
  error?: string;
  bookingId?: number;
  identifier?: string;
  clienteId?: number;
  creditoOrigem?: string;
  total?: number;
  pesoKg?: number;
  saldoDebitadoKg?: number;
  taxaBairro?: number;
  sinalValor?: number;
  sinalPix?: string;
  pixPayload?: string;
}

interface ServicoRow {
  id: number;
  name: string;
  price: number;
  cobranca: string;
  ativo: number;
}

export function isPastDate(dateISO: string, now: Date): boolean {
  const [y, m, d] = dateISO.split("-").map(Number);
  const day = new Date(y, m - 1, d, 23, 59, 59, 999);
  return day.getTime() < now.getTime();
}

/** Plano válido do cliente com saldo em kg (o mais antigo primeiro). */
async function planoComSaldo(tenant: string, clienteId: number, hojeISO: string): Promise<{ id: number; saldo_kg: number } | null> {
  const rows = await query<{ id: number; saldo_kg: number }>(
    `SELECT id, saldo_kg FROM planos_clientes
     WHERE tenant_id = ? AND cliente_id = ? AND saldo_kg > 0 AND valido_ate >= ?
     ORDER BY comprado_em ASC, id ASC LIMIT 1`,
    [tenant, clienteId, hojeISO],
  );
  return rows[0] ?? null;
}

export async function createBooking(
  input: CreateBookingInput,
  env: Record<string, unknown>,
  now: Date = new Date(),
): Promise<CreateBookingResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  const endereco = (input.endereco ?? "").trim();
  const bairro = (input.bairro ?? "").trim();
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo." };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD." };
  if (endereco.length < 5) return { ok: false, error: "Informe o endereço completo." };
  if (bairro.length < 2) return { ok: false, error: "Informe o bairro." };
  if (!isValidDateBR(input.dataColeta)) return { ok: false, error: "Data de coleta inválida." };
  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return { ok: false, error: "Escolha ao menos um serviço." };
  }

  const settings: Settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, input.dataColeta);
  if (!dia) return { ok: false, error: "A lavanderia não abre neste dia." };
  const janela = janelaById(settings, input.janelaColeta);
  if (!janela) return { ok: false, error: "Escolha a janela de coleta." };
  if (isPastDate(input.dataColeta, now)) {
    return { ok: false, error: "Escolha uma data de coleta no futuro." };
  }
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const [y, m, d] = input.dataColeta.split("-").map(Number);
  const [hh, mm] = janela.inicio.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (slot.getTime() - now.getTime() < antecedenciaMs) {
    return { ok: false, error: `Peça a coleta com pelo menos ${settings.antecedencia_minima_min} min de antecedência.` };
  }

  const resolvedItens: Array<{
    servicoId: number; quantidade: number; preco_unitario: number; cobranca: string; subtotal: number;
  }> = [];
  const pedidoIds: number[] = [];
  for (const item of input.itens) {
    const servicoId = Number(item.servicoId);
    const quantidade = Number(item.quantidade);
    if (!Number.isInteger(servicoId) || servicoId <= 0) {
      return { ok: false, error: "Serviço inválido." };
    }
    if (!(quantidade > 0) || !Number.isFinite(quantidade)) {
      return { ok: false, error: "Quantidade inválida." };
    }
    pedidoIds.push(servicoId);
  }
  const uniqueIds = [...new Set(pedidoIds)];
  const placeholders = uniqueIds.map(() => "?").join(", ");
  const servicoRows = await query<ServicoRow>(
    `SELECT id, name, price, cobranca, ativo FROM servicos
     WHERE tenant_id = ? AND id IN (${placeholders})`,
    [tenant, ...uniqueIds],
  );
  const servicosById = new Map(servicoRows.map((s) => [s.id, s]));
  for (const item of input.itens) {
    const servicoId = Number(item.servicoId);
    const quantidade = Number(item.quantidade);
    const servico = servicosById.get(servicoId);
    if (!servico || !servico.ativo) return { ok: false, error: "Serviço não encontrado." };
    if (servico.cobranca === "peca" && !Number.isInteger(quantidade)) {
      return { ok: false, error: "Quantidade de peça precisa ser inteira." };
    }
    const subtotal = Math.round(quantidade * servico.price * 100) / 100;
    resolvedItens.push({
      servicoId: servico.id,
      quantidade,
      preco_unitario: servico.price,
      cobranca: servico.cobranca,
      subtotal,
    });
  }

  let cliente = await get<{ id: number; name: string }>(
    "SELECT id, name FROM clientes WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!cliente) {
    const res = await run(
      "INSERT INTO clientes (tenant_id, name, email, phone, endereco, bairro) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone, endereco, bairro],
    );
    cliente = { id: Number(res.lastInsertRowid), name: nome };
  } else {
    await run(
      "UPDATE clientes SET name = ?, email = COALESCE(NULLIF(?, ''), email), endereco = ?, bairro = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [nome, (input.email ?? "").trim(), endereco, bairro, cliente.id, tenant],
    );
  }

  const hojeISO = now.toISOString().slice(0, 10);
  const plano = await planoComSaldo(tenant, cliente.id, hojeISO);
  const taxaBairro = await taxaDoBairro(tenant, bairro);
  const totais = calcularTotais(resolvedItens, taxaBairro, plano?.saldo_kg ?? 0);

  const sinalValor = totais.total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, totais.total) : 0;
  const pixChave = typeof env.FACIN_PIX_CHAVE === "string" ? env.FACIN_PIX_CHAVE : "";
  const pixNome = typeof env.FACIN_PIX_NOME === "string" ? env.FACIN_PIX_NOME : "";
  const pixCidade = typeof env.FACIN_PIX_CIDADE === "string" ? env.FACIN_PIX_CIDADE : "";
  let sinalPix = "";
  let pixPayload = "";
  if (sinalValor > 0 && pixChave && pixNome && pixCidade) {
    pixPayload = buildPixPayload({ chave: pixChave, nome: pixNome, cidade: pixCidade, valor: sinalValor });
    sinalPix = pixPayload;
  }
  const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";

  const identifier = await nextBookingIdentifier();
  const agora = now.toISOString().replace("T", " ").slice(0, 19);
  const janelaEntrega = (input.janelaEntrega ?? input.janelaColeta).trim();
  const dataEntrega = (input.dataEntrega ?? "").trim();
  const res = await run(
    `INSERT INTO pedidos (
       tenant_id, identifier, cliente_id, status, origem, observacoes,
       endereco, bairro, janela_coleta, janela_entrega, data_coleta, data_entrega,
       total, taxa_bairro, peso_kg, saldo_debitado_kg, credito_origem,
       sinal_valor, sinal_status, sinal_pix, recebido_em
     ) VALUES (?, ?, ?, 'recebido', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenant, identifier, cliente.id, input.origem ?? "pedido_publico",
      (input.observacoes ?? "").trim(), endereco, bairro, janela.id, janelaEntrega,
      input.dataColeta, dataEntrega, totais.total, taxaBairro, totais.pesoKg,
      totais.debitKg, totais.creditoOrigem, sinalValor, sinalStatus, sinalPix, agora,
    ],
  );
  const bookingId = Number(res.lastInsertRowid);
  for (const item of resolvedItens) {
    await run(
      `INSERT INTO pedido_itens (tenant_id, pedido_id, servico_id, quantidade, preco_unitario, cobranca, subtotal)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [tenant, bookingId, item.servicoId, item.quantidade, item.preco_unitario, item.cobranca, item.subtotal],
    );
  }
  if (plano && totais.debitKg > 0) {
    await run(
      "UPDATE planos_clientes SET saldo_kg = saldo_kg - ? WHERE id = ? AND tenant_id = ?",
      [totais.debitKg, plano.id, tenant],
    );
  }
  return {
    ok: true,
    bookingId,
    identifier,
    clienteId: cliente.id,
    creditoOrigem: totais.creditoOrigem,
    total: totais.total,
    pesoKg: totais.pesoKg,
    saldoDebitadoKg: totais.debitKg,
    taxaBairro,
    sinalValor,
    sinalPix,
    pixPayload,
  };
}

/** Cancela um pedido e devolve o peso ao saldo do plano. */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{
    id: number; status: string; credito_origem: string; cliente_id: number; saldo_debitado_kg: number;
  }>(
    "SELECT id, status, credito_origem, cliente_id, saldo_debitado_kg FROM pedidos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "entregue" || booking.status === "cancelado") return false;
  const agora = new Date().toISOString().replace("T", " ").slice(0, 19);
  await run(
    "UPDATE pedidos SET status = 'cancelado', cancelado_em = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [agora, bookingId, tenant],
  );
  if (booking.credito_origem === "plano" && booking.saldo_debitado_kg > 0) {
    const plano = await get<{ id: number }>(
      `SELECT id FROM planos_clientes WHERE tenant_id = ? AND cliente_id = ?
       ORDER BY comprado_em DESC, id DESC LIMIT 1`,
      [tenant, booking.cliente_id],
    );
    if (plano) {
      await run(
        "UPDATE planos_clientes SET saldo_kg = saldo_kg + ? WHERE id = ? AND tenant_id = ?",
        [booking.saldo_debitado_kg, plano.id, tenant],
      );
    }
  }
  return true;
}
