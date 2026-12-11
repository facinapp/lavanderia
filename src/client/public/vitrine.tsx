/** Página pública /p/<slug> — serviços e preços da lavanderia. */
import { useEffect, useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { MarcaFacin, CabecalhoFacin } from "./marca-facin";

interface Servico {
  id: number;
  name: string;
  description: string;
  price: number;
  cobranca: string;
}

function slugFromPath(): string {
  const parts = window.location.pathname.split("/").filter(Boolean);
  return parts[1] || "default";
}

export function Vitrine() {
  const slug = slugFromPath();
  const [nome, setNome] = useState("");
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [marca, setMarca] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const [lojaRes, svcRes] = await Promise.all([
        fetch(`/api/public/loja?tenant=${slug}`),
        fetch(`/api/public/servicos?tenant=${slug}`),
      ]);
      const loja = await lojaRes.json();
      const svc = await svcRes.json();
      if (!lojaRes.ok) throw new Error(loja.error || "Não foi possível carregar esta lavanderia.");
      if (!svcRes.ok) throw new Error(svc.error || "Não foi possível carregar os serviços.");
      if (loja.tenant && loja.tenant !== slug) {
        throw new Error("Esta lavanderia não foi encontrada.");
      }
      setNome(loja.nome || slug);
      setMarca(loja.marca_facin !== false);
      setServicos(svc.servicos || []);
    } catch (e) {
      setErro((e as Error).message);
      setNome("");
      setServicos([]);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [slug]);

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", minHeight: "100dvh", padding: "20px 20px 40px" }}>
      <CabecalhoFacin visivel={marca} margin="12px 0 0" />
      <h1 style={{ fontSize: 24, fontWeight: 600, margin: "20px 0 8px" }}>{nome || slug}</h1>
      <p style={{ margin: "0 0 24px", color: "#4A4640" }}>Serviços e preços desta lavanderia.</p>
      {carregando && <p style={{ color: "#57534C" }}>Carregando...</p>}
      {!carregando && erro && (
        <div>
          <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>
          <button class="btn-primary" style={{ marginTop: 12 }} onClick={carregar}>Tentar de novo</button>
        </div>
      )}
      {!carregando && !erro && servicos.length === 0 && (
        <p style={{ color: "#57534C" }}>Nenhum serviço cadastrado nesta lavanderia.</p>
      )}
      {servicos.map((s) => (
        <div key={s.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600 }}>{s.name}</p>
              <p style={{ margin: "4px 0 0", fontSize: 13, color: "#57534C" }}>
                {s.cobranca === "kg" ? "por kg" : "por peça"}
              </p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 600 }}>{formatBRL(s.price)}</p>
          </div>
        </div>
      ))}
      {!erro && (
        <a
          href={`/agendar?tenant=${slug}`}
          class="btn-primary"
          style={{ textDecoration: "none", marginTop: 16 }}
        >
          Pedir coleta
        </a>
      )}
      <MarcaFacin visivel={marca} />
    </div>
  );
}
