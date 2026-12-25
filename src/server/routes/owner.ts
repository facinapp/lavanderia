/**
 * Rotas do dono — painel, PIN, pedidos, clientes, planos, serviços e caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio tenant.
 * O login por PIN tem limite de tentativas por tenant e por IP.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin, ownerHasPin, definirPinDaConta, pedidoDoSuporte } from "../lib/auth.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking, usarPlanoNoPedido } from "../lib/create-booking.ts";
import {
  getBooking, listBookingsForDate, listPedidoItens, caixaDoDia, resumoDoDia, canTransition,
} from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, cancelarFilaPendente, gerarAvisoPronto } from "../lib/lembretes.ts";
import { ensureSeeded } from "../seed.ts";
import { registrarPedidoEntregue, podeCriarPedido, recursoLiberado, ERRO_LIMITE_PAINEL } from "../lib/plano-facin.ts";
import { PLANO_FACIN } from "../lib/plano-facin-config.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function agoraISO(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  const owner = await requireOwner(c);
  if (!owner) return null;
  return owner;
}

/* ---------- PIN do dono ---------- */

// Criar ou trocar o PIN já logado: confirma com o PIN atual ou a senha da
// conta (lib/auth.ts `definirPinDaConta`), com o mesmo limite do login
// (o token sozinho não pode testar PINs nem senhas em rajada).
async function definirPin(c: Parameters<typeof requireOwner>[0] & { req: { json: () => Promise<unknown> } }, tenant: string) {
  const body = await c.req.json().catch(() => null) as { pin?: string; senha?: string; pin_atual?: string } | null;
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c as never)}`, LIMITE_IP]]);
  if (espera > 0) return { status: 429 as const, body: { error: mensagemBloqueio(espera) } };
  const result = await definirPinDaConta(tenant, String(body?.pin ?? ""), {
    senha: body?.senha, pinAtual: body?.pin_atual,
  });
  if (!result.ok) return { status: (result.status ?? 400) as 400 | 401, body: { error: result.error } };
  await limparTentativas(chaveConta);
  return { status: 200 as const, body: { ok: true, token: result.token, tenant } };
}

// Sem token, o setup só cria o primeiro PIN do piloto (`default`) numa
// instalação nova, e só pelo suporte (header x-facin-suporte com
// FACIN_SUPORTE_TOKEN); sem o segredo, 404. Uma lavanderia cadastrada só
// cria o PIN já logada na conta.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  if (await requireOwner(c as never)) {
    const r = await definirPin(c as never, tenant);
    return c.json(r.body, r.status);
  }
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const pin = String(body?.pin ?? "");
  const peloSuporte = pedidoDoSuporte(c as never);
  if (peloSuporte && (await ownerHasPin(c, tenant))) {
    return c.json({ error: "PIN já criado para esta lavanderia — entre com o PIN." }, 409);
  }
  const result = await setupOwnerPin(c, tenant, pin, peloSuporte);
  if (!result.ok) {
    if (result.status === 409) return c.json({ error: "Entre com a conta da lavanderia para criar o PIN." }, 401);
    return c.json({ error: result.error }, result.status ?? 400);
  }
  return c.json({ ok: true });
});

// Ajustes › PIN do painel (rota do dono: passa pela guarda do index.ts).
ownerRoutes.put("/api/owner/pin", async (c) => {
  const owner = await requireOwnerStrict(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const r = await definirPin(c as never, owner.tenant);
  return c.json(r.body, r.status);
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const chaveConta = `pin:${tenant}`;
  // Conta a tentativa ANTES de conferir o PIN, numa instrução só do D1:
  // uma rajada de PINs em paralelo não passa do limite.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null });
});

/* ---------- Resumo e caixa ---------- */

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  return c.json({ ...resumo, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const caixa = await caixaDoDia(tenant, data);
  return c.json(caixa);
});

/* ---------- Pedidos ---------- */

ownerRoutes.get("/api/owner/pedidos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  const status = c.req.query("status");
  const clienteId = Number(c.req.query("cliente_id") ?? 0);
  let rows;
  if (data) {
    rows = await listBookingsForDate(tenant, data);
  } else if (clienteId > 0) {
    rows = await query(
      `SELECT b.*, c.name as cliente_name, c.phone as cliente_phone
       FROM pedidos b LEFT JOIN clientes c ON c.id = b.cliente_id AND c.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? AND b.cliente_id = ? ORDER BY b.data_coleta DESC, b.id DESC`,
      [tenant, clienteId],
    );
  } else {
    rows = await query(
      `SELECT b.*, c.name as cliente_name, c.phone as cliente_phone
       FROM pedidos b LEFT JOIN clientes c ON c.id = b.cliente_id AND c.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? ORDER BY b.data_coleta DESC, b.id DESC LIMIT 200`,
      [tenant],
    );
  }
  if (status) rows = rows.filter((r: { status: string }) => r.status === status);
  return c.json({ pedidos: rows });
});

ownerRoutes.get("/api/owner/pedidos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const booking = await getBooking(tenant, Number(c.req.param("id")));
  if (!booking) return c.json({ error: "Pedido não encontrado." }, 404);
  const itens = await listPedidoItens(tenant, booking.id);
  return c.json({ ...booking, itens });
});

ownerRoutes.post("/api/owner/pedidos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string;
    endereco?: string; bairro?: string;
    data_coleta?: string; janela_coleta?: string;
    janela_entrega?: string; data_entrega?: string;
    observacoes?: string;
    itens?: Array<{ servico_id?: number; quantidade?: number }>;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  if (!(await podeCriarPedido(tenant))) {
    return c.json({ error: ERRO_LIMITE_PAINEL, codigo: "limite_plano_gratis" }, 403);
  }
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      endereco: body.endereco ?? "",
      bairro: body.bairro ?? "",
      dataColeta: String(body.data_coleta ?? ""),
      janelaColeta: String(body.janela_coleta ?? ""),
      janelaEntrega: body.janela_entrega,
      dataEntrega: body.data_entrega,
      itens: (body.itens ?? []).map((i) => ({
        servicoId: Number(i.servico_id ?? 0),
        quantidade: Number(i.quantidade ?? 0),
      })),
      observacoes: body.observacoes ?? "",
      origem: "painel",
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) return c.json({ error: result.error }, 400);
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  return c.json({ ok: true, identifier: result.identifier, total: result.total }, 201);
});

ownerRoutes.patch("/api/owner/pedidos/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    status?: string; forma_pagamento?: string; data_entrega?: string; janela_entrega?: string;
  } | null;
  const to = String(body?.status ?? "");
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Pedido não encontrado." }, 404);
  if (!canTransition(booking.status, to)) {
    return c.json({ error: `Não dá para mudar de ${booking.status} para ${to}.` }, 400);
  }
  const agora = agoraISO();
  if (to === "entregue") {
    const forma = String(body?.forma_pagamento ?? "").trim();
    if (booking.total > 0 && !forma) {
      return c.json({ error: "Informe a forma de pagamento para entregar." }, 400);
    }
    // Condicional ao status lido: duas abas não entregam (nem entregam e
    // cancelam) o mesmo pedido.
    const entregou = await run(
      `UPDATE pedidos SET status = 'entregue', forma_pagamento = ?, entregue_em = ?,
         data_entrega = COALESCE(NULLIF(?, ''), data_entrega),
         janela_entrega = COALESCE(NULLIF(?, ''), janela_entrega),
         updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ?`,
      [forma || booking.forma_pagamento || "plano", agora, String(body?.data_entrega ?? ""), String(body?.janela_entrega ?? ""), id, tenant, booking.status],
    );
    if (!entregou.changes) return c.json({ error: "O pedido mudou enquanto isso. Recarregue a lista." }, 409);
    await cancelarFilaPendente(tenant, id);
    await registrarPedidoEntregue(tenant, id);
  } else if (to === "cancelado") {
    if (!(await cancelBooking(tenant, id))) return c.json({ error: "O pedido mudou enquanto isso. Recarregue a lista." }, 409);
    await cancelarFilaPendente(tenant, id);
  } else {
    const col =
      to === "lavando" ? "lavando_em" :
      to === "pronto" ? "pronto_em" :
      to === "recebido" ? "recebido_em" : null;
    if (col) {
      await run(
        `UPDATE pedidos SET status = ?, ${col} = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ?`,
        [to, agora, id, tenant, booking.status],
      );
    } else {
      await run(
        "UPDATE pedidos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
        [to, id, tenant],
      );
    }
    if (to === "pronto") {
      const settings = await getSettings(tenant);
      const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
      const apt = await carregarAgendamentoFila(tenant, id);
      if (apt) await gerarAvisoPronto(tenant, shopName, apt);
    }
  }
  const updated = await getBooking(tenant, id);
  return c.json({ ok: true, booking: updated });
});

// Pedido da vitrine não gasta o plano sozinho (o telefone não prova quem
// pede): o dono confere e aplica o plano do cliente aqui.
ownerRoutes.post("/api/owner/pedidos/:id/usar-plano", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const result = await usarPlanoNoPedido(tenant, Number(c.req.param("id")));
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, total: result.total, saldo_debitado_kg: result.saldoDebitadoKg });
});

ownerRoutes.post("/api/owner/pedidos/:id/sinal-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Pedido não encontrado." }, 404);
  if (booking.sinal_status !== "pendente") {
    return c.json({ error: "Este pedido não tem sinal pendente." }, 400);
  }
  await run(
    "UPDATE pedidos SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return c.json({ ok: true });
});

/* ---------- Cadastros ---------- */

type LimiteCriacao = (tenant: string) => Promise<string | null>;

/**
 * Valor que o crud() aceita: texto (até 500), número finito e não negativo,
 * booleano ou null. Objeto ou lista no corpo virava 500; preço negativo
 * entrava no caixa.
 */
function valorDoCorpoInvalido(v: unknown): boolean {
  if (v === null || v === undefined || typeof v === "boolean") return false;
  if (typeof v === "number") return !Number.isFinite(v) || v < 0;
  if (typeof v === "string") return v.length > 500;
  return true;
}

function crud(
  table: string, cols: string[], required: string[], defaults: Record<string, unknown> = {},
  limiteCriacao?: LimiteCriacao,
) {
  const r = new Hono();
  r.get("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await ensureSeeded();
    const tenant = tenantId(c);
    const rows = await query(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY id`, [tenant]);
    return c.json({ [table]: rows });
  });
  r.post("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    for (const col of required) {
      if (body[col] === undefined || body[col] === null || String(body[col]).trim() === "") {
        return c.json({ error: `Informe ${col}.` }, 400);
      }
    }
    if (cols.some((col) => valorDoCorpoInvalido(body[col]))) return c.json({ error: "Dados inválidos." }, 400);
    if (limiteCriacao) {
      const erro = await limiteCriacao(tenant);
      if (erro) return c.json({ error: erro, codigo: "recurso_plano_pago" }, 403);
    }
    const values = cols.map((col) => body[col] ?? defaults[col] ?? null);
    const res = await run(
      `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      [tenant, ...values],
    );
    return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
  });
  r.put("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
    if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
    if (cols.some((col) => valorDoCorpoInvalido(body[col]))) return c.json({ error: "Dados inválidos." }, 400);
    const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
    await run(
      `UPDATE ${table} SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [...values, Number(c.req.param("id")), tenant],
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenant]);
    return c.json({ ok: true });
  });
  return r;
}

