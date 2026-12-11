/** Dia organizado: coletas, lavando, entregas, fila WhatsApp e retorno. */
import { useEffect, useState } from "preact/hooks";
import { api, type Pedido, type FilaItem } from "../api";
import { formatBRL } from "../../shared/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import {
  ScreenTitle,
  Card,
  EmptyState,
  SkeletonList,
  ErrorRetry,
  BannerErro,
  StatusPill,
  TouchButton,
  hojeISO,
} from "./ui";

type ResumoDia = {
  total: number;
  por_status: Record<string, number>;
  receita: number;
  coletas: Pedido[];
  lavando: Pedido[];
  entregas: Pedido[];
};

type RetornoItem = {
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
  mensagem: string;
  whatsapp_link: string;
};

type PlanoVencendoItem = {
  plano_cliente_id: number;
  cliente_name: string;
  plano_nome: string;
  saldo_kg: number;
  valido_ate: string;
  whatsapp_link: string;
};

type RetornoResposta = {
  lista: RetornoItem[];
  lista_completa?: boolean;
  ocultos?: number;
  planos_vencendo?: PlanoVencendoItem[];
};

function LinkWhatsApp(props: { href: string; children: string }) {
  return (
    <a
      class="btn-secondary"
      style={{ textDecoration: "none", minHeight: 48, marginTop: 8, display: "inline-flex", alignItems: "center", padding: "0 16px" }}
      href={props.href}
      target="_blank"
      rel="noreferrer"
    >
      {props.children}
    </a>
  );
}

