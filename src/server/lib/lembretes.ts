/**
 * Fila de WhatsApp MANUAL — padrão de nascimento do facin.
 *
 * NÃO há envio automático aqui: nada de Cloud API, template Meta, cron de
 * envio ou credencial. A fila é uma lista de "toques" do dono: cada linha
 * é uma mensagem pronta que ele envia com 1 toque, abrindo o wa.me no
 * WhatsApp do celular dele, pelo número da própria lavanderia, sem custo.
 *
 * Tipos:
 *   - confirmacao: o pedido acabou de ser criado; aparece na fila
 *     "Confirmar coleta". Marcar como enviada só registra o envio.
 *   - lembrete: uma janela antes da coleta (padrão 1 dia e 2h antes).
 *   - pronto: aviso de roupa pronta, gerado quando o status vira pronto.
 *
 * Idempotência: índice único (tenant, pedido, tipo, janela) — gerar a
 * fila 2x para o mesmo pedido não duplica nenhuma linha.
 * Anti-spam: cliente com `nao_receber_whatsapp` não gera linha nenhuma;
 * cancelado/entregue cancela as linhas pendentes.
 */
import { get, query, run } from "../db.ts";
import { confirmacaoDonoMessage, waMeLink, roupaProntaMessage } from "../../shared/mensagens.ts";
import { reminderMessage } from "./whatsapp.ts";
import { getSettings, janelaById } from "./settings.ts";

export type TipoFila = "confirmacao" | "lembrete" | "pronto";

export interface FilaItem {
  id: number;
  pedido_id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  tipo: TipoFila;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
  data_coleta: string;
  janela_coleta: string;
}

/** "2027-01-15" + "10:00" menos `minutos` -> "2027-01-14T10:00" (hora local). */
export function dueISO(dateISO: string, startTime: string, minutos: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = startTime.split(":").map(Number);
  const dt = new Date(y, m - 1, d, hh, mm - minutos, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}T${p(dt.getHours())}:${p(dt.getMinutes())}`;
}

/** "2027-01-15T10:00" (hora local) -> Date. */
export function parseLocalISO(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? "");
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

/** A janela já venceu? (enviar_apos <= agora, comparando como texto ISO local). */
export function janelaVencida(enviarApos: string, agora: Date): boolean {
  const p = (n: number) => String(n).padStart(2, "0");
  const agoraISO = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}T${p(agora.getHours())}:${p(agora.getMinutes())}`;
  return enviarApos <= agoraISO;
}

export interface PedidoFila {
  id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  data_coleta: string;
  janela_coleta: string;
  janela_label: string;
  status: string;
  nao_receber_whatsapp: number;
}

/** Dados do pedido prontos para montar as mensagens da fila. */
export async function carregarAgendamentoFila(tenant: string, pedidoId: number): Promise<PedidoFila | null> {
  const row = await get<Record<string, unknown>>(
    `SELECT p.id, p.identifier, p.cliente_id, cl.name as cliente_name, cl.phone as cliente_phone,
            p.data_coleta, p.janela_coleta, p.status,
            COALESCE(cl.nao_receber_whatsapp, 0) as nao_receber_whatsapp
     FROM pedidos p
     LEFT JOIN clientes cl ON cl.id = p.cliente_id AND cl.tenant_id = p.tenant_id
     WHERE p.id = ? AND p.tenant_id = ?`,
    [pedidoId, tenant],
  );
  if (!row) return null;
  const settings = await getSettings(tenant);
  const janela = janelaById(settings, String(row.janela_coleta ?? ""));
  return {
    id: row.id as number,
    identifier: row.identifier as string,
    cliente_id: row.cliente_id as number,
    cliente_name: (row.cliente_name as string) || "",
    cliente_phone: (row.cliente_phone as string) || "",
    data_coleta: row.data_coleta as string,
    janela_coleta: (row.janela_coleta as string) || "",
    janela_label: janela?.label || String(row.janela_coleta ?? ""),
    status: row.status as string,
    nao_receber_whatsapp: Number(row.nao_receber_whatsapp ?? 0),
  };
}

/**
 * Gera a fila de um pedido: 1 confirmação + 1 lembrete por janela.
 * Idempotente e silenciosa quando o cliente optou por não receber
 * WhatsApp ou o pedido já foi cancelado/entregue.
 */
