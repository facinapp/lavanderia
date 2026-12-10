/** Taxas por bairro — lista, cria e edita. */
import { useEffect, useState } from "preact/hooks";
import { api, type TaxaBairro } from "../api";
import { formatBRL } from "../../shared/format";
import {
  ScreenTitle, Card, EmptyState, SkeletonList, ErrorRetry,
  BannerOk, BannerErro, TouchButton,
} from "./ui";

type Modo = "lista" | "criar" | "editar";

export function TaxasView() {
  const [taxas, setTaxas] = useState<TaxaBairro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [modo, setModo] = useState<Modo>("lista");
  const [editando, setEditando] = useState<TaxaBairro | null>(null);
  const [bairro, setBairro] = useState("");
  const [taxa, setTaxa] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ taxas_bairro: TaxaBairro[] }>("GET", "/api/owner/taxas-bairro");
      setTaxas(d.taxas_bairro || []);
    } catch (e) {
      setTaxas([]);
      setErro((e as Error).message || "Não foi possível carregar as taxas.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  function abrirCriar() {
    setOk("");
    setErro("");
    setBairro("");
    setTaxa("");
    setEditando(null);
    setModo("criar");
  }

  function abrirEditar(t: TaxaBairro) {
    setOk("");
    setErro("");
    setEditando(t);
    setBairro(t.bairro);
    setTaxa(String(t.taxa));
    setModo("editar");
  }

  async function salvar() {
    setErro("");
    setOk("");
    const nome = bairro.trim();
    const valor = Number(taxa);
    if (!nome) { setErro("Informe o bairro."); return; }
    if (!Number.isFinite(valor) || valor < 0) { setErro("Informe a taxa de entrega."); return; }
    setSalvando(true);
    try {
      if (modo === "criar") {
        await api("POST", "/api/owner/taxas-bairro", { bairro: nome, taxa: valor });
        setOk("Taxa cadastrada.");
      } else if (editando) {
        await api("PUT", `/api/owner/taxas-bairro/${editando.id}`, { bairro: nome, taxa: valor });
        setOk("Taxa atualizada.");
      }
      setModo("lista");
      await carregar();
    } catch (e) {
      setErro((e as Error).message || "Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  async function remover(id: number) {
    setErro("");
    setOk("");
    try {
      await api("DELETE", `/api/owner/taxas-bairro/${id}`);
      setOk("Taxa removida.");
      setModo("lista");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && taxas.length === 0 && modo === "lista") {
    return (
      <div>
        <ScreenTitle title="Taxas por bairro" subtitle="Valor da entrega por região" />
        <SkeletonList rows={3} />
      </div>
    );
  }

  if (!carregando && erro && taxas.length === 0 && modo === "lista") {
    return (
      <div>
        <ScreenTitle title="Taxas por bairro" />
        <ErrorRetry mensagem={erro} onRetry={carregar} />
      </div>
    );
  }

  if (modo === "criar" || modo === "editar") {
    return (
      <div>
        <ScreenTitle
          title={modo === "criar" ? "Nova taxa" : "Editar taxa"}
          action={
            <TouchButton variant="ghost" style={{ width: "auto" }} onClick={() => setModo("lista")}>
              Voltar
            </TouchButton>
          }
        />
        {erro && <BannerErro>{erro}</BannerErro>}
        <Card>
          <label class="label" htmlFor="tx-bairro">Bairro</label>
          <input id="tx-bairro" class="field" value={bairro} onInput={(e) => setBairro((e.target as HTMLInputElement).value)} placeholder="Boa Viagem" />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="tx-valor">Taxa (R$)</label>
            <input id="tx-valor" class="field" type="number" min={0} step="0.01" value={taxa} onInput={(e) => setTaxa((e.target as HTMLInputElement).value)} />
          </div>
          <TouchButton variant="primary" style={{ marginTop: 20 }} disabled={salvando} onClick={salvar}>
            {salvando ? "Salvando..." : "Salvar"}
          </TouchButton>
          {modo === "editar" && editando && (
            <TouchButton variant="secondary" style={{ marginTop: 10 }} onClick={() => remover(editando.id)}>
              Remover taxa
            </TouchButton>
          )}
        </Card>
      </div>
    );
  }

  return (
    <div>
      <ScreenTitle
        title="Taxas por bairro"
        subtitle="Valor da entrega por região"
        action={
          <TouchButton variant="secondary" style={{ width: "auto", padding: "0 14px" }} onClick={abrirCriar}>
            Nova
          </TouchButton>
        }
      />
      {ok && <BannerOk>{ok}</BannerOk>}
      {erro && <BannerErro>{erro}</BannerErro>}
      {taxas.length === 0 ? (
        <EmptyState
          title="Nenhuma taxa cadastrada"
          body="Defina o valor da entrega por bairro. O pedido soma essa taxa automaticamente."
          actionLabel="Cadastrar taxa"
          onAction={abrirCriar}
        />
      ) : (
        taxas.map((t) => (
          <Card key={t.id} onClick={() => abrirEditar(t)} style={{ cursor: "pointer" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{t.bairro}</p>
              <p class="font-mono" style={{ margin: 0, fontWeight: 600 }}>{formatBRL(t.taxa)}</p>
            </div>
            <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--color-text-muted)" }}>Toque para editar</p>
          </Card>
        ))
      )}
    </div>
  );
}
