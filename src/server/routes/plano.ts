/**
 * Plano do facin: rotas do dono (uso do mês, relatórios e caixa por
 * período) e a rota de suporte que registra a ativação manual.
 *
 * Nada aqui cobra: não existe gateway, Pix automático nem webhook. O plano
 * pago é ligado à mão pelo suporte facin, e o registro fica no D1.
 * Os planos por kg que a lavanderia vende aos clientes estão em `planos` e
 * `planos_clientes` (rotas do owner.ts), não aqui.
 */
import { Hono } from "hono";
import { query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import {
  estadoPlano, definirPlanoManual, recursoLiberado, ERRO_RECURSO_PAGO,
} from "../lib/plano-facin.ts";
import { PLANO_FACIN, type PlanoFacin } from "../lib/plano-facin-config.ts";
import { LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio } from "../core/limite.ts";

export const planoRoutes = new Hono();

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DIAS_PERIODO = 366;

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function periodo(de?: string, ate?: string): { de: string; ate: string } | null {
  if (!de || !ate || !ISO_RE.test(de) || !ISO_RE.test(ate) || de > ate) return null;
  const dias = (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(dias) || dias > MAX_DIAS_PERIODO) return null;
  return { de, ate };
}

planoRoutes.get("/api/owner/plano", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const estado = await estadoPlano(tenant);
  return c.json({
    ...estado,
    proposta: PLANO_FACIN.proposta,
    carencia_horas: PLANO_FACIN.carenciaHoras,
    usuarios_inclusos_pago: PLANO_FACIN.pago.usuariosPainelInclusos,
  });
});

const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

planoRoutes.get("/api/owner/relatorios", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  if (!(await recursoLiberado(tenant, "relatorios_periodo"))) {
    return c.json({ error: ERRO_RECURSO_PAGO, codigo: "recurso_plano_pago" }, 403);
  }
  const p = periodo(c.req.query("de"), c.req.query("ate"));
  if (!p) return c.json({ error: "Escolha um período válido de até um ano." }, 400);

  const porBairro = await query<{ bairro: string; pedidos: number; total: number }>(
    `SELECT COALESCE(NULLIF(bairro, ''), 'sem bairro') as bairro, COUNT(*) as pedidos, COALESCE(SUM(total), 0) as total
     FROM pedidos WHERE tenant_id = ? AND status != 'cancelado' AND data_coleta BETWEEN ? AND ?
     GROUP BY 1 ORDER BY pedidos DESC, bairro`,
    [tenant, p.de, p.ate],
  );
  const servicosTop = await query<{ servico: string; pedidos: number; quantidade: number; total: number }>(
    `SELECT s.name as servico, COUNT(DISTINCT pi.pedido_id) as pedidos,
            COALESCE(SUM(pi.quantidade), 0) as quantidade, COALESCE(SUM(pi.subtotal), 0) as total
     FROM pedido_itens pi
     JOIN pedidos pe ON pe.id = pi.pedido_id AND pe.tenant_id = pi.tenant_id
     JOIN servicos s ON s.id = pi.servico_id AND s.tenant_id = pi.tenant_id
     WHERE pi.tenant_id = ? AND pe.status != 'cancelado' AND pe.data_coleta BETWEEN ? AND ?
     GROUP BY s.id ORDER BY pedidos DESC, quantidade DESC LIMIT 10`,
    [tenant, p.de, p.ate],
  );
  const peso = await query<{ media: number | null; pedidos: number }>(
    `SELECT AVG(peso_kg) as media, COUNT(*) as pedidos FROM pedidos
     WHERE tenant_id = ? AND status != 'cancelado' AND peso_kg > 0 AND data_coleta BETWEEN ? AND ?`,
    [tenant, p.de, p.ate],
  );
  const dias = await query<{ dia: string; pedidos: number }>(
    `SELECT strftime('%w', data_coleta) as dia, COUNT(*) as pedidos FROM pedidos
     WHERE tenant_id = ? AND status != 'cancelado' AND data_coleta BETWEEN ? AND ?
     GROUP BY 1 ORDER BY pedidos DESC`,
    [tenant, p.de, p.ate],
  );

  return c.json({
    de: p.de,
    ate: p.ate,
    por_bairro: porBairro.map((r) => ({ ...r, total: round2(Number(r.total)) })),
    servicos_top: servicosTop.map((r) => ({ ...r, quantidade: round2(Number(r.quantidade)), total: round2(Number(r.total)) })),
    peso_medio_kg: round2(Number(peso[0]?.media ?? 0)),
    pedidos_com_peso: Number(peso[0]?.pedidos ?? 0),
    dias_pico: dias
      .filter((d) => d.dia !== null)
      .map((d) => ({ dia: DIAS_SEMANA[Number(d.dia)] ?? d.dia, pedidos: Number(d.pedidos) })),
  });
});

