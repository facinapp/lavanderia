import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono, pedidoInterno } from "./test-helpers.ts";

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
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, sqlite };
}

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nome: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_lavanderia: nome }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@lavanderia.com", "senha123", "Lavanderia Boa Viagem");
  assert.equal(tenant, "lavanderia-boa-viagem");
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`, undefined, auth(token));
  assert.equal(servicos.body.servicos.length, 10);
  const piloto = await req("/api/public/servicos");
  assert.equal(piloto.body.servicos.length, 10);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lavanderia.com", senha: "outra123", nome_lavanderia: "Outra" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lavanderia.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "lavanderia-boa-viagem");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lavanderia.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os dados", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@lavanderia.com", "senha123", "Lavanderia Boa Viagem");
  const servicosTenant = await req(`/api/public/servicos?tenant=${tenant}`);
  const servicoId = (servicosTenant.body.servicos.find((a: any) => a.name === "Camisa") as any).id as number;
  const booked = await req("/api/public/pedidos?tenant=lavanderia-boa-viagem", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-1111",
      endereco: "Rua A, 10", bairro: "Boa Viagem",
      data_coleta: nextWorkday(), janela_coleta: "manha",
      itens: [{ servico_id: servicoId, quantidade: 1 }],
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201, JSON.stringify(booked.body));
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "lava-bv" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "lava-bv");
  const meus = await req(`/api/public/meus-pedidos?telefone=(81) 99999-1111&codigo=${booked.body.codigo}&tenant=lava-bv`);
  assert.equal(meus.body.pedidos.length, 1);
  assert.equal(meus.body.pedidos[0].identifier, "PED-1");
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(token), "x-facin-tenant": "lava-bv" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lavanderia.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "lava-bv");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "lava-bv" });
  assert.equal(bad.res.status, 400);
});

test("fase3: plano mensal debita kg e cancelamento devolve o peso", async () => {
  const { req, sqlite } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Plano", telefone: "(81) 99999-2222",
      endereco: "Rua B, 20", bairro: "Pina",
      data_coleta: date, janela_coleta: "manha",
      itens: [{ servico_id: 3, quantidade: 1 }],
    }),
  });
  assert.equal(booked.res.status, 201);
  const clienteId = pedidoInterno(sqlite, booked.body.identifier).cliente_id as number;
  const compra = await req(`/api/owner/clientes/${clienteId}/plano`, {
    method: "POST",
    body: JSON.stringify({ plano_id: 1, forma_pagamento: "pix" }),
  });
  assert.equal(compra.res.status, 201);
  const comPlano = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Plano", telefone: "(81) 99999-2222",
      endereco: "Rua B, 20", bairro: "Pina",
      data_coleta: date, janela_coleta: "tarde",
      itens: [{ servico_id: 1, quantidade: 3 }],
    }),
  });
  assert.equal(comPlano.res.status, 201);
  // Pedido da vitrine não gasta o plano sozinho: o dono aplica no painel.
  assert.equal(comPlano.body.credito_origem, "avulso");
  assert.equal(comPlano.body.saldo_debitado_kg, 0);
  const usar = await req(`/api/owner/pedidos/${pedidoInterno(sqlite, comPlano.body.identifier).id}/usar-plano`, { method: "POST" });
  assert.equal(usar.res.status, 200, JSON.stringify(usar.body));
  assert.equal(usar.body.saldo_debitado_kg, 3);
  assert.equal(usar.body.total, 8); // só a taxa do bairro Pina
  const deNovo = await req(`/api/owner/pedidos/${pedidoInterno(sqlite, comPlano.body.identifier).id}/usar-plano`, { method: "POST" });
  assert.equal(deNovo.res.status, 400, "o mesmo pedido não gasta o plano duas vezes");
  const planos = await req(`/api/owner/clientes/${clienteId}/planos`);
  assert.equal(planos.body.planos[0].saldo_kg, 7);
  const cancel = await req(`/api/owner/pedidos/${pedidoInterno(sqlite, comPlano.body.identifier).id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  const depois = await req(`/api/owner/clientes/${clienteId}/planos`);
  assert.equal(depois.body.planos[0].saldo_kg, 10);
});

test("fase3: plano cobre parcial — excedente cobrado à parte", async () => {
  const { req, sqlite } = setup();
  const date = nextWorkday();
  const first = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Parcial", telefone: "(81) 99999-3333",
      endereco: "Rua C, 30", bairro: "Centro",
      data_coleta: date, janela_coleta: "manha",
      itens: [{ servico_id: 3, quantidade: 1 }],
    }),
  });
  const clienteId = pedidoInterno(sqlite, first.body.identifier).cliente_id as number;
  await req(`/api/owner/clientes/${clienteId}/plano`, {
    method: "POST",
    body: JSON.stringify({ plano_id: 1, forma_pagamento: "pix" }),
  });
  // Força saldo baixo: pedido de 8 kg com o plano aplicado pelo dono, depois outro de 5 kg
  const oito = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Parcial", telefone: "(81) 99999-3333",
      endereco: "Rua C, 30", bairro: "Centro",
      data_coleta: date, janela_coleta: "manha",
      itens: [{ servico_id: 1, quantidade: 8 }],
    }),
  });
  assert.equal((await req(`/api/owner/pedidos/${pedidoInterno(sqlite, oito.body.identifier).id}/usar-plano`, { method: "POST" })).res.status, 200);
  const publico = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Parcial", telefone: "(81) 99999-3333",
      endereco: "Rua C, 30", bairro: "Centro",
      data_coleta: date, janela_coleta: "tarde",
      itens: [{ servico_id: 1, quantidade: 5 }],
    }),
  });
  assert.equal(publico.res.status, 201);
  const parcial = await req(`/api/owner/pedidos/${pedidoInterno(sqlite, publico.body.identifier).id}/usar-plano`, { method: "POST" });
  assert.equal(parcial.res.status, 200);
  assert.equal(parcial.body.saldo_debitado_kg, 2);
  // 3 kg cobrados (5-2) × 19 = 57 + taxa Centro 10 = 67
  assert.equal(parcial.body.total, 57 + 10);
});

