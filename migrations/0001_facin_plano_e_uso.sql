-- Plano do facin por tenant + uso mensal da métrica (pedidos entregues).
--
-- Estas tabelas são do plano que a LAVANDERIA usa no facin. Os planos por kg
-- que a lavanderia vende aos clientes dela ficam em `planos` e
-- `planos_clientes` e não se misturam com nada daqui.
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
