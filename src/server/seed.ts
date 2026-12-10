/**
 * Seed do piloto lavanderia — dados de exemplo em PT-BR, sem dado real.
 *
 * Serviços por peça e por kg, planos mensais e clientes de exemplo. O
 * seed só insere quando a tabela está vazia no D1 inteiro (piloto) ou
 * quando o tenant novo não tem serviços (seedTenant, cadastro).
 * Sample data must never fail a request; retry on the next one.
 */
import { get, query, run } from "./db.ts";

/** [id, name, description, price, cobranca] */
const SERVICOS: ReadonlyArray<readonly [number, string, string, number, string]> = [
  [1, "Lavar e passar", "Roupa do dia a dia, cobrada por kg.", 19, "kg"],
  [2, "Só passar", "Passar a peça, sem lavar.", 8, "peca"],
  [3, "Camisa", "Camisa social ou casual.", 12, "peca"],
  [4, "Calça", "Calça social ou jeans.", 14, "peca"],
  [5, "Vestido", "Vestido leve ou social.", 22, "peca"],
  [6, "Terno", "Terno completo.", 45, "peca"],
  [7, "Edredom de casal", "Edredom tamanho casal.", 60, "peca"],
  [8, "Tapete", "Tapete pequeno ou médio.", 45, "peca"],
  [9, "Tênis", "Par de tênis.", 35, "peca"],
  [10, "Cortina", "Cortina por peça.", 40, "peca"],
];

/** [id, name, email, phone, endereco, bairro] */
const CLIENTES: ReadonlyArray<readonly [number, string, string, string, string, string]> = [
  [1, "Ana Souza", "", "(81) 99911-2233", "Rua das Flores, 120", "Boa Viagem"],
  [2, "Bruno Almeida", "", "(81) 98822-3344", "Av. Boa Viagem, 890", "Boa Viagem"],
  [3, "Carla Mendes", "", "(81) 97733-4455", "Rua do Sol, 45", "Pina"],
  [4, "Diego Ferreira", "", "(81) 96644-5566", "Rua Aurora, 210", "Casa Amarela"],
];

/** [id, nome, kg_inclusos, preco, validade_dias, ativo] */
const PLANOS: ReadonlyArray<readonly [number, string, number, number, number, number]> = [
  [1, "Plano 10 kg no mês", 10, 170, 30, 1],
  [2, "Plano 20 kg no mês", 20, 320, 30, 1],
];

/** [id, bairro, taxa] */
const TAXAS: ReadonlyArray<readonly [number, string, number]> = [
  [1, "Boa Viagem", 8],
  [2, "Pina", 8],
  [3, "Casa Amarela", 12],
  [4, "Centro", 10],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_prefix', 'PED')");
    await seedIfEmpty("servicos", ["id", "name", "description", "price", "cobranca"], SERVICOS);
    await seedIfEmpty("clientes", ["id", "name", "email", "phone", "endereco", "bairro"], CLIENTES);
    await seedIfEmpty("planos", ["id", "nome", "kg_inclusos", "preco", "validade_dias", "ativo"], PLANOS);
    await seedIfEmpty("taxas_bairro", ["id", "bairro", "taxa"], TAXAS);
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): os mesmos serviços, planos e taxas
 * de exemplo do piloto, com o tenant_id do novo tenant e ids próprios
 * (autoincremento). Idempotente: se o tenant já tem serviços, não faz nada.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM servicos WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, description, price, cobranca] of SERVICOS) {
    await run(
      "INSERT INTO servicos (tenant_id, name, description, price, cobranca, ativo) VALUES (?, ?, ?, ?, ?, 1)",
      [tenant, name, description, price, cobranca],
    );
  }
  for (const [, nome, kgInclusos, preco, validadeDias, ativo] of PLANOS) {
    await run(
      "INSERT INTO planos (tenant_id, nome, kg_inclusos, preco, validade_dias, ativo) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, nome, kgInclusos, preco, validadeDias, ativo],
    );
  }
  for (const [, bairro, taxa] of TAXAS) {
    await run(
      "INSERT INTO taxas_bairro (tenant_id, bairro, taxa) VALUES (?, ?, ?)",
      [tenant, bairro, taxa],
    );
  }
  const tenantRow = await get<{ nome: string }>(
    "SELECT nome FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
  if (tenantRow?.nome) {
    await run(
      `INSERT INTO configuracoes (tenant_id, nome) VALUES (?, ?)
       ON CONFLICT(tenant_id) DO UPDATE SET nome = COALESCE(NULLIF(configuracoes.nome, ''), excluded.nome)`,
      [tenant, tenantRow.nome],
    );
  }
}

export async function listServicos(tenant: string): Promise<unknown[]> {
  return query("SELECT * FROM servicos WHERE tenant_id = ? AND ativo = 1 ORDER BY name", [tenant]);
}
