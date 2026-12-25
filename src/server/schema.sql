-- Schema do piloto lavanderia (facin.app) — Hono + D1.
--
-- Domínio: pedidos de roupa com coleta, lavagem e entrega de volta.
-- Serviços por peça e por kg, plano mensal com saldo em kg, agenda de
-- coletas e entregas, caixa do dia. Sem aulas, turmas, professores,
-- produtos de balcão ou assinaturas genéricas.
--
-- Todo tenant (lavanderia) vive no mesmo D1 do produto; TODA tabela
-- carrega tenant_id e TODA query filtra por ele. Ver lib/tenancy.ts.
--
-- Status do pedido:
--   recebido -> lavando -> pronto -> entregue
--   recebido/lavando/pronto -> cancelado
-- Entregar exige forma de pagamento ou saldo de plano cobrindo o valor.
CREATE TABLE IF NOT EXISTS _meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  -- Troca de endereço: uma vez só, antes do plano pago.
  slug_trocado_em TEXT NOT NULL DEFAULT '',
  -- Conta no thelinkpays: aleatória no cadastro, não o slug (troca de
  -- endereço não passa a assinatura para quem pegar o endereço antigo).
  conta_id TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tenant_contas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL DEFAULT '',
  senha_hash TEXT NOT NULL DEFAULT '',
  google_sub TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_tenant ON tenant_contas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_google ON tenant_contas(google_sub);
