/**
 * Pedidos — máquina de status, caixa do dia e agenda de coletas/entregas.
 *
 * Status: recebido -> lavando -> pronto -> entregue
 *         recebido/lavando/pronto -> cancelado
 * Entregar exige forma de pagamento ou total zerado (plano cobrindo).
 * Cancelar devolve o peso debitado do plano.
 */
import { get, query, run } from "../db.ts";
import { formatBRL } from "../../shared/format.ts";
import { parseLocalISO, janelaVencida } from "./lembretes.ts";

export interface PedidoItemRow {
  id: number;
  servico_id: number;
  quantidade: number;
  preco_unitario: number;
  cobranca: string;
  subtotal: number;
  servico_name?: string;
}

export interface BookingRow {
  id: number;
  identifier: string;
  cliente_id: number;
  status: string;
  origem: string;
  observacoes: string;
  endereco: string;
  bairro: string;
  janela_coleta: string;
  janela_entrega: string;
  data_coleta: string;
  data_entrega: string;
  total: number;
  taxa_bairro: number;
  forma_pagamento: string;
  peso_kg: number;
  saldo_debitado_kg: number;
  credito_origem: string;
  sinal_valor: number;
  sinal_status: string;
  recebido_em: string;
  lavando_em: string;
  pronto_em: string;
  entregue_em: string;
  cancelado_em: string;
  cliente_name: string;
  cliente_phone: string;
}

export const BOOKING_STATUSES = [
  "recebido", "lavando", "pronto", "entregue", "cancelado",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const STATUS_LABELS: Record<BookingStatus, string> = {
  recebido: "Recebido",
  lavando: "Lavando",
  pronto: "Pronto",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status as BookingStatus] ?? status;
}

/** Transições permitidas de status. */
export const ALLOWED_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  recebido: ["lavando", "cancelado"],
  lavando: ["pronto", "cancelado"],
  pronto: ["entregue", "cancelado"],
  entregue: [],
  cancelado: [],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = ALLOWED_TRANSITIONS[from as BookingStatus];
  return allowed ? (allowed as string[]).includes(to) : false;
}

const BOOKING_SELECT = `
  SELECT b.*, c.name as cliente_name, c.phone as cliente_phone
  FROM pedidos b
  LEFT JOIN clientes c ON c.id = b.cliente_id AND c.tenant_id = b.tenant_id
`;

export async function getBooking(tenant: string, id: number): Promise<BookingRow | null> {
  const row = await get<BookingRow>(
    `${BOOKING_SELECT} WHERE b.id = ? AND b.tenant_id = ?`,
    [id, tenant],
  );
  return row ?? null;
}

export async function getBookingByIdentifier(tenant: string, identifier: string): Promise<BookingRow | null> {
  const row = await get<BookingRow>(
    `${BOOKING_SELECT} WHERE b.identifier = ? AND b.tenant_id = ?`,
    [identifier, tenant],
  );
  return row ?? null;
}

export async function listBookingsForDate(tenant: string, dateISO: string): Promise<BookingRow[]> {
  return query<BookingRow>(
    `${BOOKING_SELECT}
     WHERE b.tenant_id = ? AND (b.data_coleta = ? OR b.data_entrega = ?)
       AND b.status != 'cancelado'
     ORDER BY
       CASE WHEN b.data_coleta = ? THEN 0 ELSE 1 END,
       b.janela_coleta, b.janela_entrega, b.id`,
    [tenant, dateISO, dateISO, dateISO],
  );
}

export async function listBookingsForCliente(tenant: string, clienteId: number): Promise<BookingRow[]> {
  return query<BookingRow>(
    `${BOOKING_SELECT} WHERE b.tenant_id = ? AND b.cliente_id = ? ORDER BY b.data_coleta DESC, b.id DESC`,
    [tenant, clienteId],
  );
}

export async function listPedidoItens(tenant: string, pedidoId: number): Promise<PedidoItemRow[]> {
  return query<PedidoItemRow>(
    `SELECT pi.*, s.name as servico_name
     FROM pedido_itens pi
     LEFT JOIN servicos s ON s.id = pi.servico_id AND s.tenant_id = pi.tenant_id
     WHERE pi.tenant_id = ? AND pi.pedido_id = ?
     ORDER BY pi.id`,
    [tenant, pedidoId],
  );
}

export interface CaixaRow {
  date: string;
  total: number;
  por_forma: Record<string, number>;
  pedidos: number;
  planos: number;
  sinais: number;
}

