import { Hono } from 'hono';
import { z } from 'zod';
import { linkDecisions, unlinkDecisions } from '../decisions/links';
import { type DecisionSummary, summaries } from '../decisions/lists';
import { getDecision, type RevisionView } from '../decisions/read';
import { acknowledge, approve, contest } from '../decisions/respond';
import { proposeRevocation, resolveRetirement } from '../decisions/retire';
import { searchDecisions } from '../decisions/search';
import { decisionStory } from '../decisions/timeline';
import { DomainError } from '../decisions/types';
import {
  completeRationale,
  type MetadataPatch,
  setApprovers,
  updateMetadata,
} from '../decisions/write';
import type { Deps } from '../deps';
import { STATUS } from '../http/status';
import { type Key, translateError } from '../i18n';
import { listContext } from '../taxonomy';
import { abilities } from './abilities';
import { Actions, Dialogs, TagPeople, YourTurn, YourWork } from './actions';
import { RedactForm } from './admin';
import type { WebVars } from './auth';
import { DecisionPage, HistoryPage } from './decision';
import { chosen, readLinks } from './form-values';
import { document } from './layout';
import { type C, done, field, form, number, pathId } from './request';
import { Story } from './timeline';

/** Reading a decision and answering it. */
export function decisionRoutes({ db, env }: Deps): Hono<WebVars> {
  const web = new Hono<WebVars>();

  async function decisionPage(c: C, n: number, error?: DomainError) {
    const [d, context] = await Promise.all([getDecision(db, n), listContext(db)]);
    const [old, entries] = await Promise.all([
      d.replaces?.status === 'pending' ? getDecision(db, d.replaces.number) : null,
      decisionStory(db, d.feature.id, n, env.timezone),
    ]);
    const view = c.get('view');
    const can = abilities(d, c.get('person'), old);
    const message = error && translateError(view.lang, error.message);
    const props = { view, d, old, can, context };
    return c.html(
      document(
        <DecisionPage
          view={view}
          d={d}
          {...(message ? { error: message } : {})}
          story={<Story {...{ view, entries, number: n, feature: d.feature }} />}
          turn={<YourTurn {...props} />}
          work={<YourWork {...props} />}
          actions={<Actions {...props} />}
          dialogs={<Dialogs {...props} />}
          tag={<TagPeople {...props} />}
        />,
      ),
      error ? STATUS[error.code] : 200,
    );
  }

  /** Runs an answer about a decision. A refusal shows the decision as it is now. */
  async function act(c: C, n: number, key: Key, run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      const shown = error instanceof DomainError && ['stale', 'invalid'].includes(error.code);
      if (!shown) throw error;
      return decisionPage(c, n, error);
    }
    return done(c, n, key);
  }

  web.get('/d/:n', (c) => decisionPage(c, number(c)));
  // Only fetch the small navigation labels when the switcher is used. The browser
  // passes IDs in the exact order of the originating search, timeline or queue.
  web.get('/d/:n/siblings', async (c) => {
    const n = number(c);
    const ids = c.req.query('ids')?.split(',');
    const { t } = c.get('view');
    if (ids && ids.length > 100) return c.body(null, 400);
    const rows: DecisionSummary[] = ids
      ? await summaries(db, ids.map(pathId))
      : await searchDecisions(db, null, {});
    if (!ids && !rows.some((row) => row.number === n)) {
      rows.unshift(...(await summaries(db, [n])));
    }
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      rows.map((row) => ({
        id: row.number,
        title: row.title || t('decision.redacted'),
        sub: `D-${row.number} · ${row.area} › ${row.feature} · ${t(`status.${row.status}`)}`,
      })),
    );
  });
  web.get('/d/:n/history', async (c) => {
    const d = await getDecision(db, number(c));
    const view = c.get('view');
    const tools = (r: RevisionView) => (
      <RedactForm view={view} number={d.number} revisionId={r.id} hidden={r.redactedFields} />
    );
    const admin = c.get('person').role === 'admin';
    return c.html(document(<HistoryPage view={view} d={d} {...(admin ? { tools } : {})} />));
  });

  web.post('/d/:n/approve', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.approved', async () =>
      approve(db, c.get('actor'), n, chosen(field(f, 'revision'), 'revision')),
    );
  });
  web.post('/d/:n/contest', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.contested', async () =>
      contest(db, c.get('actor'), n, chosen(field(f, 'revision'), 'revision'), field(f, 'reason')),
    );
  });
  web.post('/d/:n/ack', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.acknowledged', async () =>
      acknowledge(db, c.get('actor'), n, chosen(field(f, 'revision'), 'revision')),
    );
  });
  web.post('/d/:n/rationale', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.rationale', async () =>
      completeRationale(
        db,
        c.get('actor'),
        n,
        field(f, 'rationale'),
        chosen(field(f, 'base'), 'base'),
      ),
    );
  });
  web.post('/d/:n/revoke', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.asked', () =>
      proposeRevocation(db, c.get('actor'), n, field(f, 'reason')),
    );
  });
  web.post('/d/:n/approvers', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.saved', () =>
      setApprovers(db, c.get('actor'), n, f.getAll('approver').map(Number)),
    );
  });
  web.post('/d/:n/metadata', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.saved', async () =>
      updateMetadata(db, c.get('actor'), n, {
        featureId: chosen(field(f, 'feature'), 'feature'),
        squad: field(f, 'squad'),
        links: readLinks(f) as MetadataPatch['links'],
      }),
    );
  });
  web.post('/d/:n/people', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.tagged', async () =>
      updateMetadata(db, c.get('actor'), n, {
        participantIds: f.getAll('participant').map(Number),
      }),
    );
  });
  web.post('/d/:n/links', async (c) => {
    const [n, f] = [number(c), await form(c)];
    return act(c, n, 'done.saved', async () => {
      const to = chosen(field(f, 'to').replace(/^\s*D-/i, ''), 'number');
      const { data: kind } = z.enum(['depends_on', 'conflicts_with']).safeParse(f.get('kind'));
      if (!kind) throw new DomainError('invalid', 'kind: unknown');
      return (f.has('remove') ? unlinkDecisions : linkDecisions)(db, c.get('actor'), n, to, kind);
    });
  });
  web.post('/retirements/:id', async (c) => {
    const f = await form(c);
    const revision = Number(field(f, 'revision'));
    const { data: verdict } = z.enum(['approve', 'reject']).safeParse(f.get('verdict'));
    return act(c, pathId(field(f, 'back')), 'done.answered', async () => {
      if (!verdict) throw new DomainError('invalid', 'verdict: unknown');
      return resolveRetirement(db, c.get('actor'), pathId(c.req.param('id')), verdict, {
        reason: field(f, 'reason'),
        ...(revision ? { seenRevisionId: revision } : {}),
      });
    });
  });
  return web;
}
