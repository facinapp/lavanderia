/**
 * Plano do facin: contador mensal de pedidos entregues, carência de 72h,
 * bloqueio só de pedido novo, plano pago, isolamento por tenant e marca.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { bindDatabase } from "./db.ts";
import {
  registrarPedidoEntregue, estadoPlano, definirPlanoManual, mesReferencia,
} from "./lib/plano-facin.ts";
import { PLANO_FACIN } from "./lib/plano-facin-config.ts";

const TETO = PLANO_FACIN.gratis.tetoPedidosEntreguesMes;
const SUPORTE = "segredo-suporte-teste";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: SUPORTE };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) },
    }, env);
    const body = await res.json().catch(() => ({}));
    bindDatabase(db);
    return { res, body: body as Record<string, any> };
  };
  const cadastro = async (slug: string) => {
    const r = await req("/api/auth/cadastro", {
      method: "POST",
      body: JSON.stringify({ email: `${slug}@lava.com`, senha: "senha123", nome_lavanderia: `Lava ${slug}` }),
    });
    assert.equal(r.res.status, 201, JSON.stringify(r.body));
    return { tenant: String(r.body.tenant), auth: { authorization: `Bearer ${r.body.token}` } };
  };
  const pedidoPublico = async (tenant: string) => {
    const svc = await req(`/api/public/servicos?tenant=${tenant}`);
    const camisa = svc.body.servicos.find((s: any) => s.name === "Camisa");
    return req(`/api/public/pedidos?tenant=${tenant}`, {
      method: "POST",
      body: JSON.stringify({
        nome: "Cliente Teste", telefone: "(81) 98888-7777",
        endereco: "Rua Teste, 10", bairro: "Boa Viagem",
        data_coleta: nextWorkday(), janela_coleta: "manha",
        itens: [{ servico_id: camisa.id, quantidade: 1 }],
      }),
    });
  };
  const pedidoId = (tenant: string, identifier: string): number => {
    const row = sqlite.prepare("SELECT id FROM pedidos WHERE tenant_id = ? AND identifier = ?").get(tenant, identifier) as { id: number };
    return Number(row.id);
  };
  const lotarMes = async (tenant: string, quantidade: number, agora = new Date()) => {
    for (let i = 0; i < quantidade; i++) await registrarPedidoEntregue(tenant, 100_000 + i, agora);
  };
  return { req, cadastro, pedidoPublico, pedidoId, lotarMes, sqlite, db };
}

test("plano facin: contador sobe só na entrega e uma única vez por pedido", async () => {
  const { req, cadastro, pedidoPublico, pedidoId } = setup();
  const a = await cadastro("conta-a");
  const criado = await pedidoPublico(a.tenant);
  assert.equal(criado.res.status, 201, JSON.stringify(criado.body));
  const id = pedidoId(a.tenant, criado.body.identifier);

  const inicial = await req("/api/owner/plano", undefined, a.auth);
  assert.equal(inicial.res.status, 200);
  assert.equal(inicial.body.plano, "gratis");
  assert.equal(inicial.body.uso, 0, "criar pedido não conta");
  assert.equal(inicial.body.teto, TETO);

  for (const status of ["lavando", "pronto"]) {
    const r = await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }, a.auth);
    assert.equal(r.res.status, 200, JSON.stringify(r.body));
  }
  assert.equal((await req("/api/owner/plano", undefined, a.auth)).body.uso, 0, "lavando e pronto não contam");

  const entregue = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }),
  }, a.auth);
  assert.equal(entregue.res.status, 200, JSON.stringify(entregue.body));
  assert.equal((await req("/api/owner/plano", undefined, a.auth)).body.uso, 1);

  assert.equal(await registrarPedidoEntregue(a.tenant, id), false, "mesmo pedido não conta de novo");
  const outroMes = new Date(Date.now() + 40 * 86_400_000);
  assert.equal(await registrarPedidoEntregue(a.tenant, id, outroMes), false, "nem em outro mês");
  assert.equal((await req("/api/owner/plano", undefined, a.auth)).body.uso, 1);
});

test("plano facin: virada de mês no fuso de São Paulo zera o contador", async () => {
  const { req, cadastro } = setup();
  const a = await cadastro("virada");
  await req("/api/owner/plano", undefined, a.auth);

  // 31/01 às 23h30 em São Paulo ainda é janeiro, mesmo já sendo fevereiro em UTC.
  const fimJaneiro = new Date("2027-02-01T02:30:00Z");
  assert.equal(mesReferencia(fimJaneiro), "2027-01");
  const inicioFevereiro = new Date("2027-02-01T03:30:00Z");
  assert.equal(mesReferencia(inicioFevereiro), "2027-02");

  for (let i = 1; i <= TETO; i++) await registrarPedidoEntregue(a.tenant, i, fimJaneiro);
  const janeiro = await estadoPlano(a.tenant, fimJaneiro);
  assert.equal(janeiro.uso, TETO);
  assert.equal(janeiro.estado, "carencia");

  const fevereiro = await estadoPlano(a.tenant, inicioFevereiro);
  assert.equal(fevereiro.mes, "2027-02");
  assert.equal(fevereiro.uso, 0);
  assert.equal(fevereiro.estado, "livre");
  assert.equal(fevereiro.pode_criar_pedido, true);

  await registrarPedidoEntregue(a.tenant, TETO + 1, inicioFevereiro);
  assert.equal((await estadoPlano(a.tenant, inicioFevereiro)).uso, 1);
});

test("plano facin: bater o teto abre carência de 72h e nada fica bloqueado", async () => {
  const { req, cadastro, pedidoPublico, lotarMes } = setup();
  const a = await cadastro("teto");
  await req("/api/owner/plano", undefined, a.auth);

  await lotarMes(a.tenant, Math.ceil(TETO * PLANO_FACIN.avisoAntesPercentual));
  assert.equal((await req("/api/owner/plano", undefined, a.auth)).body.estado, "perto_do_teto");

  await lotarMes(a.tenant, TETO);
  const plano = await req("/api/owner/plano", undefined, a.auth);
  assert.equal(plano.body.uso, TETO);
  assert.equal(plano.body.estado, "carencia");
  assert.equal(plano.body.pode_criar_pedido, true);
  assert.ok(plano.body.carencia.horas_restantes > 70 && plano.body.carencia.horas_restantes <= 72);

  const novo = await pedidoPublico(a.tenant);
  assert.equal(novo.res.status, 201, "durante a carência o link público segue recebendo");
});

test("plano facin: fim da carência bloqueia só pedido novo; caixa, entrega e leitura seguem", async () => {
  const { req, cadastro, pedidoPublico, pedidoId, lotarMes, sqlite } = setup();
  const a = await cadastro("bloqueio");
  const aberto = await pedidoPublico(a.tenant);
  assert.equal(aberto.res.status, 201);
  const id = pedidoId(a.tenant, aberto.body.identifier);

  await req("/api/owner/plano", undefined, a.auth);
  await lotarMes(a.tenant, TETO);
  await estadoPlano(a.tenant);
  const inicio = new Date(Date.now() - 73 * 3_600_000).toISOString().replace("T", " ").slice(0, 19);
  sqlite.prepare("UPDATE facin_uso_mensal SET carencia_inicio = ? WHERE tenant_id = ?").run(inicio, a.tenant);

  const plano = await req("/api/owner/plano", undefined, a.auth);
  assert.equal(plano.body.estado, "bloqueado");
  assert.equal(plano.body.pode_criar_pedido, false);

  const publico = await pedidoPublico(a.tenant);
  assert.equal(publico.res.status, 403);
  assert.match(publico.body.error, /WhatsApp/);

  const svc = await req(`/api/public/servicos?tenant=${a.tenant}`);
  const painel = await req("/api/owner/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Balcão", telefone: "(81) 97777-6666", endereco: "Rua B, 1", bairro: "Boa Viagem",
      data_coleta: nextWorkday(), janela_coleta: "tarde",
      itens: [{ servico_id: svc.body.servicos[0].id, quantidade: 1 }],
    }),
  }, a.auth);
  assert.equal(painel.res.status, 403);
  assert.equal(painel.body.codigo, "limite_plano_gratis");

  for (const status of ["lavando", "pronto"]) {
    const r = await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }, a.auth);
    assert.equal(r.res.status, 200, "atendimento em andamento segue");
  }
  const entrega = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "dinheiro" }),
  }, a.auth);
  assert.equal(entrega.res.status, 200, "entregar e receber nunca travam");

  assert.equal((await req("/api/owner/caixa", undefined, a.auth)).res.status, 200);
  assert.equal((await req("/api/owner/resumo", undefined, a.auth)).res.status, 200);
  assert.equal((await req(`/api/owner/pedidos/${id}`, undefined, a.auth)).res.status, 200);
  assert.equal((await req(`/api/public/loja?tenant=${a.tenant}`)).res.status, 200);
});

test("plano facin: pago nunca bloqueia e só o suporte ativa", async () => {
  const { req, cadastro, pedidoPublico, lotarMes } = setup();
  const a = await cadastro("pago");

  const semSegredo = await req("/api/suporte/plano", {
    method: "POST", body: JSON.stringify({ tenant_id: a.tenant, plano: "pago", registrado_por: "x" }),
  }, a.auth);
  assert.equal(semSegredo.res.status, 403, "dono não ativa o próprio plano");

  const ativa = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ tenant_id: a.tenant, plano: "pago", registrado_por: "suporte facin", observacao: "Pix manual conferido" }),
  }, { "x-facin-suporte": SUPORTE });
  assert.equal(ativa.res.status, 200, JSON.stringify(ativa.body));
  assert.equal(ativa.body.plano.plano, "pago");
  assert.equal(ativa.body.plano.origem, "manual");
  assert.ok(ativa.body.plano.ativado_em);

  await lotarMes(a.tenant, TETO * 3);
  const plano = await req("/api/owner/plano", undefined, a.auth);
  assert.equal(plano.body.estado, "ilimitado");
  assert.equal(plano.body.teto, null);
  assert.equal(plano.body.pode_criar_pedido, true);
  assert.equal(plano.body.uso, TETO * 3);
  assert.equal(plano.body.proposta.status, "proposta");

  assert.equal((await pedidoPublico(a.tenant)).res.status, 201);
  const rel = await req("/api/owner/relatorios?de=2026-01-01&ate=2026-12-31", undefined, a.auth);
  assert.equal(rel.res.status, 200);
  const caixa = await req("/api/owner/caixa/periodo?de=2026-01-01&ate=2026-12-31", undefined, a.auth);
  assert.equal(caixa.res.status, 200);
  assert.ok("planos_kg_vendidos" in caixa.body);
});

test("plano facin: recursos do pago ficam fechados no grátis", async () => {
  const { req, cadastro } = setup();
  const a = await cadastro("recursos");
  const rel = await req("/api/owner/relatorios?de=2026-01-01&ate=2026-12-31", undefined, a.auth);
  assert.equal(rel.res.status, 403);
  assert.equal(rel.body.codigo, "recurso_plano_pago");
  const caixa = await req("/api/owner/caixa/periodo?de=2026-01-01&ate=2026-12-31", undefined, a.auth);
  assert.equal(caixa.res.status, 403);

  const taxas = await req("/api/owner/taxas-bairro", undefined, a.auth);
  const faltam = PLANO_FACIN.gratis.limiteTaxasBairro - taxas.body.taxas_bairro.length;
  for (let i = 0; i < faltam; i++) {
    const r = await req("/api/owner/taxas-bairro", { method: "POST", body: JSON.stringify({ bairro: `Bairro ${i}`, taxa: 5 }) }, a.auth);
    assert.equal(r.res.status, 201);
  }
  const alem = await req("/api/owner/taxas-bairro", { method: "POST", body: JSON.stringify({ bairro: "Mais um", taxa: 5 }) }, a.auth);
  assert.equal(alem.res.status, 403);
});

test("plano facin: uso de um tenant não aparece nem afeta outro", async () => {
  const { req, cadastro, pedidoPublico, lotarMes, sqlite } = setup();
  const a = await cadastro("isola-a");
  const b = await cadastro("isola-b");
  await req("/api/owner/plano", undefined, a.auth);
  await lotarMes(a.tenant, TETO);
  await estadoPlano(a.tenant);
  const inicio = new Date(Date.now() - 80 * 3_600_000).toISOString().replace("T", " ").slice(0, 19);
  sqlite.prepare("UPDATE facin_uso_mensal SET carencia_inicio = ? WHERE tenant_id = ?").run(inicio, a.tenant);

  assert.equal((await req("/api/owner/plano", undefined, a.auth)).body.estado, "bloqueado");
  const planoB = await req("/api/owner/plano", undefined, b.auth);
  assert.equal(planoB.body.uso, 0);
  assert.equal(planoB.body.estado, "livre");
  assert.equal((await pedidoPublico(b.tenant)).res.status, 201);

  // Token de B apontando para A é recusado e não devolve uso de ninguém.
  const cruzado = await req(`/api/owner/plano?tenant=${a.tenant}`, undefined, b.auth);
  assert.equal(cruzado.res.status, 401);
  assert.equal(cruzado.body.uso, undefined);

  await definirPlanoManual(b.tenant, "pago", { registradoPor: "teste" });
  assert.equal((await req("/api/owner/plano", undefined, a.auth)).body.plano, "gratis");
});

test("plano facin: marca do facin aparece no grátis e some no pago", async () => {
  const { req, cadastro } = setup();
  const a = await cadastro("marca");
  const gratis = await req(`/api/public/loja?tenant=${a.tenant}`);
  assert.equal(gratis.body.marca_facin, true);
  await definirPlanoManual(a.tenant, "pago", { registradoPor: "teste" });
  const pago = await req(`/api/public/loja?tenant=${a.tenant}`);
  assert.equal(pago.body.marca_facin, false);
});

test("plano facin: Hora de voltar mostra parte da lista no grátis e tudo no pago, com plano por kg vencendo", async () => {
  const { req, cadastro, sqlite } = setup();
  const a = await cadastro("retorno");
  await req("/api/owner/plano", undefined, a.auth);
  const antigo = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const total = PLANO_FACIN.gratis.horaDeVoltarVisiveis + 2;
  for (let i = 0; i < total; i++) {
    const cli = sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, ?, ?)")
      .run(a.tenant, `Cliente ${i}`, `8198888000${i}`);
    sqlite.prepare(
      "INSERT INTO pedidos (tenant_id, identifier, cliente_id, status, data_coleta, entregue_em) VALUES (?, ?, ?, 'entregue', ?, ?)",
    ).run(a.tenant, `OLD-${i}`, Number(cli.lastInsertRowid), antigo, `${antigo} 10:00:00`);
  }
  const plano = sqlite.prepare("SELECT id FROM planos WHERE tenant_id = ? LIMIT 1").get(a.tenant) as { id: number } | undefined;
  const planoId = plano?.id ?? Number(sqlite.prepare("INSERT INTO planos (tenant_id, nome, kg_inclusos, preco) VALUES (?, 'Plano 20 kg', 20, 120)").run(a.tenant).lastInsertRowid);
  const cliPlano = sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Dona Plano', '81977776666')").run(a.tenant);
  const vence = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  sqlite.prepare("INSERT INTO planos_clientes (tenant_id, cliente_id, plano_id, saldo_kg, valido_ate) VALUES (?, ?, ?, 6, ?)")
    .run(a.tenant, Number(cliPlano.lastInsertRowid), planoId, vence);

  const gratis = await req("/api/retencao/retorno", undefined, a.auth);
  assert.equal(gratis.body.lista.length, PLANO_FACIN.gratis.horaDeVoltarVisiveis);
  assert.equal(gratis.body.ocultos, 2);
  assert.equal(gratis.body.lista_completa, false);
  assert.deepEqual(gratis.body.planos_vencendo, []);

  await definirPlanoManual(a.tenant, "pago", { registradoPor: "teste" });
  const pago = await req("/api/retencao/retorno", undefined, a.auth);
  assert.equal(pago.body.lista.length, total);
  assert.equal(pago.body.ocultos, 0);
  assert.equal(pago.body.planos_vencendo.length, 1);
  assert.match(pago.body.planos_vencendo[0].whatsapp_link, /^https:\/\/wa\.me\//);
});
