/** Mensagens do dono — avisos manuais para os clientes, com link wa.me. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { ScreenTitle, Card, EmptyState, SkeletonList, ErrorRetry, BannerErro, StatusPill, TouchButton } from "./ui";

interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  enviar_apos: string;
  status: string;
  envios: number;
  enviados: number;
}

interface Envio {
  id: number;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  status: string;
  mensagem: string;
  whatsapp_link: string;
}

export function MessagesView() {
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [mostrarForm, setMostrarForm] = useState(false);
  const [aberta, setAberta] = useState<null | { id: number; titulo: string; envios: Envio[] }>(null);
  const [erro, setErro] = useState("");
  const [carregandoLista, setCarregandoLista] = useState(true);
  const [carregando, setCarregando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregandoLista(true);
    try {
      const d = await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens");
      setMensagens(d.mensagens);
    } catch (e) {
      setMensagens([]);
      setErro((e as Error).message || "Não foi possível carregar as mensagens.");
    } finally {
      setCarregandoLista(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criar() {
    setErro("");
    setCarregando(true);
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      setTitulo("");
      setTexto("");
      setMostrarForm(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function abrir(id: number, tituloMsg: string) {
    try {
      const d = await api<{ envios: Envio[] }>("GET", `/api/mensagens/${id}`);
      setAberta({ id, titulo: tituloMsg, envios: d.envios });
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(mensagemId: number, envioId: number) {
    try {
      await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`);
      if (aberta) await abrir(mensagemId, aberta.titulo);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregandoLista && mensagens.length === 0 && !erro) {
    return (
      <div>
        <ScreenTitle title="Mensagens" subtitle="Avisos manuais no WhatsApp" />
        <SkeletonList rows={3} />
      </div>
    );
  }

  if (!carregandoLista && erro && mensagens.length === 0 && !mostrarForm) {
    return (
      <div>
        <ScreenTitle title="Mensagens" />
        <ErrorRetry mensagem={erro} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <ScreenTitle
        title="Mensagens"
        subtitle="Avisos manuais no WhatsApp"
        action={
          <TouchButton
            variant="secondary"
            style={{ width: "auto", padding: "0 14px" }}
            onClick={() => { setMostrarForm(!mostrarForm); setAberta(null); }}
          >
            {mostrarForm ? "Fechar" : "Nova"}
          </TouchButton>
        }
      />

      {erro && <BannerErro>{erro}</BannerErro>}

      {mostrarForm && (
        <Card>
          <p style={{ margin: "0 0 12px", color: "var(--color-text-muted)", fontSize: 14, lineHeight: 1.45 }}>
            Use {"{nome}"} para o primeiro nome do cliente. Nada é enviado sozinho: você toca em
            &quot;Enviar no WhatsApp&quot; e o WhatsApp abre no seu celular, com a mensagem pronta.
          </p>
          <label class="label" htmlFor="msg-titulo">Título</label>
          <input id="msg-titulo" class="field" placeholder="Ex.: Roupa pronta amanhã" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="msg-texto">Mensagem</label>
            <textarea
              id="msg-texto" class="field" style={{ height: 104, padding: 12, resize: "vertical" }}
              placeholder="Oi, {nome}! ..."
              value={texto}
              onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)}
            />
          </div>
          <TouchButton variant="primary" style={{ marginTop: 16 }} disabled={carregando || !titulo || !texto} onClick={criar}>
            {carregando ? "Criando..." : "Criar mensagem"}
          </TouchButton>
        </Card>
      )}

      {!mostrarForm && !aberta && mensagens.length === 0 && (
        <EmptyState
          title="Nenhuma mensagem ainda"
          body="Crie um aviso para avisar clientes sobre coleta, entrega ou promoção da casa."
          actionLabel="Nova mensagem"
          onAction={() => setMostrarForm(true)}
        />
      )}

      {!aberta && mensagens.map((m) => (
        <Card key={m.id}>
          <p style={{ margin: 0, fontWeight: 600 }}>{m.titulo}</p>
          <p style={{ margin: "6px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {m.enviados ?? 0} de {m.envios ?? 0} enviados
          </p>
          <TouchButton
            variant="ghost"
            style={{ marginTop: 4, justifyContent: "flex-start", padding: 0, width: "auto" }}
            onClick={() => abrir(m.id, m.titulo)}
          >
            Ver envios
          </TouchButton>
        </Card>
      ))}

      {aberta && (
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{aberta.titulo}</p>
            <TouchButton variant="ghost" style={{ width: "auto", padding: "0 8px" }} onClick={() => setAberta(null)}>
              Voltar
            </TouchButton>
          </div>
          {aberta.envios.length === 0 && (
            <p style={{ margin: "12px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
              Nenhum envio nesta mensagem.
            </p>
          )}
          {aberta.envios.map((env) => (
            <div key={env.id} style={{ borderTop: "1px solid var(--color-border-hairline)", padding: "12px 0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{env.cliente_name}</p>
                <StatusPill status={env.status} />
              </div>
              <p style={{ margin: "6px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{env.mensagem}</p>
              {env.status !== "enviado" && (
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <a href={env.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 48, flex: 1 }}>
                    Enviar no WhatsApp
                  </a>
                  <TouchButton variant="secondary" style={{ flex: 1 }} onClick={() => marcarEnviado(aberta.id, env.id)}>
                    Marcar enviado
                  </TouchButton>
                </div>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
