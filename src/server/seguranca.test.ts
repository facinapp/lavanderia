import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outra lavanderia. Aqui o pedido vai SEM o token
// automático dos outros testes: cada chamada leva só o que o teste passa.

/** Próximo dia aberto (seg–sáb, padrão do seed) a partir de amanhã. */
function proximoDiaAberto(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

let contas = 0;
async function criarLavanderia(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const email = `dona${n}@lavanderia.com`;
  const r = await req("POST", "/api/auth/cadastro", {
    email, senha: "senha123", nome_lavanderia: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function servicoPorPeca(req: ReturnType<typeof setup>["req"], tenant: string): Promise<number> {
  const s = await req("GET", `/api/public/servicos?tenant=${tenant}`);
  const peca = (s.body.servicos as Array<{ id: number; cobranca: string; price: number }>).find((x) => x.cobranca === "peca" && x.price > 0);
  assert.ok(peca, "seed sem serviço por peça");
  return peca!.id;
}

function pedido(servicoId: number, over: Record<string, unknown> = {}) {
  return {
    nome: "Cliente Teste", telefone: "(81) 99999-0000",
    endereco: "Rua das Flores, 100", bairro: "Centro",
    data_coleta: proximoDiaAberto(), janela_coleta: "manha",
    itens: [{ servico_id: servicoId, quantidade: 1 }],
    ...over,
  };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail da dona não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: "a@b.com" }) });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarLavanderia(req, "Lavanderia da Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outra lavanderia dá 404; lavanderia cadastrada sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "lavanderia-alheia" });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarLavanderia(req, "Lavanderia Alvo");
  const ataque = await req("POST", "/api/owner/setup?tenant=" + vitima.tenant, { pin: "1234" });
  assert.equal(ataque.status, 401);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN da lavanderia foi criado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com a instalação já tendo dono, o `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Logada na conta, a dona cria o PIN dela (uma vez).
  const daConta = await req("POST", "/api/owner/setup", { pin: "4321" }, vitima.auth);
  assert.equal(daConta.status, 200);
  const deNovo = await req("POST", "/api/owner/setup", { pin: "9999" }, vitima.auth);
  assert.equal(deNovo.status, 409);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outra lavanderia também", async () => {
  const { req } = setup();
  assert.equal((await req("GET", "/api/owner/resumo")).status, 401);
  const a = await criarLavanderia(req, "Lavanderia A");
  const b = await criarLavanderia(req, "Lavanderia B");
  assert.equal((await req("GET", "/api/owner/clientes", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", `/api/owner/pedidos?tenant=${a.tenant}`)).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("POST", "/api/auth/slug", { slug: "tomada" }, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/clientes", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal((await req("GET", "/api/owner/clientes", undefined, a.auth)).status, 200);
});

test("auth: /api/auth/tenants e o login pelo Access não existem mais", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Enumera");
  const outra = await criarLavanderia(req, "Lavanderia Vizinha");
  const r = await req("POST", "/api/auth/tenants", { email: outra.email, nome_lavanderia: "Qualquer" }, loja.auth);
  assert.equal(r.status, 404);
  assert.equal(r.body.tenant, undefined, "devolveu o tenant de outro e-mail");
  const terceiro = await req("POST", "/api/auth/tenants", { email: "terceiro@x.com", nome_lavanderia: "Squat" }, loja.auth);
  assert.equal(terceiro.status, 404);
  const conta = sqlite.prepare("SELECT COUNT(*) as n FROM tenant_contas WHERE email = 'terceiro@x.com'").get() as { n: number };
  assert.equal(conta.n, 0, "criou conta para e-mail de terceiro");
  assert.equal((await req("POST", "/api/auth/access/token", {})).status, 401);
  assert.equal((await req("POST", "/api/auth/access/token", {}, loja.auth)).status, 404);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "2468" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "2468" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const loja = await criarLavanderia(req, "Lavanderia Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_lavanderia: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_lavanderia: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("senha: hash novo é PBKDF2 e o antigo (SHA-256) vira PBKDF2 no próximo login", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Hash");
  const novo = sqlite.prepare("SELECT senha_hash FROM tenant_contas WHERE email = ?").get(loja.email) as { senha_hash: string };
  assert.ok(novo.senha_hash.startsWith("pbkdf2$"));
  // Hash antigo: sal + SHA-256 de "sal:senha".
  const sal = "00112233445566778899aabbccddeeff";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${sal}:senha123`));
  const legado = `${sal}$${Buffer.from(digest).toString("hex")}`;
  sqlite.prepare("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?").run(legado, loja.email);
  assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 200);
  const depois = sqlite.prepare("SELECT senha_hash FROM tenant_contas WHERE email = ?").get(loja.email) as { senha_hash: string };
  assert.ok(depois.senha_hash.startsWith("pbkdf2$"));
});

