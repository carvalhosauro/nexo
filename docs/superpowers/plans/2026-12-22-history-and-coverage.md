# História, importação e cobertura Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mostrar como cada decisão chegou ao estado atual, o que mudou no produto, onde faltam decisões e o que parou, e trazer do Linear o que já foi decidido.

**Architecture:** Dois módulos de leitura novos em `src/decisions/` (`timeline.ts` e `coverage.ts`) calculam tudo a partir das tabelas atuais; a única coluna nova é o dia da última consulta de agente por feature. As telas são renderizadas no servidor, inclusive o mapa em SVG. A importação é uma skill do plugin sobre as ferramentas MCP existentes, com uma trava no servidor contra importar o mesmo card duas vezes.

**Tech Stack:** Bun 1.4, TypeScript, Hono 5 (JSX no servidor), Drizzle, Postgres 17, zod 4, MCP SDK. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-22-history-and-coverage-design.md`

## Pré-condição

`git status --short` só pode listar esta spec e este plano. Se houver outra mudança sem commit, há trabalho de outra sessão: pare e pergunte. O primeiro commit do plano inclui a spec e o plano.

## Global Constraints

- Parada: última decisão há mais de **6 meses**. Em uso: consulta de agente nos últimos **30 dias**. Aprovação atrasada: mais de **5 dias úteis**.
- Do uso, guardar só o **dia** por feature. Nunca quem consultou nem o texto.
- Data de uma decisão é a de quando foi tomada; sem ela, a do registro, com aviso na tela.
- Um agente nunca aprova. Estado do card não aprova nada.
- Porquê ausente é `null` e aparece como pendente; nunca é preenchido por código.
- O servidor não fala com o Linear e não guarda chave dele.
- Cor nunca aparece sozinha: sempre com ícone e texto.
- Todo texto de tela em pt-BR e inglês, pelo dicionário (`src/i18n.ts`, ou os arquivos por idioma se já tiver sido dividido).
- Seguir `DESIGN.md`: sem dependência nova, CSP estrita (sem estilo ou script embutido), alvos de 44 px, funciona sem JavaScript.
- Arquivos até 400 linhas, funções até 60 (250 em telas e listas de rotas).
- Só dados fictícios em exemplos e testes. Nenhum nome, card ou link do primeiro usuário no repositório.

## Review Focus

1. **Card reaberto com outro endereço** (título mudou, link de comentário, `?query`): ainda é reconhecido como já importado. (Tarefa 6)
2. **Decisão antiga importada hoje:** não faz a feature parecer ativa nem aparece no topo da linha do tempo. (Tarefas 1 e 4)
3. **Várias decisões no mesmo dia na virada de página da linha do tempo:** nenhuma some nem se repete. (Tarefa 4)
4. **Feature mesclada:** a consulta e as decisões contam para a que ficou. (Tarefas 1 e 5)
5. **Nome longo ou com `<script>` no mapa:** é cortado no desenho, escapado, e aparece inteiro no resumo. (Tarefa 8)

## File Structure

```text
src/dates.ts                    addBusinessDays (vem de jobs/notify.ts), monthsBefore
src/decisions/timeline.ts       featureTimeline (vem de read.ts), productTimeline, chainOf
src/decisions/coverage.ts       saúde, última decisão, atividade, lacunas, ligações entre features
src/decisions/cards.ts          canonicalCard, decisionsFromCard
src/web/timeline.tsx            lista da linha do tempo, usada em três páginas
src/web/features.tsx            página Features
src/web/map.tsx                 desenho do mapa e lista "O que falta"
src/web/overview.tsx            rotas /features, /features/map, /timeline
plugin/skills/importar/SKILL.md fluxo de importação
```

---

### Task 1: Saúde e última decisão de cada feature

**Files:**
- Create: `src/dates.ts`, `src/decisions/coverage.ts`
- Modify: `src/jobs/notify.ts` (importa `addBusinessDays` de `src/dates.ts`)
- Test: `test/coverage.test.ts`

**Interfaces:**
- Consumes: tabelas de `src/db/schema.ts`; `makeFeature`, `makePerson`, `draft`, `actorOf` de `test/support.ts`.
- Produces:

```ts
// src/dates.ts
export function addBusinessDays(date: Date, n: number, timeZone: string): Date;
export function monthsBefore(date: Date, n: number): string; // 'YYYY-MM-DD'

