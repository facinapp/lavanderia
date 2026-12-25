/**
 * Fluxo público do tenant + desempenho do caminho principal.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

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
  const env = { DB: db as never, FACIN_TENANT_ID: "default" };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

test("fluxo: público do tenant lista só os itens dele e confirma contra o tenant", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "fluxo-a@lava.com", senha: "senha123", nome_lavanderia: "Fluxo Alfa" }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "fluxo-b@lava.com", senha: "senha123", nome_lavanderia: "Fluxo Beta" }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);

  await req("/api/owner/servicos", {
    method: "POST",
    body: JSON.stringify({ name: "Só na Beta", price: 40, cobranca: "peca" }),
  }, { authorization: `Bearer ${b.body.token}` });

  const lojaA = await req(`/api/public/loja?tenant=${a.body.tenant}`);
  assert.equal(lojaA.body.nome, "Fluxo Alfa");
  const svcA = await req(`/api/public/servicos?tenant=${a.body.tenant}`);
  assert.ok(!svcA.body.servicos.some((s: any) => s.name === "Só na Beta"));
  const camisa = svcA.body.servicos.find((s: any) => s.name === "Camisa");
  assert.ok(camisa);

  const svcB = await req(`/api/public/servicos?tenant=${b.body.tenant}`);
  const soNaBeta = svcB.body.servicos.find((s: any) => s.name === "Só na Beta");
  assert.ok(soNaBeta);

  // Confirmação no tenant A rejeita serviço do tenant B.
  const cruzado = await req(`/api/public/pedidos?tenant=${a.body.tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 98888-7777",
      endereco: "Rua Fluxo, 10", bairro: "Boa Viagem",
      data_coleta: nextWorkday(), janela_coleta: "manha",
      itens: [{ servico_id: soNaBeta.id, quantidade: 1 }],
    }),
  });
  assert.equal(cruzado.res.status, 400);

  const ok = await req(`/api/public/pedidos?tenant=${a.body.tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 98888-7777",
      endereco: "Rua Fluxo, 10", bairro: "Boa Viagem",
      data_coleta: nextWorkday(), janela_coleta: "manha",
      itens: [{ servico_id: camisa.id, quantidade: 1 }],
    }),
  });
  assert.equal(ok.res.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.identifier, "PED-1");

  const cancel = await req(`/api/public/pedidos/${ok.body.identifier}/cancelar?tenant=${a.body.tenant}`, {
    method: "POST",
    body: JSON.stringify({ telefone: "(81) 98888-7777", codigo: ok.body.codigo }),
  });
  assert.equal(cancel.res.status, 200);

  const painel = await req("/api/owner/pedidos", undefined, {
    authorization: `Bearer ${a.body.token}`,
  });
  assert.equal(painel.res.status, 200);
  assert.equal(painel.body.pedidos[0].status, "cancelado");
});

test("fluxo: caminho público principal responde em menos de 2s", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "perf@lava.com", senha: "senha123", nome_lavanderia: "Lava Perf" }),
  });
  assert.equal(cad.res.status, 201);
  const tenant = cad.body.tenant as string;
  const svc = await req(`/api/public/servicos?tenant=${tenant}`);
  const camisa = svc.body.servicos.find((s: any) => s.name === "Camisa");
  const started = performance.now();
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`);
  const pedido = await req(`/api/public/pedidos?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Perf", telefone: "(81) 97777-6666",
      endereco: "Rua Perf, 1", bairro: "Pina",
      data_coleta: nextWorkday(), janela_coleta: "tarde",
      itens: [
        { servico_id: camisa.id, quantidade: 2 },
        { servico_id: servicos.body.servicos.find((s: any) => s.name === "Calça").id, quantidade: 1 },
      ],
    }),
  });
  const painel = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${cad.body.token}`,
  });
  const elapsed = performance.now() - started;
  assert.equal(loja.res.status, 200);
  assert.equal(servicos.res.status, 200);
  assert.equal(pedido.res.status, 201, JSON.stringify(pedido.body));
  assert.equal(painel.res.status, 200);
  assert.ok(elapsed < 2000, `fluxo demorou ${Math.round(elapsed)}ms`);
});