export function HojeView() {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<ResumoDia | null>(null);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<RetornoItem[]>([]);
  const [retornoInfo, setRetornoInfo] = useState<RetornoResposta | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [forma, setForma] = useState<Record<number, string>>({});

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<ResumoDia>("GET", `/api/owner/resumo?data=${d}`);
      setResumo(r);
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
      const ret = await api<RetornoResposta>("GET", "/api/retencao/retorno");
      setRetorno(ret.lista);
      setRetornoInfo(ret);
    } catch (e) {
      setResumo(null);
      setErro((e as Error).message || "Não foi possível carregar o dia.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    carregar(data);
  }, [data]);

  async function mudarStatus(id: number, status: string) {
    try {
      const body: Record<string, unknown> = { status };
      if (status === "entregue") {
        const f = forma[id];
        if (!f) {
          setErro("Escolha a forma de pagamento para entregar.");
          return;
        }
        body.forma_pagamento = f;
      }
      await api("PATCH", `/api/owner/pedidos/${id}/status`, body);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(id: number) {
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function PedidoCard(b: Pedido, acoes: Array<{ label: string; status: string }>) {
    return (
      <Card key={b.id}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{b.cliente_name}</p>
          <StatusPill status={b.status} />
        </div>
        <p style={{ margin: "6px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
          {b.identifier} · {b.bairro || b.endereco}
        </p>
        <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 14 }}>
          {formatBRL(b.total)}
        </p>
        {b.status === "pronto" && (
          <select
            class="field"
            style={{ marginTop: 8, height: 48 }}
            value={forma[b.id] ?? ""}
            onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
          >
            <option value="">Forma de pagamento</option>
            <option value="pix">Pix</option>
            <option value="dinheiro">Dinheiro</option>
            <option value="cartao">Cartão</option>
            <option value="plano">Plano</option>
          </select>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          {acoes.map((a) => (
            <TouchButton key={a.status} style={{ width: "auto", padding: "0 12px" }} onClick={() => mudarStatus(b.id, a.status)}>
              {a.label}
            </TouchButton>
          ))}
        </div>
      </Card>
    );
  }

  const filaPendente = fila.filter((f) => f.status === "pendente");
  const entregasProntas = resumo?.entregas.filter((b) => b.status === "pronto") ?? [];

  return (
    <div>
      <ScreenTitle title="Dia organizado" subtitle="Coletas, lavanderia e entregas do dia escolhido." />
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>

      {carregando && <SkeletonList rows={4} />}
      {!carregando && erro && !resumo && <ErrorRetry mensagem={erro} onRetry={() => carregar(data)} />}
      {erro && resumo && <BannerErro>{erro}</BannerErro>}

      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <Card style={{ flex: 1, textAlign: "center", marginBottom: 0 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>
              {resumo.total}
            </p>
            <p style={{ margin: 0, color: "var(--color-text-muted)", fontSize: 13 }}>no dia</p>
          </Card>
          <Card style={{ flex: 1, textAlign: "center", marginBottom: 0 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>
              {formatBRL(resumo.receita)}
            </p>
            <p style={{ margin: 0, color: "var(--color-text-muted)", fontSize: 13 }}>caixa do dia</p>
          </Card>
        </div>
      )}

      {resumo && (
        <>
          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Coletas</h2>
          {resumo.coletas.length === 0 ? (
            <EmptyState
              title="Nenhuma coleta neste dia"
              body="Quando houver pedidos com coleta marcada, eles aparecem aqui para você marcar como lavando."
            />
          ) : (
            resumo.coletas.map((b) =>
              PedidoCard(b, [
                { label: "Lavando", status: "lavando" },
                { label: "Cancelar", status: "cancelado" },
              ]),
            )
          )}

          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Lavando</h2>
          {resumo.lavando.length === 0 ? (
            <EmptyState
              title="Nada lavando agora"
              body="Pedidos em lavagem ficam nesta lista até você marcar como pronto para entrega."
            />
          ) : (
            resumo.lavando.map((b) => PedidoCard(b, [{ label: "Pronto", status: "pronto" }]))
          )}

          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Entregas</h2>
          {entregasProntas.length === 0 ? (
            <EmptyState
              title="Nenhuma entrega neste dia"
              body="Quando um pedido estiver pronto, escolha a forma de pagamento e confirme a entrega aqui."
            />
          ) : (
            entregasProntas.map((b) => PedidoCard(b, [{ label: "Entregar", status: "entregue" }]))
          )}

          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>WhatsApp</h2>
          {filaPendente.length === 0 ? (
            <EmptyState
              title="Fila vazia"
              body="Lembretes de coleta e entrega prontos para enviar no WhatsApp aparecem nesta fila."
            />
          ) : (
            filaPendente.map((f) => (
              <Card key={f.id}>
                <p style={{ margin: 0, fontWeight: 600 }}>
                  {f.cliente_name} · {f.tipo}
                </p>
                <p style={{ margin: "6px 0", fontSize: 14, color: "var(--color-text-secondary)", whiteSpace: "pre-wrap" }}>
                  {f.mensagem}
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {f.whatsapp_link && (
                    <a
                      class="btn-primary"
                      style={{ textDecoration: "none", minHeight: 48, display: "inline-flex", alignItems: "center", padding: "0 16px" }}
                      href={f.whatsapp_link}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Abrir WhatsApp
                    </a>
                  )}
                  <TouchButton onClick={() => marcarEnviado(f.id)}>Marcar enviado</TouchButton>
                </div>
              </Card>
            ))
          )}

          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Hora de voltar</h2>
          {retorno.length === 0 ? (
            <EmptyState
              title="Ninguém na lista agora"
              body="Clientes que há dias não pedem coleta aparecem aqui para um toque no WhatsApp."
            />
          ) : (
            retorno.map((r) => (
              <Card key={r.cliente_id}>
                <p style={{ margin: 0, fontWeight: 600 }}>{r.cliente_name}</p>
                <p style={{ margin: "4px 0", fontSize: 13, color: "var(--color-text-muted)" }}>
                  {r.dias_sem_visita} dias sem pedido
                </p>
                {r.whatsapp_link && <LinkWhatsApp href={r.whatsapp_link}>Avisar no WhatsApp</LinkWhatsApp>}
              </Card>
            ))
          )}
          {(retornoInfo?.ocultos ?? 0) > 0 && (
            <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--color-text-muted)" }}>
              Mais {retornoInfo!.ocultos} {retornoInfo!.ocultos === 1 ? "cliente" : "clientes"} na lista completa do plano pago do facin.
            </p>
          )}

          {retornoInfo?.lista_completa && (retornoInfo.planos_vencendo?.length ?? 0) > 0 && (
            <>
              <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Plano por kg vencendo</h2>
              {retornoInfo.planos_vencendo!.map((p) => (
                <Card key={p.plano_cliente_id}>
                  <p style={{ margin: 0, fontWeight: 600 }}>{p.cliente_name}</p>
                  <p style={{ margin: "4px 0", fontSize: 13, color: "var(--color-text-muted)" }}>
                    {p.plano_nome} · {String(Math.round(p.saldo_kg * 10) / 10).replace(".", ",")} kg de saldo · vale até {p.valido_ate.split("-").reverse().join("/")}
                  </p>
                  {p.whatsapp_link && <LinkWhatsApp href={p.whatsapp_link}>Lembrar da renovação</LinkWhatsApp>}
                </Card>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