// src/decisions/coverage.ts
export type Health = 'disputed' | 'incomplete' | 'recorded' | 'empty';
export type Gap = {
  kind: 'contested' | 'conflict' | 'no_rationale' | 'open' | 'waiting';
  number: number;
  title: string;
  pending: string[]; // nomes de quem falta aprovar, só em 'waiting'
};
export type FeatureCoverage = {
  id: number; name: string; areaId: number; area: string;
  decisions: number;            // todas, inclusive substituídas
  health: Health;
  lastDecision: string | null;  // 'YYYY-MM-DD'
  gaps: Gap[];
};
export async function coverage(db: Db, now: Date, timeZone: string): Promise<FeatureCoverage[]>;
```

Ordem: área, depois nome. Features mescladas não aparecem. `health` segue a primeira regra que servir: `contested` ou `conflict` → `disputed`; `no_rationale`, `open` ou `waiting` → `incomplete`; ao menos uma vigente → `recorded`; senão `empty`. Uma decisão `awaiting` dentro do prazo, sem vigente ao lado, dá `incomplete` sem lacuna: há algo pendente, mas nada atrasado.

- [ ] **Step 1: Write the failing tests**

Cada teste cria a própria feature. `find(id)` devolve o item de `coverage(db, now, 'UTC')`.

```ts
test('health follows the most serious problem', async () => {
  // sem decisão
  expect(await find(empty)).toMatchObject({ health: 'empty', decisions: 0, lastDecision: null, gaps: [] });
  // vigente com porquê
  expect(await find(ok)).toMatchObject({ health: 'recorded', gaps: [] });
  // vigente com rationale null
  expect(await find(noWhy)).toMatchObject({ health: 'incomplete', gaps: [{ kind: 'no_rationale' }] });
  // choice null
  expect(await find(open)).toMatchObject({ health: 'incomplete', gaps: [{ kind: 'open' }] });
  // vigente sem porquê + outra contestada
  expect((await find(both)).health).toBe('disputed');
  // só uma revogada
  expect(await find(revoked)).toMatchObject({ health: 'empty', decisions: 1 });
});

test('a conflict counts only while both decisions are in force', async () => {
  // conflicts_with entre duas features, ambas vigentes: as duas ficam disputed com gap 'conflict'
  // depois de revogar uma: a outra volta a 'recorded'
});

test('an approval is late after five business days', async () => {
  // awaiting criada agora
  // coverage com now = addBusinessDays(new Date(), 4, 'UTC') → incomplete, gaps []
  // coverage com now = addBusinessDays(new Date(), 6, 'UTC') → gaps [{ kind: 'waiting', pending: ['Ana'] }]
});

test('a pending request to revoke is late too', async () => {
  // vigente com proposeRevocation pendente, now = +6 dias úteis → gaps [{ kind: 'waiting' }]
});

test('the last decision is the newest date among approved decisions and revocations', async () => {
  // vigente decidida em 2026-03-12 e awaiting decidida em 2026-06-01 → '2026-03-12'
  // aprovar a segunda → '2026-06-01'
  // revogar uma decisão hoje → data de hoje
  // sem decidedOn → dia do registro
});

test('an old decision imported today keeps its old date', async () => {
  // decidedOn 2024-05-01 (precision 'month'), aprovada hoje → lastDecision '2024-05-01'
});

