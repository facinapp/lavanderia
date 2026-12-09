import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia útil (seg–sáb) a partir de amanhã. */
function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

/** Próximo domingo. */
function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req };
}

const PEDIDO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Cliente", telefone: "(81) 99999-8888",
  endereco: "Rua das Flores, 100", bairro: "Boa Viagem",
  data_coleta: nextWorkday(), janela_coleta: "manha",
  itens: [{ servico_id: 3, quantidade: 2 }],
  ...over,
});

test("API: seed do piloto carrega serviços, planos e taxas", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/servicos");
  assert.equal(res.status, 200);
  assert.equal(body.servicos.length, 10);
  const kg = body.servicos.find((a: any) => a.name === "Lavar e passar");
  assert.equal(kg.price, 19);
  assert.equal(kg.cobranca, "kg");
  const camisa = body.servicos.find((a: any) => a.name === "Camisa");
  assert.equal(camisa.price, 12);
  const planos = await req("/api/public/planos");
  assert.equal(planos.body.planos.length, 2);
  assert.equal(planos.body.planos[0].nome, "Plano 10 kg no mês");
  assert.equal(planos.body.planos[0].kg_inclusos, 10);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
  assert.ok(loja.body.janelas_coleta.length >= 2);
});

test("API: pedido público cria PED-N com itens e total", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(res.status, 201);
  assert.equal(body.identifier, "PED-1");
  assert.equal(body.booking.status, "recebido");
  assert.equal(body.total, 32); // 2 camisas × R$ 12 + taxa Boa Viagem R$ 8
  assert.equal(body.taxa_bairro, 8);
  assert.equal(body.sinal_valor, 0);
  assert.equal(body.pix_payload, "");
  assert.equal(body.credito_origem, "avulso");
  const meus = await req("/api/public/meus-pedidos?telefone=(81) 99999-8888");
  assert.equal(meus.body.pedidos.length, 1);
  assert.equal(meus.body.pedidos[0].identifier, "PED-1");
});

test("API: pedido rejeita telefone sem DDD, domingo fechado e serviço inválido", async () => {
  const { req } = setup();
  const noDdd = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const domingo = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ data_coleta: nextSunday() }) });
  assert.equal(domingo.res.status, 400);
  assert.ok(String(domingo.body.error).includes("não abre"));
  const noSvc = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ itens: [{ servico_id: 99, quantidade: 1 }] }) });
  assert.equal(noSvc.res.status, 400);
  const noEnd = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ endereco: "x" }) });
  assert.equal(noEnd.res.status, 400);
});

test("API: cálculo por peça e por kg no mesmo pedido", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/pedidos", {
    method: "POST",
    body: PEDIDO({
      itens: [
        { servico_id: 1, quantidade: 2.5 }, // lavar e passar 2.5 kg × 19 = 47.5
        { servico_id: 3, quantidade: 1 },   // camisa 12
      ],
    }),
  });
  assert.equal(res.status, 201);
  assert.equal(body.peso_kg, 2.5);
  assert.equal(body.total, 47.5 + 12 + 8); // + taxa Boa Viagem
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/pedidos");
  assert.equal(mine.body.pedidos.length, 1);
  const other = await req("/api/owner/pedidos", undefined, { "x-facin-tenant": "outra-lavanderia" });
  assert.equal(other.body.pedidos.length, 0);
  const svc = await req("/api/owner/servicos", {
    method: "POST",
    body: JSON.stringify({ name: "Serviço da outra", price: 10, cobranca: "peca" }),
  }, { "x-facin-tenant": "outra-lavanderia" });
  assert.equal(svc.res.status, 201);
  const mineSvc = await req("/api/public/servicos");
  assert.ok(!mineSvc.body.servicos.some((a: any) => a.name === "Serviço da outra"));
});

test("API: transições de status do pedido até entregue", async () => {
  const { req } = setup();
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  const id = created.body.booking.id as number;
  const skip = await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }) });
  assert.equal(skip.res.status, 400);
  const lavando = await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "lavando" }) });
  assert.equal(lavando.res.status, 200);
  assert.equal(lavando.body.booking.status, "lavando");
  assert.ok(lavando.body.booking.lavando_em);
  const pronto = await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "pronto" }) });
  assert.equal(pronto.res.status, 200);
  const noPay = await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue" }) });
  assert.equal(noPay.res.status, 400);
  const done = await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }) });
  assert.equal(done.res.status, 200);
  assert.equal(done.body.booking.status, "entregue");
  assert.equal(done.body.booking.forma_pagamento, "pix");
  const back = await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "lavando" }) });
  assert.equal(back.res.status, 400);
});

test("API: coleta e entrega com janela no resumo do dia", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ data_coleta: date, janela_coleta: "tarde" }) });
  assert.equal(created.res.status, 201);
  assert.equal(created.body.booking.janela_coleta, "tarde");
  const resumo = await req(`/api/owner/resumo?data=${date}`);
  assert.equal(resumo.body.coletas.length, 1);
  assert.equal(resumo.body.coletas[0].janela_coleta, "tarde");
});

test("API: caixa do dia soma entregas pagas por forma de pagamento", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ data_coleta: date }) });
  const id = created.body.booking.id as number;
  await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "lavando" }) });
  await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "pronto" }) });
  const before = await req(`/api/owner/caixa?data=${isoOf(new Date())}`);
  assert.equal(before.body.total, 0);
  await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }) });
  const after = await req(`/api/owner/caixa?data=${isoOf(new Date())}`);
  assert.equal(after.body.total, 32);
  assert.equal(after.body.por_forma.pix, 32);
  assert.equal(after.body.pedidos, 1);
});

test("API: privacidade e health respondem", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-lavanderia");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

test("guarda: com AUD placeholder, /api/owner/* segue em modo piloto aberto", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
});

test("guarda: com Access configurado, /api/owner/* sem JWT é 401; rotas públicas seguem 200", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 401);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.servicos.length, 10);
  const health = await req("/api/health");
  assert.equal(health.res.status, 200);
});

test("guarda: sem Access configurado, rotas do dono seguem em modo piloto aberto", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const planos = await req("/api/owner/planos");
  assert.equal(planos.res.status, 200);
});
