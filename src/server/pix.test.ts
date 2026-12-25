import test from "node:test";
import assert from "node:assert/strict";
import { buildPixPayload, validatePixPayload, crc16ccitt } from "./core/pix.ts";

test("pix: CRC16-CCITT conhecido e payload válido", () => {
  assert.equal(crc16ccitt("123456789"), "29B1");
  const payload = buildPixPayload({
    chave: "dona@lavanderia.com", nome: "Lavanderia Piloto", cidade: "Recife", valor: 45,
  });
  assert.ok(payload.startsWith("000201"));
  assert.ok(payload.includes("br.gov.bcb.pix"));
  assert.ok(payload.includes("dona@lavanderia.com"));
  assert.ok(validatePixPayload(payload));
  assert.equal(validatePixPayload(payload.slice(0, -4) + "0000"), false);
  assert.equal(validatePixPayload("invalido"), false);
});

test("pix: valor zero não fixa valor no código", () => {
  const payload = buildPixPayload({ chave: "12345678900", nome: "Lavanderia", valor: 0 });
  assert.ok(!payload.includes("5406"));
  assert.ok(validatePixPayload(payload));
});