test('after a merge, decisions count for the feature that stayed', async () => {
  // mergeFeatures(from, into): from some da lista; into soma decisions e lastDecision
});
```

- [ ] **Step 2: Run** `./scripts/test.sh test/coverage.test.ts` — Expected: FAIL, módulo `coverage` não existe.

- [ ] **Step 3: Implement.** Uma consulta por conjunto (features, decisões com revisão atual, conflitos entre vigentes, pedidos de retirada pendentes, aprovadores que faltam) e montagem em memória; nenhuma consulta por feature. O prazo de `awaiting` conta de `revisions.created_at` da revisão atual; o de retirada, de `retirements.created_at`. Mover `addBusinessDays` sem mudar o corpo.

- [ ] **Step 4: Run** `./scripts/test.sh test/coverage.test.ts test/notify.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit** `feat: work out how well each feature is covered` (inclui spec e plano).

---

### Task 2: Página Features no menu

**Files:**
- Create: `src/web/features.tsx`, `src/web/overview.tsx`
- Modify: `src/web/routes.tsx` (monta `overviewRoutes` depois de `requireSession`), `src/web/layout.tsx`, `src/web/parts.tsx`, `src/web/icon.tsx`, `src/web/styles.css`, dicionário
- Test: `test/web-overview.test.ts`

**Interfaces:**
- Consumes: `coverage()` da Task 1; `Layout`, `View`; `webClient`, `testApp` de `test/http-support.ts`.
- Produces:

```ts
export function overviewRoutes(deps: Deps): Hono<WebVars>;                    // overview.tsx
export function HealthBadge(p: { view: View; health: Health }): JSX.Element;  // parts.tsx
export const ago: (view: View, date: string, now: Date) => string;            // parts.tsx: "há 8 meses", "hoje"
```

Textos da saúde: `health.disputed` "Em disputa" / "Disputed"; `health.incomplete` "Incompleta" / "Incomplete"; `health.recorded` "Registrada" / "Recorded"; `health.empty` "Sem decisão" / "No decisions".

- [ ] **Step 1: Write the failing tests**

```ts
test('the features page groups features by area with count, last decision and health', async () => {
  const html = await (await client.get('/features')).text();
  expect(html).toContain('href="/f/' + cupom.id + '"');
  expect(html).toContain('Última decisão');
  expect(html).toContain('Sem decisão');      // feature vazia aparece
  expect(html).toContain('Registrada');
});
test('the menu leads to features and marks it on a feature page', async () => {
  // GET /f/:id contém 'href="/features" aria-current="page"'; "Todas as decisões" não fica marcada
});
test('only an administrator sees the link to manage features', async () => {
  // admin: contém 'href="/admin/features"'; membro: não contém
});
test('without features, the page says how to start', async () => {
  // banco novo: admin vê link para /admin/areas; membro vê "Peça a um administrador"
});
```

- [ ] **Step 2: Run** `./scripts/test.sh test/web-overview.test.ts` — Expected: FAIL com 404 em `/features`.

- [ ] **Step 3: Implement.** Uma seção por área com a última decisão da área no título; cada linha leva a `/f/:id`. `ago` usa `Intl.RelativeTimeFormat` no idioma da pessoa. No menu, `Features` e, na Task 4, `Linha do tempo` ficam entre "Todas as decisões" e "Minha fila".

- [ ] **Step 4: Run** `./scripts/test.sh test/web-overview.test.ts test/web-read.test.ts` — Expected: PASS, inclusive o teste de chaves iguais nos dois idiomas.

- [ ] **Step 5: Commit** `feat: list features with their coverage`.

---

### Task 3: "Como chegamos aqui" na página da decisão

**Files:**
- Create: `src/decisions/timeline.ts`, `src/web/timeline.tsx`
- Modify: `src/decisions/read.ts` (tira `featureTimeline` e `TimelineEntry`), `src/web/feature.tsx`, `src/web/decision.tsx`, `src/web/routes.tsx`, dicionário, `styles.css`
- Test: `test/timeline.test.ts`, `test/web-read.test.ts`; ajustar a importação em `test/retire.test.ts`

