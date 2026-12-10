/** Cadastro de serviços: lista, cria e edita preço/cobrança. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico } from "../api";
import { formatBRL } from "../../shared/format";
import {
  ScreenTitle, Card, EmptyState, SkeletonList, ErrorRetry,
  BannerOk, BannerErro, TouchButton,
} from "./ui";

type Modo = "lista" | "criar" | "editar";

const FORM_VAZIO = {
  name: "",
  description: "",
  price: "",
  cobranca: "peca" as "peca" | "kg",
  ativo: true,
};

export function ServicosView() {
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [modo, setModo] = useState<Modo>("lista");
  const [editando, setEditando] = useState<Servico | null>(null);
  const [form, setForm] = useState(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ servicos: Servico[] }>("GET", "/api/owner/servicos");
      setServicos(d.servicos);
    } catch (e) {
      setServicos([]);
      setErro((e as Error).message || "Não foi possível carregar os serviços.");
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

  function abrirEditar(s: Servico) {
    setOk("");
    setErro("");
    setEditando(s);
    setForm({
      name: s.name,
      description: s.description || "",
      price: String(s.price ?? ""),
      cobranca: s.cobranca === "kg" ? "kg" : "peca",
      ativo: s.ativo !== 0,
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
    if (!form.name.trim()) {
      setErro("Informe o nome do serviço.");
      return;
    }
    const price = Number(String(form.price).replace(",", "."));
    if (!Number.isFinite(price) || price < 0) {
      setErro("Informe um preço válido.");
      return;
    }
    setSalvando(true);
    const body = {
      name: form.name.trim(),
      description: form.description.trim(),
      price,
      cobranca: form.cobranca,
      ativo: form.ativo ? 1 : 0,
    };
    try {
      if (modo === "criar") {
        await api("POST", "/api/owner/servicos", body);
        setOk("Serviço cadastrado.");
      } else if (editando) {
        await api("PUT", `/api/owner/servicos/${editando.id}`, body);
        setOk("Serviço atualizado.");
      }
      voltarLista();
      await carregar();
    } catch (e) {
      setErro((e as Error).message || "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  if (carregando && servicos.length === 0 && !erro) {
    return (
      <div>
        <ScreenTitle title="Serviços" subtitle="Preços por peça ou por kg" />
        <SkeletonList rows={4} />
      </div>
    );
  }

  if (!carregando && erro && servicos.length === 0 && modo === "lista") {
    return (
      <div>
        <ScreenTitle title="Serviços" />
        <ErrorRetry mensagem={erro} onRetry={carregar} />
      </div>
    );
  }

  if (modo === "criar" || modo === "editar") {
    return (
      <div>
        <ScreenTitle
          title={modo === "criar" ? "Novo serviço" : "Editar serviço"}
          action={
            <TouchButton variant="ghost" onClick={voltarLista}>Voltar</TouchButton>
          }
        />
        {erro && <BannerErro>{erro}</BannerErro>}
        {ok && <BannerOk>{ok}</BannerOk>}

        <label class="label" htmlFor="svc-nome">Nome</label>
        <input
          id="svc-nome" class="field" value={form.name}
          onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })}
        />

        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="svc-desc">Descrição</label>
          <textarea
            id="svc-desc" class="field" style={{ height: 88, padding: 12, resize: "vertical" }}
            value={form.description}
            onInput={(e) => setForm({ ...form, description: (e.target as HTMLTextAreaElement).value })}
          />
        </div>

        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="svc-preco">Preço (R$)</label>
          <input
            id="svc-preco" class="field" inputMode="decimal"
            value={form.price}
            onInput={(e) => setForm({ ...form, price: (e.target as HTMLInputElement).value })}
          />
        </div>

        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="svc-cobranca">Cobrança</label>
          <select
            id="svc-cobranca" class="field"
            value={form.cobranca}
            onChange={(e) => setForm({ ...form, cobranca: (e.target as HTMLSelectElement).value as "peca" | "kg" })}
          >
            <option value="peca">Por peça</option>
            <option value="kg">Por kg</option>
          </select>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 16, minHeight: 48, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={form.ativo}
            onChange={(e) => setForm({ ...form, ativo: (e.target as HTMLInputElement).checked })}
            style={{ width: 22, height: 22, accentColor: "#12663D" }}
          />
          <span style={{ fontWeight: 600 }}>Ativo na vitrine</span>
        </label>

        <TouchButton variant="primary" style={{ marginTop: 20, width: "100%" }} disabled={salvando} onClick={salvar}>
          {salvando ? "Salvando..." : modo === "criar" ? "Cadastrar serviço" : "Salvar alterações"}
        </TouchButton>
      </div>
    );
  }

  return (
    <div>
      <ScreenTitle
        title="Serviços"
        subtitle="Preços por peça ou por kg"
        action={
          <TouchButton variant="primary" onClick={abrirCriar}>Novo</TouchButton>
        }
      />
      {erro && <BannerErro>{erro}</BannerErro>}
      {ok && <BannerOk>{ok}</BannerOk>}

      {!carregando && servicos.length === 0 && (
        <EmptyState
          title="Nenhum serviço ainda"
          body="Cadastre o primeiro serviço para aparecer na vitrine e nos pedidos."
          actionLabel="Cadastre o primeiro serviço"
          onAction={abrirCriar}
        />
      )}

      {servicos.map((s) => (
        <Card key={s.id} onClick={() => abrirEditar(s)} style={{ cursor: "pointer" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{s.name}</p>
              {s.description && (
                <p style={{ margin: "4px 0 0", fontSize: 14, color: "var(--color-text-muted)" }}>{s.description}</p>
              )}
            </div>
            <span class="pill" style={{
              background: s.ativo === 0 ? "#FBE6E4" : "#E3F1EA",
              color: s.ativo === 0 ? "#8B1D1D" : "#0D4F2F",
            }}>
              {s.ativo === 0 ? "Inativo" : "Ativo"}
            </span>
          </div>
          <p class="font-mono" style={{ margin: "8px 0 0", fontSize: 15, fontWeight: 600 }}>
            {formatBRL(s.price)} · {s.cobranca === "kg" ? "por kg" : "por peça"}
          </p>
        </Card>
      ))}
    </div>
  );
}
