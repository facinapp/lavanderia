import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { pedidoInterno } from "./test-helpers.ts";
import { LIMITE_PUBLICO, LIMITE_CONSULTA } from "./core/limite.ts";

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

// O primeiro PIN do piloto só sai pelo suporte (FACIN_SUPORTE_TOKEN).
const SUPORTE = "segredo-do-suporte";
const PELO_SUPORTE = { "x-facin-suporte": SUPORTE };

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
  // Logada na conta, a dona cria o PIN dela confirmando a senha (o token
  // sozinho não basta) e com 6 a 8 dígitos.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "432198" }, vitima.auth)).status, 401);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "4321", senha: "senha123" }, vitima.auth)).status, 400);
  const daConta = await req("POST", "/api/owner/setup", { pin: "432198", senha: "senha123" }, vitima.auth);
  assert.equal(daConta.status, 200);
  // Trocar exige o PIN atual (ou a senha); só o token, não.
  const deNovo = await req("POST", "/api/owner/setup", { pin: "999999" }, { ...vitima.auth, authorization: `Bearer ${daConta.body.token}` });
  assert.equal(deNovo.status, 401);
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
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810" }, PELO_SUPORTE)).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246810" }, { "cf-connecting-ip": "203.0.113.10" });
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
  const detalhe = await req("GET", `/api/owner/pedidos/${pedidoInterno(sqlite, deA.body.identifier).id}`, undefined, a.auth);
  assert.equal(detalhe.status, 200);
  assert.ok(!JSON.stringify(detalhe.body).includes("Cliente Secreta B"));
  assert.ok(!JSON.stringify(detalhe.body).includes("Serviço Secreto B"), "serviço de outra lavanderia vazou");
});

