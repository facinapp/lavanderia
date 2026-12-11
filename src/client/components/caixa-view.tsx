/** Caixa do dia: totais por forma de pagamento, entregas e planos. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { formatBRL } from "../../shared/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import {
  ScreenTitle,
  Card,
  EmptyState,
  SkeletonList,
  ErrorRetry,
  hojeISO,
} from "./ui";
import { RecursoPagoBloco, type PlanoFacinInfo } from "./plano-facin";
import { Periodo, inicioDoMesISO } from "./relatorios-view";

type CaixaDia = {
  total: number;
  por_forma: Record<string, number>;
  pedidos: number;
  planos: number;
};

type CaixaPeriodo = {
  total: number;
  por_forma: Record<string, number>;
  entregas_pagas: { quantidade: number; total: number };
  planos_kg_vendidos: { quantidade: number; total: number };
  por_dia: Array<{ dia: string; total: number }>;
};

function LinhaValor(props: { rotulo: string; valor: number }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", borderBottom: "1px solid var(--color-border-hairline)" }}>
      <span>{props.rotulo}</span>
      <span class="font-mono" style={{ fontWeight: 500 }}>{formatBRL(props.valor)}</span>
    </div>
  );
}

function FechamentoPeriodo() {
  const [de, setDe] = useState(inicioDoMesISO());
  const [ate, setAte] = useState(hojeISO());
  const [caixa, setCaixa] = useState<CaixaPeriodo | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      setCaixa(await api<CaixaPeriodo>("GET", `/api/owner/caixa/periodo?de=${de}&ate=${ate}`));
    } catch (e) {
      setCaixa(null);
      setErro((e as Error).message || "Não foi possível carregar o fechamento.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [de, ate]);

  return (
    <div>
      <Periodo de={de} ate={ate} onDe={setDe} onAte={setAte} />
      {carregando && <div style={{ marginTop: 16 }}><SkeletonList rows={2} /></div>}
      {!carregando && erro && <ErrorRetry mensagem={erro} onRetry={carregar} />}
      {!carregando && caixa && (
        <Card style={{ marginTop: 16 }}>
          <p class="font-mono" style={{ fontSize: 28, fontWeight: 700, margin: "0 0 8px" }}>{formatBRL(caixa.total)}</p>
          <LinhaValor rotulo={`${caixa.entregas_pagas.quantidade} entregas pagas`} valor={caixa.entregas_pagas.total} />
          <LinhaValor rotulo={`${caixa.planos_kg_vendidos.quantidade} planos por kg vendidos`} valor={caixa.planos_kg_vendidos.total} />
          <p style={{ margin: "16px 0 0", fontWeight: 600 }}>Por forma de pagamento</p>
          {Object.entries(caixa.por_forma).map(([forma, valor]) => <LinhaValor key={forma} rotulo={forma} valor={valor} />)}
        </Card>
      )}
    </div>
  );
}

export function CaixaView(props: { plano?: PlanoFacinInfo | null }) {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<CaixaDia | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<CaixaDia>("GET", `/api/owner/caixa?data=${d}`);
      setCaixa(r);
    } catch (e) {
      setCaixa(null);
      setErro((e as Error).message || "Não foi possível carregar o caixa.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    carregar(data);
  }, [data]);

  return (
    <div>
      <ScreenTitle title="Caixa do dia" subtitle="Entregas e planos recebidos na data escolhida." />
      <DateInput
        value={formatDateInput(data)}
        onChange={(v) => {
          const iso = parseDateInput(v);
          if (iso) setData(iso);
        }}
      />

      {carregando && (
        <div style={{ marginTop: 16 }}>
          <SkeletonList rows={3} />
        </div>
      )}

      {!carregando && erro && <ErrorRetry mensagem={erro} onRetry={() => carregar(data)} />}

      {!carregando && caixa && caixa.total === 0 && (
        <div style={{ marginTop: 16 }}>
          <EmptyState
            title="Nada no caixa deste dia"
            body="Entregas e planos do dia aparecem aqui quando houver pagamento registrado."
          />
        </div>
      )}

      {!carregando && caixa && caixa.total > 0 && (
        <Card style={{ marginTop: 16 }}>
          <p class="font-mono" style={{ fontSize: 32, fontWeight: 700, margin: "0 0 8px" }}>
            {formatBRL(caixa.total)}
          </p>
          <p style={{ color: "var(--color-text-muted)", fontSize: 14, margin: "0 0 8px" }}>
            {caixa.pedidos} entregas · {caixa.planos} planos
          </p>
          {Object.entries(caixa.por_forma).map(([formaPagamento, valor]) => (
            <div
              key={formaPagamento}
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "10px 0",
                borderBottom: "1px solid var(--color-border-hairline)",
              }}
            >
              <span>{formaPagamento}</span>
              <span class="font-mono" style={{ fontWeight: 500 }}>
                {formatBRL(valor)}
              </span>
            </div>
          ))}
        </Card>
      )}

      {props.plano?.plano === "pago" ? (
        <>
          <h2 style={{ fontSize: 19, margin: "24px 0 12px" }}>Fechamento por período</h2>
          <FechamentoPeriodo />
        </>
      ) : (
        <RecursoPagoBloco titulo="Fechamento por período">
          Some o caixa de uma semana ou do mês, separado por forma de pagamento, com entregas pagas e planos por kg vendidos.
        </RecursoPagoBloco>
      )}
    </div>
  );
}
