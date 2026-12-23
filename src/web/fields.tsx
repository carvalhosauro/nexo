import type { Key } from '../i18n';
import type { Context } from '../taxonomy';
import { Avatar } from './avatar';
import type { FormValues } from './form-values';
import type { View } from './layout';
import { Select } from './parts';

type TextProps = {
  view: View;
  name: string;
  label: Key;
  value: string;
  hint?: Key;
  required?: boolean;
  long?: boolean;
  max?: number;
};

export function Text({ view, name, label, value, hint, required, long, max }: TextProps) {
  const shared = { name, required, maxlength: max ?? 10_000 };
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the field is inside, in one of two branches
    <label class="field">
      <span>{view.t(label)}</span>
      {long ? (
        <textarea {...shared} rows={3}>
          {value}
        </textarea>
      ) : (
        <input {...shared} value={value} />
      )}
      {hint && <small>{view.t(hint)}</small>}
    </label>
  );
}

export function PeopleBoxes(props: {
  view: View;
  name: string;
  label: Key;
  hint?: Key;
  people: Context['people'];
  chosen: string[];
}) {
  const { view, name, label, hint, people, chosen } = props;
  return (
    <fieldset class="tagging">
      <legend>{view.t(label)}</legend>
      {hint && <small>{view.t(hint)}</small>}
      {people.length > 8 && (
        <input
          type="search"
          data-find
          placeholder={view.t('face.find')}
          aria-label={view.t('face.find')}
          autocomplete="off"
          hidden
        />
      )}
      <div class="tags">
        {people.map((p) => (
          <label class="tag">
            <input
              type="checkbox"
              name={name}
              value={p.id}
              checked={chosen.includes(String(p.id))}
            />
            <Avatar person={p} />
            <span>{p.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Repeated fields. One blank row always waits; the script adds more. */
export function Rows<T>(props: {
  view: View;
  label: Key;
  items: T[];
  blank: T;
  row: (item: T) => unknown;
}) {
  return (
    <fieldset data-rows>
      <legend>{props.view.t(props.label)}</legend>
      {[...props.items, props.blank].map((item) => (
        <div class="repeat">{props.row(item)}</div>
      ))}
      <button type="button" class="second" data-add hidden>
        {props.view.t('form.add')}
      </button>
    </fieldset>
  );
}

export function LinkRows({ view, links }: { view: View; links: FormValues['links'] }) {
  const { t } = view;
  return (
    <Rows
      view={view}
      label="form.links"
      items={links}
      blank={{ kind: 'pr', url: '' }}
      row={(l) => (
        <>
          <Select
            name="link_kind"
            label={t('form.kind')}
            value={l.kind}
            options={(['pr', 'card', 'doc'] as const).map((k) => ({
              value: k,
              label: t(`link.${k}`),
            }))}
          />
          <label class="field grow">
            <span>{t('form.url')}</span>
            <input type="url" name="link_url" value={l.url} maxlength={2000} />
          </label>
        </>
      )}
    />
  );
}

export const featureOptions = (context: Context) =>
  context.features.map((f) => ({ value: f.id, label: `${f.area} › ${f.name}` }));