test("público: consultar e cancelar exigem o código do pedido E o telefone; só o telefone não lista nada", async () => {
  const { req } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Privada");
  const svc = await servicoPorPeca(req, loja.tenant);
  const r = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777",
    endereco: "Rua Escondida, 42", bairro: "Bairro Sigiloso", observacoes: "portão azul, cachorro bravo",
  }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const codigo = String(r.body.codigo);
  assert.match(codigo, /^[A-Z2-9]{8}$/);
  // Só o telefone: nada (antes devolvia o PED-N, que bastava para cancelar).
  const soTelefone = await req("GET", `/api/public/meus-pedidos?telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(soTelefone.status, 400);
  assert.equal(soTelefone.body.pedidos, undefined);
  const codigoErrado = await req("GET", `/api/public/meus-pedidos?telefone=81988887777&codigo=ABCDEFGH&tenant=${loja.tenant}`);
  assert.deepEqual(codigoErrado.body.pedidos, []);
  const outroTelefone = await req("GET", `/api/public/meus-pedidos?telefone=81977770000&codigo=${codigo}&tenant=${loja.tenant}`);
  assert.deepEqual(outroTelefone.body.pedidos, []);
  const meus = await req("GET", `/api/public/meus-pedidos?telefone=81988887777&codigo=${codigo.toLowerCase()}&tenant=${loja.tenant}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.pedidos.length, 1);
  const texto = JSON.stringify(meus.body);
  for (const proibido of ["Escondida", "Sigiloso", "Maria Sigilo", "81988887777", "portão", "observacoes", "total", "sinal_pix", "endereco", codigo]) {
    assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  }
  assert.equal(meus.body.pedidos[0].identifier, r.body.identifier);
  // Cancelar: número + telefone não basta; precisa do código.
  const semCodigo = await req("POST", `/api/public/pedidos/${r.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 98888-7777" });
  assert.equal(semCodigo.status, 400);
  const outroTel = await req("POST", `/api/public/pedidos/${r.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 97777-0000", codigo });
  assert.equal(outroTel.status, 404);
  const ok = await req("POST", `/api/public/pedidos/${r.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 98888-7777", codigo });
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
  const id = pedidoInterno(sqlite, r.body.identifier).id as number;
  for (const status of ["coletado", "lavando", "pronto"]) {
    await req("PATCH", `/api/owner/pedidos/${id}/status`, { status }, loja.auth);
  }
  const entregue = await req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "entregue", forma_pagamento: "pix" }, loja.auth);
  assert.equal(entregue.status, 200, JSON.stringify(entregue.body));
  // A vitrine de um endereço que não existe responde 404 e não cria nada.
  assert.equal((await req("GET", "/api/public/loja?tenant=endereco-novo")).status, 404);
  // Única linha solta que pode existir: o plano grátis criado sozinho por
  // uma sincronização. Ela sai; qualquer outra linha deixa o endereço ocupado.
  sqlite.prepare("INSERT INTO facin_plano_tenant (tenant_id) VALUES ('endereco-novo')").run();
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["facin_uso_mensal", "facin_uso_registros", "pedidos", "pedido_itens", "owner_auth", "configuracoes", "tenant_contas"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(loja.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT SUM(quantidade) as quantidade FROM facin_uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { quantidade: number };
  assert.equal(uso.quantidade, 1);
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

/* ---------- Rodada 2 (revisão independente) ---------- */

/** Lavanderia antiga (setup de PIN antigo / modo piloto): dados e owner_auth, sem linha em tenants. */
function criarLavanderiaOrfa(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'x', ?)").run(tenant, `segredo-${tenant}`);
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Cliente do Legado', '81922223333')").run(tenant);
  const cli = sqlite.prepare("SELECT id FROM clientes WHERE tenant_id = ?").get(tenant) as { id: number };
  sqlite.prepare("INSERT INTO pedidos (tenant_id, identifier, cliente_id) VALUES (?, 'PED-900', ?)").run(tenant, cli.id);
}

function contar(sqlite: ReturnType<typeof setup>["sqlite"], tabela: string, tenant: string): number {
  return (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${tabela} WHERE tenant_id = ?`).get(tenant) as { n: number }).n;
}

test("B1: troca de endereço para o de uma lavanderia órfã dá 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  criarLavanderiaOrfa(sqlite, "legado");
  const loja = await criarLavanderia(req, "Lavanderia Nova");
  const troca = await req("POST", "/api/auth/slug", { slug: "legado" }, loja.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  assert.equal(contar(sqlite, "clientes", "legado"), 1);
  assert.equal(contar(sqlite, "pedidos", "legado"), 1);
  assert.equal(contar(sqlite, "owner_auth", "legado"), 1);
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'legado'").get() as { jwt_secret: string };
  assert.equal(segredo.jwt_secret, "segredo-legado");
  // A loja nova não perdeu a troca (pode tentar outro endereço).
  assert.equal(contar(sqlite, "tenants", loja.tenant), 1);
  // Só configurações já bastam para o endereço estar em uso.
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome) VALUES ('so-ajustes', 'Antiga')").run();
  assert.equal((await req("POST", "/api/auth/slug", { slug: "so-ajustes" }, loja.auth)).status, 409);
  assert.equal(contar(sqlite, "configuracoes", "so-ajustes"), 1);
  // Endereço reservado.
  assert.equal((await req("POST", "/api/auth/slug", { slug: "admin" }, loja.auth)).status, 400);
});

