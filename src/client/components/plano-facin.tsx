/**
 * Plano do facin no painel: aviso de uso do mês (faixa no topo), tela
 * "Plano do facin" e o bloco de recurso do plano pago.
 *
 * Não confundir com "Planos mensais" (planos por kg que a lavanderia vende).
 * Os valores do plano pago são proposta: nada aqui cobra.
 */
import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { api } from "../api";
import { formatBRL } from "../../shared/format";
import { ScreenTitle, Card, SkeletonList, ErrorRetry } from "./ui";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

export type EstadoUso = "livre" | "perto_do_teto" | "carencia" | "bloqueado" | "ilimitado";

export type PlanoFacinInfo = {
  plano: "gratis" | "pago";
  ativado_em: string;
  mes: string;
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
  carencia_horas: number;
  usuarios_inclusos_pago: number;
  proposta: {
    status: "proposta";
    planoPagoMensal: number;
    planoPagoAnualPorMes: number;
    addons: Array<{ id: string; nome: string; precoMensal: number }>;
  };
};

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

function nomeMes(mes: string): string {
  const [, m] = mes.split("-");
  return MESES[Number(m) - 1] ?? mes;
}

function fimCarencia(fimUTC: string): string {
  const d = new Date(`${fimUTC.replace(" ", "T")}Z`);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

function dataBR(utc: string): string {
  const d = new Date(`${utc.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function usePlanoFacin(dep: unknown) {
  const [plano, setPlano] = useState<PlanoFacinInfo | null>(null);
  useEffect(() => {
    if (dep === null) return;
    api<PlanoFacinInfo>("GET", "/api/owner/plano")
      .then(setPlano)
      .catch(() => { /* a faixa some se o plano não carregar; o painel segue */ });
  }, [dep]);
  return plano;
}

function textoAviso(p: PlanoFacinInfo): { tom: "aviso" | "alerta"; texto: string } | null {
  if (p.estado === "perto_do_teto") {
    return {
      tom: "aviso",
      texto: `Faltam ${p.restante} pedidos entregues para chegar ao limite de ${p.teto} do plano grátis em ${nomeMes(p.mes)}.`,
    };
  }
  if (p.estado === "carencia" && p.carencia) {
    return {
      tom: "aviso",
      texto:
        `Você chegou a ${p.teto} pedidos entregues em ${nomeMes(p.mes)}. Tudo segue funcionando por mais ` +
        `${p.carencia.horas_restantes}h (até ${fimCarencia(p.carencia.fim)}). Depois disso, só a abertura de pedidos novos pausa até o mês virar.`,
    };
  }
  if (p.estado === "bloqueado") {
    return {
      tom: "alerta",
      texto:
        `Pedidos novos estão pausados até o mês virar: ${nomeMes(p.mes)} chegou a ${p.teto} pedidos entregues no plano grátis. ` +
        "Os pedidos abertos, a agenda e o caixa seguem normais.",
    };
  }
  return null;
}

export function PlanoFacinBanner(props: { plano: PlanoFacinInfo | null; onVerPlano: () => void }) {
  const aviso = props.plano ? textoAviso(props.plano) : null;
  if (!aviso) return null;
  return (
    <div class={aviso.tom === "alerta" ? "plano-faixa is-alerta" : "plano-faixa"} role="status">
      <p style={{ margin: 0 }}>{aviso.texto}</p>
      <button type="button" class="btn-ghost plano-faixa-link" onClick={props.onVerPlano}>
        Ver plano do facin
      </button>
    </div>
  );
}

export function RecursoPagoBloco(props: { titulo: string; children: ComponentChildren }) {
  return (
    <Card style={{ borderStyle: "dashed" }}>
      <p style={{ margin: 0, fontWeight: 600 }}>{props.titulo}</p>
      <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--color-text-muted)", lineHeight: 1.45 }}>
        {props.children}
      </p>
      <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--color-text-muted)" }}>
        Faz parte do plano pago do facin. Para ativar, fale com o suporte facin.
      </p>
    </Card>
  );
}

function rotuloEstado(e: EstadoUso): string {
  if (e === "carencia") return "Limite atingido, em carência";
  if (e === "bloqueado") return "Pedidos novos pausados";
  if (e === "perto_do_teto") return "Perto do limite";
  return "Dentro do limite";
}

export function PlanoFacinView() {
  const tlp = useThelinkpays();
  const [plano, setPlano] = useState<PlanoFacinInfo | null>(null);
  const [erro, setErro] = useState("");

  function carregar() {
    setErro("");
    api<PlanoFacinInfo>("GET", "/api/owner/plano")
      .then(setPlano)
      .catch((e) => setErro((e as Error).message || "Não foi possível carregar o plano."));
  }
  useEffect(carregar, []);

  if (erro) return <ErrorRetry mensagem={erro} onRetry={carregar} />;
  if (!plano) return <SkeletonList rows={2} />;

  const gratis = plano.plano === "gratis";
  const aviso = textoAviso(plano);

  return (
    <div>
      <ScreenTitle
        title="Plano do facin"
        subtitle="O plano que a sua lavanderia usa no facin. Os planos por kg que você vende aos clientes ficam em Planos mensais."
      />

      <Card>
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
          {gratis ? `Plano grátis · ${rotuloEstado(plano.estado)}` : `Plano pago${plano.ativado_em ? ` · ativado em ${dataBR(plano.ativado_em)}` : ""}`}
        </p>
        <p class="font-mono" style={{ fontSize: 32, fontWeight: 700, margin: "8px 0 4px" }}>
          {plano.uso}{plano.teto !== null ? ` de ${plano.teto}` : ""}
        </p>
        <p style={{ margin: 0, color: "var(--color-text-secondary)" }}>
          pedidos entregues em {nomeMes(plano.mes)}
          {gratis ? "" : ", sem limite no mês"}
        </p>
        {plano.percentual !== null && (
          <div class="plano-barra" aria-hidden="true">
            <div class={`plano-barra-uso${plano.estado === "bloqueado" ? " is-alerta" : ""}`} style={{ width: `${plano.percentual}%` }} />
          </div>
        )}
        {aviso && <p style={{ margin: "12px 0 0", fontSize: 14, lineHeight: 1.45 }}>{aviso.texto}</p>}
      </Card>

      <Card>
        <p style={{ margin: "0 0 8px", fontWeight: 600 }}>Como funciona</p>
        <ul class="plano-lista">
          <li>Só conta quando o pedido é entregue. Pedido aberto, cancelado ou em lavagem não conta.</li>
          <li>A contagem recomeça todo dia 1º, no horário de Brasília.</li>
          {gratis && (
            <li>
              Ao chegar a {plano.teto} entregues no mês, você tem {plano.carencia_horas}h com tudo funcionando.
              Depois, só a abertura de pedidos novos pausa. Lavar, entregar, receber e consultar nunca param.
            </li>
          )}
          {gratis && <li>As páginas da sua lavanderia mostram a linha "Coleta pedida com o facin" no rodapé.</li>}
        </ul>
      </Card>

      {gratis ? (
        <Card>
          <p style={{ margin: "0 0 8px", fontWeight: 600 }}>O que o plano pago libera</p>
          <ul class="plano-lista">
            <li>Pedidos entregues sem limite no mês</li>
            <li>Relatórios por período: bairros, serviços mais pedidos, peso médio e dias de pico</li>
            <li>Fechamento de caixa por período e por forma de pagamento</li>
            <li>Hora de voltar completa, com clientes de plano por kg vencendo</li>
            <li>{plano.usuarios_inclusos_pago} usuários no painel inclusos</li>
            <li>Páginas da lavanderia sem a marca do facin</li>
            <li>Janelas de coleta e taxas por bairro sem limite</li>
          </ul>
<AssinarThelinkpays estado={tlp} />
          {!tlp?.ligado && (<>
          {plano.proposta && (
            <p style={{ margin: "12px 0 0", fontSize: 14, color: "var(--color-text-muted)", lineHeight: 1.45 }}>
              Valor em estudo: {formatBRL(plano.proposta.planoPagoMensal)} por mês, ou{" "}
              {formatBRL(plano.proposta.planoPagoAnualPorMes)} por mês no anual. Extras em estudo:{" "}
              {plano.proposta.addons.map((a) => `${a.nome.toLowerCase()} ${formatBRL(a.precoMensal)} por mês`).join(", ")}.
              Nada é cobrado pelo painel: a ativação é feita com o suporte facin.
            </p>
          )}
          </>)}
        </Card>
      ) : (
        <Card>
          <p style={{ margin: 0, fontWeight: 600 }}>Plano pago ativo</p>
          <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--color-text-muted)" }}>
            {plano.usuarios_painel} usuários no painel inclusos. Para usuário extra ou segundo ponto de coleta, fale com o suporte facin.
          </p>
        </Card>
      )}
    </div>
  );
}