**Interfaces:**
- Produces:

```ts
export type TimelineEntry = {
  number: number; title: string; choice: string | null; rationale: string | null;
  status: Status; date: string; precision: 'day' | 'month'; dateIsRecorded: boolean;
  until: string | null; replacedBy: number | null;
  replaces: number | null;   // só troca aprovada
};
export async function featureTimeline(db: Db, featureId: number): Promise<TimelineEntry[]>;
/** A decisão, as que ela substituiu e as que a substituíram, na ordem recebida. */
export function chainOf(entries: TimelineEntry[], number: number): TimelineEntry[];
// web/timeline.tsx
export function Timeline(p: { view: View; entries: TimelineEntry[]; current?: number }): JSX.Element;
```

- [ ] **Step 1: Write the failing tests**

```ts
test('each replacement says what it replaced and why', async () => {
  // A substituída por B: entrada de B tem replaces = A.number e rationale do texto de B;
  // com pedido ainda pendente, replaces é null
});
test('the chain keeps only the decisions that led to this one', () => {
  // A→B→C e D solta: chainOf([A,B,C,D], B) → números [A, B, C]; chainOf(..., D) → [D]
});
test('the decision page shows how it got here', async () => {
  // contém "Como chegamos aqui", o motivo da troca e aria-current="true" na decisão atual
});
test('with more than five decisions, only the chain and a link to the whole story', async () => {
  // 6 decisões na feature: a solta não aparece; contém 'href="/f/' + id
});
test('a replacement without a reason says it is pending', async () => {
  // rationale null → "Motivo pendente"
});
test('a feature with a single decision has no story section', async () => {});
```

- [ ] **Step 2: Run** `./scripts/test.sh test/timeline.test.ts test/web-read.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement.** Motivo da troca é o porquê da decisão nova. Porquê oculto por administrador aparece como oculto, não como pendente. A seção fica depois do conteúdo e antes de "Ver versões".

- [ ] **Step 4: Run** `./scripts/test.sh test/timeline.test.ts test/web-read.test.ts test/retire.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit** `feat: show how a decision came to be`.

---

### Task 4: Linha do tempo geral

**Files:**
- Modify: `src/decisions/timeline.ts`, `src/web/timeline.tsx`, `src/web/overview.tsx`, `src/web/layout.tsx`, dicionário
- Test: `test/timeline.test.ts`, `test/web-overview.test.ts`

**Interfaces:**
- Produces:

```ts
export type ProductEntry = TimelineEntry & {
  event: 'decision' | 'revocation';  // revogação entra no dia em que aconteceu
  featureId: number; feature: string; area: string;
};
export async function productTimeline(
  db: Db,
  input: { areaId?: number; featureId?: number; after?: string; limit?: number }, // limit padrão 50
): Promise<{ entries: ProductEntry[]; next: string | null }>;
```

`next` e `after` são o cursor `"<data>_<número>_<event>"` da última linha. Ordem: data desc, número desc, evento desc. Cursor malformado conta como ausente.

- [ ] **Step 1: Write the failing tests**

```ts
test('newest first by the date it was decided, not recorded', async () => {
  // registrada hoje com decidedOn 2024-05-01 vem depois de uma decidida em 2026-03-12
});
test('a revocation is an event of its own on the day it happened', async () => {});
test('pages neither lose nor repeat decisions made on the same day', async () => {
  // 7 decisões na mesma data, limit 3: juntar as páginas dá 7 números únicos e next final null
});
test('area and feature narrow it', async () => {});
test('the page groups by month and offers older ones', async () => {
  // /timeline contém "Março de 2026"; com 51 entradas contém "Mais antigas" e 'after='
  // o link preserva area= e feature=
});
test('with a filter, it says how long since the last decision', async () => {
  // /timeline?area=… contém "Última decisão há"
});
test('a date that was not informed is marked as the recorded one', async () => {});
```