test("B1: cadastro com o nome de uma lavanderia órfã não entra nos dados dela", async () => {
  const { req, sqlite } = setup();
  criarLavanderiaOrfa(sqlite, "legado");
  const r = await req("POST", "/api/auth/cadastro", { email: "nova@x.com", senha: "senha123", nome_lavanderia: "Legado" }, { "cf-connecting-ip": "198.51.100.200" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.tenant, "legado");
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'legado'").get() as { jwt_secret: string };
  assert.equal(segredo.jwt_secret, "segredo-legado", "o cadastro mexeu no acesso do legado");
  const contasDoLegado = sqlite.prepare("SELECT COUNT(*) AS n FROM tenant_contas WHERE tenant_id = 'legado'").get() as { n: number };
  assert.equal(contasDoLegado.n, 0);
  // O token novo não abre o legado.
  const cruzado = await req("GET", "/api/owner/clientes", undefined, { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": "legado" });
  assert.equal(cruzado.status, 401);
  const dela = await req("GET", "/api/owner/clientes", undefined, { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": r.body.tenant });
  assert.ok(!JSON.stringify(dela.body).includes("Cliente do Legado"));
  // Nome reservado também vira outro endereço.
  const admin = await req("POST", "/api/auth/cadastro", { email: "admin@x.com", senha: "senha123", nome_lavanderia: "Admin" }, { "cf-connecting-ip": "198.51.100.201" });
  assert.equal(admin.status, 201);
  assert.notEqual(admin.body.tenant, "admin");
});

test("B1: a migração cria a linha em tenants das lavanderias órfãs", async () => {
  const { sqlite } = setup();
  criarLavanderiaOrfa(sqlite, "legado");
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', 'x', 'y')").run();
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../../migrations/0002_seguranca.sql", import.meta.url), "utf8");
  const inicio = sql.indexOf("INSERT OR IGNORE INTO tenants");
  sqlite.exec(sql.slice(inicio));
  const row = sqlite.prepare("SELECT conta_id FROM tenants WHERE tenant_id = 'legado'").get() as { conta_id: string } | undefined;
  assert.ok(row, "legado continua sem linha em tenants");
  assert.equal(row!.conta_id, "legado", "a assinatura antiga é a do tenant_id");
  assert.equal(contar(sqlite, "tenants", "default"), 0);
});

test("limite: 30 PINs errados em paralelo, no máximo 5 passam do limite", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810" }, PELO_SUPORTE)).status, 200);
  const respostas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(1000 + i) }, { "cf-connecting-ip": `203.0.113.${100 + i}` })));
  const passaram = respostas.filter((r) => r.status !== 429).length;
  assert.ok(passaram <= 5, `${passaram} tentativas conferidas`);
  const loja = await criarLavanderia(req, "Lavanderia Rajada");
  const senhas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/auth/login", { email: loja.email, senha: `errada${i}` }, { "cf-connecting-ip": `203.0.114.${i}` })));
  assert.ok(senhas.filter((r) => r.status !== 429).length <= 5);
  const cadastros = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    req("POST", "/api/auth/cadastro", { email: `rajada${i}@x.com`, senha: "senha123", nome_lavanderia: `Rajada ${i}` }, { "cf-connecting-ip": "203.0.115.1" })));
  assert.ok(cadastros.filter((r) => r.status === 201).length <= 5);
});

test("google: e-mail com conta de senha e sem google_sub dá 409, sem token e sem vincular", async (t) => {
  const original = globalThis.fetch;
  let conta = { sub: "google-sub-vitima", email: "" };
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: conta.email, sub: conta.sub, name: "Vítima",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // Alguém cadastrou antes o e-mail da vítima, com a senha dele.
  const pre = await criarLavanderia(req, "Lavanderia Armadilha");
  conta = { sub: "google-sub-vitima", email: pre.email };
  const r = await req("POST", "/api/auth/google", { id_token: "token-do-google" });
  assert.equal(r.status, 409);
  assert.equal(r.body.token, undefined);
  const row = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(pre.email) as { google_sub: string };
  assert.equal(row.google_sub, "", "o Google foi ligado pelo e-mail");
  // E-mail novo: cria a lavanderia; a segunda entrada acha pelo google_sub.
  conta = { sub: "google-sub-nova", email: "nova.google@x.com" };
  const primeira = await req("POST", "/api/auth/google", { id_token: "token-do-google" }, { "cf-connecting-ip": "198.51.100.150" });
  assert.equal(primeira.status, 201, JSON.stringify(primeira.body));
  const segunda = await req("POST", "/api/auth/google", { id_token: "token-do-google" });
  assert.equal(segunda.status, 200);
  assert.equal(segunda.body.tenant, primeira.body.tenant);
});

test("público: lavanderia que não existe dá 404 e não cria nada", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Real");
  const svc = await servicoPorPeca(req, loja.tenant);
  for (const path of ["/api/public/loja", "/api/public/servicos", "/api/public/planos", "/api/public/taxas-bairro"]) {
    assert.equal((await req("GET", `${path}?tenant=fantasma`)).status, 404, path);
  }
  const r = await req("POST", "/api/public/pedidos?tenant=fantasma", pedido(svc));
  assert.equal(r.status, 404);
  for (const tabela of ["clientes", "pedidos", "facin_plano_tenant", "facin_uso_mensal", "lembretes_fila"]) {
    assert.equal(contar(sqlite, tabela, "fantasma"), 0, tabela);
  }
  // O piloto `default` continua aberto.
  assert.equal((await req("GET", "/api/public/loja")).status, 200);
});

