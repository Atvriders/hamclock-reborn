import { useMemo, useRef, useState } from 'react';
import type { Contact } from '../data/types.ts';
import { aimAt, describeContact, useLog, useShownLog } from '../data/log.ts';
import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { ago, date, dayName, distance, mhz, time } from '../lib/format.ts';
import { distanceKm } from '../lib/geo.ts';
import { bandName, bandsIn, byBand, find, LOG_DAYS, tally, type LogDays } from '../lib/log.ts';
import { shortPlace } from '../lib/places.ts';
import { LogSigns } from '../map/MapBar.tsx';
import { WorldMap } from '../map/WorldMap.tsx';
import { useSize } from '../ui/canvas.ts';
import { ModeMark } from '../ui/marks.tsx';
import { Body, Rows, Stat, type PanelProps } from '../ui/Panel.tsx';
import './log.css';

export const about = 'Your own contacts, read from your logbook at QRZ every two minutes while this is on the screen. HamHQ only reads it. A line goes to the place in the log, or to the middle of the state or country when the log doesn’t say more; those distances have a ~. Click a contact to see it on the map.';

export const PERIOD: Record<LogDays, [short: string, long: string]> = { 30: ['30 days', 'in the last 30 days'], 90: ['90 days', 'in the last 90 days'], 365: ['1 year', 'in the last year'], 3650: ['10 years', 'in the last 10 years'] };
/** Rows in the large view: more would make the page slow, and nobody scrolls that far */
const MOST = 500;
const many = (n: number) => n.toLocaleString('en-US');

export function Log({ big }: PanelProps) {
  const key = useApp((s) => s.qrzKey), { refused, error } = useLog();
  if (!key) return <Ask button="Connect your QRZ logbook">Your own contacts, in this list and on the map.</Ask>;
  if (refused) return <Ask button="Open the settings">{error}</Ask>;
  return big ? <Whole /> : <Latest />;
}

function Ask({ button, children }: { button: string; children: React.ReactNode }) {
  const show = useApp((s) => s.show), open = useApp((s) => s.open);
  return <div className="waiting log-ask"><p>{children}</p><button type="button" className="main" onClick={() => { open(null); show('log'); }}>{button}</button></div>;
}

/** What there is to say when there is nothing to show, or null while the first answer is on its way. */
function useNothing(list: Contact[], typed = ''): string | false | null {
  const { at, loading, error } = useLog(), { logDays } = useSettings(), band = useApp((s) => s.logBand);
  if (list.length) return false;
  if (typed) return `Nothing in the log for “${typed}”.`;
  if (error) return `${error} Trying again.`;
  if (loading || at === null) return null;
  return `No contacts at QRZ${band ? ` on ${bandName(band)}` : ''} ${PERIOD[logDays][1]}.`;
}
const Waiting = () => <div className="waiting" role="status"><i /><i /><i /></div>;

/** The newest contacts, as many as fit. */
function Latest() {
  const list = useShownLog(), { at, loading, error } = useLog(), now = useNow(30_000), n = useMemo(() => tally(list), [list]), nothing = useNothing(list);
  if (nothing === null) return <Waiting />;
  return (
    <Body feeds={[]} className="log-body" empty={nothing} note={
      at === null && error ? null : error && at !== null && now - at > 300_000 ? <em className="old">{ago(now - at)} old</em> : loading ? <><b>{many(n.contacts)}</b> so far</>
        : <><b>{many(n.contacts)}</b> {n.contacts === 1 ? 'contact' : 'contacts'}{n.countries > 0 && `, ${n.countries} ${n.countries === 1 ? 'country' : 'countries'}`}</>}>
      <Heads /><Rows items={list} height={1.62} id={(c) => c.id} className="log" render={(c) => <Row c={c} now={now} />} />
    </Body>
  );
}

/** The whole of it: figures, a map of its own, and a table to search in. */
function Whole() {
  const all = useShownLog(), { book, since, loading, contacts } = useLog(), { logDays, timeMode } = useSettings(), set = useApp((s) => s.set), now = useNow(30_000);
  const [typed, setTyped] = useState(''), list = useMemo(() => find(all, typed), [all, typed]), n = useMemo(() => tally(list), [list]), nothing = useNothing(list, typed);
  const map = useMemo(() => ({ contacts: list, fresh: [], bands: bandsIn(contacts) }), [list, contacts]);
  return (
    <div className="body log-large">
      <div className="log-top">
        <div className="log-stats">
          <Stat label="Contacts" value={many(n.contacts)} hint={loading ? 'still reading' : book?.contacts ? `of ${many(book.contacts)} in all` : undefined} />
          <Stat label="Stations" value={many(n.stations)} />
          <Stat label="Countries" value={n.countries} hint={book?.countries ? `of ${book.countries} in all` : undefined} />
          <Stat label="Bands" value={n.bands} />
          <Stat label="Confirmed" value={many(n.confirmed)} hint={n.contacts ? `${Math.round((100 * n.confirmed) / n.contacts)}%` : undefined} />
        </div>
        <div className="log-tools">
          <input type="search" value={typed} placeholder="Callsign, name, country, band or mode" aria-label="Search the log" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
          <div className="chips" role="group" aria-label="How far back">{LOG_DAYS.map((d) => <button key={d} type="button" aria-pressed={logDays === d} onClick={() => set({ logDays: d })}>{PERIOD[d][0]}</button>)}</div>
        </div>
      </div>
      <div className="log-mid"><Boxed map={map} /><ByBand list={typed ? list : contacts} /></div>
      {nothing === null ? <Waiting /> : nothing ? <div className="waiting"><p>{nothing}</p></div> : <><Heads /><Rows big items={list.slice(0, MOST)} height={1.62} id={(c) => c.id} className="log" render={(c) => <Row c={c} now={now} />} /></>}
      {(list.length > MOST || since) && <p className="log-more">
        {list.length > MOST && `These are the newest ${MOST} of ${many(list.length)}; search to find the others. `}
        {since && `It is a large log, so it was read back to ${date(Date.parse(since), timeMode, now)}.`}
      </p>}
    </div>
  );
}

