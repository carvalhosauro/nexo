import { mayLink } from '../auth/links';
import { atLeast, ROLES, type Role } from '../decisions/types';
import type { Person } from '../people';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { may, type View } from './layout';
import { Copy, Pop } from './parts';

/** The profiles this person can give. Only administrators choose who manages. */
const givable = (view: View) =>
  ROLES.filter((role) => may(view, 'admin') || !atLeast(role, 'manager'));

type Invite = { text: string; role: Role; problems: string[] };

function InviteForm({ view, sent }: { view: View; sent: Invite }) {
  const { t } = view;
  return (
    <form class="sheet" method="post" enctype="multipart/form-data">
      {sent.problems.length > 0 && (
        <p class="notice bad" role="alert">
          {t('people.refused', { list: sent.problems.join('; ') })}
        </p>
      )}
      <label class="field">
        <span>{t('people.list')}</span>
        <textarea name="csv" rows={4} maxlength={200_000} placeholder={t('people.placeholder')}>
          {sent.text}
        </textarea>
        <small>{t('people.listHint')}</small>
      </label>
      <fieldset>
        <legend>{t('people.profile')}</legend>
        <div class="choices">
          {givable(view).map((role) => (
            <label class="choice">
              <input type="radio" name="role" value={role} checked={role === sent.role} />
              <span>
                <strong>{t(`role.${role}`)}</strong>
                <small>{t(`role.${role}.can`)}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label class="field">
        <span>{t('people.file')}</span>
        <input type="file" name="file" accept=".csv,text/csv,text/plain" />
      </label>
      <button type="submit">{t('people.send')}</button>
    </form>
  );
}

export type Entry = { person: Person; url: string };

/** Links that sign people in. They are shown once: the server keeps only their fingerprint. */
function Entries({ view, entries }: { view: View; entries: Entry[] }) {
  const { t } = view;
  return (
    <section class="entries" aria-labelledby="entries">
      <h2 id="entries">{t('enter.links')}</h2>
      <p class="soft">{t('enter.linksHint')}</p>
      <ul>
        {entries.map(({ person, url }) => (
          <li>
            <strong>{person.name}</strong>
            <Copy view={view} text={t('enter.message', { url })} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const LinkButton = ({ view, p, entered }: { view: View; p: Person; entered: boolean }) =>
  view.person && mayLink(view.person, p, entered) ? (
    <form method="post" action="/admin/people/link">
      <input type="hidden" name="person" value={p.id} />
      <button type="submit" class="second">
        <Icon name="link" /> {view.t('enter.get')}
      </button>
    </form>
  ) : null;

function Message({ view, url }: { view: View; url: string }) {
  const { t } = view;
  return (
    <section class="message">
      <h2>{t('people.message')}</h2>
      <p class="soft">{t('people.messageHint')}</p>
      <Copy view={view} text={t('people.messageText', { url })} />
    </section>
  );
}

function Access({ view, p }: { view: View; p: Person }) {
  const { t } = view;
  const name = p.name || p.email;
  const confirmDemote = (role: Role) =>
    p.role === 'admin' && role !== 'admin' ? t('admin.confirmDemote', { name }) : undefined;
  return (
    <Pop
      view={view}
      id={`access-${p.id}`}
      label={t('people.access', { name })}
      trigger={
        <>
          {t(p.active ? `role.${p.role}` : 'admin.inactive')}
          <Icon name="down" />
        </>
      }
    >
      <form class="roles" method="post">
        <input type="hidden" name="person" value={p.id} />
        {p.active &&
          ROLES.map((role) => (
            <button
              type="submit"
              name="role"
              value={role}
              aria-current={role === p.role ? 'true' : undefined}
              data-confirm={confirmDemote(role)}
              data-accept={t('people.change', { role: t(`role.${role}`) })}
            >
              <span>
                <strong>{t(`role.${role}`)}</strong>
                <small>{t(`role.${role}.can`)}</small>
              </span>
              {role === p.role && <Icon name="check" />}
            </button>
          ))}
        <button
          type="submit"
          class={p.active ? 'danger' : 'second'}
          name="active"
          value={p.active ? '0' : '1'}
          data-confirm={p.active ? t('admin.confirmDeactivate', { name }) : undefined}
        >
          {t(p.active ? 'admin.deactivate' : 'admin.activate')}
        </button>
      </form>
    </Pop>
  );
}

function PersonRow(props: { view: View; p: Person; entered: boolean; links: boolean }) {
  const { view, p, entered, links } = props;
  const { t } = view;
  return (
    <li class={`row person${p.active ? '' : ' off'}`}>
      <Avatar person={p} />
      <div>
        <strong>{p.name}</strong>
        {p.id === view.person?.id && <span class="soft"> ({t('people.you')})</span>}
        <p class="meta">
          {p.name !== p.email && <span>{p.email}</span>}
          {!entered && p.active && <span class="pending">{t('people.waiting')}</span>}
        </p>
      </div>
      <div class="person-actions">
        {links && <LinkButton {...{ view, p, entered }} />}
        {may(view, 'admin') ? (
          <Access view={view} p={p} />
        ) : (
          <span class="soft">{t(p.active ? `role.${p.role}` : 'admin.inactive')}</span>
        )}
      </div>
    </li>
  );
}

export function PeopleList(props: {
  view: View;
  everyone: Person[];
  waiting: Set<number>;
  url: string;
  /** Whether people get in with links. */
  links: boolean;
  entries?: Entry[];
  sent?: Invite;
}) {
  const { view, everyone, waiting, url, links, entries = [] } = props;
  const { t } = view;
  const sent = props.sent ?? { text: '', role: 'member', problems: [] };
  const open =
    entries.length === 0 &&
    (sent.problems.length > 0 || everyone.length < 2 || view.done === 'done.invited');
  const active = everyone.filter((p) => p.active);
  return (
    <>
      <p class="soft">{t('people.hint')}</p>
      {entries.length > 0 && <Entries view={view} entries={entries} />}
      <details class="invite" open={open}>
        <summary class="button">
          <Icon name="new" />
          {t('people.invite')}
        </summary>
        <div class="invite-panel">
          <InviteForm view={view} sent={sent} />
          {!links && <Message view={view} url={url} />}
        </div>
      </details>
      <ul class="tally">
        {ROLES.map((role) => (
          <li>
            {t(`role.${role}`)} <strong>{active.filter((p) => p.role === role).length}</strong>
          </li>
        ))}
      </ul>
      <ul class="rows">
        {everyone.map((p) => (
          <PersonRow view={view} p={p} entered={!waiting.has(p.id)} links={links} />
        ))}
      </ul>
    </>
  );
}
