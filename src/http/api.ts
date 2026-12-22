import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { pollDevice, startDevice } from '../auth/device';
import { endSession, readSession } from '../auth/sessions';
import { dayOf } from '../dates';
import type { Db } from '../db/client';
import { idempotencyKeys } from '../db/schema';
import { decisionsFromCards } from '../decisions/cards';
import { draftSchema, linkSchema, parse } from '../decisions/draft';
import { addLink, linkDecisions } from '../decisions/links';
import { getDecision } from '../decisions/read';
import { takeTurn } from '../decisions/records';
import { proposeRevocation, supersede } from '../decisions/retire';
import { findRelated, searchDecisions } from '../decisions/search';
import { type Actor, DomainError } from '../decisions/types';
import { completeRationale, createDecision, reviseDecision } from '../decisions/write';
import type { Deps } from '../deps';
import type { Person } from '../people';
import { createFeature, listContext, markConsulted } from '../taxonomy';

type Vars = { Variables: { actor: Actor; person: Person; token: string } };

const id = z.coerce.number().int().positive().max(2_147_483_647);
/** `confirmedRepeat`: the person knows a card of this decision already has another one. */
const newDecision = draftSchema.extend({ confirmedRepeat: z.boolean().default(false) });

/** Records it, unless one of its cards already has a decision other than the ones it replaces. */
function unlessRepeated<T>(
  db: Db,
  input: z.infer<typeof newDecision>,
  replaces: number | null,
  run: (tx: Db) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    // Without taking turns, two agents importing one card at once would both record it.
    await takeTurn(tx);
    const found = input.confirmedRepeat ? [] : await decisionsFromCards(tx, input);
    const already = found.filter(
      (d) => replaces === null || (d.number !== replaces && d.status !== 'superseded'),
    );
    return already.length ? { already } : run(tx);
  });
}
const base = z.object({ baseRevisionId: id });
const status = z.enum(['open', 'awaiting', 'contested', 'in_force', 'superseded', 'revoked']);
const searchSchema = z.object({
  q: z.string().optional(),
  areaId: id.optional(),
  featureId: id.optional(),
  personId: id.optional(),
  limit: id.optional(),
  status: z
    .string()
    .optional()
    .transform((v) => v?.split(','))
    .pipe(z.array(status).optional()),
});

async function json(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new DomainError('invalid', 'Corpo JSON inválido');
  }
}

/** Runs a write once per Idempotency-Key, so a retry after a lost answer records nothing twice. */
async function once<T extends object>(
  c: Context<Vars>,
  db: Db,
  body: unknown,
  run: (tx: Db) => Promise<T>,
): Promise<T> {
  const key = c.req.header('idempotency-key')?.slice(0, 200);
  if (!key) return run(db);
  const personId = c.get('actor').personId;
  const requestHash = createHash('sha256')
    .update(`${c.req.method} ${c.req.path} ${JSON.stringify(body)}`)
    .digest('hex');
  return db.transaction(async (tx) => {
    const mine = and(eq(idempotencyKeys.personId, personId), eq(idempotencyKeys.key, key));
    const added = await tx
      .insert(idempotencyKeys)
      .values({ personId, key, requestHash })
      .onConflictDoNothing()
      .returning();
    if (added.length === 0) {
      const [seen] = await tx.select().from(idempotencyKeys).where(mine);
      if (seen?.requestHash !== requestHash) {
        throw new DomainError('invalid', 'Idempotency-Key já usada com outro conteúdo');
      }
      return seen.response as T;
    }
    const response = await run(tx);
    await tx.update(idempotencyKeys).set({ response }).where(mine);
    return response;
  });
}