test("público: 30 pedidos por hora por IP em cada lavanderia, também em rajada; erro de formulário não conta; teto de itens", async () => {
  const { req } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Cheia");
  const svc = await servicoPorPeca(req, loja.tenant);
  const ip = { "cf-connecting-ip": "203.0.113.77" };
  // Pedidos com erro de formulário não gastam o limite do cliente.
  for (let i = 0; i < LIMITE_PUBLICO.max + 5; i++) {
    const r = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { telefone: "123" }), ip);
    assert.equal(r.status, 400);
  }
  const rajada = await Promise.all(Array.from({ length: LIMITE_PUBLICO.max + 10 }, (_, i) =>
    req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { telefone: `(81) 9${String(70000000 + i)}` }), ip)));
  assert.equal(rajada.filter((r) => r.status === 201).length, LIMITE_PUBLICO.max);
  assert.ok(rajada.some((r) => r.status === 429));
  // Outro IP não fica travado por causa do primeiro.
  const outro = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc), { "cf-connecting-ip": "203.0.113.78" });
  assert.equal(outro.status, 201);
  const muitos = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, {
    itens: Array.from({ length: 21 }, () => ({ servico_id: svc, quantidade: 1 })),
  }), { "cf-connecting-ip": "203.0.113.79" });
  assert.equal(muitos.status, 400);
  const quantidade = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, {
    itens: [{ servico_id: svc, quantidade: 5000 }],
  }), { "cf-connecting-ip": "203.0.113.79" });
  assert.equal(quantidade.status, 400);
});

