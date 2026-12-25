/**
 * Retenção — rotas do dono: quem não manda roupa há um tempo ("Hora de
 * voltar"), com a mensagem pronta de retorno via wa.me.
 *
 * No plano grátis a lista mostra os primeiros nomes; a lista completa e os
 * clientes com plano por kg vencendo fazem parte do plano pago do facin.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { listarRetorno, listarPlanosVencendo } from "../lib/retencao.ts";
import { recursoLiberado } from "../lib/plano-facin.ts";
import { PLANO_FACIN } from "../lib/plano-facin-config.ts";
import { retornoMessage, planoVencendoMessage, waMeLink } from "../../shared/mensagens.ts";
import { formatISODateBR } from "../../shared/format.ts";

export const retencaoRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

retencaoRoutes.get("/api/retencao/retorno", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const hoje = todayISO();
  const completa = await recursoLiberado(tenant, "hora_de_voltar_completa");
  const rows = await listarRetorno(tenant, settings.retorno_dias, hoje);
  const todos = rows.map((r) => {
    const mensagem = retornoMessage({
      shopName,
      clientName: r.cliente_name,
      diasSemVisita: r.dias_sem_visita,
    });
    return { ...r, mensagem, whatsapp_link: waMeLink(r.cliente_phone, mensagem) };
  });
  const visiveis = completa ? todos.length : PLANO_FACIN.gratis.horaDeVoltarVisiveis;
  const lista = todos.slice(0, visiveis);

  const planosVencendo = completa
    ? (await listarPlanosVencendo(tenant, hoje)).map((p) => {
      const mensagem = planoVencendoMessage({
        shopName,
        clientName: p.cliente_name,
        planoNome: p.plano_nome,
        saldoKg: p.saldo_kg,
        validoAteBR: formatISODateBR(p.valido_ate),
      });
      return { ...p, mensagem, whatsapp_link: waMeLink(p.cliente_phone, mensagem) };
    })
    : [];

  return c.json({
    retorno_dias: settings.retorno_dias,
    lista,
    lista_completa: completa,
    ocultos: Math.max(0, todos.length - lista.length),
    planos_vencendo: planosVencendo,
  });
});