/** Caixa do dia: entregas pagas + planos vendidos no dia. */
export async function caixaDoDia(tenant: string, dateISO: string): Promise<CaixaRow> {
  const entregues = await query<{ total: number; forma_pagamento: string }>(
    `SELECT total, forma_pagamento FROM pedidos
     WHERE tenant_id = ? AND status = 'entregue'
       AND (substr(entregue_em, 1, 10) = ? OR (entregue_em = '' AND data_entrega = ?))`,
    [tenant, dateISO, dateISO],
  );
  const planos = await query<{ total: number; forma_pagamento: string }>(
    `SELECT p.preco as total, pc.forma_pagamento
     FROM planos_clientes pc
     JOIN planos p ON p.id = pc.plano_id AND p.tenant_id = pc.tenant_id
     WHERE pc.tenant_id = ? AND pc.comprado_em = ?`,
    [tenant, dateISO],
  );
  const sinais = await query<{ valor: number }>(
    `SELECT sinal_valor as valor FROM pedidos
     WHERE tenant_id = ? AND data_coleta = ? AND sinal_status = 'confirmado'`,
    [tenant, dateISO],
  );
  const porForma: Record<string, number> = {};
  let total = 0;
  let pedidosCount = 0;
  for (const row of entregues) {
    if (row.total <= 0) continue;
    const forma = row.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + row.total;
    total += row.total;
    pedidosCount += 1;
  }
  let planosTotal = 0;
  for (const row of planos) {
    const forma = row.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + row.total;
    total += row.total;
    planosTotal += 1;
  }
  let sinaisTotal = 0;
  for (const row of sinais) sinaisTotal += row.valor;
  return {
    date: dateISO,
    total: Math.round(total * 100) / 100,
    por_forma: Object.fromEntries(
      Object.entries(porForma).map(([k, v]) => [k, Math.round(v * 100) / 100]),
    ),
    pedidos: pedidosCount,
    planos: planosTotal,
    sinais: Math.round(sinaisTotal * 100) / 100,
  };
}

/** Resumo do dia para o painel: coletas, lavando, entregas + receita. */
export async function resumoDoDia(tenant: string, dateISO: string): Promise<{
  date: string;
  total: number;
  por_status: Record<string, number>;
  receita: number;
  coletas: BookingRow[];
  lavando: BookingRow[];
  entregas: BookingRow[];
}> {
  const rows = await listBookingsForDate(tenant, dateISO);
  const porStatus: Record<string, number> = {};
  for (const row of rows) {
    porStatus[row.status] = (porStatus[row.status] ?? 0) + 1;
  }
  const lavando = await query<BookingRow>(
    `${BOOKING_SELECT} WHERE b.tenant_id = ? AND b.status = 'lavando' ORDER BY b.updated_at, b.id`,
    [tenant],
  );
  for (const row of lavando) {
    if (!porStatus.lavando) porStatus.lavando = 0;
  }
  const caixa = await caixaDoDia(tenant, dateISO);
  return {
    date: dateISO,
    total: rows.length,
    por_status: porStatus,
    receita: Math.round(caixa.total * 100) / 100,
    coletas: rows.filter((r) => r.data_coleta === dateISO && (r.status === "recebido" || r.status === "lavando")),
    lavando,
    entregas: rows.filter((r) =>
      (r.data_entrega === dateISO || r.status === "pronto") &&
      (r.status === "pronto" || r.status === "entregue")),
  };
}

/** Formata o caixa do dia em texto (para o painel). */
export function caixaResumoTexto(caixa: CaixaRow): string {
  const formas = Object.entries(caixa.por_forma)
    .map(([forma, valor]) => `${forma}: ${formatBRL(valor)}`)
    .join(", ");
  return `Caixa de ${caixa.date}: ${formatBRL(caixa.total)} (${caixa.pedidos} pedidos, ${caixa.planos} planos). ${formas}`;
}

/**
 * Calcula totais de um pedido a partir dos itens.
 * Plano cobre só itens por kg; o que passar do saldo é cobrado à parte.
 */
export function calcularTotais(
  itens: Array<{ quantidade: number; preco_unitario: number; cobranca: string }>,
  taxaBairro: number,
  saldoKgDisponivel: number,
): {
  pesoKg: number;
  pecaValor: number;
  kgValor: number;
  debitKg: number;
  debitValor: number;
  total: number;
  creditoOrigem: string;
} {
  let pesoKg = 0;
  let pecaValor = 0;
  let kgValor = 0;
  for (const item of itens) {
    const sub = Math.round(item.quantidade * item.preco_unitario * 100) / 100;
    if (item.cobranca === "kg") {
      pesoKg += item.quantidade;
      kgValor += sub;
    } else {
      pecaValor += sub;
    }
  }
  pesoKg = Math.round(pesoKg * 100) / 100;
  kgValor = Math.round(kgValor * 100) / 100;
  pecaValor = Math.round(pecaValor * 100) / 100;
  const debitKg = Math.min(pesoKg, Math.max(0, saldoKgDisponivel));
  const debitValor = pesoKg > 0
    ? Math.round((debitKg / pesoKg) * kgValor * 100) / 100
    : 0;
  const total = Math.round((pecaValor + (kgValor - debitValor) + taxaBairro) * 100) / 100;
  return {
    pesoKg,
    pecaValor,
    kgValor,
    debitKg: Math.round(debitKg * 100) / 100,
    debitValor,
    total,
    creditoOrigem: debitKg > 0 ? "plano" : "avulso",
  };
}

export { parseLocalISO, janelaVencida };
