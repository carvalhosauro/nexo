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