test("isolamento: cliente de outra lavanderia no corpo é recusado e nomes alheios não vazam nos JOINs", async () => {
  const { req, sqlite } = setup();
  const a = await criarLavanderia(req, "Lavanderia Isola A");
  const b = await criarLavanderia(req, "Lavanderia Isola B");
  const svcA = await servicoPorPeca(req, a.tenant);
  const svcB = await servicoPorPeca(req, b.tenant);

  const deB = await req("POST", `/api/public/pedidos?tenant=${b.tenant}`, pedido(svcB, { nome: "Cliente Secreta B", telefone: "(81) 98888-0001" }));
  assert.equal(deB.status, 201, JSON.stringify(deB.body));
  const clienteB = sqlite.prepare("SELECT id FROM clientes WHERE tenant_id = ? AND name = 'Cliente Secreta B'").get(b.tenant) as { id: number };

  // Mensagem do painel de A para o cliente de B: recusada, nada gravado.
  const msg = await req("POST", "/api/mensagens", { titulo: "Oi", mensagem: "Olá {nome}", cliente_id: clienteB.id }, a.auth);
  assert.equal(msg.status, 404);
  const gravadas = sqlite.prepare("SELECT COUNT(*) as n FROM mensagens_agendadas WHERE tenant_id = ?").get(a.tenant) as { n: number };
  assert.equal(gravadas.n, 0);
  // Pedido de A com o serviço de B: recusado.
  const comServicoB = await req("POST", `/api/public/pedidos?tenant=${a.tenant}`, pedido(svcB));
  assert.equal(comServicoB.status, 400);
  // Plano de A vendido ao cliente de B: recusado.
  const plano = await req("POST", `/api/owner/clientes/${clienteB.id}/plano`, { plano_id: 1, forma_pagamento: "pix" }, a.auth);
  assert.equal(plano.status, 404);

  // Uma linha antiga de A que aponte para o cliente/serviço de B não mostra o nome dele no painel de A.
  const deA = await req("POST", `/api/public/pedidos?tenant=${a.tenant}`, pedido(svcA, { telefone: "(81) 98888-0002" }));
  assert.equal(deA.status, 201, JSON.stringify(deA.body));
  sqlite.prepare("UPDATE servicos SET name = 'Serviço Secreto B' WHERE id = ?").run(svcB);
  sqlite.prepare("UPDATE pedidos SET cliente_id = ? WHERE tenant_id = ? AND identifier = ?").run(clienteB.id, a.tenant, deA.body.identifier);
  sqlite.prepare("UPDATE pedido_itens SET servico_id = ? WHERE tenant_id = ?").run(svcB, a.tenant);
  const lista = await req("GET", "/api/owner/pedidos", undefined, a.auth);
  assert.equal(lista.status, 200);
  assert.ok(!JSON.stringify(lista.body).includes("Cliente Secreta B"), "nome do cliente de outra lavanderia vazou");
  const detalhe = await req("GET", `/api/owner/pedidos/${deA.body.booking.id}`, undefined, a.auth);
  assert.equal(detalhe.status, 200);
  assert.ok(!JSON.stringify(detalhe.body).includes("Cliente Secreta B"));
  assert.ok(!JSON.stringify(detalhe.body).includes("Serviço Secreto B"), "serviço de outra lavanderia vazou");
});

