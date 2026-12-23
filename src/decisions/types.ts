/** Access profiles, from the least to the most. Each one can do what the ones before it can. */
export const ROLES = ['reader', 'member', 'manager', 'admin'] as const;
export type Role = (typeof ROLES)[number];
export type Via = 'web' | 'agent' | 'chat';
export type Actor = { personId: number; role: Role; via: Via };

export type Status = 'open' | 'awaiting' | 'contested' | 'in_force' | 'superseded' | 'revoked';
export type DecisionOption = { text: string; discarded: boolean; reason: string | null };
export type Source = {
  kind: 'meeting' | 'chat' | 'doc' | 'card' | 'other';
  url: string | null;
  excerpt: string;
};
export type LinkKind = 'pr' | 'card' | 'doc';
export type PersonRef = { id: number; name: string };

export type ErrorCode = 'not_found' | 'forbidden' | 'stale' | 'invalid';

export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const atLeast = (role: Role, needed: Role): boolean =>
  ROLES.indexOf(role) >= ROLES.indexOf(needed);

const REFUSED: Record<Role, string> = {
  reader: 'Esta conta não tem acesso',
  member: 'Seu perfil é só de leitura. Peça a um administrador para mudar.',
  manager: 'Só gestores e administradores',
  admin: 'Só administradores',
};

export function assertRole(actor: Actor, needed: Role): void {
  if (!atLeast(actor.role, needed)) throw new DomainError('forbidden', REFUSED[needed]);
}
