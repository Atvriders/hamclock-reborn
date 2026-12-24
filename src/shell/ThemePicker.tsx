import { useApp, useSettings, type Settings } from '../data/store.ts';
import { THEMES, theme, type Theme } from '../lib/themes.ts';

/** A small screen in the colours of the theme: sky, map, a panel with the four steps of openness. */
function Sample({ of: t, half }: { of: Theme; half?: boolean }) {
  return (
    <span className="sample" data-theme={t.id} data-tone={t.light ? 'light' : 'dark'} data-half={half || undefined} aria-hidden>
      <i className="sample-map"><b /><b /><u /></i>
      <i className="sample-panel"><b>Aa</b><u data-level="2" /><u data-level="3" /><u data-level="4" /></i>
    </span>
  );
}

export function ThemePicker() {
  const now = useSettings().theme, set = useApp((s) => s.set);
  const card = (id: Settings['theme'], name: string, hint: string | undefined, picture: React.ReactNode) => (
    <button key={id} type="button" className="theme" aria-pressed={now === id} data-tip={hint} onClick={() => set({ theme: id })}>{picture}<span>{name}</span></button>
  );
  return (
    <fieldset><legend>Colours</legend>
      <div className="themes">
        {THEMES.map((t) => card(t.id, t.name, t.hint, <Sample of={t} />))}
        {card('sun', 'Follow the sun', 'Light by day, dark by night', <span className="sample-two"><Sample of={theme('day')} /><Sample of={theme('night')} half /></span>)}
      </div>
    </fieldset>
  );
}
