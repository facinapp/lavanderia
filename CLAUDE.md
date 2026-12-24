# facin.app · lavanderia

Pedidos de coleta e entrega, planos por kg e caixa para lavanderias. Um dos 20 apps da facin, vendido por assinatura no thelinkpays. Worker `facin-lavanderia`, D1 `db-lavanderia`; o `wrangler.toml` ainda descreve o ambiente como piloto em workers.dev.

## Comandos

```bash
npm ci
npm test         # node --test com SQLite em memória; 68 testes, ~2,5 s
npm run build    # vite build, gera dist/ em ~1 s
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual (imports com `.ts`, `node:sqlite` sem tipos), então não serve de verificação. A prova de que uma mudança funciona é `npm test` e `npm run build` passando. O CI (`.github/workflows/ci.yml`) roda só `npm test` em todo PR; o build não está coberto, rode à mão.

## Mapa

- `src/server/index.ts`: monta o app Hono e a guarda de `/api/*`. Ficam sem login só `/api/public/*` e a lista `ABERTO`.
- `src/server/routes/`: uma rota por área (`public`, `owner`, `auth`, `plano`, `thelinkpays`, `settings`, `mensagens`, `lembretes`, `retencao`, `privacidade`).
- `src/server/lib/`: regras de negócio. `tenancy.ts` resolve a lavanderia do pedido, `auth.ts` valida o dono (token da conta, PIN ou Cloudflare Access), `owner-crypto.ts` faz hash e token, `thelinkpays.ts` e `plano-facin*.ts` cuidam do plano e dos limites, `create-booking.ts` e `bookings.ts` são o fluxo de pedido.
- `src/server/schema.sql`: o schema inteiro. O Worker não aplica este arquivo (em runtime só semeia dados, `seed.ts`); os testes sobem o arquivo num SQLite em memória (`test-db.ts`).
- `migrations/`: migrações SQL versionadas (hoje só `0001_facin_plano_e_uso.sql`). O `wrangler.toml` não declara `migrations_dir`.
- `src/client/`: painel em Preact e Tailwind 4. `public/` são as telas sem login (landing, `/agendar`, vitrine `/p/<slug>`).
- `src/shared/`: código usado pelos dois lados.

Não há código morto em `src/`. São sobras do projeto de origem ("Studio OS") e não descrevem este app: o `README.md` até a seção "License" (fala de Express, Docker, Stripe e Mindbody, que não existem aqui; só a seção final "Plano pago pelo thelinkpays" vale), `.github/FUNDING.yml` e os modelos de issue. Os workflows `ci.yml` e `guards.yml` também vieram de lá e usam actions e pacotes de terceiros (`Booyaka101/*`, `npm-script-lens`); eles rodam de verdade, então não mexa sem pedido.

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada lavanderia cliente é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`servico_id`, `cliente_id`, `plano_id`...) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro.
   Estado atual: com token, o tenant vem do claim e um `?tenant=` diferente é recusado (`lib/auth.ts:176-180`, cumprido); mas um JWT do Access vale para o tenant de `?tenant=` ou `x-facin-tenant` (`lib/auth.ts:206-210`, `246-250`); os JOINs de `lib/bookings.ts:85-89`, `routes/owner.ts:107,114,355` e `routes/mensagens.ts:26,78` não repetem `tenant_id` na tabela unida.
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. Rota nova de API nasce protegida; só entra em `ABERTO` ou em `/api/public/` com motivo escrito no PR.
   Estado atual: ainda há modo piloto (sem token, sem Access configurado e sem PIN, a guarda libera a loja: `lib/auth.ts:213-219`, `253-256`); `/api/owner/setup` está em `ABERTO` e cria o PIN sem login (`index.ts:47`, `routes/owner.ts:41-50`); `/api/auth/google` não verifica o id_token (`routes/auth.ts:40`, `126-142`); `FACIN_OWNER_PIN` global vale para qualquer lavanderia (`lib/auth.ts:146-151`); PIN e senha usam SHA-256 de uma passada e não há limite de tentativas (`lib/owner-crypto.ts:46-50`); `/api/auth/tenants` devolve ou cria a loja de qualquer e-mail informado (`routes/auth.ts:162-170`).
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
   Estado atual: `/api/public/meus-pedidos` devolve os pedidos inteiros (`b.*`, com endereço) só com o telefone (`routes/public.ts:133-144`). Nenhuma rota pública chama o thelinkpays (cumprido).
4. **O plano só muda pelo thelinkpays ou pelo suporte.** O dono não se promove sozinho. Cumprido: não existe `POST /api/owner/plano`; a ativação manual é `POST /api/suporte/plano`, que só responde com o secret `FACIN_SUPORTE_TOKEN` no header (`routes/plano.ts:173-191`).
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET`, `FACIN_SUPORTE_TOKEN` e PINs são secrets do Worker. `wrangler.toml` só leva vars públicas.

Pix da lavanderia deve vir da configuração da loja. Estado atual: vem de `FACIN_PIX_*` global (`lib/create-booking.ts:179-181`).

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, a lavanderia B tentando ler a lavanderia A e recebendo 404 ou 401).

## Testes

Não há cliente de teste compartilhado: cada arquivo tem um `setup()` próprio que chama `makeTestDb()` (`src/server/test-db.ts`) e `createApp()`, e faz `app.request(path, init, { DB: db })`. Sem token, a loja `default` responde em modo piloto; para testar com login, veja `loginAs` em `fase3.test.ts` (cadastro por e-mail e senha). Os testes ficam em `src/server/*.test.ts` e `src/shared/*.test.ts` (13 arquivos).

## Entrega

- Branch padrão: `main`. O README diz que **cada merge nela publica pelo Workers Builds**. Por isso o trabalho termina em PR aberto com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote` nem `wrangler secret` sem pedido explícito.
- Mudança de schema: `schema.sql` sozinho não altera o D1, que já tem tabelas criadas. Inclua a migração em `migrations/` e diga no PR qual comando o Tales precisa rodar.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `npm test` e `npm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` nasceram do mesmo molde e repetem `lib/auth.ts`, `lib/tenancy.ts`, `lib/owner-crypto.ts`, `routes/auth.ts` e a camada do thelinkpays. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio.
