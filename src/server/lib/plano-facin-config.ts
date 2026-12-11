/**
 * Plano do facin por tenant: ÚNICO ponto de configuração de teto, carência,
 * limites do grátis e valores em proposta.
 *
 * Este é o plano que a LAVANDERIA usa no facin. Não confundir com os planos
 * por kg (`planos` / `planos_clientes`) que a lavanderia vende aos clientes
 * dela: esses ficam livres no grátis e não entram em nenhum contador daqui.
 *
 * Os valores em `proposta` aguardam decisão do dono do facin. Nada aqui é
 * cobrado: a ativação do plano pago é manual, pelo suporte.
 */
export const PLANO_FACIN = {
  fuso: "America/Sao_Paulo",
  metrica: {
    id: "pedidos_entregues",
    rotulo: "pedidos entregues",
  },
  gratis: {
    tetoPedidosEntreguesMes: 40,
    usuariosPainel: 1,
    limiteJanelasColeta: 3,
    limiteTaxasBairro: 8,
    horaDeVoltarVisiveis: 3,
  },
  pago: {
    usuariosPainelInclusos: 2,
  },
  carenciaHoras: 72,
  avisoAntesPercentual: 0.8,
  proposta: {
    status: "proposta" as const,
    planoPagoMensal: 39.9,
    planoPagoAnualPorMes: 29.9,
    addons: [
      { id: "usuario_extra", nome: "Usuário extra do painel", precoMensal: 9.9 },
      { id: "ponto_coleta_extra", nome: "Segundo ponto de coleta", precoMensal: 14.9 },
    ],
  },
} as const;

export type PlanoFacin = "gratis" | "pago";

export type RecursoPago =
  | "relatorios_periodo"
  | "caixa_periodo"
  | "hora_de_voltar_completa"
  | "sem_marca_facin"
  | "janelas_taxas_sem_limite";

export const RECURSOS_PAGOS: ReadonlyArray<RecursoPago> = [
  "relatorios_periodo",
  "caixa_periodo",
  "hora_de_voltar_completa",
  "sem_marca_facin",
  "janelas_taxas_sem_limite",
];
