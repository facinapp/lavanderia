/**
 * Auth do dono — PIN (Fase 2) + Cloudflare Access (plano A do login com
 * Google, mesmo padrão da mecânica).
 *
 * O PIN vive SÓ como hash (sal + SHA-256) na tabela `owner_auth` do D1.
 * O token de sessão (conta ou PIN) é um JWT HMAC assinado SEMPRE com o
 * `jwt_secret` da linha `owner_auth` do tenant (ou FACIN_JWT_SECRET,
 * quando configurado). Cadastro e login de conta criam essa linha com
 * pin_hash vazio se ela ainda não existir — sem segredo derivado de
 * e-mail. Sem PIN criado, o painel fica em modo piloto ABERTO (sem
 * token). Com PIN criado, as rotas do dono exigem o token — exceto o
 * login e o setup.
 *
 * O JWT do Access válido vale como login do dono (plano A): quando
 * CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD estão configurados e o header
 * `CF-Access-JWT-Assertion` é válido, `requireOwner` aceita sem PIN.
 * Com CF_ACCESS_AUD="PREENCHER_APOS_ACCESS" (placeholder, aplicação
 * ainda não criada), o Access conta como não configurado.
 *
 * `requireOwnerStrict` é para as rotas do dono mais sensíveis
 * (`/api/owner/*`): com o Access configurado, só o JWT do Access entra;
 * sem Access configurado, só o token do PIN entra. Nunca modo piloto.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, isValidPin, generateJwtSecret } from "./owner-crypto.ts";
import { verifyAccessRequest } from "./access.ts";
import { tenantId } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  email?: string;
  iss?: string;
}

export interface OwnerAuth {
  token: string;
  tenant: string;
  email?: string;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/**
 * Garante a linha `owner_auth` do tenant com um jwt_secret estável.
 * pin_hash vazio = conta sem PIN (o painel ainda pode usar o token da
 * conta). Idempotente: se a linha já existe, devolve o segredo atual.
 */
export async function ensureOwnerAuthSecret(tenant: string): Promise<string> {
  const existing = await getOwnerAuth(tenant);
  if (existing?.jwt_secret) return existing.jwt_secret;
  const secret = generateJwtSecret();
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, secret],
  );
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) {
    throw new Error("Não foi possível criar o segredo da conta.");
  }
  return row.jwt_secret;
}

function envSecret(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_JWT_SECRET;
  return typeof env === "string" && env.length >= 16 ? env : null;
}

function envPin(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_OWNER_PIN;
  return typeof env === "string" && isValidPin(env) ? env : null;
}

/** O tenant já tem PIN (no D1 ou na env)? Uma linha de owner_auth com
 * pin_hash vazio (criada só para guardar o segredo da conta do tenant)
 * NÃO conta como PIN. */
export async function ownerHasPin(c: { env?: Record<string, unknown> }, tenant: string): Promise<boolean> {
  if (envPin(c)) return true;
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

export function accessConfigured(c: { env?: Record<string, unknown> }): boolean {
  const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
  const aud = c.env?.CF_ACCESS_AUD;
  return (
    typeof team === "string" && team.length > 0 &&
    typeof aud === "string" && aud.length > 0 && !aud.startsWith("PREENCHER_")
  );
}

/** Cria o PIN do dono (só a primeira vez; segunda tentativa dá 409). */
export async function setupOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const existing = await getOwnerAuth(tenant);
  if (existing?.pin_hash) return { ok: false, error: "PIN já criado para esta lavanderia." };
  if (envPin(c)) return { ok: false, error: "PIN já criado para esta lavanderia." };
  const secret = existing?.jwt_secret || generateJwtSecret();
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), secret],
  );
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). */
export async function loginOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const env = envPin(c);
  if (env) {
    if (pin !== env) return { ok: false, error: "PIN incorreto." };
    const secret = envSecret(c) ?? await ensureOwnerAuthSecret(tenant);
    return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
  }
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta lavanderia." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  const secret = envSecret(c) ?? row.jwt_secret;
  return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Ordem: JWT do Access (plano A) -> token do PIN -> modo piloto aberto
 * (só quando não há PIN nem Access configurado).
 */
export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) {
    if (accessConfigured(c)) return null;
    if (await ownerHasPin(c, tenant)) return null;
    return { tenant };
  }
  const row = await getOwnerAuth(tenant);
  const secret = envSecret(c) ?? row?.jwt_secret ?? null;
  if (!secret) return null;
  const valid = await verifyOwnerToken(token, secret, tenant);
  if (!valid) return null;
  return { tenant, iss: "pin" };
}

/** Guarda de rota do dono: sem login válido, 401. */
export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * Guarda estrita, para as rotas que a aplicação Access cobre
 * (`/api/owner/*`): com o Access configurado, só o JWT do Access entra —
 * o edge garante o header `CF-Access-JWT-Assertion` nesses caminhos
 * para quem passou pelo login. Sem Access configurado, vale o mesmo
 * que verifyOwner: token do PIN quando há PIN, modo piloto aberto
 * quando não há PIN nem Access (mesma semântica da mecânica).
 */
export async function requireOwnerStrict(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  if (accessConfigured(c)) return null;
  return verifyOwner(c);
}

/** Decodifica o token (sem verificar) para ler o tenant — usado no login Google. */
export function parseOwnerToken(token: string): { tenant?: string; email?: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (ch) => ch.charCodeAt(0)),
      ),
    ) as { tenant?: string; email?: string };
    return payload;
  } catch {
    return null;
  }
}
