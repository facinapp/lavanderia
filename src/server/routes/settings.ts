/**
 * Configurações da lavanderia — horários, janelas, lembretes, sinal e retorno.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import {
  getSettings, saveSettings, defaultSettings, parseHorarios,
  parseLembreteJanelas, parseSinalTipo, parseJanelasColeta, DIAS_SEMANA,
} from "../lib/settings.ts";

export const settingsRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

settingsRoutes.get("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ ...settings, dias_semana: DIAS_SEMANA });
});

settingsRoutes.put("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const current = await getSettings(tenant);
  const next = { ...current };
  if (typeof body.nome === "string") next.nome = body.nome.slice(0, 120);
  if (typeof body.whatsapp === "string") next.whatsapp = body.whatsapp.slice(0, 20);
  if (typeof body.endereco === "string") next.endereco = body.endereco.slice(0, 200);
  if (typeof body.antecedencia_minima_min === "number" && body.antecedencia_minima_min >= 0 && body.antecedencia_minima_min <= 60 * 24) {
    next.antecedencia_minima_min = Math.floor(body.antecedencia_minima_min);
  }
  if (typeof body.intervalo_min === "number" && body.intervalo_min >= 15 && body.intervalo_min <= 120) {
    next.intervalo_min = Math.floor(body.intervalo_min);
  }
  if (body.horarios !== undefined) {
    const parsed = parseHorarios(body.horarios);
    if (!parsed) return c.json({ error: "Horários inválidos." }, 400);
    next.horarios = parsed;
  }
  if (body.lembrete_janelas !== undefined) {
    const parsed = parseLembreteJanelas(body.lembrete_janelas);
    if (!parsed) return c.json({ error: "Janelas de lembrete inválidas." }, 400);
    next.lembrete_janelas = parsed;
  }
  if (typeof body.retorno_dias === "number" && body.retorno_dias >= 1 && body.retorno_dias <= 365) {
    next.retorno_dias = Math.floor(body.retorno_dias);
  }
  if (body.sinal_tipo !== undefined) {
    const parsed = parseSinalTipo(body.sinal_tipo);
    if (!parsed) return c.json({ error: "Tipo de sinal inválido." }, 400);
    next.sinal_tipo = parsed;
  }
  if (typeof body.sinal_valor === "number" && body.sinal_valor >= 0) next.sinal_valor = body.sinal_valor;
  if (body.janelas_coleta !== undefined) {
    const parsed = parseJanelasColeta(body.janelas_coleta);
    if (!parsed) return c.json({ error: "Janelas de coleta inválidas." }, 400);
    next.janelas_coleta = parsed;
  }
  await saveSettings(tenant, next);
  return c.json({ ok: true, settings: next });
});

export { defaultSettings };
