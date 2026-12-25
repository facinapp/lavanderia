/** Pedidos: lista, criação e detalhe com ações de status. */
import { useEffect, useState } from "preact/hooks";
import { api, type Pedido, type Servico, type JanelaColeta } from "../api";
import { formatBRL, formatISODateBR, formatPhoneBR } from "../../shared/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import {
  ScreenTitle,
  Card,
  EmptyState,
  SkeletonList,
  ErrorRetry,
  BannerOk,
  BannerErro,
  StatusPill,
  TouchButton,
  nextWorkdayISO,
} from "./ui";

export function PedidosView() {
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [janelas, setJanelas] = useState<JanelaColeta[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [criando, setCriando] = useState(false);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [abertoId, setAbertoId] = useState<number | null>(null);
  const [forma, setForma] = useState<Record<number, string>>({});
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState("");
  const [dataColeta, setDataColeta] = useState(nextWorkdayISO());
  const [janelaColeta, setJanelaColeta] = useState("");
  const [qtd, setQtd] = useState<Record<number, number>>({});

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const [p, s, cfg] = await Promise.all([
        api<{ pedidos: Pedido[] }>("GET", "/api/owner/pedidos"),
        api<{ servicos: Servico[] }>("GET", "/api/owner/servicos"),
        api<{ janelas_coleta: JanelaColeta[] }>("GET", "/api/settings"),
      ]);
      setPedidos(p.pedidos);
      setServicos(s.servicos.filter((x) => (x as Servico & { ativo?: number }).ativo !== 0));
      setJanelas(cfg.janelas_coleta || []);
      if ((cfg.janelas_coleta || [])[0] && !janelaColeta) setJanelaColeta(cfg.janelas_coleta[0].id);
    } catch (e) {
      setPedidos([]);
      setErro((e as Error).message || "Não foi possível carregar os pedidos.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    carregar();
  }, []);

  async function criarPedido() {
    setErro("");
    setOk("");
    const itens = servicos
      .filter((s) => (qtd[s.id] ?? 0) > 0)
      .map((s) => ({ servico_id: s.id, quantidade: qtd[s.id] }));
    if (itens.length === 0) {
      setErro("Escolha ao menos um serviço.");
      return;
    }
    setCriando(true);
    try {
      const r = await api<{ identifier: string; total: number }>("POST", "/api/owner/pedidos", {
        nome,
        telefone,
        endereco,
        bairro,
        data_coleta: dataColeta,
        janela_coleta: janelaColeta,
        itens,
      });
      setOk(`Pedido ${r.identifier} criado. Total ${formatBRL(r.total)}.`);
      setMostrarForm(false);
      setNome("");
      setTelefone("");
      setEndereco("");
      setBairro("");
      setQtd({});
      await carregar();
    } catch (e) {
      setErro((e as Error).message || "Não foi possível criar o pedido.");
    } finally {
      setCriando(false);
    }
  }

  async function mudarStatus(id: number, status: string) {
    setErro("");
    setOk("");
    try {
      const body: Record<string, unknown> = { status };
      if (status === "entregue") {
        const f = forma[id];
        if (!f) {
          setErro("Escolha a forma de pagamento para entregar.");
          return;
        }
        body.forma_pagamento = f;
      }
      await api("PATCH", `/api/owner/pedidos/${id}/status`, body);
      setOk(status === "cancelado" ? "Pedido cancelado." : "Status atualizado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  // Pedido da vitrine não gasta o plano sozinho: a dona confere o cliente e aplica.
  async function usarPlano(id: number) {
    setErro("");
    setOk("");
    try {
      const r = await api<{ total: number; saldo_debitado_kg: number }>("POST", `/api/owner/pedidos/${id}/usar-plano`);
      setOk(`Plano aplicado: ${r.saldo_debitado_kg} kg. Novo total ${formatBRL(r.total)}.`);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function acoesDoPedido(b: Pedido): Array<{ label: string; status: string }> {
    if (b.status === "recebido") {
      return [
        { label: "Lavando", status: "lavando" },
        { label: "Cancelar", status: "cancelado" },
      ];
    }
    if (b.status === "lavando") {
      return [
        { label: "Pronto", status: "pronto" },
        { label: "Cancelar", status: "cancelado" },
      ];
    }
    if (b.status === "pronto") {
      return [
        { label: "Entregar", status: "entregue" },
        { label: "Cancelar", status: "cancelado" },
      ];
    }
    return [];
  }

  function abrirFormNovo() {
    setMostrarForm(true);
    setErro("");
    setOk("");
  }

  return (
    <div>
      <ScreenTitle
        title="Pedidos"
        subtitle="Coletas e entregas em andamento."
        action={
          <TouchButton style={{ width: "auto", padding: "0 12px" }} onClick={() => setMostrarForm(!mostrarForm)}>
            {mostrarForm ? "Fechar" : "Novo pedido"}
          </TouchButton>
        }
      />

      {ok && <BannerOk>{ok}</BannerOk>}
      {erro && !carregando && pedidos.length === 0 && !mostrarForm && (
        <ErrorRetry mensagem={erro} onRetry={carregar} />
      )}
      {erro && (pedidos.length > 0 || mostrarForm) && <BannerErro>{erro}</BannerErro>}

      {mostrarForm && (
        <Card style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 19, margin: "0 0 12px" }}>Coleta e entrega</h2>
          <label class="label">Nome</label>
          <input
            class="field"
            value={nome}
            onInput={(e) => setNome((e.target as HTMLInputElement).value)}
            placeholder="Nome do cliente"
          />
          <label class="label" style={{ marginTop: 12 }}>
            Telefone com DDD
          </label>
          <input
            class="field"
            value={telefone}
            onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))}
            placeholder="(81) 99999-0000"
          />
          <label class="label" style={{ marginTop: 12 }}>
            Endereço
          </label>
          <input
            class="field"
            value={endereco}
            onInput={(e) => setEndereco((e.target as HTMLInputElement).value)}
            placeholder="Rua, número"
          />
          <label class="label" style={{ marginTop: 12 }}>
            Bairro
          </label>
          <input
            class="field"
            value={bairro}
            onInput={(e) => setBairro((e.target as HTMLInputElement).value)}
          />
          <label class="label" style={{ marginTop: 12 }}>
            Data da coleta
          </label>
          <DateInput
            value={formatDateInput(dataColeta)}
            onChange={(v) => {
              const iso = parseDateInput(v);
              if (iso) setDataColeta(iso);
            }}
          />
          <label class="label" style={{ marginTop: 12 }}>
            Janela
          </label>
          <select
            class="field"
            value={janelaColeta}
            onChange={(e) => setJanelaColeta((e.target as HTMLSelectElement).value)}
          >
            {janelas.map((j) => (
              <option key={j.id} value={j.id}>
                {j.label} ({j.inicio} às {j.fim})
              </option>
            ))}
          </select>
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Serviços</h3>
          {servicos.map((s) => (
            <div
              key={s.id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                marginBottom: 8,
              }}
            >
              <span style={{ fontSize: 14 }}>
                {s.name} · {formatBRL(s.price)}
                {s.cobranca === "kg" ? " / quilo" : ""}
              </span>
              <input
                class="field"
                style={{ width: 72, height: 48 }}
                type="number"
                min={0}
                step={s.cobranca === "kg" ? 0.5 : 1}
                value={qtd[s.id] ?? 0}
                onInput={(e) => setQtd({ ...qtd, [s.id]: Number((e.target as HTMLInputElement).value) })}
              />
            </div>
          ))}
          <TouchButton variant="primary" style={{ marginTop: 12, width: "100%" }} disabled={criando} onClick={criarPedido}>
            {criando ? "Criando..." : "Criar pedido"}
          </TouchButton>
        </Card>
      )}

      {carregando && <SkeletonList rows={4} />}

      {!carregando && pedidos.length === 0 && !erro && (
        <EmptyState
          title="Nenhum pedido ainda"
          body="Crie o primeiro pedido com nome, telefone, bairro e a data da coleta."
          actionLabel="Novo pedido"
          onAction={abrirFormNovo}
        />
      )}

      {pedidos.map((b) => {
        const acoes = acoesDoPedido(b);
        const aberto = abertoId === b.id;
        return (
          <Card
            key={b.id}
            style={{ marginBottom: 12, cursor: "pointer" }}
            onClick={() => setAbertoId(aberto ? null : b.id)}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.identifier}</p>
              <StatusPill status={b.status} />
            </div>
            <p style={{ margin: "6px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
              {b.cliente_name} · coleta {formatISODateBR(b.data_coleta)}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0" }}>
              {formatBRL(b.total)}
            </p>

            {aberto && (
              <div
                style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--color-border-hairline)" }}
                onClick={(e) => e.stopPropagation()}
              >
                <p style={{ margin: "0 0 6px", fontSize: 14 }}>
                  <strong>Cliente:</strong> {b.cliente_name || "-"}
                  {b.cliente_phone ? ` · ${b.cliente_phone}` : ""}
                </p>
                <p style={{ margin: "0 0 6px", fontSize: 14 }}>
                  <strong>Endereço:</strong> {b.endereco || "Não informado"}
                </p>
                <p style={{ margin: "0 0 6px", fontSize: 14 }}>
                  <strong>Bairro:</strong> {b.bairro || "Não informado"}
                </p>
                <p style={{ margin: "0 0 6px", fontSize: 14 }}>
                  <strong>Coleta:</strong> {formatISODateBR(b.data_coleta)}
                  {b.janela_coleta ? ` · ${b.janela_coleta}` : ""}
                </p>
                <p style={{ margin: "0 0 6px", fontSize: 14 }}>
                  <strong>Entrega:</strong> {b.data_entrega ? formatISODateBR(b.data_entrega) : "A definir"}
                  {b.janela_entrega ? ` · ${b.janela_entrega}` : ""}
                </p>
                <p class="font-mono" style={{ margin: "0 0 10px", fontSize: 14 }}>
                  <strong>Total:</strong> {formatBRL(b.total)}
                </p>
                {b.observacoes && (
                  <p style={{ margin: "0 0 10px", fontSize: 14, whiteSpace: "pre-line" }}>
                    <strong>Observações:</strong> {b.observacoes}
                  </p>
                )}
                {b.credito_origem !== "plano" && b.peso_kg > 0 && b.status !== "entregue" && b.status !== "cancelado" && (
                  <TouchButton
                    style={{ width: "auto", padding: "0 12px", marginBottom: 10 }}
                    onClick={() => usarPlano(b.id)}
                  >
                    Usar plano do cliente
                  </TouchButton>
                )}

                {b.status === "pronto" && (
                  <select
                    class="field"
                    style={{ marginTop: 4, height: 48 }}
                    value={forma[b.id] ?? ""}
                    onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="">Forma de pagamento</option>
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                    <option value="plano">Plano</option>
                  </select>
                )}

                {acoes.length > 0 && (
                  <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    {acoes.map((a) => (
                      <TouchButton
                        key={a.status}
                        style={{ width: "auto", padding: "0 12px" }}
                        onClick={() => mudarStatus(b.id, a.status)}
                      >
                        {a.label}
                      </TouchButton>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
