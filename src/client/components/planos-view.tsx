/** Cadastro de planos mensais: kg inclusos, preço e validade. */
import { useEffect, useState } from "preact/hooks";
import { api, type Plano } from "../api";
import { formatBRL } from "../../shared/format";
import {
  ScreenTitle, Card, EmptyState, SkeletonList, ErrorRetry,
  BannerOk, BannerErro, TouchButton,
} from "./ui";

type Modo = "lista" | "criar" | "editar";

const FORM_VAZIO = {
  nome: "",
  kg_inclusos: "",
  preco: "",
  validade_dias: "30",
  ativo: true,
};

export function PlanosView() {
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [modo, setModo] = useState<Modo>("lista");
  const [editando, setEditando] = useState<Plano | null>(null);
  const [form, setForm] = useState(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ planos: Plano[] }>("GET", "/api/owner/planos");
      setPlanos(d.planos);
    } catch (e) {
      setPlanos([]);
      setErro((e as Error).message || "Não foi possível carregar os planos.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  function abrirCriar() {
    setOk("");
    setErro("");
    setForm(FORM_VAZIO);
    setEditando(null);
    setModo("criar");
  }

  function abrirEditar(p: Plano) {
    setOk("");
    setErro("");
    setEditando(p);
    setForm({
      nome: p.nome,
      kg_inclusos: String(p.kg_inclusos ?? ""),
      preco: String(p.preco ?? ""),
      validade_dias: String(p.validade_dias ?? 30),
      ativo: p.ativo !== 0,
    });
    setModo("editar");
  }

  function voltarLista() {
    setModo("lista");
    setEditando(null);
    setForm(FORM_VAZIO);
  }

  async function salvar() {
    setErro("");
    setOk("");
    if (!form.nome.trim()) {
      setErro("Informe o nome do plano.");
      return;
    }
    const kg = Number(form.kg_inclusos);
    const preco = Number(String(form.preco).replace(",", "."));
    const validade = Number(form.validade_dias);
    if (!Number.isFinite(kg) || kg <= 0) {
      setErro("Informe os kg inclusos.");
      return;
    }
    if (!Number.isFinite(preco) || preco < 0) {
      setErro("Informe um preço válido.");
      return;
    }
    if (!Number.isFinite(validade) || validade <= 0) {
      setErro("Informe a validade em dias.");
      return;
    }
    setSalvando(true);
    const body = {
      nome: form.nome.trim(),
      kg_inclusos: kg,
      preco,
      validade_dias: validade,
      ativo: form.ativo ? 1 : 0,
    };
    try {
      if (modo === "criar") {
        await api("POST", "/api/owner/planos", body);
        setOk("Plano cadastrado.");
      } else if (editando) {
        await api("PUT", `/api/owner/planos/${editando.id}`, body);
        setOk("Plano atualizado.");
      }
      voltarLista();
      await carregar();
    } catch (e) {
      setErro((e as Error).message || "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  if (carregando && planos.length === 0 && !erro) {
    return (
      <div>
        <ScreenTitle title="Planos" subtitle="Pacotes mensais de kg" />
        <SkeletonList rows={3} />
      </div>
    );
  }

  if (!carregando && erro && planos.length === 0 && modo === "lista") {
    return (
      <div>
        <ScreenTitle title="Planos" />
        <ErrorRetry mensagem={erro} onRetry={carregar} />
      </div>
    );
  }

  if (modo === "criar" || modo === "editar") {
    return (
      <div>
        <ScreenTitle
          title={modo === "criar" ? "Novo plano" : "Editar plano"}
          action={
            <TouchButton variant="ghost" onClick={voltarLista}>Voltar</TouchButton>
          }
        />
        {erro && <BannerErro>{erro}</BannerErro>}
        {ok && <BannerOk>{ok}</BannerOk>}

        <label class="label" htmlFor="pl-nome">Nome</label>
        <input
          id="pl-nome" class="field" value={form.nome}
          onInput={(e) => setForm({ ...form, nome: (e.target as HTMLInputElement).value })}
        />

        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="pl-kg">Kg inclusos</label>
          <input
            id="pl-kg" class="field" inputMode="decimal" type="number" min={0} step="0.1"
            value={form.kg_inclusos}
            onInput={(e) => setForm({ ...form, kg_inclusos: (e.target as HTMLInputElement).value })}
          />
        </div>

        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="pl-preco">Preço (R$)</label>
          <input
            id="pl-preco" class="field" inputMode="decimal"
            value={form.preco}
            onInput={(e) => setForm({ ...form, preco: (e.target as HTMLInputElement).value })}
          />
        </div>

        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="pl-val">Validade (dias)</label>
          <input
            id="pl-val" class="field" inputMode="numeric" type="number" min={1}
            value={form.validade_dias}
            onInput={(e) => setForm({ ...form, validade_dias: (e.target as HTMLInputElement).value })}
          />
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 16, minHeight: 48, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={form.ativo}
            onChange={(e) => setForm({ ...form, ativo: (e.target as HTMLInputElement).checked })}
            style={{ width: 22, height: 22, accentColor: "#12663D" }}
          />
          <span style={{ fontWeight: 600 }}>Ativo para venda</span>
        </label>

        <TouchButton variant="primary" style={{ marginTop: 20, width: "100%" }} disabled={salvando} onClick={salvar}>
          {salvando ? "Salvando..." : modo === "criar" ? "Cadastrar plano" : "Salvar alterações"}
        </TouchButton>
      </div>
    );
  }

  return (
    <div>
      <ScreenTitle
        title="Planos"
        subtitle="Pacotes mensais de kg"
        action={
          <TouchButton variant="primary" onClick={abrirCriar}>Novo</TouchButton>
        }
      />
      {erro && <BannerErro>{erro}</BannerErro>}
      {ok && <BannerOk>{ok}</BannerOk>}

      {!carregando && planos.length === 0 && (
        <EmptyState
          title="Nenhum plano ainda"
          body="Cadastre o primeiro plano mensal para vender aos clientes."
          actionLabel="Cadastrar plano"
          onAction={abrirCriar}
        />
      )}

      {planos.map((p) => (
        <Card key={p.id} onClick={() => abrirEditar(p)} style={{ cursor: "pointer" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{p.nome}</p>
            <span class="pill" style={{
              background: p.ativo === 0 ? "#FBE6E4" : "#E3F1EA",
              color: p.ativo === 0 ? "#8B1D1D" : "#0D4F2F",
            }}>
              {p.ativo === 0 ? "Inativo" : "Ativo"}
            </span>
          </div>
          <p class="font-mono" style={{ margin: "8px 0 0", fontSize: 15, fontWeight: 600 }}>
            {p.kg_inclusos} kg · {formatBRL(p.preco)}
          </p>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--color-text-muted)" }}>
            Válido por {p.validade_dias} dias
          </p>
        </Card>
      ))}
    </div>
  );
}
