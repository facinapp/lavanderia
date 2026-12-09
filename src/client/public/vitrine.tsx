/** Página pública /p/<slug> — serviços e preços da lavanderia. */
import { useEffect, useState } from "preact/hooks";

interface Servico {
  id: number;
  name: string;
  description: string;
  price: number;
  cobranca: string;
}

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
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

  useEffect(() => {
    Promise.all([
      fetch(`/api/public/loja?tenant=${slug}`).then((r) => r.json()),
      fetch(`/api/public/servicos?tenant=${slug}`).then((r) => r.json()),
    ])
      .then(([loja, svc]) => {
        setNome(loja.nome || slug);
        setServicos(svc.servicos || []);
      })
      .catch(() => setErro("Não foi possível carregar esta lavanderia."));
  }, [slug]);

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", minHeight: "100dvh", padding: "20px 20px 40px" }}>
      <p style={{ margin: "12px 0 0", fontWeight: 700, fontSize: 24, color: "#12663D" }}>facin.app</p>
      <h1 style={{ fontSize: 24, fontWeight: 600, margin: "20px 0 8px" }}>{nome || "Lavanderia"}</h1>
      <p style={{ margin: "0 0 24px", color: "#4A4640" }}>Serviços e preços desta lavanderia.</p>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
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
      <a
        href={`/agendar?tenant=${slug}`}
        class="btn-primary"
        style={{ textDecoration: "none", marginTop: 16 }}
      >
        Pedir coleta
      </a>
    </div>
  );
}
