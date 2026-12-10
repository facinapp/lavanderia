/**
 * Correção de produção: token da conta valida na guarda do dono.
 * Cadastro e login criam owner_auth.jwt_secret; o token acessa rotas
 * do dono; tenant A não lê dados do tenant B.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { get } from "./db.ts";

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_TENANT_ID: "default", ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(headers ?? {}) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, db };
}

test("auth: cadastro cria owner_auth e o token acessa rota do dono com 200", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@lava.com",
      senha: "senha123",
      nome_lavanderia: "Lavanderia Boa Vista",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  assert.ok(cad.body.token);
  assert.equal(cad.body.tenant, "lavanderia-boa-vista");

  const authRow = await get<{ pin_hash: string; jwt_secret: string }>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [cad.body.tenant],
  );
  assert.ok(authRow);
  assert.equal(authRow!.pin_hash, "");
  assert.ok(authRow!.jwt_secret.length >= 32);

  // Sem header de tenant: o claim do Bearer resolve o tenant (não cai em default).
  const resumo = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(resumo.res.status, 200, JSON.stringify(resumo.body));
  assert.equal(resumo.body.shopName, "Lavanderia Boa Vista");

  const settings = await req("/api/settings", undefined, {
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(settings.res.status, 200);
});

test("auth: login garante owner_auth e o token acessa rota do dono com 200", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dono@lava.com",
      senha: "senha123",
      nome_lavanderia: "Lava Centro",
    }),
  });
  assert.equal(cad.res.status, 201);

  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dono@lava.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "lava-centro");
  assert.ok(login.body.token);

  const me = await req("/api/owner/me", undefined, {
    authorization: `Bearer ${login.body.token}`,
  });
  assert.equal(me.res.status, 200);
  assert.equal(me.body.tenant, "lava-centro");

  const pedidos = await req("/api/owner/pedidos", undefined, {
    authorization: `Bearer ${login.body.token}`,
  });
  assert.equal(pedidos.res.status, 200);
  assert.ok(Array.isArray(pedidos.body.pedidos));
});

test("auth: token do tenant A não acessa dados do tenant B", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "a@lava.com",
      senha: "senha123",
      nome_lavanderia: "Lava Alfa",
    }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "b@lava.com",
      senha: "senha123",
      nome_lavanderia: "Lava Beta",
    }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);

  // Cria um serviço só no tenant B.
  const svc = await req("/api/owner/servicos", {
    method: "POST",
    body: JSON.stringify({ name: "Serviço secreto Beta", price: 99, cobranca: "peca" }),
  }, {
    authorization: `Bearer ${b.body.token}`,
    "x-facin-tenant": b.body.tenant,
  });
  assert.equal(svc.res.status, 201);

  // Token A com header do tenant B: a assinatura é do segredo de A, não de B.
  const cruzado = await req("/api/owner/servicos", undefined, {
    authorization: `Bearer ${a.body.token}`,
    "x-facin-tenant": b.body.tenant,
  });
  assert.equal(cruzado.res.status, 401);

  // Token A no próprio tenant: não vê o serviço de B.
  const listaA = await req("/api/owner/servicos", undefined, {
    authorization: `Bearer ${a.body.token}`,
  });
  assert.equal(listaA.res.status, 200);
  assert.ok(!listaA.body.servicos.some((s: any) => s.name === "Serviço secreto Beta"));

  // Público de A não lista o serviço de B.
  const pubA = await req(`/api/public/servicos?tenant=${a.body.tenant}`);
  assert.ok(!pubA.body.servicos.some((s: any) => s.name === "Serviço secreto Beta"));
  const pubB = await req(`/api/public/servicos?tenant=${b.body.tenant}`);
  assert.ok(pubB.body.servicos.some((s: any) => s.name === "Serviço secreto Beta"));
});

test("auth: loja pública do tenant mostra o nome real, não o piloto", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "nome@lava.com",
      senha: "senha123",
      nome_lavanderia: "Lavanderia Recife",
    }),
  });
  assert.equal(cad.res.status, 201);
  const loja = await req(`/api/public/loja?tenant=${cad.body.tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.tenant, cad.body.tenant);
  assert.equal(loja.body.nome, "Lavanderia Recife");
  const servicos = await req(`/api/public/servicos?tenant=${cad.body.tenant}`);
  assert.equal(servicos.body.servicos.length, 10);
});
