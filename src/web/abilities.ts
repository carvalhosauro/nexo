import type { DecisionView } from '../decisions/read';
import { atLeast } from '../decisions/types';
import type { Person } from '../people';

type Listed = { person: { id: number } }[];
const has = (list: Listed, id: number) => list.some((x) => x.person.id === id);

/** The version waiting for this person's approval, if any. */
function owed(d: DecisionView, id: number) {
  const waiting = d.proposed ?? (d.status === 'awaiting' ? d.current : null);
  if (!waiting || !has(d.approvers, id)) return null;
  const approvals = waiting.responses.filter((r) => r.kind === 'approve');
  return has(approvals, id) ? null : waiting;
}

/** Approvers answer. Administrators may step in, and then have to say why. */
const answerAs = (approver: boolean, admin: boolean) =>
  approver || admin ? { override: !approver } : null;

function lacksRationale({ current, proposed, status }: DecisionView): boolean {
  if (current.choice === null || current.rationale !== null || proposed) return false;
  return !current.redactedFields.includes('rationale') && ['awaiting', 'in_force'].includes(status);
}

const rolesOf = (d: DecisionView, person: Person) => ({
  admin: person.role === 'admin',
  approver: has(d.approvers, person.id),
  recorder: d.recordedBy.id === person.id,
  writes: atLeast(person.role, 'member'),
});
type Roles = ReturnType<typeof rolesOf>;

const mayEdit = (d: DecisionView, { admin, approver, recorder, writes }: Roles) =>
  writes && ['open', 'awaiting', 'contested'].includes(d.status) && (admin || approver || recorder);

/** Whoever recorded it chooses the approvers until someone answers. Then, an administrator. */
const mayChooseApprovers = (d: DecisionView, { admin, recorder, writes }: Roles) =>
  admin ||
  (writes && recorder && !d.history.some((r) => r.responses.some((x) => x.kind !== 'ack')));

/** Readers only explain what they decided or approve. */
const mayExplain = (d: DecisionView, person: Person, { approver, writes }: Roles) =>
  lacksRationale(d) && (writes || approver || d.current.decidedBy?.personId === person.id);

const writing = (d: DecisionView, { writes }: Roles, active: boolean) => ({
  replace: writes && d.status === 'in_force',
  organize: writes && active,
});

/** What this person can do here. The rules check again on every write. */
export function abilities(d: DecisionView, person: Person, old: DecisionView | null) {
  const roles = rolesOf(d, person);
  const active = !['superseded', 'revoked'].includes(d.status);
  const unread = d.participants.filter((p) => p.seenRevision === null);
  const toAnswer = owed(d, person.id);
  const waitsRelease = d.replaces?.status === 'pending' && d.status === 'awaiting' && !toAnswer;
  return {
    toAnswer,
    acknowledge: active && has(unread, person.id),
    edit: mayEdit(d, roles),
    approvers: active && mayChooseApprovers(d, roles),
    rationale: mayExplain(d, person, roles),
    ...writing(d, roles, active),
    /** Release the old decision so this one can take its place. */
    release: waitsRelease ? answerAs(has(old?.approvers ?? [], person.id), roles.admin) : null,
    revocation: answerAs(roles.approver, roles.admin),
  };
}
