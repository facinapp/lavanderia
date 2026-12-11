/**
 * Estrutura do painel Onda 3: um arquivo por tela + primitivas,
 * sem implementação monolítica em app.tsx.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)));

const TELAS: Array<{ file: string; exportName: string }> = [
  { file: "components/hoje-view.tsx", exportName: "HojeView" },
  { file: "components/pedidos-view.tsx", exportName: "PedidosView" },
  { file: "components/clientes-view.tsx", exportName: "ClientesView" },
  { file: "components/servicos-view.tsx", exportName: "ServicosView" },
  { file: "components/planos-view.tsx", exportName: "PlanosView" },
  { file: "components/taxas-view.tsx", exportName: "TaxasView" },
  { file: "components/caixa-view.tsx", exportName: "CaixaView" },
  { file: "components/lembretes-view.tsx", exportName: "LembretesView" },
  { file: "components/messages-view.tsx", exportName: "MessagesView" },
  { file: "components/settings-view.tsx", exportName: "SettingsView" },
  { file: "components/login-view.tsx", exportName: "LoginView" },
  { file: "components/relatorios-view.tsx", exportName: "RelatoriosView" },
  { file: "components/plano-facin.tsx", exportName: "PlanoFacinView" },
  { file: "components/ui.tsx", exportName: "EmptyState" },
];

test("client: cada tela do painel vive em components/ com export nomeado", () => {
  for (const t of TELAS) {
    const path = join(root, t.file);
    assert.equal(existsSync(path), true, `faltando ${t.file}`);
    const src = readFileSync(path, "utf8");
    assert.match(src, new RegExp(`export function ${t.exportName}\\b`), `${t.file} deve exportar ${t.exportName}`);
  }
});

test("client: ui.tsx expõe empty, skeleton e erro com retry", () => {
  const src = readFileSync(join(root, "components/ui.tsx"), "utf8");
  for (const name of ["EmptyState", "SkeletonList", "ErrorRetry", "Card", "ScreenTitle", "StatusPill"]) {
    assert.match(src, new RegExp(`export function ${name}\\b`), `ui.tsx deve exportar ${name}`);
  }
});

test("client: app.tsx é casca de navegação (Mais + telas importadas)", () => {
  const src = readFileSync(join(root, "app.tsx"), "utf8");
  assert.ok(src.length < 12_000, "app.tsx voltou a crescer demais; deve ser só a casca");
  assert.match(src, /Mais/);
  assert.match(src, /mais-sheet|MAIS_ITENS/);
  for (const name of [
    "HojeView", "PedidosView", "ClientesView", "ServicosView", "PlanosView",
    "TaxasView", "CaixaView", "LembretesView", "MessagesView", "SettingsView",
  ]) {
    assert.match(src, new RegExp(`import \\{ ${name} \\}`), `app.tsx deve importar ${name}`);
    assert.doesNotMatch(src, new RegExp(`function ${name}\\b`), `app.tsx não deve definir ${name}`);
  }
  assert.doesNotMatch(src, /function Hoje\b/);
  assert.doesNotMatch(src, /function PedidosTab\b/);
  assert.doesNotMatch(src, /function ClientesTab\b/);
  assert.doesNotMatch(src, /function CaixaTab\b/);
});

test("client: menu Mais lista todos os módulos com nome próprio", () => {
  const src = readFileSync(join(root, "app.tsx"), "utf8");
  for (const label of [
    "Serviços",
    "Planos mensais",
    "Taxas por bairro",
    "Lembretes",
    "Mensagens",
    "Relatórios",
    "Plano do facin",
    "Ajustes",
  ]) {
    assert.ok(src.includes(`"${label}"`) || src.includes(`'${label}'`), `menu Mais deve ter "${label}"`);
  }
});

test("client: páginas públicas mostram a linha do facin só quando a loja pede (plano grátis)", () => {
  const marca = readFileSync(join(root, "public/marca-facin.tsx"), "utf8");
  assert.match(marca, /Coleta pedida com o facin/);
  assert.match(marca, /if \(!props\.visivel\) return null/);
  for (const file of ["public/vitrine.tsx", "public/agendar.tsx"]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.match(src, /marca_facin/, `${file} deve ler marca_facin da loja`);
    assert.match(src, /<MarcaFacin visivel=\{marca\} \/>/, `${file} deve renderizar a linha do facin`);
    assert.doesNotMatch(src, />facin\.app</, `${file} não deve fixar a marca no cabeçalho`);
  }
});
