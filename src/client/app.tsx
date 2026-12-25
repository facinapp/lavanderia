/** Casca do painel — navegação inferior + menu Mais. Telas em components/. */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken } from "./api";
import { LoginView } from "./components/login-view";
import { HojeView } from "./components/hoje-view";
import { PedidosView } from "./components/pedidos-view";
import { ClientesView } from "./components/clientes-view";
import { ServicosView } from "./components/servicos-view";
import { PlanosView } from "./components/planos-view";
import { TaxasView } from "./components/taxas-view";
import { CaixaView } from "./components/caixa-view";
import { LembretesView } from "./components/lembretes-view";
import { MessagesView } from "./components/messages-view";
import { SettingsView } from "./components/settings-view";
import { RelatoriosView } from "./components/relatorios-view";
import { PlanoFacinView, PlanoFacinBanner, usePlanoFacin } from "./components/plano-facin";
import { ErrorRetry } from "./components/ui";

export type Tela =
  | "hoje"
  | "pedidos"
  | "clientes"
  | "caixa"
  | "servicos"
  | "planos"
  | "taxas"
  | "lembretes"
  | "mensagens"
  | "relatorios"
  | "plano_facin"
  | "ajustes";

const NAV_PRINCIPAL: Array<{ id: Tela; label: string }> = [
  { id: "hoje", label: "Hoje" },
  { id: "pedidos", label: "Pedidos" },
  { id: "clientes", label: "Clientes" },
  { id: "caixa", label: "Caixa" },
];

const MAIS_ITENS: Array<{ id: Tela; label: string }> = [
  { id: "hoje", label: "Hoje" },
  { id: "pedidos", label: "Pedidos" },
  { id: "clientes", label: "Clientes" },
  { id: "caixa", label: "Caixa" },
  { id: "servicos", label: "Serviços" },
  { id: "planos", label: "Planos mensais" },
  { id: "taxas", label: "Taxas por bairro" },
  { id: "lembretes", label: "Lembretes" },
  { id: "mensagens", label: "Mensagens" },
  { id: "relatorios", label: "Relatórios" },
  { id: "plano_facin", label: "Plano do facin" },
  { id: "ajustes", label: "Ajustes" },
];

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [erroSessao, setErroSessao] = useState("");
  const [tela, setTela] = useState<Tela>("hoje");
  const [maisAberto, setMaisAberto] = useState(false);
  const [nomeNegocio, setNomeNegocio] = useState("");
  const plano = usePlanoFacin(logado ? tela : null);

  function checarSessao() {
    setErroSessao("");
    setChecando(true);
    const token = getToken();
    if (!token) {
      // Sem token não há painel: não existe mais modo piloto aberto. O
      // status só confirma que o servidor responde antes de mostrar o login.
      api<{ hasPin: boolean }>("GET", "/api/owner/status")
        .then(() => setChecando(false))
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

  useEffect(() => {
    if (!logado) return;
    api<{ nome?: string }>("GET", "/api/settings")
      .then((s) => { if (s.nome) setNomeNegocio(s.nome); })
      .catch(() => { /* nome é só identidade visual */ });
  }, [logado]);

  function irPara(proxima: Tela) {
    setTela(proxima);
    setMaisAberto(false);
  }

  function sair() {
    setToken(null);
    setLogado(false);
    setMaisAberto(false);
  }

  if (checando) {
    return (
      <div class="painel-shell">
        <p style={{ color: "var(--color-text-muted)" }}>Carregando painel...</p>
      </div>
    );
  }
  if (erroSessao) {
    return (
      <div class="painel-shell">
        <ErrorRetry mensagem={erroSessao} onRetry={checarSessao} />
      </div>
    );
  }
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  const maisAtivo = !NAV_PRINCIPAL.some((n) => n.id === tela);

  return (
    <div class="painel-shell">
      <header class="painel-header">
        <div style={{ minWidth: 0 }}>
          <p class="painel-brand">facin</p>
          {nomeNegocio && <p class="painel-negocio">{nomeNegocio}</p>}
        </div>
        <button type="button" class="btn-ghost" style={{ width: "auto" }} onClick={() => setMaisAberto(true)}>
          Mais
        </button>
      </header>

      <main>
        {tela !== "plano_facin" && <PlanoFacinBanner plano={plano} onVerPlano={() => irPara("plano_facin")} />}
        {tela === "hoje" && <HojeView />}
        {tela === "pedidos" && <PedidosView />}
        {tela === "clientes" && <ClientesView />}
        {tela === "caixa" && <CaixaView plano={plano} />}
        {tela === "servicos" && <ServicosView />}
        {tela === "planos" && <PlanosView />}
        {tela === "taxas" && <TaxasView />}
        {tela === "lembretes" && <LembretesView />}
        {tela === "mensagens" && <MessagesView />}
        {tela === "relatorios" && <RelatoriosView plano={plano} />}
        {tela === "plano_facin" && <PlanoFacinView />}
        {tela === "ajustes" && <SettingsView />}
      </main>

      <nav class="bottom-nav" aria-label="Navegação principal">
        {NAV_PRINCIPAL.map((item) => (
          <button
            key={item.id}
            type="button"
            class={`bottom-nav-item${tela === item.id ? " is-active" : ""}`}
            onClick={() => irPara(item.id)}
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          class={`bottom-nav-item${maisAtivo || maisAberto ? " is-active" : ""}`}
          onClick={() => setMaisAberto(true)}
        >
          Mais
        </button>
      </nav>

      {maisAberto && (
        <>
          <button type="button" class="mais-backdrop" aria-label="Fechar menu" onClick={() => setMaisAberto(false)} />
          <div class="mais-sheet" role="dialog" aria-label="Mais módulos">
            <div class="mais-handle" />
            <p class="mais-title">Módulos</p>
            {MAIS_ITENS.map((item) => (
              <button
                key={item.id}
                type="button"
                class={`mais-item${tela === item.id ? " is-active" : ""}`}
                onClick={() => irPara(item.id)}
              >
                {item.label}
              </button>
            ))}
            <button type="button" class="mais-item is-danger" onClick={sair}>
              Sair
            </button>
          </div>
        </>
      )}
    </div>
  );
}
