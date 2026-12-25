/**
 * Retenção — sinal via Pix e retorno ("Hora de voltar").
 *
 * Tudo manual e sem cobrança automática: o sinal é confirmado à mão pelo
 * dono e o lembrete de retorno é uma mensagem pronta via wa.me.
 */
import { get, query } from "../db.ts";
import type { SinalTipo } from "./settings.ts";

/** Arredonda reais para centavos, sem erro de ponto flutuante. */
export function arredondarCentavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/**
 * Valor do sinal para um total: fixo (R$) ou percentual do total, limitado
 * ao total. Tipo "nenhum" ou total zerado (plano cobrindo) -> 0.
 */
export function calcularSinal(tipo: SinalTipo, valorConfig: number, total: number): number {
  if (total <= 0) return 0;
  if (tipo === "fixo") return Math.min(arredondarCentavos(valorConfig), total);
  if (tipo === "percentual") return Math.min(arredondarCentavos((total * valorConfig) / 100), total);
  return 0;
}

/** Mês AAAA-MM de uma data AAAA-MM-DD. */
export function mesDe(dataISO: string): string {
  return (dataISO ?? "").slice(0, 7);
}

/** Plano por kg do cliente vencendo em até `dias` ou com saldo baixo. */
export interface PlanoVencendoRow {
  plano_cliente_id: number;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  plano_nome: string;
  saldo_kg: number;
  valido_ate: string;
}

export async function listarPlanosVencendo(
  tenant: string, hojeISO: string, dias = 7, saldoMinimoKg = 2,
): Promise<PlanoVencendoRow[]> {
  const limite = new Date(`${hojeISO}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + dias);
  const limiteISO = limite.toISOString().slice(0, 10);
  return query<PlanoVencendoRow>(
    `SELECT pc.id as plano_cliente_id, pc.cliente_id, cl.name as cliente_name, cl.phone as cliente_phone,
            p.nome as plano_nome, pc.saldo_kg, pc.valido_ate
     FROM planos_clientes pc
     JOIN clientes cl ON cl.id = pc.cliente_id AND cl.tenant_id = pc.tenant_id
     JOIN planos p ON p.id = pc.plano_id AND p.tenant_id = pc.tenant_id
     WHERE pc.tenant_id = ? AND pc.valido_ate >= ?
       AND (pc.valido_ate <= ? OR pc.saldo_kg <= ?)
       AND COALESCE(cl.nao_receber_whatsapp, 0) = 0
     ORDER BY pc.valido_ate, pc.saldo_kg`,
    [tenant, hojeISO, limiteISO, saldoMinimoKg],
  );
}

/** Último pedido entregue de cada cliente — base da lista "Hora de voltar". */
export interface RetornoRow {
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
}

export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  const rows = await query<{
    cliente_id: number; cliente_name: string; cliente_phone: string; ultima_visita: string;
  }>(
    `SELECT p.cliente_id, cl.name as cliente_name, cl.phone as cliente_phone,
            MAX(COALESCE(NULLIF(p.entregue_em, ''), p.data_coleta)) as ultima_visita
     FROM pedidos p
     JOIN clientes cl ON cl.id = p.cliente_id AND cl.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.status = 'entregue'
       AND COALESCE(cl.nao_receber_whatsapp, 0) = 0
     GROUP BY p.cliente_id`,
    [tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of rows) {
    const ultimaDia = (r.ultima_visita ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ultimaDia)) continue;
    const ultima = new Date(`${ultimaDia}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < retornoDias) continue;
    const futuro = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM pedidos
       WHERE tenant_id = ? AND cliente_id = ? AND status IN ('recebido', 'lavando', 'pronto')
         AND data_coleta >= ?`,
      [tenant, r.cliente_id, hojeISO],
    );
    if ((futuro?.count ?? 0) > 0) continue;
    out.push({
      cliente_id: r.cliente_id,
      cliente_name: r.cliente_name,
      cliente_phone: r.cliente_phone,
      ultima_visita: ultimaDia,
      dias_sem_visita: dias,
    });
  }
  return out.sort((a, b) => b.dias_sem_visita - a.dias_sem_visita);
}
