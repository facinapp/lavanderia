/** Configurações da lavanderia — horários, janelas, lembretes e sinal. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface JanelaColeta {
  id: string;
  label: string;
  inicio: string;
  fim: string;
}

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  lembrete_janelas: number[];
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  janelas_coleta: JanelaColeta[];
  dias_semana: string[];
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const data = await api<Settings>("GET", "/api/settings");
      setSettings(data);
    } catch (e) {
      setSettings(null);
      setErro((e as Error).message || "Não foi possível carregar as configurações.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    carregar();
  }, []);

  async function salvar() {
    if (!settings) return;
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", "/api/settings", settings);
      setOk("Configurações salvas.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando) {
    return <p style={{ color: "#57534C" }}>Carregando ajustes...</p>;
  }

  if (!settings) {
    return (
      <div>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro || "Não foi possível carregar as configurações."}
        </p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={carregar}>
          Tentar de novo
        </button>
      </div>
    );
  }

  return (
    <div>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

      <h3 style={{ fontSize: 19, margin: "8px 0 12px" }}>A lavanderia</h3>
      <label class="label" htmlFor="cfg-nome">Nome</label>
      <input id="cfg-nome" class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-wa">WhatsApp</label>
        <input id="cfg-wa" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={settings.whatsapp} onInput={(e) => setSettings({ ...settings, whatsapp: (e.target as HTMLInputElement).value })} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-end">Endereço</label>
        <input id="cfg-end" class="field" placeholder="Rua, número, bairro" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
      </div>

      <h3 style={{ fontSize: 19, margin: "24px 0 12px" }}>Expediente</h3>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "08:00", fim: "18:00" };
        return (
          <div key={i} class="card" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={h.aberto}
                onChange={(e) => setSettings({
                  ...settings,
                  horarios: { ...settings.horarios, [String(i)]: { ...h, aberto: (e.target as HTMLInputElement).checked } },
                })}
                style={{ width: 20, height: 20, accentColor: "#12663D" }}
              />
              <span style={{ fontWeight: 600 }}>{dia}</span>
            </label>
            {h.aberto && (
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  class="field"
                  style={{ width: 84, height: 44, padding: "0 8px", textAlign: "center" }}
                  value={h.inicio}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                  })}
                />
                <span style={{ color: "#57534C" }}>às</span>
                <input
                  class="field"
                  style={{ width: 84, height: 44, padding: "0 8px", textAlign: "center" }}
                  value={h.fim}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                  })}
                />
              </span>
            )}
          </div>
        );
      })}

      <div style={{ marginTop: 16 }}>
        <label class="label" htmlFor="cfg-ant">Antecedência mínima da coleta (min)</label>
        <input
          id="cfg-ant" class="field" inputMode="numeric" type="number" min={0}
          value={settings.antecedencia_minima_min}
          onInput={(e) => setSettings({ ...settings, antecedencia_minima_min: Number((e.target as HTMLInputElement).value) })}
        />
      </div>

      <h3 style={{ fontSize: 19, margin: "24px 0 12px" }}>Janelas de coleta</h3>
      {(settings.janelas_coleta || []).map((j, idx) => (
        <div key={j.id} class="card" style={{ marginBottom: 8 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{j.label}</p>
          <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 14 }}>{j.inicio} às {j.fim}</p>
          <button
            class="btn-secondary"
            style={{ height: 40, marginTop: 8 }}
            onClick={() => setSettings({
              ...settings,
              janelas_coleta: settings.janelas_coleta.filter((_, i) => i !== idx),
            })}
          >
            Remover
          </button>
        </div>
      ))}

      <h3 style={{ fontSize: 19, margin: "24px 0 12px" }}>Lembretes e retorno</h3>
      <label class="label" htmlFor="cfg-jan">Lembretes antes da coleta (minutos, separados por vírgula)</label>
      <input
        id="cfg-jan" class="field" placeholder="1440, 120"
        value={settings.lembrete_janelas.join(", ")}
        onInput={(e) => {
          const nums = (e.target as HTMLInputElement).value.split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
          setSettings({ ...settings, lembrete_janelas: nums });
        }}
      />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-ret">Dias sem pedido para &quot;Hora de voltar&quot;</label>
        <input
          id="cfg-ret" class="field" inputMode="numeric" type="number" min={1}
          value={settings.retorno_dias}
          onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })}
        />
      </div>

      <h3 style={{ fontSize: 19, margin: "24px 0 12px" }}>Sinal via Pix</h3>
      <label class="label" htmlFor="cfg-sinal-tipo">Tipo de sinal</label>
      <select
        id="cfg-sinal-tipo" class="field"
        value={settings.sinal_tipo}
        onChange={(e) => setSettings({ ...settings, sinal_tipo: (e.target as HTMLSelectElement).value })}
      >
        <option value="nenhum">Sem sinal</option>
        <option value="fixo">Valor fixo (R$)</option>
        <option value="percentual">Percentual do total (%)</option>
      </select>
      {settings.sinal_tipo !== "nenhum" && (
        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="cfg-sinal-v">Valor do sinal</label>
          <input
            id="cfg-sinal-v" class="field" inputMode="decimal" type="number" min={0} step="0.01"
            value={settings.sinal_valor}
            onInput={(e) => setSettings({ ...settings, sinal_valor: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      )}

      <button class="btn-primary" style={{ marginTop: 24 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar configurações"}
      </button>
    </div>
  );
}