ownerRoutes.route("/api/owner/clientes", crud("clientes", ["name", "email", "phone", "endereco", "bairro", "nao_receber_whatsapp"], ["name", "phone"], { email: "", endereco: "", bairro: "", nao_receber_whatsapp: 0 }));
ownerRoutes.route("/api/owner/servicos", crud("servicos", ["name", "description", "price", "cobranca", "ativo"], ["name"], { description: "", price: 0, cobranca: "peca", ativo: 1 }));
ownerRoutes.route("/api/owner/planos", crud("planos", ["nome", "kg_inclusos", "preco", "validade_dias", "ativo"], ["nome"], { kg_inclusos: 0, preco: 0, validade_dias: 30, ativo: 1 }));
async function limiteTaxasBairro(tenant: string): Promise<string | null> {
  if (await recursoLiberado(tenant, "janelas_taxas_sem_limite")) return null;
  const limite = PLANO_FACIN.gratis.limiteTaxasBairro;
  const row = await get<{ count: number }>("SELECT COUNT(*) as count FROM taxas_bairro WHERE tenant_id = ?", [tenant]);
  if (Number(row?.count ?? 0) < limite) return null;
  return `O plano grátis aceita até ${limite} bairros com taxa. Edite um bairro existente ou fale com o suporte facin sobre o plano pago.`;
}

