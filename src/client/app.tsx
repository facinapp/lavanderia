/** Painel do dono — hoje, pedidos, clientes e caixa (navegação inferior, 4 abas). */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, type Pedido, type Cliente, type Plano, type FilaItem, type Servico, type JanelaColeta } from "./api";
import { LoginView } from "./components/login-view";
import { SettingsView } from "./components/settings-view";
import { MessagesView } from "./components/messages-view";
import { DateInput, parseDateInput, formatDateInput } from "./components/date-input";
import { formatBRL, formatISODateBR, formatPhoneBR } from "../shared/format";

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function nextWorkdayISO(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function statusPill(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "recebido": return { bg: "#FBF0D9", color: "#78440A", label: "Recebido" };
    case "lavando": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Lavando" };
    case "pronto": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Pronto" };
    case "entregue": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Entregue" };
    case "cancelado": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelado" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

function ErroComRetry(props: { mensagem: string; onRetry: () => void }) {
  return (
    <div>
      <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
        {props.mensagem}
      </p>
      <button class="btn-primary" style={{ marginTop: 12 }} onClick={props.onRetry}>
        Tentar de novo
      </button>
    </div>
  );
}

type Aba = "hoje" | "pedidos" | "clientes" | "caixa" | "mensagens" | "config";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [erroSessao, setErroSessao] = useState("");
  const [aba, setAba] = useState<Aba>("hoje");

  function checarSessao() {
    setErroSessao("");
    setChecando(true);
    const token = getToken();
    if (!token) {
      api<{ hasPin: boolean; accessConfigured?: boolean }>("GET", "/api/owner/status")
        .then((s) => {
          if (!s.hasPin && !s.accessConfigured) setLogado(true);
          setChecando(false);
        })
        .catch((e) => {
          setErroSessao((e as Error).message || "Não foi possível abrir o painel.");
          setChecando(false);
        });
    } else {
      setLogado(true);
      setChecando(false);
    }
  }

  useEffect(() => { checarSessao(); }, []);

  if (checando) return <p style={{ padding: 20, color: "#57534C" }}>Carregando painel...</p>;
  if (erroSessao) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20 }}>
        <ErroComRetry mensagem={erroSessao} onRetry={checarSessao} />
      </div>
    );
  }
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 96px", minHeight: "100dvh" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 24, color: "#12663D" }}>facin</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("mensagens")}>
            Mensagens
          </button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("config")}>
            Ajustes
          </button>
          <button
            class="btn-secondary"
            style={{ width: "auto", height: 40, padding: "0 12px" }}
            onClick={() => { setToken(null); setLogado(false); }}
          >
            Sair
          </button>
        </div>
      </header>

      {aba === "hoje" && <Hoje />}
      {aba === "pedidos" && <PedidosTab />}
      {aba === "clientes" && <ClientesTab />}
      {aba === "caixa" && <CaixaTab />}
      {aba === "mensagens" && <MessagesView />}
      {aba === "config" && <SettingsView />}

      <nav
        style={{
          position: "fixed", left: 0, right: 0, bottom: 0, background: "#FAF8F4",
          borderTop: "1px solid #D4CEC2", display: "flex", zIndex: 10, height: 64,
        }}
      >
        {(["hoje", "pedidos", "clientes", "caixa"] as Aba[]).map((t) => (
          <button
            key={t}
            style={{
              flex: 1, height: 64, border: "none", cursor: "pointer", minWidth: 48,
              background: "none", color: aba === t ? "#12663D" : "#57534C",
              fontWeight: aba === t ? 700 : 500, fontSize: 14, fontFamily: "Outfit, sans-serif",
            }}
            onClick={() => setAba(t)}
          >
            {t === "hoje" && "Hoje"}
            {t === "pedidos" && "Pedidos"}
            {t === "clientes" && "Clientes"}
            {t === "caixa" && "Caixa"}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Hoje() {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<null | {
    total: number; por_status: Record<string, number>; receita: number;
    coletas: Pedido[]; lavando: Pedido[]; entregas: Pedido[];
  }>(null);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<Array<{
    cliente_id: number; cliente_name: string; cliente_phone: string;
    ultima_visita: string; dias_sem_visita: number; mensagem: string; whatsapp_link: string;
  }>>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [forma, setForma] = useState<Record<number, string>>({});

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<typeof resumo & object>("GET", `/api/owner/resumo?data=${d}`);
      setResumo(r as NonNullable<typeof resumo>);
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
      const ret = await api<{ lista: typeof retorno }>("GET", "/api/retencao/retorno");
      setRetorno(ret.lista);
    } catch (e) {
      setResumo(null);
      setErro((e as Error).message || "Não foi possível carregar o dia.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function mudarStatus(id: number, status: string) {
    try {
      const body: Record<string, unknown> = { status };
      if (status === "entregue") {
        const f = forma[id];
        if (!f) { setErro("Escolha a forma de pagamento para entregar."); return; }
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
    const pill = statusPill(b.status);
    return (
      <div key={b.id} class="card" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{b.cliente_name}</p>
          <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
        </div>
        <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
          {b.identifier} · {b.bairro || b.endereco}
        </p>
        <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 14 }}>{formatBRL(b.total)}</p>
        {b.status === "pronto" && (
          <select class="field" style={{ marginTop: 8, height: 44 }} value={forma[b.id] ?? ""} onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}>
            <option value="">Forma de pagamento</option>
            <option value="pix">Pix</option>
            <option value="dinheiro">Dinheiro</option>
            <option value="cartao">Cartão</option>
            <option value="plano">Plano</option>
          </select>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          {acoes.map((a) => (
            <button key={a.status} class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => mudarStatus(b.id, a.status)}>
              {a.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Dia organizado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>
      {carregando && <p style={{ color: "#57534C" }}>Carregando o dia...</p>}
      {!carregando && erro && !resumo && <ErroComRetry mensagem={erro} onRetry={() => carregar(data)} />}
      {erro && resumo && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
      )}
      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.total}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>no dia</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.receita)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>caixa do dia</p>
          </div>
        </div>
      )}

      {resumo && (
        <>
          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Coletas</h2>
          {(resumo.coletas.length ?? 0) === 0 && <p style={{ color: "#57534C" }}>Nenhuma coleta neste dia.</p>}
          {resumo.coletas.map((b) => PedidoCard(b, [
            { label: "Lavando", status: "lavando" },
            { label: "Cancelar", status: "cancelado" },
          ]))}

          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Lavando</h2>
          {(resumo.lavando.length ?? 0) === 0 && <p style={{ color: "#57534C" }}>Nada lavando agora.</p>}
          {resumo.lavando.map((b) => PedidoCard(b, [{ label: "Pronto", status: "pronto" }]))}

          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Entregas</h2>
          {(resumo.entregas.filter((b) => b.status === "pronto").length ?? 0) === 0 && (
            <p style={{ color: "#57534C" }}>Nenhuma entrega neste dia.</p>
          )}
          {resumo.entregas.filter((b) => b.status === "pronto").map((b) => PedidoCard(b, [{ label: "Entregar", status: "entregue" }]))}

          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>WhatsApp</h2>
          {fila.filter((f) => f.status === "pendente").length === 0 && <p style={{ color: "#57534C" }}>Fila vazia.</p>}
          {fila.filter((f) => f.status === "pendente").map((f) => (
            <div key={f.id} class="card" style={{ marginBottom: 12 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{f.cliente_name} · {f.tipo}</p>
              <p style={{ margin: "6px 0", fontSize: 14, color: "#4A4640", whiteSpace: "pre-wrap" }}>{f.mensagem}</p>
              <div style={{ display: "flex", gap: 8 }}>
                {f.whatsapp_link && (
                  <a class="btn-primary" style={{ textDecoration: "none", height: 40 }} href={f.whatsapp_link} target="_blank" rel="noreferrer">
                    Abrir WhatsApp
                  </a>
                )}
                <button class="btn-secondary" style={{ height: 40 }} onClick={() => marcarEnviado(f.id)}>Marcar enviado</button>
              </div>
            </div>
          ))}

          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Hora de voltar</h2>
          {retorno.length === 0 && <p style={{ color: "#57534C" }}>Ninguém na lista agora.</p>}
          {retorno.map((r) => (
            <div key={r.cliente_id} class="card" style={{ marginBottom: 12 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{r.cliente_name}</p>
              <p style={{ margin: "4px 0", fontSize: 13, color: "#57534C" }}>{r.dias_sem_visita} dias sem pedido</p>
              {r.whatsapp_link && (
                <a class="btn-secondary" style={{ textDecoration: "none", height: 40, marginTop: 8 }} href={r.whatsapp_link} target="_blank" rel="noreferrer">
                  Avisar no WhatsApp
                </a>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function PedidosTab() {
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [janelas, setJanelas] = useState<JanelaColeta[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [criando, setCriando] = useState(false);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [forma, setForma] = useState<Record<number, string>>({});
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState("");
  const [dataColeta, setDataColeta] = useState(nextWorkdayISO());
  const [janelaColeta, setJanelaColeta] = useState("");
  const [qtd, setQtd] = useState<Record<number, number>>({});

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const [p, s, cfg] = await Promise.all([
        api<{ pedidos: Pedido[] }>("GET", "/api/owner/pedidos"),
        api<{ servicos: Servico[] }>("GET", "/api/owner/servicos"),
        api<{ janelas_coleta: JanelaColeta[] }>("GET", "/api/settings"),
      ]);
      setPedidos(p.pedidos);
      setServicos(s.servicos.filter((x) => (x as Servico & { ativo?: number }).ativo !== 0));
      setJanelas(cfg.janelas_coleta || []);
      if ((cfg.janelas_coleta || [])[0] && !janelaColeta) setJanelaColeta(cfg.janelas_coleta[0].id);
    } catch (e) {
      setPedidos([]);
      setErro((e as Error).message || "Não foi possível carregar os pedidos.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criarPedido() {
    setErro("");
    setOk("");
    const itens = servicos
      .filter((s) => (qtd[s.id] ?? 0) > 0)
      .map((s) => ({ servico_id: s.id, quantidade: qtd[s.id] }));
    if (itens.length === 0) { setErro("Escolha ao menos um serviço."); return; }
    setCriando(true);
    try {
      const r = await api<{ identifier: string; total: number }>("POST", "/api/owner/pedidos", {
        nome, telefone, endereco, bairro,
        data_coleta: dataColeta, janela_coleta: janelaColeta, itens,
      });
      setOk(`Pedido ${r.identifier} criado. Total ${formatBRL(r.total)}.`);
      setMostrarForm(false);
      setNome(""); setTelefone(""); setEndereco(""); setBairro(""); setQtd({});
      await carregar();
    } catch (e) {
      setErro((e as Error).message || "Não foi possível criar o pedido.");
    } finally {
      setCriando(false);
    }
  }

  async function mudarStatus(id: number, status: string) {
    setErro("");
    setOk("");
    try {
      const body: Record<string, unknown> = { status };
      if (status === "entregue") {
        const f = forma[id];
        if (!f) { setErro("Escolha a forma de pagamento para entregar."); return; }
        body.forma_pagamento = f;
      }
      await api("PATCH", `/api/owner/pedidos/${id}/status`, body);
      setOk(status === "cancelado" ? "Pedido cancelado." : "Status atualizado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function acoesDoPedido(b: Pedido): Array<{ label: string; status: string }> {
    if (b.status === "recebido") return [
      { label: "Lavando", status: "lavando" },
      { label: "Cancelar", status: "cancelado" },
    ];
    if (b.status === "lavando") return [
      { label: "Pronto", status: "pronto" },
      { label: "Cancelar", status: "cancelado" },
    ];
    if (b.status === "pronto") return [
      { label: "Entregar", status: "entregue" },
      { label: "Cancelar", status: "cancelado" },
    ];
    return [];
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h1 style={{ fontSize: 24, margin: "8px 0 16px" }}>Pedidos</h1>
        <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setMostrarForm(!mostrarForm)}>
          {mostrarForm ? "Fechar" : "Novo pedido"}
        </button>
      </div>
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}
      {erro && !carregando && pedidos.length === 0 && !mostrarForm && (
        <ErroComRetry mensagem={erro} onRetry={carregar} />
      )}
      {erro && (pedidos.length > 0 || mostrarForm) && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
      )}

      {mostrarForm && (
        <div class="card" style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 19, margin: "0 0 12px" }}>Coleta e entrega</h2>
          <label class="label">Nome</label>
          <input class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} placeholder="Nome do cliente" />
          <label class="label" style={{ marginTop: 12 }}>Telefone com DDD</label>
          <input
            class="field"
            value={telefone}
            onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))}
            placeholder="(81) 99999-0000"
          />
          <label class="label" style={{ marginTop: 12 }}>Endereço</label>
          <input class="field" value={endereco} onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} placeholder="Rua, número" />
          <label class="label" style={{ marginTop: 12 }}>Bairro</label>
          <input class="field" value={bairro} onInput={(e) => setBairro((e.target as HTMLInputElement).value)} />
          <label class="label" style={{ marginTop: 12 }}>Data da coleta</label>
          <DateInput
            value={formatDateInput(dataColeta)}
            onChange={(v) => {
              const iso = parseDateInput(v);
              if (iso) setDataColeta(iso);
            }}
          />
          <label class="label" style={{ marginTop: 12 }}>Janela</label>
          <select class="field" value={janelaColeta} onChange={(e) => setJanelaColeta((e.target as HTMLSelectElement).value)}>
            {janelas.map((j) => (
              <option key={j.id} value={j.id}>{j.label} ({j.inicio} às {j.fim})</option>
            ))}
          </select>
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Serviços</h3>
          {servicos.map((s) => (
            <div key={s.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8 }}>
              <span style={{ fontSize: 14 }}>{s.name} · {formatBRL(s.price)}</span>
              <input
                class="field"
                style={{ width: 72, height: 40 }}
                type="number"
                min={0}
                step={s.cobranca === "kg" ? 0.5 : 1}
                value={qtd[s.id] ?? 0}
                onInput={(e) => setQtd({ ...qtd, [s.id]: Number((e.target as HTMLInputElement).value) })}
              />
            </div>
          ))}
          <button class="btn-primary" style={{ marginTop: 12 }} disabled={criando} onClick={criarPedido}>
            {criando ? "Criando..." : "Criar pedido"}
          </button>
        </div>
      )}

      {carregando && <p style={{ color: "#57534C" }}>Carregando pedidos...</p>}
      {!carregando && pedidos.length === 0 && !erro && (
        <p style={{ color: "#57534C" }}>Nenhum pedido ainda. Crie o primeiro acima.</p>
      )}
      {pedidos.map((b) => {
        const pill = statusPill(b.status);
        const acoes = acoesDoPedido(b);
        return (
          <div key={b.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.identifier}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              {b.cliente_name} · coleta {formatISODateBR(b.data_coleta)}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0" }}>{formatBRL(b.total)}</p>
            {b.status === "pronto" && (
              <select class="field" style={{ marginTop: 8, height: 44 }} value={forma[b.id] ?? ""} onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}>
                <option value="">Forma de pagamento</option>
                <option value="pix">Pix</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="cartao">Cartão</option>
                <option value="plano">Plano</option>
              </select>
            )}
            {acoes.length > 0 && (
              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                {acoes.map((a) => (
                  <button key={a.status} class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => mudarStatus(b.id, a.status)}>
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ClientesTab() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [selecionado, setSelecionado] = useState<number | null>(null);
  const [planosCliente, setPlanosCliente] = useState<Array<{ id: number; plano_nome: string; saldo_kg: number }>>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const [c, p, s] = await Promise.all([
        api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes"),
        api<{ planos: Plano[] }>("GET", "/api/owner/planos"),
        api<{ servicos: Servico[] }>("GET", "/api/owner/servicos"),
      ]);
      setClientes(c.clientes);
      setPlanos(p.planos);
      setServicos(s.servicos);
    } catch (e) {
      setClientes([]);
      setErro((e as Error).message || "Não foi possível carregar os clientes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function abrir(id: number) {
    setSelecionado(id);
    try {
      const r = await api<{ planos: typeof planosCliente }>("GET", `/api/owner/clientes/${id}/planos`);
      setPlanosCliente(r.planos);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function venderPlano(clienteId: number, planoId: number) {
    try {
      await api("POST", `/api/owner/clientes/${clienteId}/plano`, { plano_id: planoId, forma_pagamento: "pix" });
      await abrir(clienteId);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 16px" }}>Clientes</h1>
      {carregando && <p style={{ color: "#57534C" }}>Carregando clientes...</p>}
      {!carregando && erro && clientes.length === 0 && <ErroComRetry mensagem={erro} onRetry={carregar} />}
      {erro && clientes.length > 0 && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
      )}
      {!carregando && !erro && (
        <p style={{ color: "#57534C", fontSize: 14, marginBottom: 12 }}>{servicos.length} serviços · {planos.length} planos</p>
      )}
      {clientes.map((c) => (
        <div key={c.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{c.name}</p>
          <p style={{ margin: "4px 0 0", fontSize: 14, color: "#4A4640" }}>{c.phone}</p>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "#57534C" }}>{c.bairro || c.endereco || "Sem endereço"}</p>
          <button class="btn-secondary" style={{ height: 40, marginTop: 8 }} onClick={() => abrir(c.id)}>Ver planos</button>
          {selecionado === c.id && (
            <div style={{ marginTop: 12 }}>
              {planosCliente.map((p) => (
                <p key={p.id} style={{ margin: "4px 0", fontSize: 14 }}>
                  {p.plano_nome}: <span class="font-mono">{p.saldo_kg} kg</span>
                </p>
              ))}
              {planos.map((p) => (
                <button key={p.id} class="btn-secondary" style={{ height: 40, marginTop: 6 }} onClick={() => venderPlano(c.id, p.id)}>
                  Vender {p.nome}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function CaixaTab() {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<null | {
    total: number; por_forma: Record<string, number>; pedidos: number; planos: number;
  }>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<NonNullable<typeof caixa>>("GET", `/api/owner/caixa?data=${d}`);
      setCaixa(r);
    } catch (e) {
      setCaixa(null);
      setErro((e as Error).message || "Não foi possível carregar o caixa.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 16px" }}>Caixa do dia</h1>
      <DateInput
        value={formatDateInput(data)}
        onChange={(v) => {
          const iso = parseDateInput(v);
          if (iso) setData(iso);
        }}
      />
      {carregando && <p style={{ color: "#57534C", marginTop: 16 }}>Carregando caixa...</p>}
      {!carregando && erro && <ErroComRetry mensagem={erro} onRetry={() => carregar(data)} />}
      {!carregando && caixa && (
        <div style={{ marginTop: 16 }}>
          <p class="font-mono" style={{ fontSize: 32, fontWeight: 700, margin: "0 0 8px" }}>{formatBRL(caixa.total)}</p>
          <p style={{ color: "#57534C", fontSize: 14 }}>{caixa.pedidos} entregas · {caixa.planos} planos</p>
          {Object.entries(caixa.por_forma).map(([formaPagamento, valor]) => (
            <div key={formaPagamento} style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", borderBottom: "1px solid #D4CEC2" }}>
              <span>{formaPagamento}</span>
              <span class="font-mono" style={{ fontWeight: 500 }}>{formatBRL(valor)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
