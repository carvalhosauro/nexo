import type { Context as Http } from 'hono';
import { z } from 'zod';
import { DomainError } from '../decisions/types';
import type { Key } from '../i18n';
import type { WebVars } from './auth';

export type C = Http<WebVars>;

export const id = z.coerce.number().int().positive().max(2_147_483_647);

/** An address with anything but a number leads nowhere. */
export function pathId(value: string | undefined): number {
  const { data } = id.safeParse(value);
  if (data === undefined) throw new DomainError('not_found', 'Página não encontrada');
  return data;
}

export const form = (c: C) => c.req.formData().catch(() => new FormData());
export const number = (c: C) => pathId(c.req.param('n'));
export const field = (f: FormData, name: string) => String(f.get(name) ?? '');
export const done = (c: C, n: number, key: Key) => c.redirect(`/d/${n}?done=${key}`);
