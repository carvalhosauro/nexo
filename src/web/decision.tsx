import type { DecisionView, RevisionView } from '../decisions/read';
import { Icon } from './icon';
import { Layout, type View } from './layout';
import { calendar, day, Flash, Picker, Prose, SafeLink, StatusBadge } from './parts';

type Props = { view: View; d: DecisionView };
type Children = { children?: unknown };

const Fact = ({ label, children }: { label: string } & Children) => (
  <div class="fact">
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

/** Who can say why, when the reason is missing. */
function whoAnswers(d: DecisionView): string[] {
  const { decidedBy } = d.current;
  return decidedBy ? [decidedBy.name] : d.approvers.map((a) => a.person.name);
}

const Hidden = ({ view }: { view: View }) => <em>{view.t('decision.redacted')}</em>;

/** A text of a version: as written, marked as hidden, or what to say when there is none. */
function Written(
  props: { view: View; r: RevisionView; field: 'before' | 'choice' | 'rationale' } & Children,
) {
  const { view, r, field, children } = props;
  const text = r[field];
  if (text) return <Prose>{text}</Prose>;
  if (r.redactedFields.includes(field)) return <Hidden view={view} />;
  return <>{children}</>;
}

const DecisionLink = ({ to }: { to: { number: number; title: string } }) => (
  <a href={`/d/${to.number}`}>
    D-{to.number} {to.title}
  </a>
);

function RequestNotice({ view, r }: { view: View; r: DecisionView['requests'][number] }) {
  const { t } = view;
  if (!r.successor) {
    const reason = r.reason ?? '';
    return (
      <p class="notice">{t('decision.requestRevoke', { name: r.requestedBy.name, reason })}</p>
    );
  }
  return (
    <p class="notice">
      {t('decision.requestSupersede')} <a href={`/d/${r.successor}`}>D-{r.successor}</a>
    </p>
  );
}

function ReplacesNotice({ view, old }: { view: View; old: NonNullable<DecisionView['replaces']> }) {
  const { t } = view;
  return (
    <p class="notice">
      {t('decision.wantsToReplace')} <DecisionLink to={old} />
      {old.status === 'pending' && ` · ${t('decision.waitingRelease')}`}
      {old.status === 'rejected' &&
        ` · ${t('decision.releaseRejected', { reason: old.reason ?? '' })}`}
    </p>
  );
}

function Notices({ view, d }: Props) {
  const { t } = view;
  const contests =
    d.status === 'contested' ? d.current.responses.filter((r) => r.kind === 'contest') : [];
  return (
    <>
      {d.replacedBy && (
        <p class="notice">
          {t('decision.supersededBy')} <DecisionLink to={d.replacedBy} />
        </p>
      )}
      {d.revocation && (
        <p class="notice">{t('decision.revokedWhy', { reason: d.revocation.reason ?? '' })}</p>
      )}
      {d.reviewNeeded && (
        <p class="notice warn">
          <strong>{t('decision.review')}</strong> {t('decision.reviewHint')}
        </p>
      )}
      {contests.map((r) => (
        <p class="notice warn">
          {t('decision.contestedBy', { name: r.person.name, reason: r.reason ?? '' })}
        </p>
      ))}
      {d.requests.map((r) => (
        <RequestNotice view={view} r={r} />
      ))}
      {d.replaces && d.status !== 'in_force' && <ReplacesNotice view={view} old={d.replaces} />}
    </>
  );
}

/** What the decision says, in one version. */
export function Substance({ view, d, r }: Props & { r: RevisionView }) {
  const { t } = view;
  const live = ['in_force', 'superseded', 'revoked'].includes(d.status);
  const names = whoAnswers(d).join(', ');
  return (
    <>
      <div class="change">
        {(r.before || r.redactedFields.includes('before')) && (
          <div class="was">
            <h2>{t('decision.before')}</h2>
            <Written view={view} r={r} field="before" />
          </div>
        )}
        <div class="is">
          <h2>{t(live ? 'decision.now' : 'decision.proposal')}</h2>
          <Written view={view} r={r} field="choice">
            <p>{t('decision.noChoice')}</p>
          </Written>
        </div>
      </div>
      <dl class="facts">
        <Fact label={t('decision.why')}>
          <Written view={view} r={r} field="rationale">
            <p class="pending">
              <strong>{t('decision.whyPending')}</strong>
              {names && <span> {t('decision.whoAnswers', { names })}</span>}
            </p>
          </Written>
        </Fact>
        {r.options.map((o) => (
          <Fact label={t(o.discarded ? 'decision.discarded' : 'decision.considered')}>
            <Prose>{o.text}</Prose>
            {o.reason && <div class="prose soft">{o.reason}</div>}
          </Fact>
        ))}
        {r.premises.map((p) => (
          <Fact label={t('decision.premises')}>
            <Prose>{p}</Prose>
          </Fact>
        ))}
        {r.sources.map((s) => (
          <Fact label={t('decision.source')}>
            <SafeLink url={s.url}>{t(`source.${s.kind}`)}</SafeLink>
            <blockquote class="prose">{s.excerpt}</blockquote>
          </Fact>
        ))}
      </dl>
    </>
  );
}

function Missing({ view, people }: { view: View; people: { name: string }[] }) {
  if (!people.length) return null;
  const names = people.map((p) => p.name).join(', ');
  const key = people.length > 1 ? 'decision.missingSeveral' : 'decision.missing';
  return <span class="missing">{view.t(key, { names })}</span>;
}

/** Who approved and who knows about it, with the answers still missing. */
function Answers({ view, d }: Props) {
  const { t } = view;
  const aware = d.participants.filter((p) => p.seenRevision !== null);
  const unaware = d.participants.filter((p) => p.seenRevision === null);
  return (
    <>
      {d.approvers.length > 0 && (
        <Fact label={t('decision.approved')}>
          {d.current.responses
            .filter((x) => x.kind === 'approve')
            .map((x) => (
              <div>
                {x.person.name}, {day(view, x.at)}
                {x.person.id === d.recordedBy.id && (
                  <span class="soft"> ({t('decision.recordedAndApproved')})</span>
                )}
              </div>
            ))}
          <Missing view={view} people={d.pendingApprovers} />
        </Fact>
      )}
      {d.participants.length > 0 && (
        <Fact label={t('decision.aware')}>
          <div>{aware.map((p) => p.person.name).join(', ') || t('decision.noneYet')}</div>
          <Missing view={view} people={unaware.map((p) => p.person)} />
        </Fact>
      )}
    </>
  );
}

function People({ view, d }: Props) {
  const { t } = view;
  const { decidedBy, decidedOn } = d.current;
  return (
    <dl class="facts">
      <Fact label={t('decision.decidedBy')}>
        {decidedBy ? decidedBy.name : <span class="pending">{t('decision.pending')}</span>}
        {decidedOn && <> · {calendar(view, decidedOn.date, decidedOn.precision)}</>}
      </Fact>
      <Answers view={view} d={d} />
      <Fact label={t('decision.recorded')}>
        {d.recordedBy.name}, {day(view, d.createdAt)}
        {d.recordedVia === 'agent' && <span class="soft"> ({t('decision.viaAgent')})</span>}
      </Fact>
      {d.squad && <Fact label={t('decision.squad')}>{d.squad}</Fact>}
      {d.replaces?.status === 'approved' && (
        <Fact label={t('decision.replaces')}>
          <DecisionLink to={d.replaces} />
        </Fact>
      )}
      {d.links.length > 0 && (
        <Fact label={t('decision.applied')}>
          {d.links.map((l) => (
            <div class="address">
              {t(`link.${l.kind}`)} <SafeLink url={l.url} />
            </div>
          ))}
        </Fact>
      )}
      {d.related.length > 0 && (
        <Fact label={t('decision.related')}>
          {d.related.map((x) => (
            <div>
              {t(`decision.${x.kind}.${x.direction}`)} <DecisionLink to={x} />{' '}
              <StatusBadge view={view} status={x.status} />
            </div>
          ))}
        </Fact>
      )}
    </dl>
  );
}

function Heading({ view, d }: Props) {
  const { t } = view;
  return (
    <header class="heading">
      <p class="meta">
        <a href={`/f/${d.feature.id}`}>
          {d.area} › {d.feature.name}
        </a>
        <StatusBadge view={view} status={d.status} />
        <span class="steps" hidden>
          {(['previous', 'next'] as const).map((direction) => {
            const key = direction === 'previous' ? '[' : ']';
            const label = t(`switch.${direction}`);
            return (
              <button
                type="button"
                aria-label={label}
                aria-keyshortcuts={key}
                data-tip={`${label}  ${key}`}
              >
                <Icon name={direction} />
              </button>
            );
          })}
        </span>
      </p>
      <h1 data-decision={d.number} data-switch={t('switch.title')}>
        <span class="number">D-{d.number}</span> {d.current.title || <Hidden view={view} />}
      </h1>
      <Picker view={view} decisions />
    </header>
  );
}

type Slots = { turn: unknown; work: unknown; tools: unknown; story: unknown };

export function DecisionPage({
  view,
  d,
  error,
  turn,
  work,
  tools,
  story,
}: Props & Slots & { error?: string }) {
  const { t } = view;
  return (
    <Layout view={view} title={`D-${d.number} ${d.current.title}`}>
      <article class="decision">
        <Heading view={view} d={d} />
        <Flash view={view} />
        {error && (
          <p class="notice bad" role="alert">
            {error}
          </p>
        )}
        <Notices view={view} d={d} />
        <div class="columns">
          <div class="content">
            <Substance view={view} d={d} r={d.current} />
            {d.proposed?.rationale && (
              <section class="suggested">
                <h2>{t('decision.whySuggested')}</h2>
                <Prose>{d.proposed.rationale}</Prose>
                <p class="soft">{t('decision.suggestedBy', { name: d.proposed.author.name })}</p>
              </section>
            )}
            {work}
          </div>
          <div class="side">
            {turn}
            <People view={view} d={d} />
          </div>
        </div>
        {story}
        {tools}
        <p>
          <a class="alone" href={`/d/${d.number}/history`}>
            {t('decision.history')}
          </a>
        </p>
      </article>
    </Layout>
  );
}

export function HistoryPage({ view, d, tools }: Props & { tools?: (r: RevisionView) => unknown }) {
  const { t } = view;
  return (
    <Layout view={view} title={`${t('history.title')} D-${d.number}`}>
      <article class="decision">
        <Heading view={view} d={d} />
        <p>
          <a class="alone" href={`/d/${d.number}`}>
            {t('history.back')}
          </a>
        </p>
        <Flash view={view} />
        {d.history.map((r) => (
          <section class="version">
            <h2>
              {t('history.version', { n: r.n })}
              {r.id === d.current.id && <span class="soft"> ({t('history.current')})</span>}
              {r.id === d.proposed?.id && <span class="soft"> ({t('history.proposed')})</span>}
            </h2>
            <p class="soft">
              {r.author.name}, {day(view, r.createdAt)}
              {r.via === 'agent' && ` (${t('decision.viaAgent')})`}
            </p>
            <p class="version-title">{r.title}</p>
            <Substance view={view} d={d} r={r} />
            {r.responses.length > 0 && (
              <ul class="answers">
                {r.responses.map((x) => (
                  <li>
                    {t(`response.${x.kind}`)}: {x.person.name}, {day(view, x.at)}
                    {x.reason && ` · ${x.reason}`}
                  </li>
                ))}
              </ul>
            )}
            {tools?.(r)}
          </section>
        ))}
      </article>
    </Layout>
  );
}