- [ ] **Step 2: Run** `./scripts/test.sh test/timeline.test.ts test/web-overview.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement.** Filtrar, ordenar e cortar no banco, com `limit + 1` para saber se há mais. Rota `/timeline`, com os mesmos `Select` da busca. Decisões em aberto e aguardando aparecem com o próprio estado.

- [ ] **Step 4: Menu no celular.** A 390 px, se os itens não couberem com alvo de 44 px, "Nova decisão" sai do menu, porque o botão já está na barra do topo.

- [ ] **Step 5: Run** os mesmos arquivos — Expected: PASS.

- [ ] **Step 6: Commit** `feat: show what changed across the product`.

---

### Task 5: Sinal de uso

**Files:**
- Modify: `src/db/schema.ts` (`features.consultedOn: date('consulted_on')`, pode ser nulo), `src/taxonomy.ts`, `src/http/api.ts`, `src/decisions/coverage.ts`, `src/web/features.tsx`, dicionário, `docs` do README sobre o que é guardado
- Regenerate: `sh .superpowers/regen-tables.sh`
- Test: `test/coverage.test.ts`, `test/api.test.ts`

**Interfaces:**
- Produces:

```ts
export async function markConsulted(db: Db, featureId: number, day: string): Promise<void>; // taxonomy.ts
// FeatureCoverage ganha:
activity: 'unrecorded' | 'idle' | null;
```

`unrecorded`: consultada nos últimos 30 dias e última decisão há mais de 6 meses ou inexistente. `idle`: há mais de 6 meses e sem consulta recente. Senão `null`; feature sem decisão nem consulta é `null`.

- [ ] **Step 1: Write the failing tests**

```ts
test('looking a feature up marks the day and nothing about the person', async () => {
  // POST /related { text, featureId } → features.consulted_on = hoje; audit_log não ganha linha
});
test('a lookup without a feature, or with an unknown one, marks nothing and still answers 200', async () => {});
test('a lookup of a merged feature marks the one that stayed', async () => {});
test('merging keeps the most recent lookup day', async () => {});
test('activity tells work without decisions from a feature that is only quiet', async () => {
  // tabela: (última decisão, consulta) → activity
  // (7 meses, 10 dias) → 'unrecorded'; (nenhuma, 10 dias) → 'unrecorded'
  // (7 meses, 40 dias) → 'idle'; (7 meses, nunca) → 'idle'
  // (2 meses, 10 dias) → null; (nenhuma, nunca) → null
});
```

- [ ] **Step 2: Run** `./scripts/test.sh test/coverage.test.ts test/api.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement.** `markConsulted` só na rota `/related` do agente, depois da resposta calculada; falha nela é registrada no log e não derruba a consulta. Escreve só se o dia mudou. Textos: `activity.unrecorded` "Em uso, sem decisão nova" / "In use, no new decision"; `activity.idle` "Parada" / "Quiet".

- [ ] **Step 4: Run** `./scripts/test.sh` — Expected: PASS em todos (a tabela mudou).

- [ ] **Step 5: Commit** `feat: tell features in use without decisions from quiet ones`.

---

### Task 6: O mesmo card não entra duas vezes

**Files:**
- Create: `src/decisions/cards.ts`
- Modify: `src/http/api.ts` (`POST /decisions`), `src/cli/mcp.ts` (`save_decision`), `plugin/dist/cli.mjs` via `bun run build:cli`
- Test: `test/api.test.ts`, `test/mcp.test.ts`

**Interfaces:**
- Produces:

```ts
export function canonicalCard(url: string): string;
export async function decisionsFromCard(
  db: Db, urls: string[],
): Promise<{ number: number; title: string; status: Status }[]>;
```

`POST /decisions` aceita `confirmedRepeat: boolean` (padrão `false`). Se algum card do rascunho (`sources` ou `links` com `kind: 'card'`) já está em outra decisão, responde 200 `{ already: [{ number, title, status, url }] }` e não grava. `save_decision` ganha `not_duplicate: boolean` (padrão `false`), enviado como `confirmedRepeat`.

