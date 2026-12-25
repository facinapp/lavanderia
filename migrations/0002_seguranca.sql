-- Segurança antes da venda no thelinkpays (25/12/2026).
--
-- Para bancos NOVOS, src/server/schema.sql já cria tudo. Para o D1 que já
-- existe: wrangler d1 migrations apply db-lavanderia --remote
--
-- O que muda:
--  - Pix por lavanderia (antes vinha de FACIN_PIX_* do Worker, igual para
--    todas). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; as outras lavanderias cadastram o delas em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Tabela de tentativas para o limite de login, cadastro e rotas públicas.
--  - Conta no thelinkpays por lavanderia (`tenants.conta_id`): as que já
--    existem ficam com o próprio tenant_id (a assinatura que já existe
--    continua valendo); as novas nascem com um id aleatório.
--  - Código aleatório do pedido público (`pedidos.codigo_acesso`): consultar
--    e cancelar pela vitrine exige o código E o telefone.
--  - Lavanderias antigas (setup de PIN antigo, modo piloto) com `owner_auth`
--    e sem linha em `tenants` ganham a linha: o endereço delas fica marcado
--    como em uso e ninguém se cadastra nem troca o endereço para ele.
--  - Endereço antigo reservado (`slugs_antigos`): quem troca de endereço
--    não o libera para outro cadastro. Índice para a consulta pelo código.
--
-- Este arquivo foi editado no lugar durante a revisão porque NUNCA foi
-- aplicado em banco nenhum. Antes de aplicar, conferir com
-- `wrangler d1 migrations list db-lavanderia --remote` que a 0002 aparece
-- como pendente (ver o roteiro de produção no PR).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
ALTER TABLE tenants ADD COLUMN conta_id TEXT NOT NULL DEFAULT '';
ALTER TABLE pedidos ADD COLUMN codigo_acesso TEXT NOT NULL DEFAULT '';
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp, conta_id)
  SELECT tenant_id, '', '', tenant_id FROM owner_auth
  WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
UPDATE tenants SET conta_id = tenant_id WHERE conta_id = '';
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, criado_em TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_pedidos_codigo_acesso ON pedidos(tenant_id, codigo_acesso);
