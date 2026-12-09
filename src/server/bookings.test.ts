import test from "node:test";
import assert from "node:assert/strict";
import { bindDatabase } from "./db.ts";
import { makeTestDb } from "./test-db.ts";
import { ensureSeeded } from "./seed.ts";
import {
  canTransition, calcularTotais, caixaDoDia, resumoDoDia, statusLabel,
} from "./lib/bookings.ts";
import { run } from "./db.ts";

async function freshDb() {
  const { db } = makeTestDb();
  bindDatabase(db);
  await ensureSeeded();
  return db;
}

test("pedidos: máquina de status — transições permitidas e proibidas", () => {
  assert.equal(canTransition("recebido", "lavando"), true);
  assert.equal(canTransition("recebido", "cancelado"), true);
  assert.equal(canTransition("recebido", "entregue"), false);
  assert.equal(canTransition("lavando", "pronto"), true);
  assert.equal(canTransition("lavando", "recebido"), false);
  assert.equal(canTransition("pronto", "entregue"), true);
  assert.equal(canTransition("entregue", "cancelado"), false);
  assert.equal(canTransition("cancelado", "recebido"), false);
  assert.equal(statusLabel("recebido"), "Recebido");
  assert.equal(statusLabel("pronto"), "Pronto");
  assert.equal(statusLabel("entregue"), "Entregue");
});

test("pedidos: cálculo por peça, por kg e débito de plano", () => {
  const semPlano = calcularTotais([
    { quantidade: 2, preco_unitario: 12, cobranca: "peca" },
    { quantidade: 3, preco_unitario: 19, cobranca: "kg" },
  ], 8, 0);
  assert.equal(semPlano.pesoKg, 3);
  assert.equal(semPlano.pecaValor, 24);
  assert.equal(semPlano.kgValor, 57);
  assert.equal(semPlano.debitKg, 0);
  assert.equal(semPlano.total, 24 + 57 + 8);
  assert.equal(semPlano.creditoOrigem, "avulso");

  const comPlano = calcularTotais([
    { quantidade: 2, preco_unitario: 12, cobranca: "peca" },
    { quantidade: 3, preco_unitario: 19, cobranca: "kg" },
  ], 8, 2);
  assert.equal(comPlano.debitKg, 2);
  assert.equal(comPlano.debitValor, Math.round((2 / 3) * 57 * 100) / 100);
  assert.equal(comPlano.total, Math.round((24 + (57 - comPlano.debitValor) + 8) * 100) / 100);
  assert.equal(comPlano.creditoOrigem, "plano");

  const cobreTudo = calcularTotais([
    { quantidade: 2, preco_unitario: 19, cobranca: "kg" },
  ], 0, 10);
  assert.equal(cobreTudo.debitKg, 2);
  assert.equal(cobreTudo.total, 0);
});

test("pedidos: caixa do dia soma só entregues e planos vendidos", async () => {
  await freshDb();
  const date = "2027-01-15";
  await run(
    `INSERT INTO pedidos (tenant_id, identifier, cliente_id, status, data_coleta, data_entrega, total, forma_pagamento, entregue_em)
     VALUES ('default', 'PED-1', 1, 'entregue', ?, ?, 32, 'pix', ?)`,
    [date, date, `${date} 10:00:00`],
  );
  await run(
    `INSERT INTO pedidos (tenant_id, identifier, cliente_id, status, data_coleta, total)
     VALUES ('default', 'PED-2', 2, 'recebido', ?, 40)`,
    [date],
  );
  await run(
    `INSERT INTO planos_clientes (tenant_id, cliente_id, plano_id, saldo_kg, comprado_em, valido_ate, forma_pagamento)
     VALUES ('default', 1, 1, 10, ?, '2027-02-15', 'dinheiro')`,
    [date],
  );
  const caixa = await caixaDoDia("default", date);
  assert.equal(caixa.total, 32 + 170);
  assert.equal(caixa.por_forma.pix, 32);
  assert.equal(caixa.por_forma.dinheiro, 170);
  assert.equal(caixa.pedidos, 1);
  assert.equal(caixa.planos, 1);
  const resumo = await resumoDoDia("default", date);
  assert.equal(resumo.total, 2);
  assert.equal(resumo.por_status.entregue, 1);
  assert.equal(resumo.por_status.recebido, 1);
  assert.equal(resumo.receita, caixa.total);
});