function Boxed({ map }: { map: Parameters<typeof WorldMap>[0]['log'] }) {
  const box = useRef<HTMLDivElement>(null), { w, h } = useSize(box);
  return <div ref={box} className="log-map">{w > 0 && <WorldMap width={w} height={h} free={{ x: 0, y: 0, w, h }} log={map} />}</div>;
}

const MODE: Record<string, string> = { voice: 'voice', cw: 'CW', digital: 'digital', other: 'no mode given' };
/** Where the contacts were made; a click leaves one band on the map and in the table. */
function ByBand({ list }: { list: Contact[] }) {
  const rows = useMemo(() => byBand(list), [list]), most = Math.max(1, ...rows.map((r) => r.all)), groups = useMemo(() => new Set(list.map((c) => c.group)), [list]), band = useApp((s) => s.logBand), pick = useApp((s) => s.pickLogBand);
  return (
    <section className="log-bars" aria-label="Contacts by band">
      <h3>By band <LogSigns groups={groups} /></h3>
      {rows.map((r) => (
        <button key={r.band} type="button" className="log-bar" aria-pressed={band === r.band} data-off={(band !== null && band !== r.band) || undefined} onClick={() => pick(band === r.band ? null : r.band)}
          data-tip={`${bandName(r.band)}: ${many(r.all)} ${r.all === 1 ? 'contact' : 'contacts'}\n${r.groups.map(([g, n]) => `${many(n)} ${MODE[g ?? 'other']}`).join(', ')}`}>
          <span>{bandName(r.band)}</span><i>{r.groups.map(([g, n]) => <u key={g ?? 'other'} data-group={g ?? 'other'} style={{ width: `${(100 * n) / most}%` }} />)}</i><b>{many(r.all)}</b>
        </button>
      ))}
    </section>
  );
}

const Heads = () => (
  <div className="heads log-row log-heads" aria-hidden>
    <i className="mode-mark" /><span className="log-when"><span className="log-day">Day</span><span className="log-time">Time</span></span><span className="log-call">Station</span><span className="log-place">Country</span><span className="log-name">Name</span><span className="log-qth">Place</span>
    <span className="log-band">Band</span><span className="log-mode">Mode</span><span className="log-mhz">MHz</span><span className="log-rst">Sent</span><span className="log-rst">Rcvd</span><span className="log-km">Distance</span><i className="log-ok" />
  </div>
);

function Row({ c, now }: { c: Contact; now: number }) {
  const { units, timeMode } = useSettings(), here = useStation(), aim = useApp((s) => s.aim), chosen = useApp((s) => s.target?.contact === c.id), fresh = useLog((s) => s.fresh.includes(c.id));
  const today = dayName(c.t, timeMode, now) === 'today';
  return (
    <button type="button" className="log-row" data-chosen={chosen || undefined} data-fresh={fresh || undefined} onClick={() => aim(chosen ? null : aimAt(c))} data-tip={describeContact(c, here, { units, timeMode }, now)}>
      <ModeMark group={c.group} />
      <span className="log-when" data-today={today || undefined}><span className="log-day">{today ? 'today' : date(c.t, timeMode, now)}</span><span className="log-time">{time(c.t, timeMode)}</span></span>
      <b className="log-call">{c.call}</b>
      <span className="log-place">{shortPlace(c.entity)}</span>
      <span className="log-name">{c.name}</span>
      <span className="log-qth">{c.qth}</span>
      <span className="log-band">{bandName(c.band)}</span>
      <span className="log-mode">{c.mode}</span>
      <span className="log-mhz">{c.khz ? mhz(c.khz) : ''}</span>
      <span className="log-rst">{c.sent}</span><span className="log-rst">{c.rcvd}</span>
      <span className="log-km">{c.lat !== null && c.lon !== null && `${c.exact ? '' : '~'}${distance(distanceKm(here, { lat: c.lat, lon: c.lon }), units)}`}</span>
      <i className="log-ok">{c.confirmed && <svg viewBox="0 0 12 12" role="img" aria-label="Confirmed"><path d="m2 6.500 2.800 2.800L10 3.500" /></svg>}</i>
    </button>
  );
}
