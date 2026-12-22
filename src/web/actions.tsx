import type { DecisionView } from '../decisions/read';
import type { Person } from '../people';
import type { Context } from '../taxonomy';
import { Substance } from './decision';
import { featureOptions, LinkRows, PeopleBoxes, Text } from './form';
import type { View } from './layout';
import { Pop, Select } from './parts';

/** What this person can do here. The rules check again on every write. */
export function abilities(d: DecisionView, person: Person, old: DecisionView | null) {
  const mine = (list: { person: { id: number } }[]) => list.some((x) => x.person.id === person.id);
  const admin = person.role === 'admin';
  const approver = mine(d.approvers);
  const recorder = d.recordedBy.id === person.id;
  const waiting = d.proposed ?? (d.status === 'awaiting' ? d.current : null);
  const ended = d.status === 'superseded' || d.status === 'revoked';
  const answered = d.history.some((r) => r.responses.some((x) => x.kind !== 'ack'));
  const { current } = d;
  const toAnswer =
    waiting && approver && !mine(waiting.responses.filter((r) => r.kind === 'approve')) && waiting;
  const oldApprover = old !== null && mine(old.approvers);
  return {
    toAnswer: toAnswer || null,
    acknowledge:
      !ended && d.participants.some((p) => p.person.id === person.id && p.seenRevision === null),
    edit: ['open', 'awaiting', 'contested'].includes(d.status) && (admin || approver || recorder),
    approvers: !ended && (admin || (recorder && !answered)),
    rationale:
      current.choice !== null &&
      current.rationale === null &&
      !current.redactedFields.includes('rationale') &&
      !d.proposed &&
      ['awaiting', 'in_force'].includes(d.status),
    replace: d.status === 'in_force',
    organize: !ended,
    /** Release the old decision so this one can take its place. */
    release:
      d.replaces?.status === 'pending' &&
      d.status === 'awaiting' &&
      !toAnswer &&
      (oldApprover || admin)
        ? { override: !oldApprover }
        : null,
    revocation: approver || admin ? { override: !approver } : null,
  };
}

type Can = ReturnType<typeof abilities>;

function Verdict(props: {
  view: View;
  retirementId: number;
  back: number;
  revision?: number;
  override: boolean;
}) {
  const { view, retirementId, back, revision, override } = props;
  const { t } = view;
  return (
    <form class="sheet" method="post" action={`/retirements/${retirementId}`}>
      <input type="hidden" name="back" value={back} />
      {revision && <input type="hidden" name="revision" value={revision} />}
      <Text
        view={view}
        name="reason"
        label="action.reason"
        hint={override ? 'action.overrideHint' : 'action.rejectHint'}
        value=""
        required={override}
        max={2000}
      />
      <div class="submit">
        <button type="submit" name="verdict" value="approve">
          {t('action.release')}
        </button>
        <button type="submit" class="danger" name="verdict" value="reject">
          {t('action.keep')}
        </button>
      </div>
    </form>
  );
}

type Props = {
  view: View;
  d: DecisionView;
  old: DecisionView | null;
  can: Can;
  context: Context;
};

/** The short answer this person owes. At phone width it stays at the bottom edge. */
export function YourTurn({ view, d, can }: Props) {
  const { t } = view;
  const at = (path: string) => `/d/${d.number}/${path}`;
  const { toAnswer } = can;
  return (
    <>
      {toAnswer && (
        <section class="panel dock">
          <h2>{t(toAnswer.id === d.current.id ? 'action.yourTurn' : 'action.yourTurnWhy')}</h2>
          <div class="submit">
            <form method="post" action={at('approve')}>
              <input type="hidden" name="revision" value={toAnswer.id} />
              <button type="submit">{t('action.approve')}</button>
            </form>
            <Pop view={view} id="contest" label={t('action.contest')}>
              <form class="sheet" method="post" action={at('contest')}>
                <input type="hidden" name="revision" value={toAnswer.id} />
                <Text
                  view={view}
                  name="reason"
                  label="action.contestReason"
                  value=""
                  required
                  long
                  max={2000}
                />
                <button type="submit" class="danger">
                  {t('action.contest')}
                </button>
              </form>
            </Pop>
          </div>
        </section>
      )}
      {can.acknowledge && (
        <form class="panel dock" method="post" action={at('ack')}>
          <input type="hidden" name="revision" value={d.current.id} />
          <p>{t('action.ackHint')}</p>
          <button type="submit">{t('action.ack')}</button>
        </form>
      )}
    </>
  );
}