planoRoutes.get("/api/owner/caixa/periodo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  if (!(await recursoLiberado(tenant, "caixa_periodo"))) {
    return c.json({ error: ERRO_RECURSO_PAGO, codigo: "recurso_plano_pago" }, 403);
  }
  const p = periodo(c.req.query("de"), c.req.query("ate"));
  if (!p) return c.json({ error: "Escolha um período válido de até um ano." }, 400);

  const entregas = await query<{ dia: string; total: number; forma_pagamento: string }>(
    `SELECT CASE WHEN entregue_em != '' THEN substr(entregue_em, 1, 10) ELSE data_entrega END as dia,
            total, forma_pagamento
     FROM pedidos WHERE tenant_id = ? AND status = 'entregue'
       AND (CASE WHEN entregue_em != '' THEN substr(entregue_em, 1, 10) ELSE data_entrega END) BETWEEN ? AND ?`,
    [tenant, p.de, p.ate],
  );
  const planosVendidos = await query<{ dia: string; total: number; forma_pagamento: string }>(
    `SELECT pc.comprado_em as dia, pl.preco as total, pc.forma_pagamento
     FROM planos_clientes pc
     JOIN planos pl ON pl.id = pc.plano_id AND pl.tenant_id = pc.tenant_id
     WHERE pc.tenant_id = ? AND pc.comprado_em BETWEEN ? AND ?`,
    [tenant, p.de, p.ate],
  );

  const porForma: Record<string, number> = {};
  const porDia: Record<string, number> = {};
  let entregasPagas = 0;
  let entregasTotal = 0;
  let planosTotal = 0;
  for (const r of entregas) {
    const v = Number(r.total) || 0;
    if (v <= 0) continue;
    entregasPagas += 1;
    entregasTotal += v;
    const forma = r.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + v;
    porDia[r.dia] = (porDia[r.dia] ?? 0) + v;
  }
  for (const r of planosVendidos) {
    const v = Number(r.total) || 0;
    planosTotal += v;
    const forma = r.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + v;
    porDia[r.dia] = (porDia[r.dia] ?? 0) + v;
  }

  return c.json({
    de: p.de,
    ate: p.ate,
    total: round2(entregasTotal + planosTotal),
    por_forma: Object.fromEntries(Object.entries(porForma).map(([k, v]) => [k, round2(v)])),
    entregas_pagas: { quantidade: entregasPagas, total: round2(entregasTotal) },
    planos_kg_vendidos: { quantidade: planosVendidos.length, total: round2(planosTotal) },
    por_dia: Object.entries(porDia)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dia, total]) => ({ dia, total: round2(total) })),
  });
});

function mesmoTexto(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

// Ativação manual pelo suporte facin. Fica fora da guarda do dono (o dono
// não ativa o próprio plano) e só responde com o segredo FACIN_SUPORTE_TOKEN.
planoRoutes.post("/api/suporte/plano", async (c) => {
  const segredo = String(c.env?.FACIN_SUPORTE_TOKEN ?? "");
  const enviado = c.req.header("x-facin-suporte") ?? "";
  // Limite por IP: o segredo não pode ser testado em rajada.
  const espera = await tentar([[`suporte:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  if (!segredo || !mesmoTexto(enviado, segredo)) return c.json({ error: "Acesso negado." }, 403);
  // Acerto não gasta o limite: o suporte que ativa vários planos seguidos não se bloqueia.
  await limparTentativas(`suporte:${ipDoPedido(c)}`);
  const body = await c.req.json().catch(() => null) as {
    tenant_id?: string; plano?: string; registrado_por?: string; observacao?: string;
  } | null;
  const tenant = String(body?.tenant_id ?? "");
  const plano = String(body?.plano ?? "");
  if (!TENANT_RE.test(tenant)) return c.json({ error: "Informe o tenant_id." }, 400);
  if (plano !== "gratis" && plano !== "pago") return c.json({ error: "Plano deve ser gratis ou pago." }, 400);
  const registradoPor = String(body?.registrado_por ?? "").trim();
  if (!registradoPor) return c.json({ error: "Informe quem registrou a ativação." }, 400);
  await definirPlanoManual(tenant, plano as PlanoFacin, {
    registradoPor,
    observacao: String(body?.observacao ?? "").slice(0, 500),
  });
  return c.json({ ok: true, plano: await estadoPlano(tenant) });
});
