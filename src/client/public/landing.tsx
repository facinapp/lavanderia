/** Landing pública do piloto lavanderia — nome e serviços reais do tenant. */
import { useEffect, useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";

interface Servico {
  id: number;
  name: string;
  price: number;
  cobranca: string;
}

function tenantFromUrl(): string {
  const q = new URLSearchParams(window.location.search).get("tenant");
  return q && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(q) ? q : "";
}

export function Landing() {
  const tenantQ = tenantFromUrl();
  const tenantParam = tenantQ ? `?tenant=${tenantQ}` : "";
  const [nome, setNome] = useState("");
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const [loja, svc] = await Promise.all([
        fetch(`/api/public/loja${tenantParam}`).then(async (r) => {
          const body = await r.json();
          if (!r.ok) throw new Error(body.error || "Não foi possível carregar a lavanderia.");
          return body;
        }),
        fetch(`/api/public/servicos${tenantParam}`).then(async (r) => {
          const body = await r.json();
          if (!r.ok) throw new Error(body.error || "Não foi possível carregar os serviços.");
          return body;
        }),
      ]);
      setNome(loja.nome || "Lavanderia");
      setServicos(svc.servicos || []);
    } catch (e) {
      setErro((e as Error).message);
      setNome("");
      setServicos([]);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  const agendarHref = tenantQ ? `/agendar?tenant=${tenantQ}` : "/agendar";

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", minHeight: "100dvh", padding: "20px 20px 40px" }}>
      <header style={{ padding: "24px 0 8px" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 32, color: "#12663D", letterSpacing: "-0.02em" }}>facin.app</p>
      </header>
      <section style={{ marginTop: 32 }}>
        <h1 style={{ fontSize: 28, fontWeight: 700, margin: "0 0 12px", lineHeight: 1.25, color: "#181715" }}>
          {nome || "Lavanderia"}
        </h1>
        <p style={{ margin: "0 0 28px", fontSize: 16, color: "#4A4640", lineHeight: 1.5 }}>
          Pedidos, coleta e entrega no celular. Simples e direto.
        </p>
        {carregando && <p style={{ color: "#57534C" }}>Carregando serviços...</p>}
        {!carregando && erro && (
          <div style={{ marginBottom: 20 }}>
            <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
              {erro}
            </p>
            <button class="btn-primary" style={{ marginTop: 12 }} onClick={carregar}>
              Tentar de novo
            </button>
          </div>
        )}
        {!carregando && !erro && servicos.length > 0 && (
          <div style={{ marginBottom: 28 }}>
            {servicos.slice(0, 6).map((s) => (
              <div key={s.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "10px 0", borderBottom: "1px solid #D4CEC2" }}>
                <span style={{ fontWeight: 500 }}>{s.name}</span>
                <span class="font-mono">{formatBRL(s.price)} {s.cobranca === "kg" ? "/ kg" : "/ peça"}</span>
              </div>
            ))}
          </div>
        )}
        <a href={agendarHref} class="btn-primary" style={{ textDecoration: "none", marginBottom: 12 }}>
          Pedir coleta
        </a>
        <a href="/painel" class="btn-secondary" style={{ textDecoration: "none" }}>
          Entrar no painel
        </a>
      </section>
      <footer style={{ marginTop: 48, color: "#57534C", fontSize: 13 }}>
        <a href="/privacidade" style={{ color: "#57534C" }}>Privacidade</a>
      </footer>
    </div>
  );
}