/** What this person has to read, compare or write. */
export function YourWork({ view, d, old, can }: Props) {
  const { t } = view;
  const at = (path: string) => `/d/${d.number}/${path}`;
  const revocation = d.requests.find((r) => r.kind === 'revoke');
  return (
    <>
      {can.release && d.replaces && old && (
        <section class="panel">
          <h2>{t('action.releaseTitle', { n: old.number })}</h2>
          <div class="versus">
            <div>
              <h3>
                <a href={`/d/${old.number}`}>D-{old.number}</a> {old.current.title}
              </h3>
              <Substance view={view} d={old} r={old.current} />
            </div>
            <div>
              <h3>
                D-{d.number} {d.current.title}
              </h3>
              <Substance view={view} d={d} r={d.current} />
            </div>
          </div>
          <Verdict
            view={view}
            retirementId={d.replaces.retirementId}
            back={d.number}
            revision={d.current.id}
            override={can.release.override}
          />
        </section>
      )}
      {revocation && can.revocation && (
        <section class="panel">
          <h2>{t('action.revokeTitle')}</h2>
          <p>{revocation.reason}</p>
          <Verdict
            view={view}
            retirementId={revocation.retirementId}
            back={d.number}
            override={can.revocation.override}
          />
        </section>
      )}
      {can.rationale && (
        <form class="panel sheet" method="post" action={at('rationale')} data-guard>
          <input type="hidden" name="base" value={d.current.id} />
          <Text
            view={view}
            name="rationale"
            label="action.rationale"
            hint={d.status === 'in_force' ? 'action.rationaleHint' : undefined}
            value=""
            required
            long
          />
          <button type="submit">{t('action.saveRationale')}</button>
        </form>
      )}
    </>
  );
}

export function Tools({ view, d, can, context }: Props) {
  const { t } = view;
  const at = (path: string) => `/d/${d.number}/${path}`;
  const revocation = d.requests.find((r) => r.kind === 'revoke');
  return (
    <div class="tools">
      {can.edit && (
        <a class="button second" href={at('edit')}>
          {t('action.edit')}
        </a>
      )}
      {can.replace && (
        <a class="button second" href={at('supersede')}>
          {t('action.replace')}
        </a>
      )}
      {can.approvers && (
        <Pop view={view} id="approvers" label={t('action.approvers')}>
          <form class="sheet" method="post" action={at('approvers')}>
            <PeopleBoxes
              view={view}
              name="approver"
              label="form.approvers"
              people={context.people}
              chosen={d.approvers.map((a) => String(a.person.id))}
            />
            <button type="submit">{t('form.save')}</button>
          </form>
        </Pop>
      )}
      {can.organize && (
        <Pop view={view} id="organize" label={t('action.organize')}>
          <form class="sheet" method="post" action={at('metadata')}>
            <Select
              name="feature"
              label={t('form.feature')}
              value={d.feature.id}
              options={featureOptions(context)}
            />
            <Text view={view} name="squad" label="decision.squad" value={d.squad ?? ''} max={100} />
            <PeopleBoxes
              view={view}
              name="participant"
              label="form.participants"
              people={context.people}
              chosen={d.participants.map((p) => String(p.person.id))}
            />
            <LinkRows view={view} links={d.links} />
            <button type="submit">{t('form.save')}</button>
          </form>
        </Pop>
      )}
      {can.organize && (
        <Pop view={view} id="link" label={t('action.link')}>
          <form class="sheet" method="post" action={at('links')}>
            <div class="repeat">
              <Select
                name="kind"
                label={t('form.kind')}
                options={(['depends_on', 'conflicts_with'] as const).map((k) => ({
                  value: k,
                  label: t(`decision.${k}.out`),
                }))}
              />
              <label class="field grow">
                <span>{t('action.linkNumber')}</span>
                <input name="to" placeholder="D-12" required />
              </label>
            </div>
            <button type="submit">{t('action.link')}</button>
          </form>
          {d.related
            .filter((x) => x.direction === 'out' || x.kind === 'conflicts_with')
            .map((x) => (
              <form method="post" action={at('links')}>
                <input type="hidden" name="remove" value="1" />
                <input type="hidden" name="kind" value={x.kind} />
                <input type="hidden" name="to" value={x.number} />
                <button type="submit" class="plain">
                  {t('action.unlink', { n: x.number })}
                </button>
              </form>
            ))}
        </Pop>
      )}
      {can.replace && !revocation && (
        <Pop view={view} id="revoke" label={t('action.revoke')} danger>
          <form class="sheet" method="post" action={at('revoke')}>
            <Text
              view={view}
              name="reason"
              label="action.revokeReason"
              hint="action.revokeHint"
              value=""
              required
              long
              max={2000}
            />
            <button type="submit" class="danger">
              {t('action.askRevoke')}
            </button>
          </form>
        </Pop>
      )}
    </div>
  );
}
