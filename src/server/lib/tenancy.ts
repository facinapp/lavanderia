/**
 * Tenancy facin — nível 2 (dentro do produto).
 *
 * Nível 1 é duro e não está aqui: 1 subdomínio = 1 produto = 1 Worker + 1 D1.
 * `lavanderia.facin.app` só enxerga o D1 `db-lavanderia`; o token de uma
 * lavanderia nunca abre outra, porque nem o banco é o mesmo.
 *
 * Nível 2 é este arquivo: dentro do D1 do produto, cada lavanderia cliente é
 * um `tenant_id`, e TODA query é filtrada por ele. O tenant do pedido vem,
 * nesta ordem:
 *   1. variável de contexto `tenantId` (definida pelo middleware);
 *   2. parâmetro `?tenant=` da URL (cadastro e vitrine no staging, onde
 *      várias lavanderias dividem o mesmo Worker workers.dev);
 *   3. header `x-facin-tenant` (painel do dono e testes multi-tenant);
 *   4. claim `tenant` do Bearer (token da conta/PIN), sem verificar a
 *      assinatura aqui — a guarda do dono valida depois;
 *   5. variável de ambiente `FACIN_TENANT_ID` (um tenant por deploy);
 *   6. `default` — o tenant do piloto, dono único.
 *
 * O `?tenant=` / header NÃO abrem dados do dono sozinhos: as rotas do
 * dono exigem token, e o token carrega o tenant e é assinado com o segredo
 * desse tenant (lib/auth.ts). Não existe modo aberto. O que o parâmetro
 * alcança sem token são só as rotas públicas (serviços, preços, janelas),
 * que já são públicas por natureza.
 */

export const DEFAULT_TENANT = "default";

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function tenantFromBearer(authHeader: string | undefined): string | null {
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (ch) => ch.charCodeAt(0)),
      ),
    ) as { tenant?: string };
    if (typeof payload.tenant === "string" && TENANT_RE.test(payload.tenant)) return payload.tenant;
  } catch { /* token malformado — segue para as outras fontes */ }
  return null;
}

export function resolveTenantId(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  get?: (key: string) => unknown;
}): string {
  try {
    const fromContext = c.get?.("tenantId");
    if (typeof fromContext === "string" && TENANT_RE.test(fromContext)) return fromContext;
  } catch { /* contexto sem tenant — segue para as outras fontes */ }
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && TENANT_RE.test(fromQuery)) return fromQuery;
  } catch { /* sem query — segue */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
  const fromToken = tenantFromBearer(c.req?.header?.("authorization"));
  if (fromToken) return fromToken;
  const fromEnv = c.env?.FACIN_TENANT_ID;
  if (typeof fromEnv === "string" && TENANT_RE.test(fromEnv)) return fromEnv;
  return DEFAULT_TENANT;
}

/** Atalho usado dentro dos handlers: o tenant do pedido atual. */
export function tenantId(c: Parameters<typeof resolveTenantId>[0]): string {
  return resolveTenantId(c);
}

/** Nome do produto a partir do host (`lavanderia.facin.app` -> `lavanderia`). */
export function productFromHost(host: string | undefined): string {
  if (!host) return "lavanderia";
  const clean = host.split(":")[0].toLowerCase();
  if (clean.endsWith(".facin.app")) return clean.slice(0, -".facin.app".length) || "lavanderia";
  return "lavanderia";
}

/**
 * Slug de tenant a partir do nome da lavanderia: minúsculas, sem acento,
 * só [a-z0-9-], no máximo 32 caracteres. Devolve "" quando não sobra nada.
 */
export function slugifyTenant(nome: string): string {
  const slug = (nome ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return slug;
}

/** Endereços que nenhuma lavanderia pode pegar (rotas e nomes da facin). */
const RESERVADOS = new Set([
  DEFAULT_TENANT, "admin", "api", "app", "suporte", "facin", "painel", "agendar",
  "p", "www", "login", "cadastro", "comecar", "privacidade", "static", "assets",
]);

export function isValidTenantSlug(slug: string): boolean {
  return TENANT_RE.test(slug ?? "") && !RESERVADOS.has(slug);
}
