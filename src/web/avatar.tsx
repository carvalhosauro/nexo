import type { PersonRef } from '../decisions/types';
import type { View } from './layout';

const TONES = 6;

/** Two letters: the first and the last name. */
function initials(name: string): string {
  const words =
    name
      .split('@')[0]
      ?.split(/[\s._-]+/)
      .filter(Boolean) ?? [];
  const letters = [words[0], words.length > 1 ? words.at(-1) : undefined];
  return letters.map((word) => Array.from(word ?? '')[0]?.toUpperCase() ?? '').join('');
}

/** A picture made of the initials. The name always goes beside it, so it is not read aloud. */
export const Avatar = ({ person }: { person: { id: number; name: string } }) => (
  <span class={`avatar tone-${person.id % TONES}`} aria-hidden="true">
    {initials(person.name)}
  </span>
);

/** How many faces fit before the rest becomes a number. */
const SHOWN = 4;

/** The people of a decision, side by side. Their names are read aloud and shown on hover. */
export function Faces({ view, people }: { view: View; people: PersonRef[] }) {
  if (people.length === 0) return null;
  const names = people.map((p) => p.name).join(', ');
  const rest = people.length - SHOWN;
  return (
    <span class="faces" title={names}>
      <span class="aloud">
        {view.t('face.people')}: {names}
      </span>
      {people.slice(0, SHOWN).map((p) => (
        <Avatar person={p} />
      ))}
      {rest > 0 && (
        <span class="avatar rest" aria-hidden="true">
          +{rest}
        </span>
      )}
    </span>
  );
}
