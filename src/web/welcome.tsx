import { Hono } from 'hono';
import { type AreaSummary, areaSummaries } from '../decisions/areas';
import type { Deps } from '../deps';
import type { Env } from '../env';
import type { Key } from '../i18n';
import { firstSteps, markWelcomed, type Person, type Steps } from '../people';
import type { WebVars } from './auth';
import { Icon } from './icon';
import { document, Layout, may, type View } from './layout';
import { Copy } from './parts';

type StepName = keyof Steps;

/** What this person should do first, in order. */
function stepsFor(view: View, env: Env): StepName[] {
  const steps: StepName[] = [];
  if (may(view, 'manager')) steps.push('areas', 'people');
  if (may(view, 'member')) steps.push('agent', 'record');
  if (env.chat) steps.push('chat');
  return steps;
}

const countDone = (names: StepName[], steps: Steps) => names.filter((name) => steps[name]).length;

function Progress({ view, done, total }: { view: View; done: number; total: number }) {
  const label = view.t('welcome.progress', { done, total });
  return (
    <span class="progress">
      <progress value={done} max={total} aria-label={label} />
      <span>{label}</span>
    </span>
  );
}

/** Reminds on the home page of the steps left. */
export function Starter({ view, env, steps }: { view: View; env: Env; steps: Steps }) {
  const { t } = view;
  const names = stepsFor(view, env);
  const done = countDone(names, steps);
  if (done === names.length) return null;
  return (
    <aside class="starter" aria-label={t('welcome.steps')}>
      <strong>{t('welcome.steps')}</strong>
      <Progress view={view} done={done} total={names.length} />
      <a href="/welcome">{t('welcome.open')}</a>
      <form method="post" action="/welcome">
        <button type="submit" class="plain">
          {t('welcome.hide')}
        </button>
      </form>
    </aside>
  );
}

function AgentHelp({ view, env }: { view: View; env: Env }) {
  const { t } = view;
  return (
    <>
      <h3>Claude Code</h3>
      <p>{t('welcome.agentHow')}</p>
      <Copy
        view={view}
        text={[
          `claude plugin marketplace add ${env.publicUrl}/plugin.git`,
          'claude plugin install decision-tracker@decision-tracker',
        ].join('\n')}
      />
      <h3>Claude Desktop</h3>
      <p>
        {t('welcome.agentDesktop')}{' '}
        <a href="/nexo.mcpb" download>
          nexo.mcpb
        </a>
      </p>
      <p class="soft">{t('welcome.agentThen')}</p>
    </>
  );
}

const ACTIONS: Partial<Record<StepName, { href: string; label: Key }>> = {
  areas: { href: '/features#new-area', label: 'welcome.areasGo' },
  people: { href: '/admin/people', label: 'people.invite' },
  record: { href: '/new', label: 'nav.new' },
};

function StepItem(props: { view: View; env: Env; name: StepName; done: boolean; next: boolean }) {
  const { view, env, name, done, next } = props;
  const { t } = view;
  const action = ACTIONS[name];
  return (
    <li class={done ? 'step complete' : 'step'}>
      <details open={next}>
        <summary>
          <Icon name={done ? 'in_force' : 'open'} />
          <strong>{t(`welcome.${name}`)}</strong>
          {done && <span class="soft">{t('welcome.done')}</span>}
        </summary>
        <div class="step-body">
          <p>{t(`welcome.${name}Why`)}</p>
          {name === 'agent' && <AgentHelp view={view} env={env} />}
          {action && (
            <a class={next ? 'button' : 'button second'} href={action.href}>
              {t(action.label)}
            </a>
          )}
        </div>
      </details>
    </li>
  );
}

function StepList({ view, env, steps }: { view: View; env: Env; steps: Steps }) {
  const names = stepsFor(view, env);
  if (names.length === 0) return null;
  const next = names.find((name) => !steps[name]);
  return (
    <section>
      <div class="area-heading">
        <h2>{view.t('welcome.steps')}</h2>
        <Progress view={view} done={countDone(names, steps)} total={names.length} />
      </div>
      <ol class="steps-list">
        {names.map((name) => (
          <StepItem {...{ view, env, name }} done={steps[name]} next={name === next} />
        ))}
      </ol>
    </section>
  );
}

function StartHere({ view, areas }: { view: View; areas: AreaSummary[] }) {
  const { t } = view;
  if (areas.length === 0) return null;
  return (
    <section>
      <h2>{t('welcome.start')}</h2>
      <p class="soft">{t('welcome.startHint')}</p>
      <ul class="tiles">
        {areas.map((a) => (
          <li>
            <a href={`/?area=${a.id}&status=in_force`}>
              <strong>{a.name}</strong>
              <span>{t('welcome.inForce', { n: a.inForce })}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

const HOW = [
  ['new', 'welcome.how1', 'welcome.how1Text'],
  ['check', 'welcome.how2', 'welcome.how2Text'],
  ['history', 'welcome.how3', 'welcome.how3Text'],
] as const;

type PageProps = { view: View; env: Env; person: Person; steps: Steps; areas: AreaSummary[] };

function WelcomePage({ view, env, person, steps, areas }: PageProps) {
  const { t } = view;
  return (
    <Layout view={view} title={t('welcome.nav')}>
      <div class="welcome">
        <header class="heading">
          <h1>{t('welcome.hello', { name: person.name.split(' ')[0] || person.name })}</h1>
          <p class="soft">{t('welcome.what')}</p>
        </header>
        <p class="profile">
          <span class="soft">{t('welcome.profile')}</span>
          <strong>{t(`role.${person.role}`)}</strong>
          <span>{t(`role.${person.role}.can`)}</span>
        </p>
        <StepList view={view} env={env} steps={steps} />
        <StartHere view={view} areas={areas} />
        <section>
          <h2>{t('welcome.how')}</h2>
          <ol class="how">
            {HOW.map(([icon, title, text]) => (
              <li>
                <Icon name={icon} />
                <strong>{t(title)}</strong>
                <span>{t(text)}</span>
              </li>
            ))}
          </ol>
        </section>
        <form method="post" action="/welcome">
          <button type="submit">
            {t('welcome.finish')} <Icon name="arrow" />
          </button>
        </form>
      </div>
    </Layout>
  );
}

export function welcomeRoutes({ db, env }: Deps): Hono<WebVars> {
  const web = new Hono<WebVars>();
  web.get('/welcome', async (c) => {
    const person = c.get('person');
    const [steps, areas] = await Promise.all([firstSteps(db, person), areaSummaries(db)]);
    const props = { view: c.get('view'), env, person, steps, areas };
    return c.html(document(<WelcomePage {...props} />));
  });
  web.post('/welcome', async (c) => {
    await markWelcomed(db, c.get('person').id);
    return c.redirect('/');
  });
  return web;
}
