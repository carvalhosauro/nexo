export type Role = 'member' | 'admin';
export type Via = 'web' | 'agent' | 'chat';
export type Actor = { personId: number; role: Role; via: Via };

export type Status = 'open' | 'awaiting' | 'contested' | 'in_force' | 'superseded' | 'revoked';
export type DecisionOption = { text: string; discarded: boolean; reason: string | null };
export type Source = {
  kind: 'meeting' | 'chat' | 'doc' | 'card' | 'other';
  url: string | null;
  excerpt: string;
};