test("público: consulta e cancelamento têm limite por IP em cada lavanderia", async () => {
  const { req } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Consulta");
  const vizinha = await criarLavanderia(req, "Lavanderia Vizinha Consulta");
  const ip = { "cf-connecting-ip": "203.0.113.88" };
  for (let i = 0; i < LIMITE_CONSULTA.max; i++) {
    const r = await req("GET", `/api/public/meus-pedidos?telefone=8199999${String(1000 + i)}&codigo=ABCDEFGH&tenant=${loja.tenant}`, undefined, ip);
    assert.equal(r.status, 200);
  }
  const bloqueado = await req("POST", `/api/public/pedidos/PED-1/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 99999-0000", codigo: "ABCDEFGH" }, ip);
  assert.equal(bloqueado.status, 429);
  // A chave é por lavanderia: o mesmo IP consulta na vizinha.
  const naVizinha = await req("GET", `/api/public/meus-pedidos?telefone=81999990000&codigo=ABCDEFGH&tenant=${vizinha.tenant}`, undefined, ip);
  assert.equal(naVizinha.status, 200);
});

test("público: pedido com o telefone de um cliente não reescreve o cadastro nem gasta o plano dele", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Plano");
  const kg = (await req("GET", `/api/public/servicos?tenant=${loja.tenant}`)).body.servicos
    .find((s: { cobranca: string }) => s.cobranca === "kg") as { id: number };
  const primeiro = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(kg.id, {
    nome: "Ana Verdadeira", telefone: "(81) 96666-5555", endereco: "Rua Certa, 1", bairro: "Centro",
  }));
  assert.equal(primeiro.status, 201);
  const clienteId = pedidoInterno(sqlite, primeiro.body.identifier).cliente_id as number;
  const plano = sqlite.prepare("SELECT id FROM planos WHERE tenant_id = ? ORDER BY id LIMIT 1").get(loja.tenant) as { id: number };
  const venda = await req("POST", `/api/owner/clientes/${clienteId}/plano`, { plano_id: plano.id, forma_pagamento: "pix" }, loja.auth);
  assert.equal(venda.status, 201, JSON.stringify(venda.body));
  const saldoAntes = (sqlite.prepare("SELECT saldo_kg FROM planos_clientes WHERE cliente_id = ?").get(clienteId) as { saldo_kg: number }).saldo_kg;
  const ataque = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(kg.id, {
    nome: "Zé Ninguém", telefone: "(81) 96666-5555", endereco: "Rua do Atacante, 666", bairro: "Pina",
    itens: [{ servico_id: kg.id, quantidade: 10 }],
  }));
  assert.equal(ataque.status, 201);
  assert.equal(ataque.body.credito_origem, "avulso");
  assert.equal(ataque.body.saldo_debitado_kg, 0);
  const saldoDepois = (sqlite.prepare("SELECT saldo_kg FROM planos_clientes WHERE cliente_id = ?").get(clienteId) as { saldo_kg: number }).saldo_kg;
  assert.equal(saldoDepois, saldoAntes, "o pedido público gastou o plano do cliente");
  const cliente = sqlite.prepare("SELECT name, endereco, bairro FROM clientes WHERE id = ?").get(clienteId) as { name: string; endereco: string; bairro: string };
  assert.deepEqual({ ...cliente }, { name: "Ana Verdadeira", endereco: "Rua Certa, 1", bairro: "Centro" });
  // O nome informado fica no pedido, para o dono conferir.
  const obs = sqlite.prepare("SELECT observacoes, endereco FROM pedidos WHERE id = ?").get(pedidoInterno(sqlite, ataque.body.identifier).id) as { observacoes: string; endereco: string };
  assert.match(obs.observacoes, /Zé Ninguém/);
  assert.equal(obs.endereco, "Rua do Atacante, 666");
});

test("thelinkpays: a conta é aleatória, não o endereço; quem pega o endereço antigo não herda a assinatura", async () => {
  const { req } = setup();
  const { contaThelinkpays } = await import("./lib/thelinkpays.ts");
  const loja = await criarLavanderia(req, "Lavanderia Assina");
  const conta = await contaThelinkpays(loja.tenant);
  assert.notEqual(conta, loja.tenant);
  assert.match(conta, /^[0-9a-f-]{36}$/);
  const troca = await req("POST", "/api/auth/slug", { slug: "assina-nova" }, loja.auth);
  assert.equal(troca.status, 200);
  assert.equal(await contaThelinkpays("assina-nova"), conta, "a assinatura vai junto com a lavanderia");
  // O endereço antigo fica reservado: o cadastro com o mesmo nome vai para outro.
  const outra = await criarLavanderia(req, "Lavanderia Assina");
  assert.notEqual(outra.tenant, loja.tenant, "o endereço antigo ficou livre");
  assert.notEqual(await contaThelinkpays(outra.tenant), conta);
});

test("suporte: o segredo não pode ser testado em rajada", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const ip = { "cf-connecting-ip": "203.0.113.99" };
  for (let i = 0; i < 20; i++) {
    assert.equal((await req("POST", "/api/suporte/plano", {}, { ...ip, "x-facin-suporte": `chute${i}` })).status, 403);
  }
  assert.equal((await req("POST", "/api/suporte/plano", {}, { ...ip, "x-facin-suporte": "segredo-do-suporte" })).status, 429);
});

test("crud: objeto no corpo e preço negativo dão 400, não 500", async () => {
  const { req } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Crud");
  assert.equal((await req("POST", "/api/owner/servicos", { name: "X", price: -5 }, loja.auth)).status, 400);
  assert.equal((await req("POST", "/api/owner/servicos", { name: { a: 1 } }, loja.auth)).status, 400);
  const ok = await req("POST", "/api/owner/servicos", { name: "Edredom", price: 30 }, loja.auth);
  assert.equal(ok.status, 201);
  assert.equal((await req("PUT", `/api/owner/servicos/${ok.body.id}`, { price: -1 }, loja.auth)).status, 400);
  assert.equal((await req("PUT", `/api/owner/servicos/${ok.body.id}`, { price: 35 }, loja.auth)).status, 200);
});

test("configurações: deploy sem a migração dá erro, não volta ao padrão em silêncio", async () => {
  const { req, sqlite } = setup();
  const { getSettings } = await import("./lib/settings.ts");
  await req("GET", "/api/health"); // liga este banco
  sqlite.exec("ALTER TABLE configuracoes DROP COLUMN pix_chave");
  await assert.rejects(() => getSettings("default"), /no such column/i);
});

/* ---------- Rodada 3 (segunda revisão independente) ---------- */

/**
 * Banco que lê e segura por alguns ms a resposta das leituras que casam com
 * `re`: força duas requisições paralelas a lerem o mesmo estado antes de
 * qualquer escrita, como acontece no D1 de verdade.
 */
function setupComLeituraLenta(re: RegExp) {
  const base = makeTestDb();
  const lento = {
    ...base.db,
    async get<T>(sql: string, params: unknown[] = []): Promise<T | null> {
      const row = await base.db.get<T>(sql, params);
      if (re.test(sql)) await new Promise((r) => setTimeout(r, 25));
      return row;
    },
  };
  return { req: setup({ DB: lento }).req, sqlite: base.sqlite };
}

function googleFalso(t: { after: (fn: () => void) => void }, conta: { sub: string; email: string }) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: conta.email, sub: conta.sub, name: "Pessoa",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

test("google: id plantado na conta da vítima não entra com a conta Google do atacante (e-mail diferente)", async (t) => {
  const conta = { sub: "sub-do-atacante", email: "atacante@gmail.com" };
  googleFalso(t, conta);
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarLavanderia(req, "Lavanderia Plantada");
  // O código antigo gravava o google_sub de qualquer token sem assinatura.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  const r = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined, "o atacante recebeu o token da vítima");
  // A dona de verdade, com o e-mail da conta (maiúsculas não importam), entra.
  conta.email = vitima.email.toUpperCase();
  const dona = await req("POST", "/api/auth/google", { id_token: "token-da-dona" });
  assert.equal(dona.status, 200);
  assert.equal(dona.body.tenant, vitima.tenant);
});

test("PIN: trocar em Ajustes pede o PIN atual ou a senha, exige 6 a 8 dígitos e derruba os tokens antigos", async () => {
  const { req } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Troca PIN");
  // Só o token não cria o PIN de uma conta com senha.
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "135790" }, loja.auth)).status, 401);
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "135790", senha: "errada1" }, loja.auth)).status, 401);
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "1357", senha: "senha123" }, loja.auth)).status, 400);
  const criou = await req("PUT", "/api/owner/pin", { pin: "135790", senha: "senha123" }, loja.auth);
  assert.equal(criou.status, 200, JSON.stringify(criou.body));
  const tokenNovo = { ...loja.auth, authorization: `Bearer ${criou.body.token}` };
  // O token de antes da troca não vale mais.
  assert.equal((await req("GET", "/api/owner/resumo", undefined, loja.auth)).status, 401);
  assert.equal((await req("GET", "/api/owner/resumo", undefined, tokenNovo)).status, 200);
  // Trocar: token sozinho ou PIN atual errado, não.
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "246813" }, tokenNovo)).status, 401);
  assert.equal((await req("PUT", "/api/owner/pin", { pin: "246813", pin_atual: "000000" }, tokenNovo)).status, 401);
  const trocou = await req("PUT", "/api/owner/pin", { pin: "246813", pin_atual: "135790" }, tokenNovo);
  assert.equal(trocou.status, 200);
  assert.equal((await req("POST", "/api/owner/login", { pin: "135790" }, { "x-facin-tenant": loja.tenant })).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "246813" }, { "x-facin-tenant": loja.tenant })).status, 200);
});

test("PIN: o token não testa PINs atuais em rajada", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Rajada PIN");
  const segredo = (sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?").get(loja.tenant) as { jwt_secret: string }).jwt_secret;
  const { hashPin } = await import("./core/cripto.ts");
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("8642"), loja.tenant);
  const respostas = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    req("PUT", "/api/owner/pin", { pin: "999999", pin_atual: String(1000 + i) }, loja.auth)));
  assert.ok(respostas.filter((r) => r.status !== 429).length <= 5);
  assert.equal(segredo, (sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?").get(loja.tenant) as { jwt_secret: string }).jwt_secret);
});

test("piloto: o primeiro PIN do default sem o segredo do suporte dá 404, mesmo em banco vazio", async () => {
  const semEnv = setup();
  assert.equal((await semEnv.req("POST", "/api/owner/setup", { pin: "123456" })).status, 404);
  assert.equal((await semEnv.req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "" })).status, 404);
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "chute" })).status, 404);
  assert.equal(contar(sqlite, "owner_auth", "default"), 0);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, PELO_SUPORTE)).status, 200);
});

test("público: a resposta do pedido não traz o nome de quem já é cliente com aquele telefone", async () => {
  const { req } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Nome");
  const svc = await servicoPorPeca(req, loja.tenant);
  const primeiro = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { nome: "Maria Vítima", telefone: "(81) 97777-1111" }));
  assert.equal(primeiro.status, 201);
  const ataque = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { nome: "Qualquer Um", telefone: "(81) 97777-1111" }));
  assert.equal(ataque.status, 201);
  const texto = JSON.stringify(ataque.body);
  assert.ok(!texto.includes("Maria"), "o nome do cliente vazou");
  assert.ok(!texto.includes("cliente_"), "dados do cliente na resposta");
  assert.equal(ataque.body.booking.identifier, ataque.body.identifier);
});

test("público: com o telefone e um código próprio não se acha o pedido do vizinho; pedido antigo manda falar com a loja", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Vizinho");
  const svc = await servicoPorPeca(req, loja.tenant);
  const tel = "(81) 95555-4444";
  const vizinho = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { telefone: tel }), { "cf-connecting-ip": "203.0.113.150" });
  const meu = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(svc, { telefone: tel }), { "cf-connecting-ip": "203.0.113.151" });
  assert.equal(vizinho.status, 201);
  assert.equal(meu.status, 201);
  assert.match(String(meu.body.codigo), /^[A-HJKMNP-Z2-9]{8}$/);
  assert.notEqual(meu.body.codigo, vizinho.body.codigo);
  const ip = { "cf-connecting-ip": "203.0.113.152" };
  // Cancelar o do vizinho com o meu código, ou com o número dele no lugar do código: não.
  const comMeuCodigo = await req("POST", `/api/public/pedidos/${vizinho.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: tel, codigo: meu.body.codigo }, ip);
  assert.equal(comMeuCodigo.status, 404);
  const comNumero = await req("POST", `/api/public/pedidos/${vizinho.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: tel, codigo: vizinho.body.identifier }, ip);
  assert.notEqual(comNumero.status, 200);
  const consulta = await req("GET", `/api/public/meus-pedidos?tenant=${loja.tenant}&telefone=81955554444&codigo=${meu.body.codigo}`, undefined, ip);
  assert.deepEqual(consulta.body.pedidos.map((p: { identifier: string }) => p.identifier), [meu.body.identifier]);
  const status = (sqlite.prepare("SELECT status FROM pedidos WHERE identifier = ?").get(vizinho.body.identifier) as { status: string }).status;
  assert.equal(status, "recebido");
  // Pedido de antes do código (codigo_acesso vazio): a vitrine manda falar com a lavanderia.
  sqlite.prepare("UPDATE pedidos SET codigo_acesso = '' WHERE identifier = ?").run(vizinho.body.identifier);
  const antigo = await req("GET", `/api/public/meus-pedidos?tenant=${loja.tenant}&telefone=81955554444&codigo=${vizinho.body.identifier}`, undefined, ip);
  assert.equal(antigo.status, 400);
  assert.match(String(antigo.body.error), /fale com a lavanderia/);
});

test("endereço: o antigo fica reservado para sempre; vitrine nele dá 404 sem criar nada", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLavanderia(req, "Lavanderia Muda");
  const antigo = loja.tenant;
  const troca = await req("POST", "/api/auth/slug", { slug: "lavanderia-mudou" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // Outra lavanderia não troca para o endereço antigo nem se cadastra nele.
  const outra = await criarLavanderia(req, "Lavanderia Outra Muda");
  assert.equal((await req("POST", "/api/auth/slug", { slug: antigo }, outra.auth)).status, 409);
  const mesmoNome = await criarLavanderia(req, "Lavanderia Muda");
  assert.notEqual(mesmoNome.tenant, antigo);
  // A vitrine e o pedido no endereço antigo: 404, nenhuma linha nova.
  assert.equal((await req("GET", `/api/public/loja?tenant=${antigo}`)).status, 404);
  const svc = await servicoPorPeca(req, "lavanderia-mudou");
  assert.equal((await req("POST", `/api/public/pedidos?tenant=${antigo}`, pedido(svc))).status, 404);
  for (const tabela of ["pedidos", "clientes", "facin_plano_tenant", "configuracoes"]) {
    assert.equal(contar(sqlite, tabela, antigo), 0, `${tabela} ganhou linha no endereço antigo`);
  }
});

test("corrida: duas trocas de endereço em paralelo, só uma passa e a loja não se parte", async () => {
  const { req, sqlite } = setupComLeituraLenta(/slug_trocado_em FROM tenants/);
  const loja = await criarLavanderia(req, "Lavanderia Corrida Slug");
  const [a, b] = await Promise.all([
    req("POST", "/api/auth/slug", { slug: "corrida-a" }, loja.auth),
    req("POST", "/api/auth/slug", { slug: "corrida-b" }, loja.auth),
  ]);
  // A outra recebe 409 (corrida no meio) ou 401/403 (chegou depois).
  assert.equal([a, b].filter((r) => r.status === 200).length, 1, JSON.stringify([a, b]));
  const destino = a.status === 200 ? "corrida-a" : "corrida-b";
  const perdeu = destino === "corrida-a" ? "corrida-b" : "corrida-a";
  for (const tabela of ["tenants", "owner_auth", "tenant_contas", "configuracoes"]) {
    assert.equal(contar(sqlite, tabela, destino), 1, `${tabela} não foi para ${destino}`);
    assert.equal(contar(sqlite, tabela, perdeu), 0, `${tabela} foi para ${perdeu}`);
    assert.equal(contar(sqlite, tabela, loja.tenant), 0);
  }
});

test("corrida: cadastros em paralelo com o mesmo e-mail criam uma conta só e não prendem endereço", async () => {
  const { req, sqlite } = setup();
  const respostas = await Promise.all(Array.from({ length: 4 }, (_, i) =>
    req("POST", "/api/auth/cadastro", { email: "corrida@lavanderia.com", senha: "senha123", nome_lavanderia: "Lavanderia Corrida" },
      { "cf-connecting-ip": `198.51.100.${200 + i}` })));
  assert.deepEqual(respostas.map((r) => r.status).sort(), [201, 409, 409, 409]);
  const tenants = sqlite.prepare("SELECT COUNT(*) AS n FROM tenants WHERE tenant_id LIKE 'lavanderia-corrida%'").get() as { n: number };
  assert.equal(tenants.n, 1, "sobrou endereço sem conta");
  const acessos = sqlite.prepare("SELECT COUNT(*) AS n FROM owner_auth WHERE tenant_id LIKE 'lavanderia-corrida%'").get() as { n: number };
  assert.equal(acessos.n, 1);
});

test("corrida: cancelar o mesmo pedido duas vezes em paralelo devolve o plano uma vez só", async () => {
  const { req, sqlite } = setupComLeituraLenta(/SELECT id, status, credito_origem, cliente_id, saldo_debitado_kg FROM pedidos/);
  const loja = await criarLavanderia(req, "Lavanderia Estorno");
  const kg = (await req("GET", `/api/public/servicos?tenant=${loja.tenant}`)).body.servicos
    .find((s: { cobranca: string }) => s.cobranca === "kg") as { id: number };
  const p1 = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(kg.id, { telefone: "(81) 94444-3333", itens: [{ servico_id: kg.id, quantidade: 3 }] }));
  const interno = pedidoInterno(sqlite, p1.body.identifier);
  const plano = sqlite.prepare("SELECT id FROM planos WHERE tenant_id = ? ORDER BY id LIMIT 1").get(loja.tenant) as { id: number };
  assert.equal((await req("POST", `/api/owner/clientes/${interno.cliente_id}/plano`, { plano_id: plano.id, forma_pagamento: "pix" }, loja.auth)).status, 201);
  assert.equal((await req("POST", `/api/owner/pedidos/${interno.id}/usar-plano`, {}, loja.auth)).status, 200);
  const saldo = () => (sqlite.prepare("SELECT saldo_kg FROM planos_clientes WHERE cliente_id = ?").get(interno.cliente_id) as { saldo_kg: number }).saldo_kg;
  const depoisDoUso = saldo();
  const respostas = await Promise.all(Array.from({ length: 5 }, () =>
    req("PATCH", `/api/owner/pedidos/${interno.id}/status`, { status: "cancelado" }, loja.auth)));
  assert.equal(respostas.filter((r) => r.status === 200).length, 1);
  assert.equal(saldo(), depoisDoUso + 3, "o peso voltou mais de uma vez");
});