/** What agents can do. There is deliberately nothing here that answers for a person. */
export function apiRoutes({ db, env, embedder }: Deps): Hono<Vars> {
  const app = new Hono<Vars>();
  const withUrl = <T extends { number: number }>(d: T) => ({
    ...d,
    url: `${env.publicUrl}/d/${d.number}`,
  });
  const number = (c: Context) => parse(id, c.req.param('n'));

  app.post('/device/start', async (c) => {
    const started = await startDevice(db);
    return c.json({
      ...started,
      verificationUrl: `${env.publicUrl}/device?code=${started.userCode}`,
    });
  });
  app.post('/device/poll', async (c) => {
    const { deviceCode } = parse(z.object({ deviceCode: z.string() }), await json(c));
    return c.json(await pollDevice(db, deviceCode));
  });

  app.use('*', async (c, next) => {
    const token = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1] ?? '';
    const session = token ? await readSession(db, token) : null;
    if (session?.kind !== 'cli') {
      return c.json(
        { error: { code: 'unauthenticated', message: 'Sessão ausente ou expirada' } },
        401,
      );
    }
    const { person } = session;
    c.set('person', person);
    c.set('token', token);
    c.set('actor', { personId: person.id, role: person.role, via: 'agent' });
    return next();
  });

  app.get('/me', (c) => {
    const { id, name, email, role } = c.get('person');
    return c.json({ id, name, email, role });
  });
  app.post('/logout', async (c) => {
    await endSession(db, c.get('token'));
    return c.json({ ok: true });
  });
  app.get('/context', async (c) => c.json(await listContext(db)));

  app.get('/decisions', async (c) => {
    const found = await searchDecisions(db, embedder, parse(searchSchema, c.req.query()));
    return c.json({ decisions: found.map(withUrl) });
  });
  app.get('/decisions/:n', async (c) => c.json(withUrl(await getDecision(db, number(c)))));
  app.post('/related', async (c) => {
    const input = parse(
      z.object({ text: z.string().min(1), featureId: id.optional() }),
      await json(c),
    );
    const decisions = (await findRelated(db, embedder, input)).map(withUrl);
    if (input.featureId) {
      // The answer matters more than the note about it.
      await markConsulted(db, input.featureId, dayOf(new Date(), env.timezone)).catch((e) =>
        console.error('markConsulted', e),
      );
    }
    return c.json({ decisions });
  });

  app.post('/features', async (c) => {
    const input = parse(
      z.object({ areaId: id, name: z.string(), confirmed: z.boolean().default(false) }),
      await json(c),
    );
    return c.json(await once(c, db, input, (tx) => createFeature(tx, c.get('actor'), input)));
  });
  app.post('/decisions', async (c) => {
    const input = parse(newDecision, await json(c));
    const result = await once(c, db, input, (db) =>
      unlessRepeated(db, input, null, (tx) => createDecision(tx, c.get('actor'), input)),
    );
    if ('already' in result) return c.json({ already: result.already.map(withUrl) });
    return c.json(withUrl(result), 201);
  });
  app.put('/decisions/:n', async (c) => {
    const n = number(c);
    const input = parse(draftSchema.extend(base.shape), await json(c));
    const run = (tx: Db) => reviseDecision(tx, c.get('actor'), n, input, input.baseRevisionId);
    return c.json(withUrl(await once(c, db, input, run)));
  });
  app.post('/decisions/:n/rationale', async (c) => {
    const n = number(c);
    const input = parse(base.extend({ rationale: z.string() }), await json(c));
    const run = (tx: Db) =>
      completeRationale(tx, c.get('actor'), n, input.rationale, input.baseRevisionId);
    return c.json(withUrl({ number: n, ...(await once(c, db, input, run)) }));
  });
  app.post('/decisions/:n/supersede', async (c) => {
    const n = number(c);
    const input = parse(newDecision, await json(c));
    const result = await once(c, db, input, (db) =>
      unlessRepeated(db, input, n, (tx) => supersede(tx, c.get('actor'), n, input)),
    );
    if ('already' in result) return c.json({ already: result.already.map(withUrl) });
    return c.json(withUrl(result), 201);
  });
  app.post('/decisions/:n/revocation', async (c) => {
    const n = number(c);
    const input = parse(z.object({ reason: z.string() }), await json(c));
    await once(c, db, input, (tx) => proposeRevocation(tx, c.get('actor'), n, input.reason));
    return c.json(withUrl({ number: n }));
  });
  app.post('/decisions/:n/links', async (c) => {
    const n = number(c);
    const input = parse(
      z.union([z.object({ kind: z.enum(['depends_on', 'conflicts_with']), to: id }), linkSchema]),
      await json(c),
    );
    if ('to' in input) await linkDecisions(db, c.get('actor'), n, input.to, input.kind);
    else await addLink(db, c.get('actor'), n, input);
    return c.json(withUrl({ number: n }));
  });

  return app;
}