`canonicalCard`: host em minúsculas, sem `?…`, `#…` e barra final. Em `linear.app/<espaço>/issue/<ID>/<título>`, corta depois do `<ID>`, porque o título muda.

- [ ] **Step 1: Write the failing tests**

```ts
test('the address of a card survives a new title, a comment link and a query', () => {
  const base = 'https://linear.app/acme/issue/ABC-12';
  for (const u of [`${base}/titulo-antigo`, `${base}/titulo-novo#comment-1a2b`, `${base}?x=1`, `${base}/`])
    expect(canonicalCard(u)).toBe(base);
  expect(canonicalCard('https://Tracker.example.com/t/9/?a=1#b')).toBe('https://tracker.example.com/t/9');
});
test('a card already recorded is reported instead of recorded again', async () => {
  // segunda gravação com outro título no link → 200, already[0].number = primeira; total de decisões igual
});
test('the same card can hold a second decision once confirmed', async () => {
  // confirmedRepeat: true → 201
});
test('a card attached with link_decision counts too', async () => {});
test('ABC-1 is not ABC-12', async () => {});
test('save_decision tells the agent to ask before repeating', async () => {
  // o texto contém "já está na D-" e "not_duplicate", diz que nada foi gravado
});
```

- [ ] **Step 2: Run** `./scripts/test.sh test/api.test.ts test/mcp.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement.** A verificação roda na mesma transação da gravação, depois do lock de escrita, dentro de `once`. Comparar em memória os endereços de cards do mesmo host, já canônicos. O formulário da web não muda.

- [ ] **Step 4: Run** `bun run build:cli && ./scripts/test.sh test/api.test.ts test/mcp.test.ts test/plugin.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit** `feat: recognise a card that was already recorded`.

---

### Task 7: Importação pelo agente

**Files:**
- Create: `plugin/skills/importar/SKILL.md`
- Modify: `src/cli/mcp.ts` (prompt `importar`, com o mesmo fluxo para o Claude Desktop), `plugin/dist/cli.mjs`, `README.md`, `README.pt-BR.md`, `docs/agent-checks.md`
- Test: `test/mcp.test.ts`, `test/plugin.test.ts`

**Interfaces:**
- Consumes: `list_context`, `create_feature`, `save_decision` com `not_duplicate`.
- Produces: skill `importar` e prompt MCP `importar` com argumento opcional `scope` ("projeto ou período").

Conteúdo obrigatório do fluxo, nesta ordem:

1. Perguntar de qual projeto ou período importar. Sem conector do gerenciador de cards, dizer isso e aceitar cards colados.
2. **Features:** ler labels e projetos; propor `área › feature`; deixar de fora entregas (refatorações, correções, migrações); esperar a pessoa corrigir e confirmar a lista; criar com `create_feature`. Área que falta: entregar a lista de nomes para um administrador colar em Administração → Áreas.
3. **Decisões:** ler descrição **e comentários**. Classificar em escolha com porquê, escolha sem porquê (`rationale: null`) e só pergunta (`choice: null`).
4. Sugestão, estudo ou "proposta" em comentário não é escolha. Só é escolha o que o texto diz que foi decidido.
5. Data é a de quando foi decidido, não a de hoje. Trecho literal e link do card em `sources`, com `kind: 'card'`.
6. No máximo 10 por lote. Mostrar o texto completo de cada uma; a pessoa pode aceitar algumas e recusar outras.
7. Se `save_decision` disser que o card já está registrado, mostrar a decisão existente e perguntar antes de repetir com `not_duplicate`.
8. No fim: quantas entraram, quais estão sem porquê e quem pode responder, quais ficaram de fora e por quê. Lembrar que nada vale até alguém aprovar.

As regras da skill `decisoes` valem aqui; referenciar, não copiar.

- [ ] **Step 1: Write the failing tests**

```ts
test('the import prompt carries the rules that keep it honest', async () => {
  // getPrompt importar { scope: 'Cupom' }: contém "Cupom", "comentários", "no máximo 10",
  // "não é escolha" e "not_duplicate"
});
test('the plugin ships the import skill', async () => {
  // SKILL.md existe, frontmatter name: importar, description menciona cards e Linear
});
```

- [ ] **Step 2: Run** `./scripts/test.sh test/mcp.test.ts test/plugin.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** skill, prompt e seção "Importar decisões" nos dois READMEs. `bun run build:cli`.

