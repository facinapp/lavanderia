/** Pedido público de coleta em 3 passos: serviço, endereço/janela, dados. */
import { useEffect, useState } from "preact/hooks";
import { DateInput, parseDateInput, formatDateInput } from "../components/date-input";
import type { JanelaColeta, Servico } from "../api";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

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

export function Agendar() {
  const tenantQ = tenantFromUrl();
  const tenantParam = tenantQ ? `?tenant=${tenantQ}` : "";
  const [passo, setPasso] = useState(1);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [janelas, setJanelas] = useState<JanelaColeta[]>([]);
  const [lojaNome, setLojaNome] = useState("Lavanderia");
  const [qtd, setQtd] = useState<Record<number, number>>({});
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState("");
  const [dataColeta, setDataColeta] = useState(nextWorkdayISO());
  const [janelaColeta, setJanelaColeta] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<null | {
    identifier: string; total: number; sinal_valor: number;
  }>(null);

  useEffect(() => {
    Promise.all([
      fetch(`/api/public/loja${tenantParam}`).then((r) => r.json()),
      fetch(`/api/public/servicos${tenantParam}`).then((r) => r.json()),
    ]).then(([loja, svc]) => {
      setLojaNome(loja.nome || "Lavanderia");
      setJanelas(loja.janelas_coleta || []);
      if ((loja.janelas_coleta || [])[0]) setJanelaColeta(loja.janelas_coleta[0].id);
      setServicos(svc.servicos || []);
    }).catch(() => setErro("Não foi possível carregar os serviços."));
  }, []);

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
      setResultado({ identifier: body.identifier, total: body.total, sinal_valor: body.sinal_valor });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  if (resultado) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20, minHeight: "100dvh" }}>
        <p style={{ fontWeight: 700, fontSize: 24, color: "#12663D", margin: "12px 0" }}>facin.app</p>
        <h1 style={{ fontSize: 24, margin: "16px 0 8px" }}>Pedido recebido</h1>
        <p style={{ color: "#4A4640" }}>
          Pedido <strong>{resultado.identifier}</strong> na {lojaNome}.
          Total {formatBRL(resultado.total)}.
          A lavanderia confirma a coleta no celular.
        </p>
        <a href="/" class="btn-secondary" style={{ textDecoration: "none", marginTop: 24 }}>Voltar</a>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 40px", minHeight: "100dvh" }}>
      <p style={{ fontWeight: 700, fontSize: 24, color: "#12663D", margin: "12px 0" }}>facin.app</p>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Pedir coleta</h1>
      <p style={{ color: "#57534C", margin: "0 0 20px", fontSize: 14 }}>Passo {passo} de 3 · {lojaNome}</p>
      {erro && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
      )}

      {passo === 1 && (
        <div>
          <h2 style={{ fontSize: 19, margin: "0 0 12px" }}>Serviços</h2>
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
              <option key={j.id} value={j.id}>{j.label} ({j.inicio}–{j.fim})</option>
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
          <input class="field" value={telefone} onInput={(e) => setTelefone((e.target as HTMLInputElement).value)} placeholder="(81) 99999-0000" />
          <label class="label" style={{ marginTop: 12 }}>E-mail (opcional)</label>
          <input class="field" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
            <button class="btn-secondary" onClick={() => setPasso(2)}>Voltar</button>
            <button class="btn-primary" disabled={enviando} onClick={enviar}>
              {enviando ? "Enviando..." : "Confirmar pedido"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
