import { parseAccept } from 'hono/utils/accept';
import { en } from './i18n-en';
import { type Key, pt } from './i18n-pt';

export type Lang = 'pt-BR' | 'en';

export type { Key };

export const isKey = (key: string): key is Key => Object.hasOwn(pt, key);

export const dictionaries: Record<Lang, Record<Key, string>> = { 'pt-BR': pt, en };

export function t(lang: Lang, key: Key, vars: Record<string, string | number> = {}): string {
  return dictionaries[lang][key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));
}

/** Rules speak Portuguese. "#" stands for a number. */
const ERRORS: Record<string, string> = {
  'A substituta precisa de uma escolha': 'The replacement needs a choice',
  'Aprovar, contestar e dar ciência é só para a própria pessoa':
    'Only the person can approve, contest or acknowledge',
  'Área inexistente': 'Unknown area',
  'Código expirado ou já usado': 'Code expired or already used',
  'Corpo JSON inválido': 'Invalid JSON body',
  'D-# não está vigente': 'D-# is not in force',
  'D-# não existe': 'D-# does not exist',
  'Decisão em vigor não se edita: registre uma substituta':
    'A decision in force cannot be edited: record a replacement',
  'É preciso manter um administrador ativo': 'There must be at least one active administrator',
  'Escolha duas features diferentes': 'Choose two different features',
  'Essa ligação criaria um ciclo': 'This link would create a cycle',
  'Esta conta do Chat é de outra pessoa': 'This Chat account belongs to someone else',
  'Esta conta não tem acesso': 'This account has no access',
  'Este link expirou ou já foi usado. Peça outro a quem enviou.':
    'This link expired or was already used. Ask whoever sent it for another.',
  'Este servidor não usa links': 'This server does not use links',
  'Você não pode criar um link para esta pessoa': 'You cannot create a link for this person',
  'Esta decisão não aceita mais um porquê': 'This decision no longer takes a reason',
  'Esta decisão não está aguardando aprovação': 'This decision is not awaiting approval',
  'Este pedido já foi respondido': 'This request was already answered',
  'Feature inexistente': 'Unknown feature',
  'Feature não encontrada': 'Feature not found',
  'Idempotency-Key já usada com outro conteúdo': 'Idempotency-Key already used with other content',
  'Indique ao menos um aprovador': 'Choose at least one approver',
  'Já existe uma feature com esse nome nesta área':
    'This area already has a feature with that name',
  'Já existe uma área com esse nome': 'There is already an area with that name',
  'Já há um pedido de revogação aguardando': 'There is already a request to revoke',
  'Já há um porquê sugerido aguardando aprovação':
    'There is already a suggested reason awaiting approval',
  'O porquê já foi registrado': 'The reason was already recorded',
  'O texto mudou. Abra a versão atual.': 'The text changed. Open the current version.',
  'Outra pessoa mudou esta decisão. Veja a versão atual.':
    'Someone else changed this decision. See the current version.',
  'Página não encontrada': 'Page not found',
  'Pedido não encontrado': 'Request not found',
  'Pessoa inexistente': 'Unknown person',
  'Pessoa inexistente ou inativa': 'Unknown or inactive person',
  'Seu perfil é só de leitura. Peça a um administrador para mudar.':
    'Your profile is read-only. Ask an administrator to change it.',
  'Só administradores': 'Administrators only',
  'Só administradores ocultam texto': 'Only administrators can hide text',
  'Só administradores dão este perfil': 'Only administrators can give this profile',
  'Só dá para apagar uma área sem features': 'Only an area without features can be deleted',
  'Só gestores e administradores': 'Managers and administrators only',
  'Só quem aprovou a decisão antiga libera a troca':
    'Only who approved the old decision can release the replacement',
  'Só quem registrou, aprovadores e administradores editam':
    'Only who recorded it, approvers and administrators can edit',
  'Só quem registrou troca aprovadores, e só antes da primeira resposta. Depois, um administrador.':
    'Only who recorded it can change approvers, before the first answer. After that, an administrator.',
  'Uma decisão não se liga a ela mesma': 'A decision cannot link to itself',
  'Versão não encontrada': 'Version not found',
  'Você não está entre os participantes': 'You are not among the participants',
  'Você não está na lista de aprovadores desta decisão':
    'You are not on the list of approvers of this decision',
};

export function translateError(lang: Lang, message: string): string {
  const path = /^([\w.]+): /.exec(message)?.[1];
  if (path) {
    const key = `form.${path.split('.')[0]?.replace(/Id$/, '')}`;
    return t(lang, 'error.field', { field: isKey(key) ? t(lang, key) : path });
  }
  if (lang !== 'en') return message;
  const numbers = message.match(/\d+/g) ?? [];
  const found = ERRORS[message.replace(/\d+/g, '#')];
  return found ? found.replace(/#/g, () => numbers.shift() ?? '') : message;
}

export function pickLang(saved: Lang | null, accept: string | undefined): Lang {
  if (saved) return saved;
  for (const { type, q } of parseAccept(accept ?? '')) {
    if (q <= 0) continue;
    const primary = type.toLowerCase().split('-')[0];
    if (primary === 'en') return 'en';
    if (primary === 'pt') return 'pt-BR';
  }
  return 'pt-BR';
}
