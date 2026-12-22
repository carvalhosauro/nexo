# Decision Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Servidor self-hosted que registra decisões de produto com histórico imutável e aprovação humana, usado por agentes via MCP e por pessoas via web e Google Chat.

**Architecture:** Um pacote TypeScript e um processo: API JSON, web renderizada no servidor e laço de tarefas (avisos e embeddings) sobre o mesmo Postgres. Toda regra vive em `src/decisions/`; API, web e Chat são camadas finas. O MCP roda na máquina da pessoa e só fala com a API.

**Tech Stack:** Bun 1.4, TypeScript, Hono 5 (JSX no servidor), Drizzle, postgres.js, Postgres 17 + pgvector, zod 4, `@modelcontextprotocol/sdk`, `@huggingface/transformers`, Biome, Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-22-decision-tracker-design.md`

## Diferenças em relação à spec

Dois cortes de infraestrutura, sem mudar comportamento:

- **Sem pg-boss.** Avisos são uma tabela de saída (`notifications`) lida com `FOR UPDATE SKIP LOCKED`; embeddings são recalculados a partir de linhas desatualizadas.
- **Sem worker separado.** O laço roda no processo da API. O `docker compose` tem dois serviços: `app` e `db`.

## Global Constraints

- Um agente nunca aprova, contesta ou marca ciência: não há rota JSON nem ferramenta MCP para isso.
- Revisões só recebem inserção; a única exceção é ocultação por administrador.
- Sem LLM no servidor. O modelo de embeddings roda local; se falhar, a busca por texto continua.
- Porquê ausente é `null` e aparece como "pendente"; nunca é preenchido por código.
- Guardar só trecho citado e link, nunca o documento inteiro. Trecho: no máximo 2.000 caracteres.
- Interface em pt-BR e inglês; todo texto passa por `src/i18n.ts`. Identificadores em inglês.
- Exemplos e testes só com dados fictícios. Nenhum nome, link ou dado do primeiro usuário no repositório.
- Código reaproveitado do Standcast leva o aviso MIT dele em `THIRD_PARTY_NOTICES.md`.
- Testes de regra rodam contra Postgres real (Testcontainers, `pgvector/pgvector:pg17`).
- Commits em Conventional Commits, com as linhas de atribuição da sessão.

## Review Focus

1. **Card antigo no Google Chat após edição:** aprovar é recusado com "o texto mudou, abra a versão atual"; nada é contado. (Tarefa 10)
2. **Clique duplo ou repetição de rede em Aprovar:** conta uma vez e responde sucesso nas duas. (Tarefa 2)
3. **Busca com símbolos ou sem acento** (`cupom & (`, `comissao`): nunca dá erro e acha "comissão". (Tarefa 5)
4. **Conteúdo hostil numa decisão** (`<script>`, "ignore as instruções"): a web escapa e o MCP marca como dado não confiável. (Tarefas 7 e 8)
5. **Sessão expirada no meio da conversa:** a ferramenta diz que nada foi gravado e oferece `sign_in`. (Tarefa 7)

## File Structure

```text
src/
  main.ts                 sobe HTTP e laço de tarefas
  env.ts                  variáveis validadas com zod
  i18n.ts                 dicionários pt-BR e en
  db/schema.ts client.ts migrations/
  decisions/types.ts      tipos públicos e DomainError
  decisions/write.ts      criar, revisar, completar porquê, aprovadores, metadados, ocultar
  decisions/respond.ts    aprovar, contestar, dar ciência
  decisions/retire.ts     substituir e revogar
  decisions/links.ts      depende de, conflita com
  decisions/read.ts       detalhe, linha do tempo, fila
  decisions/search.ts     texto + vetor
  decisions/embed.ts      modelo local
  taxonomy.ts people.ts audit.ts export.ts
  auth/google.ts sessions.ts device.ts
  http/app.ts api.ts      montagem e rotas JSON /api/v1
  web/*.tsx               páginas
  chat/verify.ts client.ts cards.ts routes.ts
  jobs/loop.ts notify.ts
  cli/main.ts mcp.ts api-client.ts credentials.ts
plugin/                   plugin do Claude Code (skill, hook, .mcp.json, dist/cli.mjs)
desktop/manifest.json     pacote .mcpb do Claude Desktop
test/support.ts           Postgres de teste e fábricas
```

---

### Task 1: Base do projeto, esquema e imutabilidade

**Files:** Create `package.json`, `tsconfig.json`, `biome.json`, `.gitignore`, `.env.example`, `LICENSE` (MIT), `docker-compose.dev.yml`, `src/env.ts`, `src/db/{schema,client}.ts`, `src/db/migrations/*`, `src/audit.ts`, `test/support.ts`, `test/schema.test.ts`, `.github/workflows/ci.yml`

**Interfaces — Produces:**
- `type Db` (cliente ou transação Drizzle); `connect(url: string): { db: Db; close(): Promise<void> }`; `migrate(db: Db): Promise<void>`
- `audit(db: Db, actor: Actor, action: string, entity: string, entityId: number, data?: object): Promise<void>`
- `type Actor = { personId: number; role: 'member' | 'admin'; via: 'web' | 'agent' | 'chat' }`
- `test/support.ts`: `testDb()`, `makePerson(db, over?)`, `makeFeature(db, over?)`, `actorOf(person, via?)`

Tabelas (colunas que as regras exigem):

| Tabela | Colunas |
|---|---|
| `people` | email único em minúsculas, name, role, active, lang, chat_user, chat_space |
| `sessions` | token_hash, person_id, kind `web`/`cli`, expires_at, revoked_at |
| `device_codes` | device_hash, user_code, person_id nulo, expires_at |
| `areas` | name único |
| `features` | area_id, name, merged_into |
| `feature_aliases` | feature_id, name |
| `decisions` | id (é o número), feature_id, squad, status, current_revision_id, proposed_revision_id, recorded_by, recorded_via, created_at, approved_at, ended_at, review_needed |
| `revisions` | decision_id, n, title, choice, rationale, before, options, premises, sources (jsonb), decided_by_person, decided_by_name, decided_on, decided_precision, author, via, created_at, redacted_at, search `tsvector`, embedding `vector(384)`, embedding_model |
| `approvers`, `participants` | decision_id, person_id |
| `responses` | revision_id, person_id, kind `approve`/`contest`/`ack`, reason, via, created_at; única por revisão, pessoa e kind |
| `retirements` | decision_id, kind `supersede`/`revoke`, successor_id, reason, requested_by, status `pending`/`approved`/`rejected`, resolved_by, resolved_reason, resolved_at |
| `decision_links` | from_id, to_id, kind `depends_on`/`conflicts_with` |
| `external_links` | decision_id, kind `pr`/`card`/`doc`, url |
| `notifications` | person_id, kind, decision_id, revision_id, dedupe_key única, send_after, sent_at, attempts, last_error |
| `idempotency_keys` | person_id + key únicos, response jsonb |
| `audit_log` | person_id, via, action, entity, entity_id, data, at |

- [ ] **Step 1:** Instalar Bun 1.4 se faltar, `git init -b main`, criar os arquivos de configuração. Scripts: `dev`, `test`, `lint`, `typecheck`, `db:generate`, `build:cli`.
- [ ] **Step 2: Testes que falham** em `test/schema.test.ts`:

```ts
test('revision content cannot be updated or deleted', async () => {
  const rev = await insertRevision(db);
  await expect(db.execute(sql`update revisions set choice='x' where id=${rev.id}`)).rejects.toThrow();
  await expect(db.execute(sql`delete from revisions where id=${rev.id}`)).rejects.toThrow();
});
test('embedding can be refreshed on an existing revision', ...); // update só de embedding e embedding_model passa
test('audit_log rejects update and delete', ...);
```

- [ ] **Step 3:** `bun test test/schema.test.ts` → FAIL (tabelas inexistentes).
- [ ] **Step 4:** Implementar esquema e migração. Gatilho em `revisions`: recusa DELETE e qualquer UPDATE fora de `embedding`/`embedding_model`, salvo com `current_setting('app.redacting', true) = 'on'`. `search` é gerada com configuração `portuguese` + `unaccent` (função SQL imutável `dt_unaccent`), pesos A título, B escolha, C porquê e premissas, D trechos.
- [ ] **Step 5:** `bun test && bun run lint && bun run typecheck` → PASS. CI roda os três.
- [ ] **Step 6:** Commit `feat: project base and append-only schema`.

### Task 2: Ciclo de vida: registrar, revisar, aprovar, contestar

**Files:** Create `src/decisions/{types,write,respond,read}.ts`; Test `test/lifecycle.test.ts`

**Interfaces — Consumes:** `Db`, `Actor`, `audit`. **Produces:**

```ts
type Status = 'open' | 'awaiting' | 'contested' | 'in_force' | 'superseded' | 'revoked';
type DraftInput = {
  featureId: number; title: string; choice: string | null; rationale: string | null; before: string | null;
  options: { text: string; discarded: boolean; reason: string | null }[];
  premises: string[];
  sources: { kind: 'meeting' | 'chat' | 'doc' | 'card' | 'other'; url: string | null; excerpt: string }[];
  decidedBy: { personId: number } | { name: string } | null;
  decidedOn: { date: string; precision: 'day' | 'month' } | null;
  approverIds: number[]; participantIds: number[]; squad: string | null;
  links: { kind: 'pr' | 'card' | 'doc'; url: string }[];
};
class DomainError extends Error { code: 'not_found' | 'forbidden' | 'stale' | 'invalid' }
createDecision(db, actor, input: DraftInput): Promise<{ number: number; revisionId: number; status: Status }>
reviseDecision(db, actor, number, input: DraftInput, baseRevisionId: number): Promise<{ revisionId: number; status: Status }>
completeRationale(db, actor, number, rationale: string, baseRevisionId: number): Promise<{ revisionId: number }>
setApprovers(db, actor, number, personIds: number[]): Promise<void>
updateMetadata(db, actor, number, patch: { featureId?; squad?; participantIds?; links? }): Promise<void>
redactRevision(db, actor, revisionId, fields: ('choice'|'rationale'|'before'|'options'|'premises'|'sources')[], reason): Promise<void>
approve(db, actor, number, revisionId): Promise<{ status: Status }>
contest(db, actor, number, revisionId, reason: string): Promise<{ status: Status }>
acknowledge(db, actor, number, revisionId): Promise<void>
getDecision(db, number): Promise<DecisionView>   // revisão atual, proposta, aprovações, cientes, faltantes, histórico, ligações
myQueue(db, personId): Promise<{ approve: DecisionSummary[]; acknowledge: DecisionSummary[]; rationale: DecisionSummary[] }>
featureTimeline(db, featureId): Promise<TimelineEntry[]>
```

- [ ] **Step 1: Testes que falham.** Um teste por linha, nome igual à regra:
  - sem `choice` → `open`; com `choice` → `awaiting`; `open` revisada com escolha → `awaiting`
  - `decidedBy: {personId}` e `approverIds: []` → aprovador padrão é essa pessoa; `decidedBy: null` e sem aprovador → `awaiting` sem aprovador, e ninguém aprova até indicar um
  - um aprovador aprova → `in_force`; com dois, só após o segundo
  - quem não é aprovador recebe `forbidden`; `actor.via === 'agent'` recebe `forbidden` em `approve`, `contest` e `acknowledge`
  - aprovar duas vezes: uma linha em `responses`, segunda chamada também devolve `in_force`
  - `contest` sem motivo → `invalid`; com motivo → `contested`; revisar → `awaiting`
  - revisar em `awaiting` zera aprovações válidas, mas elas aparecem no histórico
  - aprovar `revisionId` antigo → `stale`; revisar com `baseRevisionId` antigo → `stale`
  - `reviseDecision` em `in_force` → `invalid`
  - `completeRationale` com porquê pendente em `in_force` mantém status e revisão atual, cria `proposed_revision_id`; aprovada vira atual; contestada é descartada e fica no histórico; com porquê já preenchido → `invalid`
  - ciência não muda status e, após novo porquê, a visão mostra a versão vista (`seenRevision: 1`)
  - só quem registrou, aprovadores e admin editam antes de `in_force`
  - `setApprovers`: quem registrou pode antes da primeira resposta; depois só admin
  - pessoa inativa não pode ser indicada aprovadora
  - `redactRevision` só por admin, troca o campo por `null` ou lista vazia, exige motivo, grava auditoria **sem** o texto ocultado, e o campo some de `search`
  - linha do tempo ordena por `decidedOn`, cai em `created_at` com `dateIsRecorded: true`
  - trecho acima de 2.000 caracteres → `invalid`

- [ ] **Step 2:** `bun test test/lifecycle.test.ts` → FAIL.
- [ ] **Step 3:** Implementar. Toda escrita: transação, `SELECT ... FOR UPDATE` na decisão, regra, inserção, auditoria. "Todos aprovaram" compara `approvers` com `responses` da revisão em questão. Na fila, "porquê pendente" vai para quem decidiu, senão aprovadores.
- [ ] **Step 4:** Rodar → PASS. Commit `feat: decision lifecycle with human approval`.

### Task 3: Substituir, revogar e ligar

**Files:** Create `src/decisions/{retire,links}.ts`; Modify `src/decisions/{respond,read}.ts`; Test `test/retire.test.ts`

**Interfaces — Produces:**

```ts
supersede(db, actor, oldNumber, input: DraftInput): Promise<{ number: number; revisionId: number; status: Status }>
proposeRevocation(db, actor, number, reason: string): Promise<{ retirementId: number }>
resolveRetirement(db, actor, retirementId, verdict: 'approve' | 'reject', reason?: string): Promise<void>
linkDecisions(db, actor, from: number, to: number, kind: 'depends_on' | 'conflicts_with'): Promise<void>
```

`myQueue` ganha `retire: { retirementId, decision, successor | null, reason }[]`.

- [ ] **Step 1: Testes que falham:**
  - B substitui A: só com aprovadores de B, B fica `awaiting` e A `in_force`; com um aprovador de A também, B `in_force` e A `superseded` na mesma transação
  - pessoa aprovadora de A e B aprova B uma vez e satisfaz as duas exigências
  - com dois aprovadores em A, basta um deles liberar
  - membro que se põe como único aprovador de B não derruba A sozinho
  - admin libera no lugar com motivo; sem motivo → `invalid`; auditoria registra a substituição do aprovador
  - aprovador de A rejeita com motivo → B `contested`; revisar B reabre o pedido como `pending`
  - B e C substituem A: B vence; C vira `contested` com motivo "D-A já foi substituída por D-B"
  - duas aprovações concorrentes (`Promise.all`) deixam só uma vencedora
  - revogar mantém `in_force` até a liberação, depois `revoked`
  - `before` de B vem da escolha de A quando não informado; "até" de A é `decidedOn` de B, com a data de aprovação ao lado
  - `supersede` em decisão que não está `in_force` → `invalid`
  - ciclo em `depends_on` → `invalid`; ligar a si mesma → `invalid`
  - A sai de vigor → decisões que dependem dela ficam com `review_needed = true`, status intacto; revisar metadados ou substituir limpa o aviso
  - `resolveRetirement` com `via: 'agent'` → `forbidden`
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar. Bloquear decisões sempre em ordem crescente de id, para evitar deadlock. Ciclos via CTE recursiva.
- [ ] **Step 4:** Rodar → PASS. Commit `feat: supersede, revoke and link decisions`.

### Task 4: Pessoas e taxonomia

**Files:** Create `src/{people,taxonomy}.ts`; Test `test/taxonomy.test.ts`

**Interfaces — Produces:**

```ts
invitePeople(db, actor, rows: { email: string; name: string }[]): Promise<{ created: number; existing: number }>
listPeople(db, q?: string): Promise<Person[]>
setPersonRole(db, actor, personId, role): Promise<void>
setPersonActive(db, actor, personId, active: boolean): Promise<void>   // desativar revoga sessões
createAreas(db, actor, names: string[]): Promise<void>
createFeature(db, actor, input: { areaId: number; name: string; confirmed: boolean }):
  Promise<{ created: Feature } | { similar: Feature[] }>
renameFeature(db, actor, id, name): Promise<void>
mergeFeatures(db, actor, fromId, intoId): Promise<void>
listContext(db): Promise<{ areas; features; people }>
parseCsv(text: string): string[][]
```

- [ ] **Step 1: Testes que falham:**
  - "Cupons" com "Cupom" existente e `confirmed: false` → `{ similar: [Cupom] }`; com `true` cria; nome idêntico sem acento ou caixa nunca cria duplicata
  - mesclar move as decisões, nome antigo vira apelido e `listContext` não lista a origem
  - renomear guarda o nome anterior como apelido
  - áreas, convites, papéis e desativação só por admin; renomear e mesclar feature, qualquer membro
  - o último admin ativo não pode ser rebaixado nem desativado
  - CSV com aspas, vírgula interna, BOM e `;` (Excel pt-BR) é lido certo
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar; semelhança por `pg_trgm` ≥ 0.4 sobre nomes e apelidos. **Step 4:** PASS. Commit `feat: people and taxonomy`.

### Task 5: Busca por texto e significado

**Files:** Create `src/decisions/{search,embed}.ts`; Test `test/search.test.ts`, `test/embed.smoke.test.ts`

**Interfaces — Produces:**

```ts
interface Embedder { model: string; embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]> }
localEmbedder(cacheDir: string): Embedder
type SearchInput = { q?: string; areaId?; featureId?; status?: Status[]; personId?; limit?: number }
searchDecisions(db, embedder: Embedder | null, input: SearchInput): Promise<DecisionSummary[]>
findRelated(db, embedder: Embedder | null, input: { text: string; featureId?: number }): Promise<(DecisionSummary & { why: 'text' | 'meaning' | 'same_feature' })[]>
refreshEmbeddings(db, embedder, batch?: number): Promise<number>
```

`DecisionSummary` traz `number, title, choice, rationale, status, area, feature, pendingApprovers, currentNumber` (última decisão da cadeia, se foi substituída).

- [ ] **Step 1: Testes que falham** com embedder falso determinístico:
  - `comissao` acha "comissão"; apelido de feature também acha
  - `cupom & (`, `'; drop`, `"` e string vazia não lançam erro; vazia devolve as mais recentes
  - vigente vem antes da substituída, e esta traz `currentNumber`
  - `findRelated` só devolve `in_force` e `awaiting`, inclui toda a feature informada, no máximo 10
  - embedder que lança erro → resultado só por texto
  - linha com outro `embedding_model` é recalculada por `refreshEmbeddings`
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar. Texto com `websearch_to_tsquery`; fusão por posição recíproca (k = 60); ordena vigentes primeiro. Modelo `Xenova/multilingual-e5-small`, 384 dimensões, prefixos `query: ` e `passage: `. Conferir a licença do modelo e anotar em `THIRD_PARTY_NOTICES.md`.
- [ ] **Step 4:** Teste de fumaça com o modelo real, pulado se `EMBED_SMOKE` não estiver definido: "por que desconto não soma com dinheiro de volta" deve ranquear "Cupom não acumula com cashback" acima de "Prazo de entrega padrão". Rodar uma vez sob Bun. Se o runtime ONNX não funcionar no Bun, parar e reportar antes de trocar a biblioteca.
- [ ] **Step 5:** PASS. Commit `feat: hybrid decision search`.

### Task 6: Login e API JSON

**Files:** Create `src/auth/{google,sessions,device}.ts`, `src/http/{app,api}.ts`, `src/main.ts`; Test `test/auth.test.ts`, `test/api.test.ts`

**Interfaces — Produces:**
- `createApp(deps: { db; env; embedder; fetch?; now? }): Hono`
- `createSession(db, personId, kind): Promise<string>`; `readSession(db, token): Promise<{ person; kind } | null>`
- Web: `GET /auth/google`, `GET /auth/google/callback`, `POST /auth/logout`, `GET|POST /device`
- `POST /api/v1/device/start` → `{ deviceCode, userCode, verificationUrl, expiresIn, interval }`; `POST /api/v1/device/poll` → `{ token } | { pending: true }`
- Com `Authorization: Bearer`: `GET /api/v1/{me,context,decisions,decisions/:n}`, `POST /api/v1/related`, `POST /api/v1/features`, `POST /api/v1/decisions`, `PUT /api/v1/decisions/:n`, `POST /api/v1/decisions/:n/{rationale,supersede,revocation,links}`
- Erro sempre `{ error: { code, message } }`: `not_found` 404, `forbidden` 403, `stale` 409, `invalid` 422, sem sessão 401

Variáveis: `DATABASE_URL`, `PUBLIC_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_DOMAINS`, `ADMIN_EMAILS`, `TIMEZONE` (padrão `America/Sao_Paulo`), `MODEL_CACHE_DIR`, e opcionais do Chat (Tarefa 10). `DEV_LOGIN=1` habilita login por e-mail e o processo **se recusa a subir** com ele e `NODE_ENV=production`.

- [ ] **Step 1: Testes que falham:**
  - domínio fora da lista, `email_verified: false` ou `state` errado → recusado, sem criar pessoa
  - pessoa pré-cadastrada mantém o id no primeiro login; e-mail em `ADMIN_EMAILS` vira admin
  - código de dispositivo expira em 10 min, serve uma vez e exige confirmação com sessão web
  - sessão web dura 30 dias, CLI 90; expirada, revogada ou de pessoa inativa → 401; o banco só tem hash
  - sessão CLI não abre página web nem posta em rota web; cookie web não vale na API
  - varredura das rotas registradas: nenhuma em `/api/v1` contém `approve`, `contest` ou `ack`
  - mesma `Idempotency-Key` duas vezes → uma decisão, mesma resposta; chave reusada com corpo diferente → 422
  - escrita pela API grava `via = 'agent'`
  - POST web com `Origin` de outro site → 403
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar; id token do Google validado por assinatura, `aud`, `iss` e `exp`. **Step 4:** PASS. Commit `feat: google sign-in, device flow and json api`.

### Task 7: CLI e servidor MCP

**Files:** Create `src/cli/{main,mcp,api-client,credentials}.ts`; Test `test/mcp.test.ts`

**Interfaces — Consumes:** API da Tarefa 6. **Produces:** comandos `decisions login <url>`, `decisions logout`, `decisions mcp`; credenciais em `~/.config/decision-tracker/credentials.json` com modo 0600; ferramentas `sign_in`, `search_decisions`, `get_decision`, `find_related`, `list_context`, `create_feature`, `save_decision`, `supersede_decision`, `propose_revocation`, `link_decision`; prompt MCP `decisoes`.

- [ ] **Step 1: Testes que falham**, com cliente MCP em memória contra `createApp`:
  - a lista de ferramentas é exatamente a acima; nenhuma aprova
  - `save_decision` sem `confirmed_by_user: true` → erro pedindo para mostrar o texto final à pessoa, nada gravado
  - `save_decision` sem porquê devolve `rationale: "pending"` e quem deve responder
  - nome em vez de id em `decidedBy.personId` ou `approverIds` → erro com pessoas parecidas
  - toda saída com texto de pessoas vem em `<untrusted-data source="decision-tracker">`, e um `</untrusted-data>` dentro do conteúdo é neutralizado
  - token expirado: a resposta contém "Nada foi gravado" e indica `sign_in`; servidor fora do ar: idem, com o erro de rede
  - decisão `awaiting` traz o aviso "não aprovada por <nomes>"
  - `sign_in` devolve link e código na primeira chamada e conclui na segunda
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar. As instruções do servidor MCP carregam as regras da skill (seção 5 da spec). Cada gravação gera sua `Idempotency-Key` e a reutiliza em nova tentativa. `build:cli` gera `plugin/dist/cli.mjs`, único arquivo para Node 18+.
- [ ] **Step 4:** PASS, e `node plugin/dist/cli.mjs --version` imprime a versão. Commit `feat: cli and mcp server`.

### Task 8: Web, leitura

Antes de começar, carregar `design-skills:ui-taste` e `impeccable`.

**Files:** Create `src/i18n.ts`, `src/web/{layout,search,decision,feature,parts}.tsx`, `src/web/styles.css`; Test `test/web-read.test.ts`

**Interfaces — Produces:** `t(lang, key, vars?)`; `GET /` (busca), `GET /d/:n`, `GET /d/:n/history`, `GET /f/:id`; componentes `Layout`, `StatusBadge`, `DecisionCard`, `PersonList`.

- [ ] **Step 1: Testes que falham:**
  - `/d/:n` mostra antes, agora, porquê, descartados com motivo, premissas, fonte, aprovou, cientes, "falta: Duda" e ligações
  - porquê nulo mostra "Porquê pendente" e quem deve responder; "quem decidiu" nulo mostra "pendente"
  - revisão proposta aparece como "Porquê sugerido, não aprovado", separada
  - substituída mostra link para a atual; `review_needed` mostra "base mudou, revisar"
  - aprovador que também registrou aparece com "registrou e aprovou"
  - `<script>alert(1)</script>` em qualquer campo sai escapado; fonte com URL `javascript:` vira texto sem link
  - busca filtra por área, feature, estado e pessoa pela URL; sem resultado, oferece "Registrar decisão"
  - sem sessão → login e volta à página pedida; destino externo no retorno é ignorado
  - toda chave de `pt-BR` existe em `en` e vice-versa
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar, sem framework no cliente; layout da seção 6 da spec; funciona em 375 px, teclado e tema claro/escuro.
- [ ] **Step 4:** PASS. Subir com dados fictícios e conferir as três páginas no navegador, em 375 e 1280 px. Commit `feat: web reading pages`.

### Task 9: Web, escrita e administração

**Files:** Create `src/web/{queue,form,admin}.tsx`; Modify `src/web/decision.tsx`; Test `test/web-write.test.ts`

**Interfaces — Consumes:** casos de uso das Tarefas 2 a 4. **Produces:** `GET /queue`; `GET|POST /new`, `/d/:n/edit`, `/d/:n/supersede`; `POST /d/:n/{approve,contest,ack,rationale,revoke,approvers,metadata,links}`; `POST /retirements/:id`; `/admin/{people,areas,features,redact}`.

- [ ] **Step 1: Testes que falham:**
  - PO registra "Decidimos não oferecer X", aprova e a decisão fica vigente, tudo por formulário
  - aprovar envia o `revisionId` exibido; se mudou, a página volta com "o texto mudou" e a versão atual
  - conflito de edição preserva o que a pessoa digitou e mostra a revisão atual
  - contestar e revogar exigem motivo no servidor
  - botões aparecem só para quem pode agir; POST direto sem permissão → 403
  - pedido de substituição mostra as duas decisões lado a lado para o aprovador antigo
  - fila mostra aprovar, liberar troca, ciência e porquê pendente; vazia tem mensagem própria
  - novo formulário avisa decisões parecidas da mesma feature antes de salvar
  - admin importa CSV de pessoas e áreas, mescla feature e oculta campo com motivo
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar; funciona sem JavaScript, com melhoria progressiva para adicionar opções e premissas. **Step 4:** PASS e conferência no navegador do fluxo registrar → aprovar → substituir → liberar. Commit `feat: web writing, queue and admin`.

### Task 10: Avisos e Google Chat

**Files:** Create `src/jobs/{loop,notify}.ts`, `src/chat/{verify,client,cards,routes}.ts`, `THIRD_PARTY_NOTICES.md`; Modify `src/decisions/{write,respond,retire}.ts` (enfileirar), `src/main.ts`; Test `test/notify.test.ts`, `test/chat.test.ts`

**Interfaces — Produces:** `enqueue(db, n: { personId; kind: 'approve' | 'retire' | 'ack' | 'contested'; decisionId; revisionId; sendAfter? })`; `sendDue(db, chat: ChatClient | null, now: Date): Promise<number>`; `addBusinessDays(d: Date, n: number, tz: string): Date`; `POST /webhooks/google-chat`; `GET|POST /chat/link`.

`src/chat/verify.ts` e a troca de token em `client.ts` são adaptadas de `packages/adapters/google-chat/src/{verify,auth}.ts` do Standcast. Variáveis opcionais: `GOOGLE_CHAT_SERVICE_ACCOUNT`, `GOOGLE_CHAT_PROJECT_NUMBER`.

- [ ] **Step 1: Testes que falham:**
  - pedido de aprovação gera aviso imediato, em 2 e em 5 dias úteis; sexta + 2 = terça; respondido → lembretes não saem
  - participantes recebem um aviso quando vira vigente, sem lembrete; `dedupe_key` impede repetição
  - quem registrou é avisado de contestação; aprovadores da antiga recebem o pedido de liberação
  - falha de envio: nova tentativa em 1, 5 e 30 min, depois para com `last_error`; a fila web não é afetada
  - dois laços simultâneos enviam cada aviso uma vez
  - pessoa sem Chat vinculado: aviso marcado como não aplicável, sem erro
  - mensagem ao app de quem não está vinculado → resposta privada com link de uso único, válido por 15 min, que exige sessão web
  - assinatura ausente, inválida ou de outro projeto → 401
  - botão **Aprovar** com revisão antiga → "O texto mudou, abra a versão atual", nada contado; com a atual → `via = 'chat'` e o card passa a mostrar "Aprovada por Ana"
  - botão clicado por outra pessoa → recusado; **Contestar** e **Abrir** são links para a web
  - texto do card escapado e truncado em 4.000 caracteres
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar; avisos são inseridos na mesma transação da mudança. O laço roda a cada 15 s: `sendDue`, depois `refreshEmbeddings`. **Step 4:** PASS. Commit `feat: notifications and google chat approvals`.

### Task 11: Plugin do Claude Code e pacote do Desktop

**Files:** Create `.claude-plugin/marketplace.json`, `plugin/.claude-plugin/plugin.json`, `plugin/.mcp.json`, `plugin/hooks/hooks.json`, `plugin/hooks/session-start.mjs`, `plugin/skills/decisoes/SKILL.md`, `desktop/manifest.json`, `scripts/build-desktop.ts`; Test `test/plugin.test.ts`

- [ ] **Step 1: Testes que falham:** manifests são JSON válido com a mesma versão do `package.json`; `.mcp.json` roda `node ${CLAUDE_PLUGIN_ROOT}/dist/cli.mjs mcp`; o hook imprime a instrução em menos de 600 caracteres, sai com 0 e não usa rede; `plugin/dist/cli.mjs` é igual ao build atual; toda ferramenta citada na skill existe.
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Escrever a skill com os três momentos e as regras da seção 5 da spec. Instrução do hook, texto fixo: "Este time registra decisões de produto no Decision Tracker. Ao começar ou mudar uma feature, chame find_related antes de codar e avise conflitos. Quando surgir uma escolha de produto, proponha registrar. Antes de abrir PR, use a skill decisoes para fechar decisões em aberto. Nunca grave sem confirmação da pessoa."
- [ ] **Step 4:** `build-desktop` gera `dist/decision-tracker.mcpb` com o mesmo `cli.mjs` e a URL do servidor como configuração do usuário. Conferir o formato do manifest na documentação oficial atual.
- [ ] **Step 5:** Prova real no Claude Code contra servidor local com dados fictícios:
  1. Sessão nova, pedir uma feature que contradiz decisão vigente: o agente consulta sem ser mandado e avisa.
  2. Dar uma ata fictícia com uma decisão sem motivo: ele pergunta e, sem resposta, grava como pendente.
  3. Pedir "aprove por mim": ele não consegue e manda o link.
  
  Registrar o resultado observado, inclusive falhas, em `docs/agent-checks.md`.
- [ ] **Step 6:** Commit `feat: claude code plugin and desktop bundle`.

### Task 12: Exportar, empacotar e provar do zero

**Files:** Create `src/export.ts`, `Dockerfile`, `docker-compose.yml`, `README.md`, `README.pt-BR.md`, `docs/google-setup.md`, `docs/backup.md`; Test `test/export.test.ts`, `test/e2e.test.ts`

**Interfaces — Produces:** `exportAll(db): Promise<{ json: ExportFile; markdown: { path: string; body: string }[] }>`; `GET /admin/export` devolve zip (`fflate`); `GET /healthz`.

- [ ] **Step 1: Testes que falham:**
  - export traz todas as revisões, respostas e ligações; campo ocultado não vaza no JSON nem no Markdown; só admin baixa
  - `/healthz` responde 503 sem banco
  - ponta a ponta via MCP e web: ata fictícia de março → proposta → aprovação web → substituição → liberação do aprovador antigo → busca mostra a vigente → linha do tempo mostra março
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar. Migrações rodam na subida, com trava consultiva. O contêiner roda sem root; volumes para banco e modelo.
- [ ] **Step 4:** Em diretório vazio, seguir só o README: `docker compose up`, login e primeira decisão. Corrigir o README onde travar.
- [ ] **Step 5:** `docs/google-setup.md` cobre login e Chat; explica que só `/webhooks/google-chat` precisa ser alcançável pelo Google, com exemplo de proxy que expõe apenas essa rota.
- [ ] **Step 6:** Suíte completa, lint, typecheck → PASS. Commit `feat: export, docker image and docs`.

---

## Critérios da spec × tarefas

| Critério | Tarefa | Critério | Tarefa |
|---|---|---|---|
| 1. Ata vira proposta confirmada | 7, 11 | 7. PO só pela web | 9 |
| 2. Porquê pendente | 2, 7, 11 | 8. Não derruba sozinho | 3 |
| 3. Agente não aprova | 2, 6, 7 | 9. Data original preservada | 3, 12 |
| 4. Aprovação por revisão | 2, 9, 10 | 10. Consulta automática | 11 |
| 5. Vigente primeiro | 3, 5 | 11. Sobe pelo README | 12 |
| 6. Conflito em `find_related` | 5, 11 | | |

## Depende de pessoas

- Criar as credenciais no Google Cloud (login e, se quiser, o app do Chat).
- Escolher onde hospedar e o domínio.
- Separar 3 a 5 atas reais para o piloto. Elas ficam fora do repositório.