test("fase3: sinal fixo sem Pix configurado fica isento; com sinal, a fila é gerada", async () => {
  const { req, sqlite } = setup();
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 10 }),
  });
  const date = nextWorkday();
  const booked = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Sinal", telefone: "(81) 99999-4444",
      endereco: "Rua D, 40", bairro: "Boa Viagem",
      data_coleta: date, janela_coleta: "manha",
      itens: [{ servico_id: 3, quantidade: 1 }],
    }),
  });
  assert.equal(booked.res.status, 201);
  assert.equal(booked.body.sinal_valor, 10);
  assert.equal(pedidoInterno(sqlite, booked.body.identifier).sinal_status, "isento");
  assert.equal(booked.body.pix_payload, "");
  const fila = await req("/api/lembretes");
  assert.equal(fila.body.fila.length, 3);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "confirmacao").length, 1);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "lembrete").length, 2);
  assert.ok(fila.body.fila[0].whatsapp_link.startsWith("https://wa.me/55"));
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST",
    body: JSON.stringify({ pedido_id: pedidoInterno(sqlite, booked.body.identifier).id }),
  });
  assert.equal(gerar.body.total, 3);
  const fila2 = await req("/api/lembretes");
  assert.equal(fila2.body.fila.length, 3);
  const conf = fila.body.fila.find((f: any) => f.tipo === "confirmacao");
  const enviado = await req(`/api/lembretes/${conf.id}/enviado`, { method: "POST" });
  assert.equal(enviado.res.status, 200);
});

test("fase3: opt-out de WhatsApp não gera fila; retorno lista quem sumiu", async () => {
  const { req, sqlite } = setup();
  const booked = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Sumido", telefone: "(81) 99999-5555",
      endereco: "Rua E, 50", bairro: "Casa Amarela",
      data_coleta: nextWorkday(), janela_coleta: "manha",
      itens: [{ servico_id: 3, quantidade: 1 }],
    }),
  });
  const clienteId = pedidoInterno(sqlite, booked.body.identifier).cliente_id as number;
  const pedidoId = pedidoInterno(sqlite, booked.body.identifier).id as number;
  await req(`/api/owner/clientes/${clienteId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST", body: JSON.stringify({ pedido_id: pedidoId }),
  });
  assert.equal(gerar.body.total, 0);
  await req(`/api/owner/pedidos/${pedidoId}/status`, { method: "PATCH", body: JSON.stringify({ status: "lavando" }) });
  await req(`/api/owner/pedidos/${pedidoId}/status`, { method: "PATCH", body: JSON.stringify({ status: "pronto" }) });
  await req(`/api/owner/pedidos/${pedidoId}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }) });
  const retorno = await req("/api/retencao/retorno");
  assert.equal(retorno.body.lista.length, 0);
  await req(`/api/owner/clientes/${clienteId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: false }),
  });
  const retorno2 = await req("/api/retencao/retorno");
  assert.equal(retorno2.body.lista.length, 0);
});

test("fase3: vitrine /p/<slug> é pública e isolada por tenant", async () => {
  const { req } = setup();
  const { tenant } = await loginAs(req, "dona@lavanderia.com", "senha123", "Lavanderia Boa Viagem");
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.tenant, tenant);
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`);
  assert.equal(servicos.body.servicos.length, 10);
  const authCfg = await req("/api/public/auth-config");
  assert.equal(authCfg.body.google, true);
  assert.equal(authCfg.body.pin, true);
});

test("fase3: aviso de roupa pronta entra na fila ao mudar status", async () => {
  const { req, sqlite } = setup();
  const booked = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Pronto", telefone: "(81) 99999-6666",
      endereco: "Rua F, 60", bairro: "Boa Viagem",
      data_coleta: nextWorkday(), janela_coleta: "manha",
      itens: [{ servico_id: 3, quantidade: 1 }],
    }),
  });
  const id = pedidoInterno(sqlite, booked.body.identifier).id as number;
  await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "lavando" }) });
  await req(`/api/owner/pedidos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "pronto" }) });
  const fila = await req("/api/lembretes");
  assert.ok(fila.body.fila.some((f: any) => f.tipo === "pronto" && f.pedido_id === id));
});
