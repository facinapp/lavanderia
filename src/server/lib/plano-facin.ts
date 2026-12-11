/**
 * Plano do facin por tenant: plano, uso mensal e soft-paywall.
 *
 * Métrica: pedidos entregues no mês (America/Sao_Paulo). O contador só sobe
 * quando o pedido vira `entregue`, uma única vez por pedido (registro em
 * `facin_uso_registros`). Ao bater o teto do grátis abre a carência de 72h;
 * depois dela, só a criação de pedido NOVO fica bloqueada. Entregar, receber,
 * caixa e leitura nunca passam por aqui.
 */
import { get, run } from "../db.ts";
import { PLANO_FACIN, type PlanoFacin, type RecursoPago } from "./plano-facin-config.ts";

const METRICA = PLANO_FACIN.metrica.id;
const HORA_MS = 60 * 60 * 1000;

export type EstadoUso = "livre" | "perto_do_teto" | "carencia" | "bloqueado" | "ilimitado";

export interface PlanoTenant {
  plano: PlanoFacin;
  ativado_em: string;
  origem: string;
  registrado_por: string;
  observacao: string;
}

export interface EstadoPlano {
  plano: PlanoFacin;
  ativado_em: string;
  origem: string;
  mes: string;
  metrica: string;
  uso: number;
  teto: number | null;
  restante: number | null;
  percentual: number | null;
  estado: EstadoUso;
  carencia: null | { inicio: string; fim: string; horas_restantes: number };
  pode_criar_pedido: boolean;
  marca_facin: boolean;
  usuarios_painel: number;
  limites: { janelas_coleta: number | null; taxas_bairro: number | null; hora_de_voltar: number | null };
  recursos: Record<RecursoPago, boolean>;
}

function isoUTC(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 19);
}

