import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { FeedStatus, ModeGroup, PanelId } from '../data/types.ts';
import { lookupCallsign } from '../data/api.ts';
import { DEFAULTS, NOWHERE, useApp, useSettings, type Settings } from '../data/store.ts';
import { BANDS } from '../lib/bands.ts';
import { gridToLatLon, latLonToGrid } from '../lib/geo.ts';
import { ago } from '../lib/format.ts';
import { PANELS } from '../panels/index.ts';
import { LogSettings } from './LogSettings.tsx';
import { ThemePicker } from './ThemePicker.tsx';
import { BannerSettings } from './BannerSettings.tsx';
import { Failsafe } from './Failsafe.tsx';
import './settings.css';

export function Dialogs() {
  const dialog = useApp((s) => s.dialog);
  return dialog === 'setup' ? <Setup /> : dialog ? <SettingsDialog first={dialog === 'log' ? '#qrz-key' : undefined} /> : null;
}

function Sheet({ title, children, className = '', first }: { title: string; children: ReactNode; className?: string; /** what the keyboard starts on, instead of the close button */ first?: string }) {
  const ref = useRef<HTMLDialogElement>(null), show = useApp((s) => s.show);
  useEffect(() => { const d = ref.current; if (d && !d.open) { d.showModal(); if (first) d.querySelector<HTMLElement>(first)?.focus(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <dialog ref={ref} className={`sheet ${className}`} aria-label={title} onClose={() => show(null)} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <div className="sheet-in">
        <header><h2>{title}</h2><button type="button" className="close" onClick={() => ref.current?.close()}>Close</button></header>
        {children}
      </div>
    </dialog>
  );
}

// ── Where the station is ────────────────────────────────────────────────────

function Setup() {
  const app = useApp.getState(), old = app.station;
  const [call, setCall] = useState(old?.call ?? ''), [grid, setGrid] = useState(old?.grid ?? '');
  const [place, setPlace] = useState<{ lat: number; lon: number; grid: string } | null>(old), [say, setSay] = useState<string | null>(null), [busy, setBusy] = useState(false);

  const find = async (): Promise<{ lat: number; lon: number } | null> => {
    const c = call.trim().toUpperCase();
    if (!/^[A-Z0-9/]{3,12}$/.test(c)) { setSay('That doesn’t look like a callsign.'); return null; }
    setBusy(true); setSay('Looking it up…');
    const r = await lookupCallsign(c);
    setBusy(false);
    if (!r || r.lat === null || r.lng === null) { setSay('Not found. Type your grid square instead, like EM29 or JO22fg.'); return null; }
    const exact = r.source !== 'prefix', g = r.grid && gridToLatLon(r.grid) ? r.grid : latLonToGrid(r.lat, r.lng, exact ? 6 : 4), at = { lat: r.lat, lon: r.lng };
    setGrid(g); setPlace({ ...at, grid: g });
    setSay(exact ? `Found: ${[r.name, r.country, g].filter(Boolean).join(', ')}` : `Only the country is known: ${r.country ?? c}. Type your grid square for true headings.`);
    return at;
  };
  const here = () => {
    setSay('Asking this device…');
    navigator.geolocation?.getCurrentPosition(
      (p) => { const at = { lat: p.coords.latitude, lon: p.coords.longitude }, g = latLonToGrid(at.lat, at.lon, 6); setGrid(g); setPlace({ ...at, grid: g }); setSay(`Found: ${g}`); },
      () => setSay('This device wouldn’t say. Type your grid square instead.'), { timeout: 10_000 });
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const typed = gridToLatLon(grid);
    // The grid as typed wins; a place found by callsign or device is finer than its own grid
    let at: { lat: number; lon: number } | null = place && place.grid.toUpperCase() === grid.trim().toUpperCase() ? place : typed;
    if (!at && !grid.trim() && call.trim()) at = await find();
    if (!at) { if (grid.trim()) setSay('A grid square looks like EM29 or JO22fg.'); return; }
    app.setStation({ call: call.trim().toUpperCase(), grid: gridToLatLon(grid) ? grid.trim() : latLonToGrid(at.lat, at.lon, 6), lat: at.lat, lon: at.lon });
    app.show(null);
  };
  return (
    <Sheet title="Where is your station?" className="setup" first="input">
      <p>Headings, openings and satellite passes are worked out for this spot. It stays in this browser.</p>
      <form onSubmit={save}>
        <label>Callsign
          <span className="pair">
            <input value={call} maxLength={12} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="W1AW" onChange={(e) => { setCall(e.target.value.toUpperCase()); setSay(null); }} />
            <button type="button" className="quiet" disabled={busy || call.trim().length < 3} onClick={() => void find()}>Look up</button>
          </span>
        </label>
        <label>Grid square
          <span className="pair">
            <input value={grid} maxLength={6} autoComplete="off" spellCheck={false} placeholder={NOWHERE.grid} onChange={(e) => { setGrid(e.target.value); setSay(null); }} />
            {'geolocation' in navigator && window.isSecureContext && <button type="button" className="quiet" onClick={here}>Use this device&rsquo;s location</button>}
          </span>
        </label>
        <p className="say" role="status">{say}</p>
        <div className="actions">
          <button type="submit" className="main" disabled={busy || (!call.trim() && !grid.trim())}>Save</button>
          {!old && <button type="button" className="link" onClick={() => app.skip()}>Not now, guess from my time zone</button>}
        </div>
      </form>
    </Sheet>
  );
}

// ── Settings ────────────────────────────────────────────────────────────────

function Pick<K extends keyof Settings>({ name, k, options }: { name: string; k: K; options: [Settings[K], string][] }) {
  const v = useSettings()[k], set = useApp((s) => s.set);
  return (
    <fieldset><legend>{name}</legend>
      <div className="chips">{options.map(([o, label]) => <button key={String(o)} type="button" aria-pressed={v === o} onClick={() => set({ [k]: o } as Partial<Settings>)}>{label}</button>)}</div>
    </fieldset>
  );
}
function PickMany<T extends string>({ name, hint, value, options, onChange }: { name: string; hint: string; value: T[]; options: [T, string][]; onChange: (v: T[]) => void }) {
  // Nothing chosen means everything, so all chips light up
  const on = (o: T) => !value.length || value.includes(o), all = options.map(([o]) => o);
  const flip = (o: T) => { const now = all.filter((x) => (x === o ? !on(x) : on(x))); onChange(now.length === all.length ? [] : now.length ? now : value); };
  return (
    <fieldset><legend>{name}</legend>
      <div className="chips wrap">{options.map(([o, label]) => <button key={o} type="button" aria-pressed={on(o)} onClick={() => flip(o)}>{label}</button>)}</div>
      <p className="hint">{hint}</p>
    </fieldset>
  );
}

function SettingsDialog({ first }: { first?: string }) {
  const s = useSettings(), set = useApp((a) => a.set), show = useApp((a) => a.show), station = useApp((a) => a.station);
  const [watch, setWatch] = useState(s.watch.join(', '));
  const move = (p: PanelId, by: number) => { const o = [...s.order], i = o.indexOf(p), j = i + by; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; set({ order: o }); };
  return (
    <Sheet title="Settings" className="settings" first={first}>
      <div className="settings-cols">
        <section>
          <fieldset><legend>Station</legend>
            <p className="pair"><span><b>{station?.call || 'No callsign'}</b> {station?.grid ?? `guessing ${NOWHERE.grid} from your time zone`}</span><button type="button" className="quiet" onClick={() => show('setup')}>Change</button></p>
          </fieldset>
          <LogSettings />
          <PickMany name="Bands you can use" hint="The brief and the map leave out the rest." value={s.bands} onChange={(bands) => set({ bands })} options={BANDS.map((b) => [b.id, String(b.metres)])} />
          <PickMany<ModeGroup> name="Modes you use" hint="The brief only suggests what you can work." value={s.modes} onChange={(modes) => set({ modes })} options={[['voice', 'Voice'], ['cw', 'CW'], ['digital', 'Digital']]} />
          <fieldset><legend>Watch for</legend>
            <textarea rows={2} value={watch} spellCheck={false} placeholder="3Y0K, VP8, Bouvet" onChange={(e) => setWatch(e.target.value)} onBlur={() => set({ watch: watch.split(/[\s,;]+(?=\S)/) })} aria-label="Callsigns, prefixes or places to watch for" />
            <p className="hint">Callsigns, prefixes or places. A match goes to the top of the brief and the DX list.</p>
          </fieldset>
          <Pick name="Units" k="units" options={[['metric', 'Kilometres'], ['imperial', 'Miles']]} />
          <Pick name="Times" k="timeMode" options={[['utc', 'UTC'], ['local', 'Local']]} />
          <fieldset><legend>Text size</legend>
            <span className="pair"><input type="range" min={0.75} max={1.5} step={0.05} value={s.text} aria-label="Text size" onChange={(e) => set({ text: Number(e.target.value) })} /><output>{Math.round(s.text * 100)}%</output></span>
          </fieldset>
        </section>
        <section>
          <ThemePicker />
          <Failsafe name="The banner"><BannerSettings /></Failsafe>
        </section>
        <section>
          <fieldset><legend>Panels</legend>
            <p className="hint">The first ones always get a place of their own. When the screen is small, the last ones take turns.</p>
            <ol className="order">
              {s.order.map((p, i) => {
                const name = PANELS[p as keyof typeof PANELS].title, on = !s.hidden.includes(p);
                return (
                  <li key={p} data-off={!on || undefined}>
                    <label><input type="checkbox" checked={on} onChange={() => set({ hidden: on ? [...s.hidden, p] : s.hidden.filter((h) => h !== p) })} /> {name}</label>
                    <button type="button" disabled={i === 0} onClick={() => move(p, -1)} aria-label={`Move ${name} up`}>↑</button>
                    <button type="button" disabled={i === s.order.length - 1} onClick={() => move(p, 1)} aria-label={`Move ${name} down`}>↓</button>
                  </li>
                );
              })}
              <li data-off={s.hidden.includes('log') || undefined}>
                <label><input type="checkbox" checked={!s.hidden.includes('log')} onChange={() => set({ hidden: s.hidden.includes('log') ? s.hidden.filter((h) => h !== 'log') : [...s.hidden, 'log'] })} /> {PANELS.log.title}</label>
                <span className="hint">a tab, no place of its own</span>
              </li>
            </ol>
            <button type="button" className="link" onClick={() => set({ order: DEFAULTS.order, hidden: [] })}>Put the panels back as they were</button>
          </fieldset>
        </section>
        <Sources />
      </div>
    </Sheet>
  );
}

const HOMES: Record<string, string> = {
  'KC2G': 'https://prop.kc2g.com/', 'NOAA SWPC': 'https://www.swpc.noaa.gov/', 'N0NBH, HamQSL': 'https://www.hamqsl.com/solar.html', 'WSPR.live': 'https://wspr.live/',
  'Spothole': 'https://spothole.app/', 'HamQTH': 'https://www.hamqth.com/', 'POTA': 'https://pota.app/', 'SOTA': 'https://www.sota.org.uk/', 'WWFF': 'https://wwff.co/',
  'NG3K ADXO': 'https://www.ng3k.com/Misc/adxo.html', 'WA7BNM Contest Calendar': 'https://www.contestcalendar.com/', 'NetLogger': 'https://www.netlogger.org/', 'AMSAT': 'https://www.amsat.org/',
  'Hamsat and ARISS, via Spothole': 'https://hams.at/', 'Club Log': 'https://clublog.org/', 'country-files.com': 'https://www.country-files.com/',
};
const Home = ({ to, children }: { to?: string; children: string }) => (to ? <a href={to} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>);

/** Where everything comes from, and whether it's answering. */
function Sources() {
  const [list, setList] = useState<FeedStatus[] | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => { fetch('/api/v2/status').then((r) => (r.ok ? r.json() : Promise.reject())).then(setList, () => setFailed(true)); }, []);
  const by = new Map<string, FeedStatus[]>();
  for (const f of list ?? []) by.set(f.source, [...(by.get(f.source) ?? []), f]);
  const now = Date.now();
  return (
    <section>
      <fieldset><legend>Where the data comes from</legend>
        {!list && <p className="hint">{failed ? 'The server isn’t answering right now.' : 'Checking…'}</p>}
        <ul className="sources">
          {[...by].map(([source, feeds]) => {
            const bad = feeds.filter((f) => !f.fresh), at = Math.max(...feeds.map((f) => f.at ?? 0));
            return <li key={source} data-bad={bad.length ? 1 : undefined}><b><Home to={HOMES[source.replace(' (standing by)', '')]}>{source}</Home></b><span>{bad.length ? bad.find((f) => f.error)?.error ?? (at ? `${ago(now - at)} old` : 'not loaded yet') : `${ago(now - at)}${now - at < 45_000 ? '' : ' ago'}`}</span></li>;
          })}
        </ul>
        <p className="hint">
          Asked for when needed: weather from <Home to="https://open-meteo.com/">Open-Meteo</Home> and the <Home to="https://www.weather.gov/">National Weather Service</Home>, pictures of the sun
          from <Home to="https://sdo.gsfc.nasa.gov/">NASA’s SDO</Home>, callsigns from <Home to="https://callook.info/">callook.info</Home> and <Home to="https://hamdb.org/">HamDB</Home>,
          and your own log, if you connect it, from <Home to="https://logbook.qrz.com/">QRZ</Home>.
          Coastlines and city lights are from <Home to="https://www.naturalearthdata.com/">Natural Earth</Home>.
        </p>
        <p className="hint">Apart from your log all of it is public and free, most of it run by volunteers.</p>
        <p className="hint">Something wrong, or is one of these yours and HamHQ asks too often? Write to us on <Home to="https://github.com/Atvriders/hamhq/issues">GitHub</Home>, where the source code is too.</p>
      </fieldset>
    </section>
  );
}