ownerRoutes.route("/api/owner/taxas-bairro", crud("taxas_bairro", ["bairro", "taxa"], ["bairro"], { taxa: 0 }, limiteTaxasBairro));

/* ---------- Planos do cliente ---------- */

ownerRoutes.post("/api/owner/clientes/:id/plano", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const clienteId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { plano_id?: number; forma_pagamento?: string } | null;
  const planoId = Number(body?.plano_id ?? 0);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!Number.isInteger(planoId) || planoId <= 0) return c.json({ error: "Escolha o plano." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const cliente = await get<{ id: number }>("SELECT id FROM clientes WHERE id = ? AND tenant_id = ?", [clienteId, tenant]);
  if (!cliente) return c.json({ error: "Cliente não encontrado." }, 404);
  const plano = await get<{ id: number; kg_inclusos: number; validade_dias: number }>(
    "SELECT id, kg_inclusos, validade_dias FROM planos WHERE id = ? AND tenant_id = ?", [planoId, tenant],
  );
  if (!plano) return c.json({ error: "Plano não encontrado." }, 404);
  const hoje = todayISO();
  const valido = new Date(Date.now() + plano.validade_dias * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await run(
    "INSERT INTO planos_clientes (tenant_id, cliente_id, plano_id, saldo_kg, comprado_em, valido_ate, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [tenant, clienteId, planoId, plano.kg_inclusos, hoje, valido, forma],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.get("/api/owner/clientes/:id/planos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const rows = await query(
    `SELECT pc.*, p.nome as plano_nome FROM planos_clientes pc
     LEFT JOIN planos p ON p.id = pc.plano_id AND p.tenant_id = pc.tenant_id
     WHERE pc.tenant_id = ? AND pc.cliente_id = ? ORDER BY pc.comprado_em DESC`,
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ planos: rows });
});

ownerRoutes.post("/api/owner/clientes/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const clienteId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  await run(
    "UPDATE clientes SET nao_receber_whatsapp = ? WHERE id = ? AND tenant_id = ?",
    [body?.nao_receber_whatsapp ? 1 : 0, clienteId, tenant],
  );
  return c.json({ ok: true });
});