function parseUTC(s: string): Date | null {
  if (!s) return null;
  const d = new Date(`${s.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Mês de referência AAAA-MM no fuso da lavanderia (America/Sao_Paulo). */
export function mesReferencia(agora: Date = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: PLANO_FACIN.fuso, year: "numeric", month: "2-digit",
  }).formatToParts(agora);
  const ano = partes.find((p) => p.type === "year")?.value ?? "1970";
  const mes = partes.find((p) => p.type === "month")?.value ?? "01";
  return `${ano}-${mes}`;
}

export async function obterPlanoTenant(tenant: string): Promise<PlanoTenant> {
  const row = await get<PlanoTenant>(
    "SELECT plano, ativado_em, origem, registrado_por, observacao FROM facin_plano_tenant WHERE tenant_id = ?",
    [tenant],
  );
  if (!row || (row.plano !== "pago" && row.plano !== "gratis")) {
    return { plano: "gratis", ativado_em: "", origem: "", registrado_por: "", observacao: "" };
  }
  return row;
}

/** Ativação manual (suporte facin). Sem cobrança, sem gateway. */
export async function definirPlanoManual(
  tenant: string,
  plano: PlanoFacin,
  opts: { registradoPor?: string; observacao?: string } = {},
  agora: Date = new Date(),
): Promise<PlanoTenant> {
  await run(
    `INSERT INTO facin_plano_tenant (tenant_id, plano, ativado_em, origem, registrado_por, observacao, updated_at)
     VALUES (?, ?, ?, 'manual', ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       plano = excluded.plano, ativado_em = excluded.ativado_em, origem = 'manual',
       registrado_por = excluded.registrado_por, observacao = excluded.observacao,
       updated_at = datetime('now')`,
    [tenant, plano, isoUTC(agora), (opts.registradoPor ?? "").slice(0, 120), (opts.observacao ?? "").slice(0, 300)],
  );
  return obterPlanoTenant(tenant);
}

async function usoDoMes(tenant: string, mes: string): Promise<{ quantidade: number; carencia_inicio: string }> {
  const row = await get<{ quantidade: number; carencia_inicio: string }>(
    "SELECT quantidade, carencia_inicio FROM facin_uso_mensal WHERE tenant_id = ? AND metrica = ? AND mes = ?",
    [tenant, METRICA, mes],
  );
  return { quantidade: Number(row?.quantidade ?? 0), carencia_inicio: row?.carencia_inicio ?? "" };
}

async function abrirCarenciaSePreciso(tenant: string, mes: string, agora: Date): Promise<void> {
  await run(
    `UPDATE facin_uso_mensal SET carencia_inicio = ?, updated_at = datetime('now')
     WHERE tenant_id = ? AND metrica = ? AND mes = ? AND carencia_inicio = '' AND quantidade >= ?`,
    [isoUTC(agora), tenant, METRICA, mes, PLANO_FACIN.gratis.tetoPedidosEntreguesMes],
  );
}

/**
 * Conta um pedido entregue. Idempotente: o mesmo pedido nunca conta duas
 * vezes, nem em outro mês. Devolve true quando contou agora.
 */
export async function registrarPedidoEntregue(tenant: string, pedidoId: number, agora: Date = new Date()): Promise<boolean> {
  const mes = mesReferencia(agora);
  const res = await run(
    `INSERT OR IGNORE INTO facin_uso_registros (tenant_id, metrica, registro_id, mes, contado_em)
     VALUES (?, ?, ?, ?, ?)`,
    [tenant, METRICA, pedidoId, mes, isoUTC(agora)],
  );
  if (Number(res.changes ?? 0) !== 1) return false;
  await run(
    `INSERT INTO facin_uso_mensal (tenant_id, metrica, mes, quantidade, carencia_inicio, updated_at)
     VALUES (?, ?, ?, 1, '', datetime('now'))
     ON CONFLICT(tenant_id, metrica, mes) DO UPDATE SET
       quantidade = quantidade + 1, updated_at = datetime('now')`,
    [tenant, METRICA, mes],
  );
  const plano = await obterPlanoTenant(tenant);
  if (plano.plano === "gratis") await abrirCarenciaSePreciso(tenant, mes, agora);
  return true;
}

function recursos(pago: boolean): Record<RecursoPago, boolean> {
  return {
    relatorios_periodo: pago,
    caixa_periodo: pago,
    hora_de_voltar_completa: pago,
    sem_marca_facin: pago,
    janelas_taxas_sem_limite: pago,
  };
}

export async function estadoPlano(tenant: string, agora: Date = new Date()): Promise<EstadoPlano> {
  const plano = await obterPlanoTenant(tenant);
  const mes = mesReferencia(agora);
  const pago = plano.plano === "pago";
  const base = {
    plano: plano.plano,
    ativado_em: plano.ativado_em,
    origem: plano.origem,
    mes,
    metrica: METRICA,
    recursos: recursos(pago),
    marca_facin: !pago,
  };
  if (pago) {
    const uso = await usoDoMes(tenant, mes);
    return {
      ...base,
      uso: uso.quantidade,
      teto: null,
      restante: null,
      percentual: null,
      estado: "ilimitado",
      carencia: null,
      pode_criar_pedido: true,
      usuarios_painel: PLANO_FACIN.pago.usuariosPainelInclusos,
      limites: { janelas_coleta: null, taxas_bairro: null, hora_de_voltar: null },
    };
  }

  const teto = PLANO_FACIN.gratis.tetoPedidosEntreguesMes;
  let uso = await usoDoMes(tenant, mes);
  if (uso.quantidade >= teto && !uso.carencia_inicio) {
    await abrirCarenciaSePreciso(tenant, mes, agora);
    uso = await usoDoMes(tenant, mes);
  }
  let estado: EstadoUso = "livre";
  let carencia: EstadoPlano["carencia"] = null;
  const inicio = parseUTC(uso.carencia_inicio);
  if (uso.quantidade >= teto && inicio) {
    const fim = new Date(inicio.getTime() + PLANO_FACIN.carenciaHoras * HORA_MS);
    const restanteMs = fim.getTime() - agora.getTime();
    carencia = {
      inicio: isoUTC(inicio),
      fim: isoUTC(fim),
      horas_restantes: Math.max(0, Math.ceil(restanteMs / HORA_MS)),
    };
    estado = restanteMs > 0 ? "carencia" : "bloqueado";
  } else if (uso.quantidade >= Math.ceil(teto * PLANO_FACIN.avisoAntesPercentual)) {
    estado = "perto_do_teto";
  }
  return {
    ...base,
    uso: uso.quantidade,
    teto,
    restante: Math.max(0, teto - uso.quantidade),
    percentual: Math.min(100, Math.round((uso.quantidade / teto) * 100)),
    estado,
    carencia,
    pode_criar_pedido: estado !== "bloqueado",
    usuarios_painel: PLANO_FACIN.gratis.usuariosPainel,
    limites: {
      janelas_coleta: PLANO_FACIN.gratis.limiteJanelasColeta,
      taxas_bairro: PLANO_FACIN.gratis.limiteTaxasBairro,
      hora_de_voltar: PLANO_FACIN.gratis.horaDeVoltarVisiveis,
    },
  };
}

export const ERRO_LIMITE_PAINEL =
  `O mês chegou a ${PLANO_FACIN.gratis.tetoPedidosEntreguesMes} pedidos entregues no plano grátis e a carência de ` +
  `${PLANO_FACIN.carenciaHoras} horas terminou. Os pedidos abertos seguem normais: dá para lavar, entregar e receber. ` +
  "Para abrir pedidos novos, fale com o suporte facin sobre o plano pago.";

export const ERRO_LIMITE_PUBLICO =
  "Esta lavanderia não está recebendo pedidos pelo link agora. Fale direto com ela pelo WhatsApp.";

export const ERRO_RECURSO_PAGO = "Este recurso faz parte do plano pago do facin. Fale com o suporte facin para ativar.";

/** Só a criação de pedido novo consulta isto. */
export async function podeCriarPedido(tenant: string, agora: Date = new Date()): Promise<boolean> {
  const estado = await estadoPlano(tenant, agora);
  return estado.pode_criar_pedido;
}

export async function recursoLiberado(tenant: string, recurso: RecursoPago): Promise<boolean> {
  const plano = await obterPlanoTenant(tenant);
  return recursos(plano.plano === "pago")[recurso];
}

export async function marcaFacinVisivel(tenant: string): Promise<boolean> {
  return !(await recursoLiberado(tenant, "sem_marca_facin"));
}