test("público: meus pedidos pelo telefone não devolve endereço, nome, observações nem valores", async () => {
  const { req } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Privada");
  const svc = await servicoPorPeca(req, loja.tenant);
  const r = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777",
    endereco: "Rua Escondida, 42", bairro: "Bairro Sigiloso", observacoes: "portão azul, cachorro bravo",
  }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const meus = await req("GET", `/api/public/meus-pedidos?telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.pedidos.length, 1);
  const texto = JSON.stringify(meus.body);
  for (const proibido of ["Escondida", "Sigiloso", "Maria Sigilo", "81988887777", "portão", "observacoes", "total", "sinal_pix", "endereco"]) {
    assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  }
  assert.equal(meus.body.pedidos[0].identifier, r.body.identifier);
  // Cancelar exige o número do pedido E o telefone.
  const outroTel = await req("POST", `/api/public/pedidos/${r.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 97777-0000" });
  assert.equal(outroTel.status, 404);
  const ok = await req("POST", `/api/public/pedidos/${r.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 98888-7777" });
  assert.equal(ok.status, 200);
});

test("pix: lavanderia cadastrada nunca usa o Pix do Worker; usa o dela", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE" });
  const loja = await criarLavanderia(req, "Lavanderia Pix");
  assert.equal((await req("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 5 }, loja.auth)).status, 200);
  const svc = await servicoPorPeca(req, loja.tenant);
  const semPix = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { telefone: "(81) 97777-0001" }));
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, loja.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dona@lavapix.com", pix_nome: "Lava Pix", pix_cidade: "RECIFE" }, loja.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { telefone: "(81) 97777-0002" }));
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix_payload).includes("dona@lavapix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));
  assert.equal((await req("GET", `/api/public/loja?tenant=${loja.tenant}`)).body.pix.configurado, true);

  // O piloto `default` segue com o Pix do Worker enquanto não cadastra o dele.
  const piloto = await req("GET", "/api/public/loja");
  assert.equal(piloto.body.pix.configurado, true);
});

test("nome: FACIN_SHOP_NAME do Worker não troca o nome de uma lavanderia cadastrada", async () => {
  const { req } = setup({ FACIN_SHOP_NAME: "Lavanderia Piloto" });
  const loja = await criarLavanderia(req, "Lavanderia Própria");
  const resumo = await req("GET", "/api/owner/resumo", undefined, loja.auth);
  assert.equal(resumo.body.shopName, "Lavanderia Própria");
  const cfg = await req("GET", `/api/public/auth-config?tenant=${loja.tenant}`);
  assert.equal(cfg.body.shopName, "Lavanderia Própria");
});

test("identificador: pedidos ao mesmo tempo na mesma lavanderia não repetem o PED-N", async () => {
  const { req } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Corrida");
  const outra = await criarLavanderia(req, "Lavanderia Corrida 2");
  const svc = await servicoPorPeca(req, loja.tenant);
  const svc2 = await servicoPorPeca(req, outra.tenant);
  const pedidos = [0, 1, 2, 3, 4, 5].map((i) => req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { telefone: `(81) 96666-000${i}` })));
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const daOutra = await req("POST", `/api/public/pedidos?tenant=${outra.tenant}`, pedido(svc2));
  assert.equal(daOutra.status, 201);
  const ids = [...respostas.map((r) => r.body.identifier as string), daOutra.body.identifier as string];
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: o dono não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarLavanderia(req, "Lavanderia Plano");
  const dono = await req("POST", "/api/owner/plano", { plano: "pago" }, loja.auth);
  assert.equal(dono.status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "gratis");
  const corpo = { tenant_id: loja.tenant, plano: "pago", registrado_por: "suporte" };
  const semSegredo = await req("POST", "/api/suporte/plano", corpo, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 403);
  const suporte = await req("POST", "/api/suporte/plano", corpo, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "pago");
});

test("endereço: troca uma vez só, leva plano, uso e pedidos junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarLavanderia(req, "Lavanderia Endereço");
  const svc = await servicoPorPeca(req, loja.tenant);
  const r = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc));
  assert.equal(r.status, 201);
  // Marca o pedido como entregue para contar no uso do mês.
  const id = r.body.booking.id as number;
  for (const status of ["coletado", "lavando", "pronto"]) {
    await req("PATCH", `/api/owner/pedidos/${id}/status`, { status }, loja.auth);
  }
  const entregue = await req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "entregue", forma_pagamento: "pix" }, loja.auth);
  assert.equal(entregue.status, 200, JSON.stringify(entregue.body));
  // Visitas e pedidos públicos com ?tenant=<endereço livre> deixam linhas
  // soltas: não podem quebrar a troca nem cair dentro da lavanderia.
  await req("GET", "/api/public/loja?tenant=endereco-novo");
  sqlite.prepare("INSERT INTO facin_uso_mensal (tenant_id, metrica, mes, quantidade) VALUES ('endereco-novo', 'pedidos_entregues', strftime('%Y-%m', 'now'), 7)").run();
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome) VALUES ('endereco-novo', 'Intrusa')").run();
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES ('endereco-novo', 'Cliente Intrusa', '81911112222')").run();
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["facin_uso_mensal", "facin_uso_registros", "pedidos", "pedido_itens", "owner_auth", "configuracoes", "tenant_contas"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(loja.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT SUM(quantidade) as quantidade FROM facin_uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { quantidade: number };
  assert.equal(uso.quantidade, 1);
  const intrusa = sqlite.prepare("SELECT COUNT(*) as n FROM clientes WHERE tenant_id = 'endereco-novo' AND name = 'Cliente Intrusa'").get() as { n: number };
  assert.equal(intrusa.n, 0, "linha solta do endereço novo caiu dentro da lavanderia");
  const nome = sqlite.prepare("SELECT nome FROM configuracoes WHERE tenant_id = 'endereco-novo'").get() as { nome: string };
  assert.equal(nome.nome, "Lavanderia Endereço");
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  assert.equal((await req("GET", "/api/owner/pedidos", undefined, novoAuth)).body.pedidos.length, 1);
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarLavanderia(req, "Lavanderia Paga");
  await req("POST", "/api/suporte/plano", { tenant_id: paga.tenant, plano: "pago", registrado_por: "suporte" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);
});
