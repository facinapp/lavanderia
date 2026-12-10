/** Clientes — lista, cadastro, edição e planos. */
import { useEffect, useState } from "preact/hooks";
import { api, type Cliente, type Plano } from "../api";
import { formatPhoneBR } from "../../shared/format";
import {
  ScreenTitle, Card, EmptyState, SkeletonList, ErrorRetry,
  BannerOk, BannerErro, TouchButton,
} from "./ui";

type Modo = "lista" | "criar" | "detalhe";

type PlanoCliente = { id: number; plano_nome: string; saldo_kg: number };

const FORM_VAZIO = {
  name: "",
  phone: "",
  email: "",
  endereco: "",
  bairro: "",
};

export function ClientesView() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [modo, setModo] = useState<Modo>("lista");
  const [selecionado, setSelecionado] = useState<Cliente | null>(null);
  const [planosCliente, setPlanosCliente] = useState<PlanoCliente[]>([]);
  const [form, setForm] = useState(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const [c, p] = await Promise.all([
        api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes"),
        api<{ planos: Plano[] }>("GET", "/api/owner/planos"),
      ]);
      setClientes(c.clientes);
      setPlanos(p.planos.filter((x) => x.ativo !== 0));
    } catch (e) {
      setClientes([]);
      setErro((e as Error).message || "Não foi possível carregar os clientes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  function abrirCriar() {
    setOk("");
    setErro("");
    setForm(FORM_VAZIO);
    setSelecionado(null);
    setModo("criar");
  }

  async function abrirDetalhe(c: Cliente) {
    setOk("");
    setErro("");
    setSelecionado(c);
    setForm({
      name: c.name,
      phone: c.phone,
      email: c.email || "",
      endereco: c.endereco || "",
      bairro: c.bairro || "",
    });
    setModo("detalhe");
    try {
      const r = await api<{ planos: PlanoCliente[] }>("GET", `/api/owner/clientes/${c.id}/planos`);
      setPlanosCliente(r.planos);
    } catch (e) {
      setPlanosCliente([]);
      setErro((e as Error).message);
    }
  }

  async function salvarNovo() {
    setErro("");
    setOk("");
    if (!form.name.trim() || !form.phone.trim()) {
      setErro("Informe nome e telefone.");
      return;
    }
    setSalvando(true);
    try {
      await api("POST", "/api/owner/clientes", {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        endereco: form.endereco.trim(),
        bairro: form.bairro.trim(),
      });
      setOk("Cliente cadastrado.");
      setModo("lista");
      await carregar();
    } catch (e) {
      setErro((e as Error).message || "Não foi possível cadastrar.");
    } finally {
      setSalvando(false);
    }
  }

  async function salvarEdicao() {
    if (!selecionado) return;
    setErro("");
    setOk("");
    if (!form.name.trim() || !form.phone.trim()) {
      setErro("Informe nome e telefone.");
      return;
    }
    setSalvando(true);
    try {
      await api("PUT", `/api/owner/clientes/${selecionado.id}`, {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        endereco: form.endereco.trim(),
        bairro: form.bairro.trim(),
      });
      setOk("Cliente atualizado.");
      await carregar();
      const atualizado = { ...selecionado, ...form, name: form.name.trim(), phone: form.phone.trim() };
      setSelecionado(atualizado);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  async function venderPlano(planoId: number) {
    if (!selecionado) return;
    setErro("");
    setOk("");
    try {
      await api("POST", `/api/owner/clientes/${selecionado.id}/plano`, {
        plano_id: planoId,
        forma_pagamento: "pix",
      });
      setOk("Plano vendido.");
      const r = await api<{ planos: PlanoCliente[] }>("GET", `/api/owner/clientes/${selecionado.id}/planos`);
      setPlanosCliente(r.planos);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && clientes.length === 0 && modo === "lista") {
    return (
      <div>
        <ScreenTitle title="Clientes" subtitle="Cadastro e planos mensais" />
        <SkeletonList rows={4} />
      </div>
    );
  }

  if (!carregando && erro && clientes.length === 0 && modo === "lista") {
    return (
      <div>
        <ScreenTitle title="Clientes" />
        <ErrorRetry mensagem={erro} onRetry={carregar} />
      </div>
    );
  }

  if (modo === "criar") {
    return (
      <div>
        <ScreenTitle
          title="Novo cliente"
          action={
            <TouchButton variant="ghost" style={{ width: "auto" }} onClick={() => setModo("lista")}>
              Voltar
            </TouchButton>
          }
        />
        {erro && <BannerErro>{erro}</BannerErro>}
        <Card>
          <label class="label" htmlFor="cli-nome">Nome</label>
          <input id="cli-nome" class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-tel">Telefone com DDD</label>
            <input
              id="cli-tel"
              class="field"
              value={form.phone}
              onInput={(e) => setForm({ ...form, phone: formatPhoneBR((e.target as HTMLInputElement).value) })}
              placeholder="(81) 99999-0000"
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-email">E-mail</label>
            <input id="cli-email" class="field" value={form.email} onInput={(e) => setForm({ ...form, email: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-end">Endereço</label>
            <input id="cli-end" class="field" value={form.endereco} onInput={(e) => setForm({ ...form, endereco: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-bairro">Bairro</label>
            <input id="cli-bairro" class="field" value={form.bairro} onInput={(e) => setForm({ ...form, bairro: (e.target as HTMLInputElement).value })} />
          </div>
          <TouchButton variant="primary" style={{ marginTop: 20 }} disabled={salvando} onClick={salvarNovo}>
            {salvando ? "Salvando..." : "Cadastrar cliente"}
          </TouchButton>
        </Card>
      </div>
    );
  }

  if (modo === "detalhe" && selecionado) {
    return (
      <div>
        <ScreenTitle
          title={selecionado.name}
          subtitle="Dados e planos"
          action={
            <TouchButton variant="ghost" style={{ width: "auto" }} onClick={() => setModo("lista")}>
              Voltar
            </TouchButton>
          }
        />
        {ok && <BannerOk>{ok}</BannerOk>}
        {erro && <BannerErro>{erro}</BannerErro>}
        <Card>
          <label class="label" htmlFor="det-nome">Nome</label>
          <input id="det-nome" class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="det-tel">Telefone</label>
            <input
              id="det-tel"
              class="field"
              value={form.phone}
              onInput={(e) => setForm({ ...form, phone: formatPhoneBR((e.target as HTMLInputElement).value) })}
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="det-email">E-mail</label>
            <input id="det-email" class="field" value={form.email} onInput={(e) => setForm({ ...form, email: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="det-end">Endereço</label>
            <input id="det-end" class="field" value={form.endereco} onInput={(e) => setForm({ ...form, endereco: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="det-bairro">Bairro</label>
            <input id="det-bairro" class="field" value={form.bairro} onInput={(e) => setForm({ ...form, bairro: (e.target as HTMLInputElement).value })} />
          </div>
          <TouchButton variant="primary" style={{ marginTop: 20 }} disabled={salvando} onClick={salvarEdicao}>
            {salvando ? "Salvando..." : "Salvar alterações"}
          </TouchButton>
        </Card>

        <h2 style={{ fontSize: 17, margin: "24px 0 12px" }}>Planos do cliente</h2>
        {planosCliente.length === 0 ? (
          <p style={{ color: "var(--color-text-muted)", fontSize: 14, marginBottom: 12 }}>
            Nenhum plano ativo. Venda um plano mensal abaixo.
          </p>
        ) : (
          planosCliente.map((p) => (
            <Card key={p.id}>
              <p style={{ margin: 0, fontWeight: 600 }}>{p.plano_nome}</p>
              <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 14 }}>Saldo {p.saldo_kg} kg</p>
            </Card>
          ))
        )}

        <h2 style={{ fontSize: 17, margin: "20px 0 12px" }}>Vender plano</h2>
        {planos.length === 0 && (
          <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>
            Cadastre planos em Planos mensais para vender aqui.
          </p>
        )}
        {planos.map((p) => (
          <TouchButton key={p.id} variant="secondary" style={{ marginBottom: 8 }} onClick={() => venderPlano(p.id)}>
            Vender {p.nome}
          </TouchButton>
        ))}
      </div>
    );
  }

  return (
    <div>
      <ScreenTitle
        title="Clientes"
        subtitle="Cadastro e planos mensais"
        action={
          <TouchButton variant="secondary" style={{ width: "auto", padding: "0 14px" }} onClick={abrirCriar}>
            Novo
          </TouchButton>
        }
      />
      {ok && <BannerOk>{ok}</BannerOk>}
      {erro && <BannerErro>{erro}</BannerErro>}
      {clientes.length === 0 ? (
        <EmptyState
          title="Nenhum cliente ainda"
          body="Cadastre quem pede coleta e entrega. Você também pode vender planos mensais por quilo."
          actionLabel="Cadastrar cliente"
          onAction={abrirCriar}
        />
      ) : (
        clientes.map((c) => (
          <Card key={c.id} onClick={() => abrirDetalhe(c)} style={{ cursor: "pointer" }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{c.name}</p>
            <p style={{ margin: "4px 0 0", fontSize: 14, color: "var(--color-text-secondary)" }}>{c.phone}</p>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--color-text-muted)" }}>
              {c.bairro || c.endereco || "Sem endereço"}
            </p>
          </Card>
        ))
      )}
    </div>
  );
}