export async function gerarFilaParaAgendamento(
  tenant: string, shopName: string, apt: PedidoFila, janelasMin: number[],
): Promise<number> {
  if (apt.nao_receber_whatsapp === 1) return 0;
  if (apt.status === "cancelado" || apt.status === "entregue") return 0;
  const base = {
    shopName,
    clientName: apt.cliente_name,
    identifier: apt.identifier,
    date: apt.data_coleta,
    janelaLabel: apt.janela_label || apt.janela_coleta,
  };
  const confirmacao = confirmacaoDonoMessage(base);
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, pedido_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, ?, 'confirmacao', 0, ?, datetime('now'))`,
    [tenant, apt.id, confirmacao],
  );
  const settings = await getSettings(tenant);
  const janela = janelaById(settings, apt.janela_coleta);
  const horaRef = janela?.inicio || "09:00";
  for (const janelaMin of janelasMin) {
    const texto = reminderMessage(base);
    await run(
      `INSERT OR IGNORE INTO lembretes_fila (tenant_id, pedido_id, tipo, janela_min, mensagem, enviar_apos)
       VALUES (?, ?, 'lembrete', ?, ?, ?)`,
      [tenant, apt.id, janelaMin, texto, dueISO(apt.data_coleta, horaRef, janelaMin)],
    );
  }
  const count = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM lembretes_fila WHERE tenant_id = ? AND pedido_id = ?",
    [tenant, apt.id],
  );
  return count?.count ?? 0;
}

/** Gera (idempotente) o aviso de roupa pronta. */
export async function gerarAvisoPronto(tenant: string, shopName: string, apt: PedidoFila): Promise<void> {
  if (apt.nao_receber_whatsapp === 1) return;
  const mensagem = roupaProntaMessage({
    shopName,
    clientName: apt.cliente_name,
    identifier: apt.identifier,
  });
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, pedido_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, ?, 'pronto', 0, ?, datetime('now'))`,
    [tenant, apt.id, mensagem],
  );
}

/** Apaga as linhas pendentes de um pedido (regeneração). */
export async function limparFilaPendente(tenant: string, pedidoId: number): Promise<void> {
  await run(
    "DELETE FROM lembretes_fila WHERE tenant_id = ? AND pedido_id = ? AND status = 'pendente'",
    [tenant, pedidoId],
  );
}

/** Cancela as linhas pendentes (pedido cancelado ou entregue). */
export async function cancelarFilaPendente(tenant: string, pedidoId: number): Promise<void> {
  await run(
    "UPDATE lembretes_fila SET status = 'cancelado' WHERE tenant_id = ? AND pedido_id = ? AND status = 'pendente'",
    [tenant, pedidoId],
  );
}

/** A fila do tenant, com o link wa.me pronto por item. */
export async function listarFila(tenant: string): Promise<FilaItem[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT f.id, f.pedido_id, f.tipo, f.janela_min, f.mensagem, f.enviar_apos, f.status,
            p.identifier, p.cliente_id, p.data_coleta, p.janela_coleta,
            cl.name as cliente_name, cl.phone as cliente_phone
     FROM lembretes_fila f
     JOIN pedidos p ON p.id = f.pedido_id AND p.tenant_id = f.tenant_id
     LEFT JOIN clientes cl ON cl.id = p.cliente_id AND cl.tenant_id = p.tenant_id
     WHERE f.tenant_id = ? AND f.status IN ('pendente', 'enviado')
     ORDER BY f.enviar_apos ASC, f.id ASC`,
    [tenant],
  );
  return rows.map((r) => {
    const mensagem = (r.mensagem as string) || "";
    return {
      id: r.id as number,
      pedido_id: r.pedido_id as number,
      identifier: (r.identifier as string) || "",
      cliente_id: (r.cliente_id as number) ?? 0,
      cliente_name: (r.cliente_name as string) || "",
      cliente_phone: (r.cliente_phone as string) || "",
      tipo: (r.tipo as TipoFila) || "lembrete",
      janela_min: (r.janela_min as number | null) ?? null,
      mensagem,
      enviar_apos: (r.enviar_apos as string) || "",
      status: (r.status as string) || "pendente",
      whatsapp_link: waMeLink((r.cliente_phone as string) || "", mensagem),
      data_coleta: (r.data_coleta as string) || "",
      janela_coleta: (r.janela_coleta as string) || "",
    };
  });
}

/**
 * Marca um item como enviado pelo dono (ele tocou "Enviar no WhatsApp").
 */
export async function marcarFilaEnviada(tenant: string, filaId: number): Promise<boolean> {
  const row = await get<{ id: number; pedido_id: number; tipo: string }>(
    "SELECT id, pedido_id, tipo FROM lembretes_fila WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  if (!row) return false;
  await run(
    "UPDATE lembretes_fila SET status = 'enviado', enviado_em = datetime('now') WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  return true;
}
