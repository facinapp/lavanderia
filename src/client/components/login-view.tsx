/** Login do dono — marca facin, nome do negócio, PIN e conta. */
import { useEffect, useState } from "preact/hooks";
import { api, getTenant, setToken } from "../api";

export function LoginView(props: { onLogin: (tenant: string) => void }) {
  const [modo, setModo] = useState<"pin" | "conta">("conta");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeLavanderia, setNomeLavanderia] = useState("");
  const [nomeNegocio, setNomeNegocio] = useState("");
  const [cadastro, setCadastro] = useState(false);
  const [erroPin, setErroPin] = useState("");
  const [erroConta, setErroConta] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [criarPin, setCriarPin] = useState(false);

  useEffect(() => {
    const tenantQ = new URLSearchParams(window.location.search).get("tenant");
    const tenant = (tenantQ && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(tenantQ) ? tenantQ : "") || getTenant() || "";
    const path = tenant ? `/api/public/loja?tenant=${tenant}` : "/api/public/loja";
    fetch(path)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (r.ok && body.nome) setNomeNegocio(String(body.nome));
      })
      .catch(() => { /* sem loja pública — mostra só a marca */ });
  }, []);

  async function entrarPin() {
    setErroPin("");
    setCarregando(true);
    try {
      if (criarPin) {
        await api("POST", "/api/owner/setup", { pin });
      }
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(d.token, d.tenant);
      props.onLogin(d.tenant);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Nenhum PIN criado")) {
        setCriarPin(true);
        setErroPin("Crie o PIN de acesso do painel (4 a 8 dígitos). Só a primeira vez.");
      } else {
        setErroPin(msg);
      }
    } finally {
      setCarregando(false);
    }
  }

  async function entrarConta() {
    setErroConta("");
    setCarregando(true);
    try {
      const path = cadastro ? "/api/auth/cadastro" : "/api/auth/login";
      const body = cadastro
        ? { email, senha, nome_lavanderia: nomeLavanderia }
        : { email, senha };
      const d = await api<{ token: string; tenant: string }>("POST", path, body);
      setToken(d.token, d.tenant);
      props.onLogin(d.tenant);
    } catch (e) {
      setErroConta((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div class="login-shell">
      <div class="login-hero" aria-hidden="true" />
      <div class="login-panel">
        <p class="login-brand">facin</p>
        {nomeNegocio ? (
          <>
            <h1 class="login-title">{nomeNegocio}</h1>
            <p class="login-sub">Entre no painel com a conta ou com o PIN.</p>
          </>
        ) : (
          <>
            <h1 class="login-title">Painel da lavanderia</h1>
            <p class="login-sub">Entre com a conta ou com o PIN de acesso.</p>
          </>
        )}

        <div class="login-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={modo === "conta"}
            class={`login-tab${modo === "conta" ? " is-active" : ""}`}
            onClick={() => setModo("conta")}
          >
            Conta
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={modo === "pin"}
            class={`login-tab${modo === "pin" ? " is-active" : ""}`}
            onClick={() => setModo("pin")}
          >
            PIN
          </button>
        </div>

        {modo === "conta" && (
          <div>
            {erroConta && <p class="banner-error">{erroConta}</p>}
            {cadastro && (
              <div style={{ marginBottom: 16 }}>
                <label class="label" htmlFor="nome-lavanderia">Nome da lavanderia</label>
                <input
                  id="nome-lavanderia"
                  class="field"
                  placeholder="Ex.: Lavanderia Boa Viagem"
                  value={nomeLavanderia}
                  onInput={(e) => setNomeLavanderia((e.target as HTMLInputElement).value)}
                />
              </div>
            )}
            <label class="label" htmlFor="email">E-mail</label>
            <input
              id="email"
              class="field"
              inputMode="email"
              autoComplete="email"
              placeholder="voce@exemplo.com"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            />
            <div style={{ marginTop: 16 }}>
              <label class="label" htmlFor="senha">Senha</label>
              <input
                id="senha"
                class="field"
                type="password"
                autoComplete={cadastro ? "new-password" : "current-password"}
                placeholder="Sua senha"
                value={senha}
                onInput={(e) => setSenha((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") entrarConta();
                }}
              />
            </div>
            {!cadastro && (
              <p class="login-recover">
                Esqueceu a senha?{" "}
                <button type="button" class="link-btn" onClick={() => setModo("pin")}>
                  Entre com o PIN do painel
                </button>
                {" "}ou fale com o suporte facin.
              </p>
            )}
            <button class="btn-primary" style={{ marginTop: 20 }} disabled={carregando} onClick={entrarConta}>
              {carregando ? "Entrando..." : cadastro ? "Criar conta e entrar" : "Entrar com a conta"}
            </button>
            <button
              type="button"
              class="link-btn"
              style={{ marginTop: 16, width: "100%", textAlign: "center" }}
              onClick={() => { setCadastro(!cadastro); setErroConta(""); }}
            >
              {cadastro ? "Já tenho conta" : "Criar conta da lavanderia"}
            </button>
          </div>
        )}

        {modo === "pin" && (
          <div>
            {erroPin && <p class="banner-error">{erroPin}</p>}
            <label class="label" htmlFor="pin">{criarPin ? "Crie o PIN de acesso" : "PIN de acesso"}</label>
            <input
              id="pin"
              class="field"
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="••••"
              maxLength={8}
              value={pin}
              onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
              onKeyDown={(e) => {
                if (e.key === "Enter") entrarPin();
              }}
            />
            <div class="pin-pad">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <button key={n} type="button" class="btn-secondary" style={{ minHeight: 48 }} onClick={() => setPin((p) => (p + String(n)).slice(0, 8))}>
                  {n}
                </button>
              ))}
              <button type="button" class="btn-secondary" style={{ minHeight: 48 }} onClick={() => setPin("")}>Limpar</button>
              <button type="button" class="btn-secondary" style={{ minHeight: 48 }} onClick={() => setPin((p) => (p + "0").slice(0, 8))}>0</button>
              <button type="button" class="btn-secondary" style={{ minHeight: 48 }} onClick={() => setPin((p) => p.slice(0, -1))}>Apagar</button>
            </div>
            <button class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || pin.length < 4} onClick={entrarPin}>
              {carregando ? "Entrando..." : criarPin ? "Criar PIN e entrar" : "Entrar com o PIN"}
            </button>
            <p class="login-recover">
              Prefere e-mail e senha?{" "}
              <button type="button" class="link-btn" onClick={() => setModo("conta")}>
                Entrar com a conta
              </button>
            </p>
          </div>
        )}

        <p style={{ marginTop: 28, textAlign: "center", color: "var(--color-text-muted)", fontSize: 14 }}>
          <a href="/" style={{ color: "var(--color-brand)" }}>Voltar à página da lavanderia</a>
        </p>
      </div>
    </div>
  );
}
