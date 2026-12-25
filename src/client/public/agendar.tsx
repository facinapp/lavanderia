/** Pedido público de coleta em 3 passos: serviço, endereço/janela, dados. */
import { useEffect, useState } from "preact/hooks";
import { DateInput, parseDateInput, formatDateInput } from "../components/date-input";
import type { JanelaColeta, Servico } from "../api";
import { formatBRL, formatISODateBR, formatPhoneBR, isValidPhoneBR } from "../../shared/format";
import { MarcaFacin, CabecalhoFacin } from "./marca-facin";

function tenantFromUrl(): string {
  const q = new URLSearchParams(window.location.search).get("tenant");
  if (q) return q;
  const parts = window.location.pathname.split("/").filter(Boolean);
  if (parts[0] === "p" && parts[1]) return parts[1];
  return "";
}

function nextWorkdayISO(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface PedidoResumo {
  identifier: string;
  status: string;
  data_coleta: string;
  janela_coleta: string;
}

export function Agendar() {
  const tenantQ = tenantFromUrl();
  const tenantParam = tenantQ ? `?tenant=${tenantQ}` : "";
  const [passo, setPasso] = useState(1);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [janelas, setJanelas] = useState<JanelaColeta[]>([]);
  const [lojaNome, setLojaNome] = useState("Lavanderia");
  const [tenantConfirmado, setTenantConfirmado] = useState(tenantQ || "default");
  const [qtd, setQtd] = useState<Record<number, number>>({});
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState("");
  const [dataColeta, setDataColeta] = useState(nextWorkdayISO());
  const [janelaColeta, setJanelaColeta] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [marca, setMarca] = useState(false);
  const [resultado, setResultado] = useState<null | {
    identifier: string; total: number; sinal_valor: number; data_coleta: string; janela_coleta: string;
  }>(null);
  const [codigo, setCodigo] = useState("");
  const [meusPedidos, setMeusPedidos] = useState<PedidoResumo[] | null>(null);
  const [consultando, setConsultando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const [lojaRes, svcRes] = await Promise.all([
        fetch(`/api/public/loja${tenantParam}`),
        fetch(`/api/public/servicos${tenantParam}`),
      ]);
      const loja = await lojaRes.json();
      const svc = await svcRes.json();
      if (!lojaRes.ok) throw new Error(loja.error || "Não foi possível carregar a lavanderia.");
      if (!svcRes.ok) throw new Error(svc.error || "Não foi possível carregar os serviços.");
      if (tenantQ && loja.tenant && loja.tenant !== tenantQ) {
        throw new Error("Esta lavanderia não foi encontrada.");
      }
      setLojaNome(loja.nome || "Lavanderia");
      setMarca(loja.marca_facin !== false);
      setTenantConfirmado(loja.tenant || tenantQ || "default");
      setJanelas(loja.janelas_coleta || []);
      if ((loja.janelas_coleta || [])[0]) setJanelaColeta(loja.janelas_coleta[0].id);
      setServicos(svc.servicos || []);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar os serviços.");
      setServicos([]);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  const itensSelecionados = servicos
    .filter((s) => (qtd[s.id] ?? 0) > 0)
    .map((s) => ({ servico: s, quantidade: qtd[s.id] }));

  const subtotal = itensSelecionados.reduce(
    (acc, i) => acc + i.quantidade * i.servico.price, 0,
  );

  async function enviar() {
    setErro("");
    setEnviando(true);
    try {
      const res = await fetch(`/api/public/pedidos${tenantParam}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          nome, telefone, email,
          endereco, bairro,
          data_coleta: dataColeta,
          janela_coleta: janelaColeta,
          itens: itensSelecionados.map((i) => ({
            servico_id: i.servico.id,
            quantidade: i.quantidade,
          })),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Erro ao criar pedido.");
      setCodigo(body.codigo || "");
      setResultado({
        identifier: body.identifier,
        total: body.total,
        sinal_valor: body.sinal_valor,
        data_coleta: body.booking?.data_coleta || dataColeta,
        janela_coleta: body.booking?.janela_coleta || janelaColeta,
      });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  async function consultarPedidos() {
    setErro("");
    setConsultando(true);
    try {
      if (!isValidPhoneBR(telefone)) throw new Error("Informe o telefone com DDD.");
      if (!codigo.trim()) throw new Error("Informe o código do pedido.");
      const res = await fetch(`/api/public/meus-pedidos?telefone=${encodeURIComponent(telefone)}&codigo=${encodeURIComponent(codigo.trim())}${tenantQ ? `&tenant=${tenantQ}` : ""}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Não foi possível consultar os pedidos.");
      setMeusPedidos(body.pedidos || []);
    } catch (e) {
      setErro((e as Error).message);
      setMeusPedidos(null);
    } finally {
      setConsultando(false);
    }
  }

  async function cancelarPedido(identifier: string) {
    setErro("");
    try {
      const res = await fetch(`/api/public/pedidos/${identifier}/cancelar${tenantParam}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ telefone, codigo: codigo.trim() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Não foi possível cancelar.");
      await consultarPedidos();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (resultado) {
    const janelaLabel = janelas.find((j) => j.id === resultado.janela_coleta);
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20, minHeight: "100dvh" }}>
        <CabecalhoFacin visivel={marca} />
        <h1 style={{ fontSize: 24, margin: "16px 0 8px" }}>Pedido recebido</h1>
        <p style={{ color: "#4A4640", lineHeight: 1.5 }}>
          Pedido <strong>{resultado.identifier}</strong> na {lojaNome}.
        </p>
        <p style={{ color: "#4A4640", lineHeight: 1.5 }}>
          Coleta em {formatISODateBR(resultado.data_coleta)}
          {janelaLabel ? ` · ${janelaLabel.label} (${janelaLabel.inicio} às ${janelaLabel.fim})` : ""}.
        </p>
        <p class="font-mono" style={{ fontWeight: 700, margin: "12px 0" }}>
          Total {formatBRL(resultado.total)}
          {resultado.sinal_valor > 0 ? ` · sinal ${formatBRL(resultado.sinal_valor)}` : ""}.
        </p>
        {codigo && (
          <p style={{ color: "#4A4640", lineHeight: 1.5 }}>
            Código do pedido: <strong class="font-mono">{codigo}</strong>. Guarde: com ele e o telefone você vê ou cancela o pedido.
          </p>
        )}
        <p style={{ color: "#57534C", fontSize: 14 }}>
          A lavanderia confirma a coleta no celular. Use o código e o telefone do pedido para ver ou cancelar.
        </p>
        <div style={{ marginTop: 20 }}>
          <label class="label">Código do pedido</label>
          <input
            class="field"
            value={codigo}
            onInput={(e) => setCodigo((e.target as HTMLInputElement).value.toUpperCase())}
            placeholder="Ex.: K7Q2XMRA"
          />
          <label class="label" style={{ marginTop: 12 }}>Telefone com DDD</label>
          <input
            class="field"
            value={telefone}
            onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))}
            placeholder="(81) 99999-0000"
          />
          <button class="btn-primary" style={{ marginTop: 12 }} disabled={consultando} onClick={consultarPedidos}>
            {consultando ? "Consultando..." : "Ver meu pedido"}
          </button>
        </div>
        {erro && (
          <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12, marginTop: 12 }}>
            {erro}
          </p>
        )}
        {meusPedidos && (
          <div style={{ marginTop: 16 }}>
            {meusPedidos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum pedido com este código e telefone.</p>}
            {meusPedidos.map((p) => (
              <div key={p.identifier} class="card" style={{ marginBottom: 10 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{p.identifier} · {p.status}</p>
                <p style={{ margin: "4px 0 0", fontSize: 14, color: "#4A4640" }}>
                  Coleta {formatISODateBR(p.data_coleta)} · {p.janela_coleta}
                </p>
                {p.status === "recebido" && (
                  <button class="btn-secondary" style={{ height: 40, marginTop: 8 }} onClick={() => cancelarPedido(p.identifier)}>
                    Cancelar pedido
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <a href={tenantQ ? `/p/${tenantQ}` : "/"} class="btn-secondary" style={{ textDecoration: "none", marginTop: 24 }}>
          Voltar
        </a>
        <MarcaFacin visivel={marca} />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 40px", minHeight: "100dvh" }}>
      <CabecalhoFacin visivel={marca} />
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Pedir coleta</h1>
      <p style={{ color: "#57534C", margin: "0 0 20px", fontSize: 14 }}>
        Passo {passo} de 3 · {lojaNome}
      </p>
      {carregando && <p style={{ color: "#57534C" }}>Carregando serviços...</p>}
      {!carregando && erro && passo === 1 && servicos.length === 0 && (
        <div>
          <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
            {erro}
          </p>
          <button class="btn-primary" style={{ marginTop: 12 }} onClick={carregar}>Tentar de novo</button>
        </div>
      )}
      {erro && !(passo === 1 && servicos.length === 0) && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
      )}

      {!carregando && servicos.length > 0 && passo === 1 && (
        <div>
          <h2 style={{ fontSize: 19, margin: "0 0 12px" }}>Serviços</h2>
          <p style={{ color: "#57534C", fontSize: 13, margin: "0 0 12px" }}>
            Itens de {lojaNome}.
          </p>
          {servicos.map((s) => (
            <div key={s.id} class="card" style={{ marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div>
                <p style={{ margin: 0, fontWeight: 600 }}>{s.name}</p>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#57534C" }}>
                  {formatBRL(s.price)} {s.cobranca === "kg" ? "/ kg" : "/ peça"}
                </p>
              </div>
              <input
                class="field"
                style={{ width: 72, height: 44 }}
                type="number"
                min={0}
                step={s.cobranca === "kg" ? 0.5 : 1}
                value={qtd[s.id] ?? 0}
                onInput={(e) => setQtd({ ...qtd, [s.id]: Number((e.target as HTMLInputElement).value) })}
              />
            </div>
          ))}
          <p class="font-mono" style={{ fontWeight: 700, margin: "16px 0" }}>Subtotal {formatBRL(subtotal)}</p>
          <button
            class="btn-primary"
            disabled={itensSelecionados.length === 0}
            onClick={() => { setErro(""); setPasso(2); }}
          >
            Continuar
          </button>
        </div>
      )}

      {passo === 2 && (
        <div>
          <h2 style={{ fontSize: 19, margin: "0 0 12px" }}>Endereço e coleta</h2>
          <label class="label">Endereço</label>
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
          <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
            <button class="btn-secondary" onClick={() => setPasso(1)}>Voltar</button>
            <button
              class="btn-primary"
              onClick={() => {
                if (endereco.trim().length < 5) { setErro("Informe o endereço completo."); return; }
                if (bairro.trim().length < 2) { setErro("Informe o bairro."); return; }
                if (!janelaColeta) { setErro("Escolha a janela de coleta."); return; }
                setErro("");
                setPasso(3);
              }}
            >
              Continuar
            </button>
          </div>
        </div>
      )}

      {passo === 3 && (
        <div>
          <h2 style={{ fontSize: 19, margin: "0 0 12px" }}>Seus dados</h2>
          <label class="label">Nome</label>
          <input class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          <label class="label" style={{ marginTop: 12 }}>Telefone com DDD</label>
          <input
            class="field"
            value={telefone}
            onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))}
            placeholder="(81) 99999-0000"
          />
          <label class="label" style={{ marginTop: 12 }}>E-mail (opcional)</label>
          <input class="field" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <p style={{ margin: "12px 0 0", fontSize: 14, color: "#4A4640" }}>
            Resumo: {itensSelecionados.length} item(ns) · coleta {formatISODateBR(dataColeta)} · {formatBRL(subtotal)}
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
            <button class="btn-secondary" onClick={() => setPasso(2)}>Voltar</button>
            <button class="btn-primary" disabled={enviando} onClick={enviar}>
              {enviando ? "Enviando..." : "Confirmar pedido"}
            </button>
          </div>
        </div>
      )}
      <MarcaFacin visivel={marca} />
    </div>
  );
}
