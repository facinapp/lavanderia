/** Landing pública — marca, imagem de atmosfera e dados reais da lavanderia. */
import { useEffect, useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { MarcaFacin } from "./marca-facin";

interface Servico {
  id: number;
  name: string;
  price: number;
  cobranca: string;
}

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

function tenantFromUrl(): string {
  const q = new URLSearchParams(window.location.search).get("tenant");
  return q && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(q) ? q : "";
}

function resumoHorarios(horarios: Record<string, DiaHorario> | undefined): string {
  if (!horarios) return "";
  const abertos = Object.entries(horarios)
    .filter(([, h]) => h?.aberto)
    .map(([i, h]) => `${DIAS[Number(i)]} ${h.inicio} às ${h.fim}`);
  return abertos.slice(0, 3).join(" · ");
}

export function Landing() {
  const tenantQ = tenantFromUrl();
  const tenantParam = tenantQ ? `?tenant=${tenantQ}` : "";
  const [nome, setNome] = useState("");
  const [endereco, setEndereco] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [horarioTexto, setHorarioTexto] = useState("");
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [marca, setMarca] = useState(false);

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
      setMarca(loja.marca_facin !== false);
      setEndereco(loja.endereco || "");
      setWhatsapp(loja.whatsapp || "");
      setHorarioTexto(resumoHorarios(loja.horarios));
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
    <div class="landing-page">
      <section class="landing-hero" aria-label="Apresentação">
        <div class="landing-hero-visual" role="img" aria-label="Roupas limpas dobradas e pronta para entrega">
          <div class="landing-hero-overlay" />
        </div>
        <div class="landing-hero-copy">
          {marca && <p class="landing-brand">facin</p>}
          <h1 class="landing-name">{nome || (carregando ? "..." : "Lavanderia")}</h1>
          <p class="landing-tagline">Coleta e entrega no celular. Pedidos por quilo ou por peça.</p>
          {(endereco || horarioTexto) && (
            <div class="landing-meta">
              {endereco && <p>{endereco}</p>}
              {horarioTexto && <p>{horarioTexto}</p>}
              {whatsapp && <p>WhatsApp {whatsapp}</p>}
            </div>
          )}
          <div class="landing-cta">
            <a href={agendarHref} class="btn-primary" style={{ textDecoration: "none" }}>
              Pedir coleta
            </a>
            <a href="/painel" class="btn-secondary" style={{ textDecoration: "none" }}>
              Entrar no painel
            </a>
          </div>
        </div>
      </section>

      <section class="landing-body">
        {carregando && (
          <div aria-hidden="true">
            <div class="skeleton-pulse" style={{ height: 56, borderRadius: 12, marginBottom: 12 }} />
            <div class="skeleton-pulse" style={{ height: 56, borderRadius: 12, marginBottom: 12 }} />
          </div>
        )}
        {!carregando && erro && (
          <div style={{ marginBottom: 20 }}>
            <p class="banner-error">{erro}</p>
            <button class="btn-primary" style={{ marginTop: 12 }} onClick={carregar}>
              Tentar de novo
            </button>
          </div>
        )}
        {!carregando && !erro && (
          <>
            <h2 class="landing-section-title">Serviços</h2>
            {servicos.length === 0 ? (
              <p style={{ color: "var(--color-text-muted)" }}>
                Os serviços aparecem aqui quando a lavanderia os cadastrar.
              </p>
            ) : (
              <div class="landing-servicos">
                {servicos.slice(0, 8).map((s) => (
                  <div key={s.id} class="landing-servico-row">
                    <span style={{ fontWeight: 500 }}>{s.name}</span>
                    <span class="font-mono">
                      {formatBRL(s.price)} {s.cobranca === "kg" ? "/ kg" : "/ peça"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        <MarcaFacin visivel={marca} />
        <footer class="landing-footer">
          <a href="/privacidade">Privacidade</a>
        </footer>
      </section>
    </div>
  );
}