CREATE TABLE IF NOT EXISTS owner_auth (
  tenant_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  jwt_secret TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS configuracoes (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  antecedencia_minima_min INTEGER NOT NULL DEFAULT 60,
  intervalo_min INTEGER NOT NULL DEFAULT 30,
  horarios TEXT NOT NULL DEFAULT '{}',
  lembrete_janelas TEXT NOT NULL DEFAULT '[1440,120]',
  retorno_dias INTEGER NOT NULL DEFAULT 30,
  sinal_tipo TEXT NOT NULL DEFAULT 'nenhum',
  sinal_valor REAL NOT NULL DEFAULT 0,
  janelas_coleta TEXT NOT NULL DEFAULT '[]',
  -- Pix da própria lavanderia (sem chave, o pedido não mostra Pix).
  pix_chave TEXT NOT NULL DEFAULT '',
  pix_nome TEXT NOT NULL DEFAULT '',
  pix_cidade TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_configuracoes_tenant ON configuracoes(tenant_id);
CREATE TABLE IF NOT EXISTS taxas_bairro (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  bairro TEXT NOT NULL DEFAULT '',
  taxa REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_taxas_bairro_tenant ON taxas_bairro(tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_taxas_bairro_unica ON taxas_bairro(tenant_id, bairro);
CREATE TABLE IF NOT EXISTS servicos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  cobranca TEXT NOT NULL DEFAULT 'peca',
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_servicos_tenant ON servicos(tenant_id);
CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  bairro TEXT NOT NULL DEFAULT '',
  nao_receber_whatsapp INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clientes_tenant ON clientes(tenant_id);
CREATE INDEX IF NOT EXISTS idx_clientes_tenant_phone ON clientes(tenant_id, phone);
CREATE TABLE IF NOT EXISTS planos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  nome TEXT NOT NULL DEFAULT '',
  kg_inclusos REAL NOT NULL DEFAULT 0,
  preco REAL NOT NULL DEFAULT 0,
  validade_dias INTEGER NOT NULL DEFAULT 30,
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_planos_tenant ON planos(tenant_id);
CREATE TABLE IF NOT EXISTS planos_clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  plano_id INTEGER NOT NULL REFERENCES planos(id) ON DELETE CASCADE,
  saldo_kg REAL NOT NULL DEFAULT 0,
  comprado_em TEXT NOT NULL DEFAULT (date('now')),
  valido_ate TEXT NOT NULL DEFAULT '',
  forma_pagamento TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_planos_clientes_tenant ON planos_clientes(tenant_id, cliente_id);
CREATE TABLE IF NOT EXISTS pedidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL DEFAULT '',
  cliente_id INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'recebido',
  origem TEXT NOT NULL DEFAULT 'pedido_publico',
  observacoes TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  bairro TEXT NOT NULL DEFAULT '',
  janela_coleta TEXT NOT NULL DEFAULT '',
  janela_entrega TEXT NOT NULL DEFAULT '',
  data_coleta TEXT NOT NULL DEFAULT '',
  data_entrega TEXT NOT NULL DEFAULT '',
  total REAL NOT NULL DEFAULT 0,
  taxa_bairro REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT DEFAULT '',
  peso_kg REAL NOT NULL DEFAULT 0,
  saldo_debitado_kg REAL NOT NULL DEFAULT 0,
  credito_origem TEXT NOT NULL DEFAULT 'avulso',
  sinal_valor REAL NOT NULL DEFAULT 0,
  sinal_status TEXT NOT NULL DEFAULT '',
  sinal_pix TEXT DEFAULT '',
  recebido_em TEXT DEFAULT '',
  lavando_em TEXT DEFAULT '',
  pronto_em TEXT DEFAULT '',
  entregue_em TEXT DEFAULT '',
  cancelado_em TEXT DEFAULT '',
  -- Código aleatório do pedido público: com o telefone, consulta e cancela.
  codigo_acesso TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pedidos_tenant ON pedidos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_pedidos_tenant_coleta ON pedidos(tenant_id, data_coleta);
CREATE INDEX IF NOT EXISTS idx_pedidos_tenant_entrega ON pedidos(tenant_id, data_entrega);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_tenant_identifier ON pedidos(tenant_id, identifier);
CREATE TABLE IF NOT EXISTS pedido_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  servico_id INTEGER NOT NULL REFERENCES servicos(id) ON DELETE CASCADE,
  quantidade REAL NOT NULL DEFAULT 1,
  preco_unitario REAL NOT NULL DEFAULT 0,
  cobranca TEXT NOT NULL DEFAULT 'peca',
  subtotal REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pedido_itens_tenant ON pedido_itens(tenant_id, pedido_id);
CREATE TABLE IF NOT EXISTS lembretes_fila (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'lembrete',
  janela_min INTEGER,
  mensagem TEXT NOT NULL DEFAULT '',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lembretes_fila_unico
  ON lembretes_fila(tenant_id, pedido_id, tipo, janela_min);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_tenant ON lembretes_fila(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_apt ON lembretes_fila(pedido_id);
CREATE TABLE IF NOT EXISTS mensagens_agendadas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  titulo TEXT NOT NULL DEFAULT '',
  mensagem TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'manual',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'agendada',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS mensagem_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  mensagem_id INTEGER NOT NULL REFERENCES mensagens_agendadas(id) ON DELETE CASCADE,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mensagem_envios_tenant ON mensagem_envios(tenant_id, mensagem_id);
-- Plano do facin por tenant (a lavanderia usando o facin). Versionado em
-- migrations/0001_facin_plano_e_uso.sql. Não confundir com `planos` e
-- `planos_clientes`, que são os planos por kg vendidos aos clientes.
CREATE TABLE IF NOT EXISTS facin_plano_tenant (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis' CHECK (plano IN ('gratis', 'pago')),
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  registrado_por TEXT NOT NULL DEFAULT '',
  observacao TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS facin_uso_mensal (
  tenant_id TEXT NOT NULL,
  metrica TEXT NOT NULL,
  mes TEXT NOT NULL,
  quantidade INTEGER NOT NULL DEFAULT 0,
  carencia_inicio TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, metrica, mes)
);
CREATE TABLE IF NOT EXISTS facin_uso_registros (
  tenant_id TEXT NOT NULL,
  metrica TEXT NOT NULL,
  registro_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  contado_em TEXT NOT NULL,
  PRIMARY KEY (tenant_id, metrica, registro_id)
);
CREATE INDEX IF NOT EXISTS idx_facin_uso_registros_mes ON facin_uso_registros(tenant_id, metrica, mes);
-- Limite de tentativas de login e cadastro (core/limite.ts).
CREATE TABLE IF NOT EXISTS tentativas_login (
  chave TEXT PRIMARY KEY,
  tentativas INTEGER NOT NULL DEFAULT 0,
  janela_inicio INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0
);
-- Endereços que uma lavanderia largou ao trocar: ficam reservados para
-- sempre (links, QR e cartões antigos apontam para eles), nunca vão para
-- outro cadastro. `tenant_id` é o endereço novo.
CREATE TABLE IF NOT EXISTS slugs_antigos (
  slug TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  criado_em TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pedidos_codigo_acesso ON pedidos(tenant_id, codigo_acesso);
