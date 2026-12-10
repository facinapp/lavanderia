/** Cliente HTTP mínimo do facin-lavanderia (fetch + JSON). */

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null, tenant?: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (tenant) localStorage.setItem(TENANT_KEY, tenant);
  } catch { /* sem storage — segue sem sessão */ }
}

export function getTenant(): string | null {
  try {
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const tenant = getTenant();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (tenant) headers["x-facin-tenant"] = tenant;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
  }
  return data as T;
}

export interface Servico {
  id: number;
  name: string;
  description: string;
  price: number;
  cobranca: string;
  ativo?: number;
}

export interface Plano {
  id: number;
  nome: string;
  kg_inclusos: number;
  preco: number;
  validade_dias: number;
  ativo: number;
}

export interface Cliente {
  id: number;
  name: string;
  email: string;
  phone: string;
  endereco?: string;
  bairro?: string;
  nao_receber_whatsapp?: number;
}

export interface Pedido {
  id: number;
  identifier: string;
  cliente_id: number;
  status: string;
  origem: string;
  observacoes: string;
  endereco: string;
  bairro: string;
  janela_coleta: string;
  janela_entrega: string;
  data_coleta: string;
  data_entrega: string;
  total: number;
  taxa_bairro: number;
  forma_pagamento: string;
  peso_kg: number;
  saldo_debitado_kg: number;
  credito_origem: string;
  sinal_valor: number;
  sinal_status: string;
  cliente_name?: string;
  cliente_phone?: string;
}

export interface FilaItem {
  id: number;
  pedido_id: number;
  identifier: string;
  cliente_name: string;
  cliente_phone: string;
  tipo: string;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
  data_coleta: string;
  janela_coleta: string;
}

export interface JanelaColeta {
  id: string;
  label: string;
  inicio: string;
  fim: string;
}
