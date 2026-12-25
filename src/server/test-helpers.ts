/**
 * Ajuda dos testes: entra como dono do tenant do pedido.
 *
 * Não existe mais modo piloto aberto, então as rotas do dono exigem token.
 * `comoDono` acrescenta o `Authorization` do tenant do pedido (header
 * `x-facin-tenant`, `?tenant=` ou `default`), criando a linha `owner_auth`
 * quando o teste ainda não criou. Um teste que quer o pedido SEM token passa
 * `authorization: ""`; quem passa um token próprio fica com o dele.
 *
 * Rotas abertas (setup/login/status do dono, /api/public, /api/auth,
 * /api/suporte e páginas) seguem sem token, para não mexer no que testam.
 */
import type { DatabaseSync } from "node:sqlite";
import { signOwnerToken } from "./core/cripto.ts";

const ABERTAS = [/^\/api\/owner\/(setup|login|status)\b/, /^\/api\/public\//, /^\/api\/auth\//, /^\/api\/suporte\//];

export async function comoDono(
  db: DatabaseSync, path: string, headers: Record<string, string> = {},
): Promise<Record<string, string>> {
  const chaves = Object.keys(headers).map((k) => k.toLowerCase());
  if (chaves.includes("authorization")) {
    const out = { ...headers };
    for (const k of Object.keys(out)) if (k.toLowerCase() === "authorization" && !out[k]) delete out[k];
    return out;
  }
  const url = new URL(path, "https://teste.local");
  if (!url.pathname.startsWith("/api/") || ABERTAS.some((re) => re.test(url.pathname))) return headers;
  const tenant = headers["x-facin-tenant"] ?? url.searchParams.get("tenant") ?? "default";
  let row = db.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?").get(tenant) as { jwt_secret: string } | undefined;
  if (!row) {
    db.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)").run(tenant, `segredo-teste-${tenant}`);
    row = { jwt_secret: `segredo-teste-${tenant}` };
  }
  return { ...headers, authorization: `Bearer ${await signOwnerToken(row.jwt_secret, tenant)}` };
}

/**
 * Pedido criado pela vitrine, lido direto do banco. A resposta pública só
 * traz o resumo (número, datas, janelas, total): os testes que precisam do
 * id interno, do cliente ou do status do sinal leem aqui.
 */
export function pedidoInterno(db: DatabaseSync, identifier: string): { id: number; cliente_id: number; sinal_status: string } {
  const row = db.prepare("SELECT id, cliente_id, sinal_status FROM pedidos WHERE identifier = ?").get(identifier) as
    { id: number; cliente_id: number; sinal_status: string } | undefined;
  if (!row) throw new Error(`pedido ${identifier} não encontrado`);
  return row;
}
