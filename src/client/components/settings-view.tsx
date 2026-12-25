/** Ajustes da lavanderia — horários, janelas, lembretes, sinal e Pix. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken, getTenant } from "../api";
import { ScreenTitle, Card, SkeletonList, ErrorRetry, BannerOk, BannerErro, TouchButton } from "./ui";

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
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
  dias_semana: string[];
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [novaJanela, setNovaJanela] = useState({ label: "", inicio: "08:00", fim: "12:00" });
  const [pinForm, setPinForm] = useState({ pin: "", confirmacao: "" });
  const [pinMsg, setPinMsg] = useState({ ok: "", erro: "" });
  const [salvandoPin, setSalvandoPin] = useState(false);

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

  // PIN do painel: criar ou trocar pede a senha da conta ou o PIN atual
  // (o token sozinho não basta). Depois da troca, as outras sessões saem.
  async function salvarPin() {
    setPinMsg({ ok: "", erro: "" });
    if (!/^\d{6,8}$/.test(pinForm.pin)) {
      setPinMsg({ ok: "", erro: "O PIN novo precisa de 6 a 8 dígitos." });
      return;
    }
    setSalvandoPin(true);
    try {
      const conf = pinForm.confirmacao;
      const d = await api<{ token: string; tenant: string }>("PUT", "/api/owner/pin", {
        pin: pinForm.pin,
        senha: conf,
        pin_atual: /^\d{4,8}$/.test(conf) ? conf : undefined,
      });
      setToken(d.token, d.tenant || getTenant() || undefined);
      setPinForm({ pin: "", confirmacao: "" });
      setPinMsg({ ok: "PIN salvo. As outras sessões do painel precisam entrar de novo.", erro: "" });
    } catch (e) {
      setPinMsg({ ok: "", erro: (e as Error).message });
    } finally {
      setSalvandoPin(false);
    }
  }

  function adicionarJanela() {
    if (!settings) return;
    const label = novaJanela.label.trim();
    if (!label) {
      setErro("Informe o nome da janela de coleta.");
      return;
    }
    const id = `j${Date.now()}`;
    setSettings({
      ...settings,
      janelas_coleta: [...(settings.janelas_coleta || []), { id, label, inicio: novaJanela.inicio, fim: novaJanela.fim }],
    });
    setNovaJanela({ label: "", inicio: "08:00", fim: "12:00" });
    setErro("");
  }

  if (carregando) {
    return (
      <div>
        <ScreenTitle title="Ajustes" subtitle="Nome, expediente e coleta" />
        <SkeletonList rows={4} />
      </div>
    );
  }

  if (!settings) {
    return (
      <div>
        <ScreenTitle title="Ajustes" />
        <ErrorRetry mensagem={erro || "Não foi possível carregar as configurações."} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <ScreenTitle title="Ajustes" subtitle="Nome, expediente e coleta" />
      {erro && <BannerErro>{erro}</BannerErro>}
      {ok && <BannerOk>{ok}</BannerOk>}

      <h2 style={{ fontSize: 17, margin: "8px 0 12px" }}>A lavanderia</h2>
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

      <h2 style={{ fontSize: 17, margin: "24px 0 12px" }}>Expediente</h2>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "08:00", fim: "18:00" };
        return (
          <Card key={i} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, cursor: "pointer", minHeight: 48 }}>
              <input
                type="checkbox"
                checked={h.aberto}
                onChange={(e) => setSettings({
                  ...settings,
                  horarios: { ...settings.horarios, [String(i)]: { ...h, aberto: (e.target as HTMLInputElement).checked } },
                })}
                style={{ width: 20, height: 20, accentColor: "var(--color-brand)" }}
              />
              <span style={{ fontWeight: 600 }}>{dia}</span>
            </label>
            {h.aberto && (
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  class="field"
                  style={{ width: 84, height: 48, padding: "0 8px", textAlign: "center" }}
                  value={h.inicio}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                  })}
                />
                <span style={{ color: "var(--color-text-muted)" }}>às</span>
                <input
                  class="field"
                  style={{ width: 84, height: 48, padding: "0 8px", textAlign: "center" }}
                  value={h.fim}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                  })}
                />
              </span>
            )}
          </Card>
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

      <h2 style={{ fontSize: 17, margin: "24px 0 12px" }}>Janelas de coleta</h2>
      {(settings.janelas_coleta || []).length === 0 && (
        <p style={{ color: "var(--color-text-muted)", fontSize: 14, marginBottom: 12 }}>
          Cadastre pelo menos uma janela para as coletas do dia.
        </p>
      )}
      {(settings.janelas_coleta || []).map((j, idx) => (
        <Card key={j.id}>
          <p style={{ margin: 0, fontWeight: 600 }}>{j.label}</p>
          <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 14 }}>{j.inicio} às {j.fim}</p>
          <TouchButton
            variant="secondary"
            style={{ marginTop: 8 }}
            onClick={() => setSettings({
              ...settings,
              janelas_coleta: settings.janelas_coleta.filter((_, i) => i !== idx),
            })}
          >
            Remover
          </TouchButton>
        </Card>
      ))}
      <Card>
        <label class="label" htmlFor="jan-label">Nova janela</label>
        <input id="jan-label" class="field" placeholder="Manhã" value={novaJanela.label} onInput={(e) => setNovaJanela({ ...novaJanela, label: (e.target as HTMLInputElement).value })} />
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <input class="field" style={{ flex: 1 }} value={novaJanela.inicio} onInput={(e) => setNovaJanela({ ...novaJanela, inicio: (e.target as HTMLInputElement).value })} />
          <input class="field" style={{ flex: 1 }} value={novaJanela.fim} onInput={(e) => setNovaJanela({ ...novaJanela, fim: (e.target as HTMLInputElement).value })} />
        </div>
        <TouchButton variant="secondary" style={{ marginTop: 12 }} onClick={adicionarJanela}>
          Adicionar janela
        </TouchButton>
      </Card>

      <h2 style={{ fontSize: 17, margin: "24px 0 12px" }}>Lembretes e retorno</h2>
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

      <h2 style={{ fontSize: 17, margin: "24px 0 12px" }}>Sinal via Pix</h2>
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

      <h2 style={{ fontSize: 17, margin: "24px 0 12px" }}>Pix da lavanderia</h2>
      <p style={{ margin: "0 0 12px", color: "var(--color-text-muted)", fontSize: 14 }}>
        O sinal cai nesta chave. Sem chave, o pedido não mostra Pix.
      </p>
      <label class="label" htmlFor="cfg-pix-chave">Chave Pix (CPF/CNPJ só números, celular com +55, e-mail ou chave aleatória)</label>
      <input
        id="cfg-pix-chave" class="field" autoComplete="off" maxLength={77}
        value={settings.pix_chave ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_chave: (e.target as HTMLInputElement).value })}
      />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-pix-nome">Nome de quem recebe</label>
        <input
          id="cfg-pix-nome" class="field" maxLength={25}
          value={settings.pix_nome ?? ""}
          onInput={(e) => setSettings({ ...settings, pix_nome: (e.target as HTMLInputElement).value })}
        />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-pix-cidade">Cidade</label>
        <input
          id="cfg-pix-cidade" class="field" maxLength={15}
          value={settings.pix_cidade ?? ""}
          onInput={(e) => setSettings({ ...settings, pix_cidade: (e.target as HTMLInputElement).value })}
        />
      </div>

      <TouchButton variant="primary" style={{ marginTop: 24 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar configurações"}
      </TouchButton>

      <h2 style={{ fontSize: 17, margin: "32px 0 12px" }}>PIN do painel</h2>
      <p style={{ margin: "0 0 12px", color: "var(--color-text-muted)", fontSize: 14 }}>
        Crie ou troque o PIN de entrada rápida. Confirme com a senha da conta ou com o PIN atual.
      </p>
      {pinMsg.ok && <BannerOk>{pinMsg.ok}</BannerOk>}
      {pinMsg.erro && <BannerErro>{pinMsg.erro}</BannerErro>}
      <label class="label" htmlFor="cfg-pin-conf">Senha da conta ou PIN atual</label>
      <input
        id="cfg-pin-conf" class="field" type="password" autoComplete="current-password"
        value={pinForm.confirmacao}
        onInput={(e) => setPinForm({ ...pinForm, confirmacao: (e.target as HTMLInputElement).value })}
      />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-pin-novo">PIN novo (6 a 8 dígitos)</label>
        <input
          id="cfg-pin-novo" class="field" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8}
          value={pinForm.pin}
          onInput={(e) => setPinForm({ ...pinForm, pin: (e.target as HTMLInputElement).value.replace(/\D/g, "") })}
        />
      </div>
      <TouchButton variant="secondary" style={{ marginTop: 16 }} disabled={salvandoPin} onClick={salvarPin}>
        {salvandoPin ? "Salvando..." : "Salvar PIN"}
      </TouchButton>
    </div>
  );
}