- [ ] **Step 4: Run** os mesmos arquivos — Expected: PASS.

- [ ] **Step 5: Try with a real agent.** `claude -p` só com este plugin, contra o servidor de demonstração, com 4 cards fictícios colados: escolha com porquê num comentário; escolha sem porquê; só pergunta com um estudo que recomenda uma opção; card já importado. Expected: antes da confirmação nada é gravado; o terceiro nunca aparece com escolha; o quarto é apontado como repetido. Registrar o resultado em `docs/agent-checks.md`, inclusive se falhar.

- [ ] **Step 6: Commit** `feat: import decisions from cards with an agent`.

---

### Task 8: Mapa e "O que falta"

**Files:**
- Create: `src/web/map.tsx`
- Modify: `src/decisions/coverage.ts`, `src/web/overview.tsx`, `src/web/features.tsx` (abas "Lista" e "Mapa"), `src/web/app.js`, `styles.css`, dicionário
- Test: `test/coverage.test.ts`, `test/map.test.ts`, `test/web-overview.test.ts`

**Interfaces:**
- Consumes: `FeatureCoverage` com `activity` (Tasks 1 e 5).
- Produces:

```ts
// coverage.ts
export type FeatureLink = { from: number; to: number; kind: 'depends_on' | 'conflicts_with' };
export async function featureLinks(db: Db): Promise<FeatureLink[]>; // features diferentes, decisões não encerradas, sem repetir
export type Todo =
  | { kind: 'unrecorded' | 'empty'; feature: FeatureCoverage }
  | { kind: Gap['kind']; feature: FeatureCoverage; gap: Gap };
export function todos(features: FeatureCoverage[]): Todo[];
// map.tsx
export type Node = { id: number; x: number; y: number; r: number; label: string };
export type Group = { areaId: number; name: string; x: number; y: number; w: number; h: number; covered: number; total: number };
export function mapLayout(features: FeatureCoverage[], width?: number): { nodes: Node[]; groups: Group[]; width: number; height: number };
```

`todos`: primeiro `unrecorded`, depois `contested`, `conflict`, `waiting`, `no_rationale`, `open` e por fim `empty`. Uma feature `unrecorded` sem decisão não se repete em `empty`. `covered` conta features com ao menos uma decisão vigente.

Desenho: `width` 1120; grupos lado a lado, quebrando linha quando não cabem, em ordem de `areaId`; dentro do grupo, até 5 colunas de 120 × 96 em ordem de `id`, para que uma feature nova entre no fim sem mover as outras do grupo. Raio `10 + 5 * sqrt(min(decisions, 16))`. Rótulo cortado em 18 caracteres com "…".

- [ ] **Step 1: Write the failing tests**

```ts
test('what is missing starts with work that records nothing', () => {
  // ordem dos kinds conforme acima; unrecorded sem decisão aparece uma vez só
});
test('links join features, not decisions of the same one', async () => {
  // dentro da mesma feature → nenhum; duas ligações iguais entre A e B → uma; decisão revogada → nenhuma
});
test('nodes never overlap and stay inside their group', () => {
  // 3 áreas com 1, 7 e 30 features de 16 decisões: distância entre centros ≥ soma dos raios
});
test('a new feature does not move the others of its area', () => {});
test('size grows with decisions up to a limit', () => {
  // decisions 0 → r 10; 16 → 30; 400 → 30
});
test('everything on the map is also in text', async () => {
  // /features/map: para cada feature, nome no SVG e no resumo; cada nó é <a href="/f/ID"> com nome acessível
  // "Cupom: Registrada, 3 decisões, última decisão há 2 meses"
});
test('a hostile or long name is cut in the drawing and whole in the summary', async () => {
  // '<script>…' escapado; rótulo de 18 caracteres com "…"
});
test('each missing item leads to what fixes it', async () => {
  // empty e unrecorded → /new?feature=ID; os outros → /d/N; waiting mostra quem falta
});
test('nothing registered: the page explains instead of drawing an empty map', async () => {});
```

