/** Fila de lembretes WhatsApp — tela própria do módulo. */
import { useEffect, useState } from "preact/hooks";
import { api, type FilaItem } from "../api";
import {
  ScreenTitle, Card, EmptyState, SkeletonList, ErrorRetry,
  BannerErro, StatusPill, TouchButton,
} from "./ui";

export function LembretesView() {
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [filtro, setFiltro] = useState<"pendente" | "todos">("pendente");
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [detalhe, setDetalhe] = useState<FilaItem | null>(null);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila || []);
    } catch (e) {
      setFila([]);
      setErro((e as Error).message || "Não foi possível carregar os lembretes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function marcarEnviado(id: number) {
    setErro("");
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      setDetalhe(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  const lista = filtro === "pendente" ? fila.filter((f) => f.status === "pendente") : fila;

  if (carregando && fila.length === 0) {
    return (
      <div>
        <ScreenTitle title="Lembretes" subtitle="Fila manual do WhatsApp" />
        <SkeletonList rows={3} />
      </div>
    );
  }

  if (!carregando && erro && fila.length === 0) {
    return (
      <div>
        <ScreenTitle title="Lembretes" />
        <ErrorRetry mensagem={erro} onRetry={carregar} />
      </div>
    );
  }

  if (detalhe) {
    return (
      <div>
        <ScreenTitle
          title="Detalhe do lembrete"
          action={
            <TouchButton variant="ghost" style={{ width: "auto" }} onClick={() => setDetalhe(null)}>
              Voltar
            </TouchButton>
          }
        />
        {erro && <BannerErro>{erro}</BannerErro>}
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{detalhe.cliente_name}</p>
            <StatusPill status={detalhe.status} />
          </div>
          <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--color-text-muted)" }}>
            {detalhe.tipo} · pedido {detalhe.identifier}
          </p>
          <p style={{ margin: "12px 0", fontSize: 15, whiteSpace: "pre-wrap", lineHeight: 1.45 }}>
            {detalhe.mensagem}
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {detalhe.whatsapp_link && (
              <a class="btn-primary" style={{ textDecoration: "none" }} href={detalhe.whatsapp_link} target="_blank" rel="noreferrer">
                Abrir WhatsApp
              </a>
            )}
            {detalhe.status === "pendente" && (
              <TouchButton variant="secondary" onClick={() => marcarEnviado(detalhe.id)}>
                Marcar enviado
              </TouchButton>
            )}
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <ScreenTitle
        title="Lembretes"
        subtitle="Fila manual do WhatsApp"
        action={
          <TouchButton variant="secondary" style={{ width: "auto", padding: "0 14px" }} onClick={carregar}>
            Atualizar
          </TouchButton>
        }
      />
      {erro && <BannerErro>{erro}</BannerErro>}

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <TouchButton
          variant={filtro === "pendente" ? "primary" : "secondary"}
          style={{ flex: 1 }}
          onClick={() => setFiltro("pendente")}
        >
          Pendentes
        </TouchButton>
        <TouchButton
          variant={filtro === "todos" ? "primary" : "secondary"}
          style={{ flex: 1 }}
          onClick={() => setFiltro("todos")}
        >
          Todos
        </TouchButton>
      </div>

      {lista.length === 0 ? (
        <EmptyState
          title={filtro === "pendente" ? "Fila em dia" : "Nenhum lembrete"}
          body={
            filtro === "pendente"
              ? "Quando houver coleta ou entrega para avisar, o lembrete aparece aqui com o texto pronto."
              : "Os lembretes nascem dos pedidos. Abra Pedidos ou Hoje para acompanhar o dia."
          }
        />
      ) : (
        lista.map((f) => (
          <Card key={f.id} onClick={() => setDetalhe(f)} style={{ cursor: "pointer" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{f.cliente_name}</p>
              <StatusPill status={f.status} />
            </div>
            <p style={{ margin: "6px 0 0", fontSize: 14, color: "var(--color-text-muted)" }}>
              {f.tipo} · {f.identifier}
            </p>
            <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--color-text-secondary)", whiteSpace: "pre-wrap" }}>
              {f.mensagem.length > 120 ? `${f.mensagem.slice(0, 120)}…` : f.mensagem}
            </p>
          </Card>
        ))
      )}
    </div>
  );
}
