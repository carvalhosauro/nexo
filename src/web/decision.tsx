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
export function whoAnswers(d: DecisionView): string[] {
  const { decidedBy } = d.current;
  return decidedBy ? [decidedBy.name] : d.approvers.map((a) => a.person.name);
}

const Hidden = ({ view }: { view: View }) => <em>{view.t('decision.redacted')}</em>;

function Notices({ view, d }: Props) {
  const { t } = view;
  const contested = d.current.responses.filter((r) => r.kind === 'contest');
  return (
    <>
      {d.replacedBy && (
        <p class="notice">
          {t('decision.supersededBy')}{' '}
          <a href={`/d/${d.replacedBy.number}`}>
            D-{d.replacedBy.number} {d.replacedBy.title}
          </a>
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
      {d.status === 'contested' &&
        contested.map((r) => (
          <p class="notice warn">
            {t('decision.contestedBy', { name: r.person.name, reason: r.reason ?? '' })}
          </p>
        ))}
      {d.requests.map((r) => (
        <p class="notice">
          {r.successor ? (
            <>
              {t('decision.requestSupersede')} <a href={`/d/${r.successor}`}>D-{r.successor}</a>
            </>
          ) : (
            t('decision.requestRevoke', { name: r.requestedBy.name, reason: r.reason ?? '' })
          )}
        </p>
      ))}
      {d.replaces && d.status !== 'in_force' && (
        <p class="notice">
          {t('decision.wantsToReplace')}{' '}
          <a href={`/d/${d.replaces.number}`}>
            D-{d.replaces.number} {d.replaces.title}
          </a>
          {d.replaces.status === 'pending' && ` · ${t('decision.waitingRelease')}`}
          {d.replaces.status === 'rejected' &&
            ` · ${t('decision.releaseRejected', { reason: d.replaces.reason ?? '' })}`}
        </p>
      )}
    </>
  );
}

/** What the decision says, in one version. */
export function Substance({ view, d, r }: Props & { r: RevisionView }) {
  const { t } = view;
  const hidden = (field: string) => r.redactedFields.includes(field);
  const live = d.status === 'in_force' || d.status === 'superseded' || d.status === 'revoked';
  return (
    <>
      <div class="change">
        {(r.before || hidden('before')) && (
          <div class="was">
            <h2>{t('decision.before')}</h2>
            {r.before ? <Prose>{r.before}</Prose> : <Hidden view={view} />}
          </div>
        )}
        <div class="is">
          <h2>{t(live ? 'decision.now' : 'decision.proposal')}</h2>
          {r.choice ? (
            <Prose>{r.choice}</Prose>
          ) : hidden('choice') ? (
            <Hidden view={view} />
          ) : (
            <p>{t('decision.noChoice')}</p>
          )}
        </div>
      </div>
      <dl class="facts">
        <Fact label={t('decision.why')}>
          {r.rationale ? (
            <Prose>{r.rationale}</Prose>
          ) : hidden('rationale') ? (
            <Hidden view={view} />
          ) : (
            <p class="pending">
              <strong>{t('decision.whyPending')}</strong>
              {whoAnswers(d).length > 0 && (
                <span> {t('decision.whoAnswers', { names: whoAnswers(d).join(', ') })}</span>
              )}
            </p>
          )}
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

function People({ view, d }: Props) {
  const { t } = view;
  const r = d.current;
  const answered = r.responses.filter((x) => x.kind === 'approve');
  const aware = d.participants.filter((p) => p.seenRevision !== null).map((p) => p.person.name);
  const unaware = d.participants.filter((p) => p.seenRevision === null).map((p) => p.person.name);
  const missing = d.pendingApprovers.map((p) => p.name);
  const lack = (names: string[]) =>
    names.length > 0 && (
      <span class="missing">
        {t(names.length > 1 ? 'decision.missingSeveral' : 'decision.missing', {
          names: names.join(', '),
        })}
      </span>
    );
  return (
    <dl class="facts">
      <Fact label={t('decision.decidedBy')}>
        {r.decidedBy ? r.decidedBy.name : <span class="pending">{t('decision.pending')}</span>}
        {r.decidedOn && <> · {calendar(view, r.decidedOn.date, r.decidedOn.precision)}</>}
      </Fact>
      {d.approvers.length > 0 && (
        <Fact label={t('decision.approved')}>
          {answered.map((x) => (
            <div>
              {x.person.name}, {day(view, x.at)}
              {x.person.id === d.recordedBy.id && (
                <span class="soft"> ({t('decision.recordedAndApproved')})</span>
              )}
            </div>
          ))}
          {lack(missing)}
        </Fact>
      )}
      {d.participants.length > 0 && (
        <Fact label={t('decision.aware')}>
          <div>{aware.length ? aware.join(', ') : t('decision.noneYet')}</div>
          {lack(unaware)}
        </Fact>
      )}
      <Fact label={t('decision.recorded')}>
        {d.recordedBy.name}, {day(view, d.createdAt)}
        {d.recordedVia === 'agent' && <span class="soft"> ({t('decision.viaAgent')})</span>}
      </Fact>
      {d.squad && <Fact label={t('decision.squad')}>{d.squad}</Fact>}
      {d.replaces?.status === 'approved' && (
        <Fact label={t('decision.replaces')}>
          <a href={`/d/${d.replaces.number}`}>
            D-{d.replaces.number} {d.replaces.title}
          </a>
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
              {t(`decision.${x.kind}.${x.direction}`)}{' '}
              <a href={`/d/${x.number}`}>
                D-{x.number} {x.title}
              </a>{' '}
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

type Slots = { turn: unknown; work: unknown; tools: unknown };

export function DecisionPage({
  view,
  d,
  error,
  turn,
  work,
  tools,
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