- [ ] **Step 2: Run** `./scripts/test.sh test/coverage.test.ts test/map.test.ts test/web-overview.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement.** SVG no servidor, posições só em atributos. Saúde por cor, ícone e forma: vazia é contorno sem preenchimento; `idle` esmaece o nó. Linha cheia para dependência, tracejada para conflito, com legenda. Sem JavaScript, o nó abre `/f/:id`; com ele, `app.js` abre o resumo em `popover` (menor que 42 rem, folha inferior), usando o mecanismo que já existe. Na tela: "Só aparecem features cadastradas. Sem decisão não quer dizer errado."

- [ ] **Step 4: Celular.** Abaixo de 42 rem, "O que falta" vem primeiro e o mapa fica dentro de um `details` com rolagem própria; a página não rola de lado.

- [ ] **Step 5: Run** os mesmos arquivos — Expected: PASS.

- [ ] **Step 6: Commit** `feat: map what is covered and what is missing`.

---

### Task 9: Conferir de ponta a ponta

**Files:**
- Modify: `test/e2e.test.ts`, `README.md`, `README.pt-BR.md`, `DESIGN.md` (telas novas)

- [ ] **Step 1: Write the test** que percorre a história toda pela API e pela web, com dados fictícios:

```ts
test('from an imported card to the map', async () => {
  // agente grava decisão de card com decidedOn há 8 meses → pessoa aprova na web
  // /timeline mostra no mês em que foi decidida
  // /features/map: "Parada"
  // agente consulta find_related na feature → "Em uso, sem decisão nova" é o primeiro item de "O que falta"
  // regravar o mesmo card → already
  // nenhuma das páginas contém o nome do agente que consultou como autor da consulta
});
```

- [ ] **Step 2: Run** `./scripts/test.sh && bun run typecheck && bunx biome check .` — Expected: tudo passa, sem erro. Depois `bun run test` (Testcontainers) uma vez.

- [ ] **Step 3: Browser.** Servidor de demonstração com 3 áreas e 25 features fictícias cobrindo todos os estados. Conferir a 1366 px e a 390 px com toque, claro e escuro, pt-BR e inglês: busca → decisão → história em dois cliques; linha do tempo com "Mais antigas"; mapa, resumo do nó por mouse, teclado e toque; menu do celular. Nenhum erro de JavaScript, nenhuma rolagem lateral, contraste AA nos quatro estados. Corrigir o que falhar, com teste quando for comportamento.

- [ ] **Step 4: Commit** `docs: describe history, coverage and import`.

## Cobertura da spec

| Critério | Tarefa |
|---|---|
| 1. Dois cliques da busca ao caminho completo | 3, 9 |
| 2. Decisão antiga no mês em que foi tomada | 4, 9 |
| 3. Mesmo card não duplica | 6, 9 |
| 4. Só pergunta nunca vira escolha | 7 (regra do agente, conferida com agente real) |
| 5. Feature sem decisão aparece | 2, 8 |
| 6. Tudo do mapa também em texto | 8 |
| 7. Consulta leva ao topo de "O que falta" | 5, 8, 9 |
| 8. Ninguém vê quem consultou | 5, 9 |

Diferença em relação à spec: a revogação aparece na linha do tempo geral como evento próprio, no dia em que aconteceu. Sem isso, revogar hoje uma decisão antiga não apareceria em "o que mudou agora".
