/** Relatórios por período (plano pago do facin): bairros, serviços, peso e dias de pico. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { formatBRL } from "../../shared/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import { ScreenTitle, Card, EmptyState, SkeletonList, ErrorRetry, hojeISO } from "./ui";
import { RecursoPagoBloco, type PlanoFacinInfo } from "./plano-facin";

type Relatorio = {
  por_bairro: Array<{ bairro: string; pedidos: number; total: number }>;
  servicos_top: Array<{ servico: string; pedidos: number; quantidade: number; total: number }>;
  peso_medio_kg: number;
  pedidos_com_peso: number;
  dias_pico: Array<{ dia: string; pedidos: number }>;
};

export function inicioDoMesISO(): string {
  return `${hojeISO().slice(0, 7)}-01`;
}

function Linha(props: { esquerda: string; direita: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "10px 0", borderBottom: "1px solid var(--color-border-hairline)" }}>
      <span>{props.esquerda}</span>
      <span class="font-mono" style={{ fontWeight: 500, whiteSpace: "nowrap" }}>{props.direita}</span>
    </div>
  );
}

export function Periodo(props: { de: string; ate: string; onDe: (v: string) => void; onAte: (v: string) => void }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
      <label>
        <span style={{ fontSize: 13, color: "var(--color-text-muted)" }}>De</span>
        <DateInput value={formatDateInput(props.de)} onChange={(v) => { const iso = parseDateInput(v); if (iso) props.onDe(iso); }} />
      </label>
      <label>
        <span style={{ fontSize: 13, color: "var(--color-text-muted)" }}>Até</span>
        <DateInput value={formatDateInput(props.ate)} onChange={(v) => { const iso = parseDateInput(v); if (iso) props.onAte(iso); }} />
      </label>
    </div>
  );
}

export function RelatoriosView(props: { plano: PlanoFacinInfo | null }) {
  const [de, setDe] = useState(inicioDoMesISO());
  const [ate, setAte] = useState(hojeISO());
  const [rel, setRel] = useState<Relatorio | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const liberado = props.plano?.plano === "pago";

  async function carregar() {
    if (!liberado) return;
    setErro("");
    setCarregando(true);
    try {
      setRel(await api<Relatorio>("GET", `/api/owner/relatorios?de=${de}&ate=${ate}`));
    } catch (e) {
      setRel(null);
      setErro((e as Error).message || "Não foi possível carregar o relatório.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [de, ate, liberado]);

  return (
    <div>
      <ScreenTitle title="Relatórios" subtitle="Como a lavanderia andou no período escolhido." />
      {!liberado ? (
        <RecursoPagoBloco titulo="Relatórios por período">
          Veja pedidos por bairro, serviços mais pedidos, peso médio por pedido e os dias da semana com mais coleta.
        </RecursoPagoBloco>
      ) : (
        <>
          <Periodo de={de} ate={ate} onDe={setDe} onAte={setAte} />
          {carregando && <div style={{ marginTop: 16 }}><SkeletonList rows={3} /></div>}
          {!carregando && erro && <ErrorRetry mensagem={erro} onRetry={carregar} />}
          {!carregando && rel && rel.por_bairro.length === 0 && (
            <div style={{ marginTop: 16 }}>
              <EmptyState title="Nenhum pedido no período" body="Escolha outras datas para ver os números da lavanderia." />
            </div>
          )}
          {!carregando && rel && rel.por_bairro.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <Card>
                <p style={{ margin: "0 0 4px", fontWeight: 600 }}>Pedidos por bairro</p>
                {rel.por_bairro.map((b) => <Linha key={b.bairro} esquerda={b.bairro} direita={`${b.pedidos} · ${formatBRL(b.total)}`} />)}
              </Card>
              <Card>
                <p style={{ margin: "0 0 4px", fontWeight: 600 }}>Serviços mais pedidos</p>
                {rel.servicos_top.map((s) => <Linha key={s.servico} esquerda={s.servico} direita={`${s.pedidos} pedidos`} />)}
              </Card>
              <Card>
                <p style={{ margin: 0, fontWeight: 600 }}>Peso médio por pedido</p>
                <p class="font-mono" style={{ fontSize: 28, fontWeight: 700, margin: "8px 0 0" }}>
                  {String(rel.peso_medio_kg).replace(".", ",")} kg
                </p>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--color-text-muted)" }}>
                  Calculado em {rel.pedidos_com_peso} pedidos pesados.
                </p>
              </Card>
              <Card>
                <p style={{ margin: "0 0 4px", fontWeight: 600 }}>Dias de pico</p>
                {rel.dias_pico.map((d) => <Linha key={d.dia} esquerda={d.dia} direita={`${d.pedidos} coletas`} />)}
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}
