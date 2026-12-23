// The sun as it looks now, and what in the picture matters for radio.
import { useEffect, useRef, useState } from 'react';
import { useData } from '../data/api.ts';
import { useSettings } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { dayName } from '../lib/format.ts';
import { DAY } from '../lib/sun.ts';
import { Body, type PanelProps } from '../ui/Panel.tsx';
import { rem, useSize } from '../ui/canvas.ts';
import './sun.css';

export const about = 'Pictures from NASA\'s Solar Dynamics Observatory, renewed every 15 minutes; the time each one was taken usually stands in its lower left corner. The sun turns from left to right and needs about 27 days for a full turn, so what appears at the left edge faces us a week later and leaves at the right after another. The sunspot number is NOAA\'s for the latest full day.';

interface Picture {
  /** as the server calls it */
  kind: string;
  name: string;
  /** the disc's share of the picture's width */
  disc: number;
  what: string;
  /** for the large view */
  more: string;
}
const PICTURES: Picture[] = [
  { kind: '0193', name: 'Holes', disc: 0.8, what: 'Dark holes send fast wind that can raise Kp 2 to 4 days after they face us.', more: 'Gas of a million degrees in extreme ultraviolet (19.3 nm). Bright patches are active regions, where flux and flares come from. Dark ones are coronal holes: one in the middle of the disc points at us.' },
  { kind: 'HMIIC', name: 'Spots', disc: 0.94, what: 'Plain light. More and bigger spots mean more flux and better high bands.', more: 'What you would see through a safe filter. Spots coming round the left edge push the solar flux up for the next two weeks.' },
  { kind: '0171', name: 'Loops', disc: 0.8, what: 'Hot gas along magnetic loops. The brighter a region, the likelier a flare.', more: 'The quiet corona in extreme ultraviolet (17.1 nm). Loops show how active regions are tied together, and reach over the edge a day or two before the region itself.' },
  { kind: '0304', name: 'Arcs', disc: 0.8, what: 'Cooler gas. Arcs at the edge can lift off, and a storm may follow.', more: 'Gas of some 50,000 degrees (30.4 nm). Arcs at the edge and dark threads on the disc are the same thing, prominences. One that lifts off while facing us reaches us in 1 to 3 days.' },
  { kind: 'HMIB', name: 'Poles', disc: 0.94, what: 'White and black are opposite magnetic poles. Tangled together they flare.', more: 'The magnetic field at the surface. A tidy pair of white and black is harmless; both colours mixed in one region is where the big flares come from.' },
];

const QUARTER = 15 * 60_000;

/** One picture, round or whole. When it can't be had, it says so in its place and tries again every minute. */
function Disc({ p, whole, small }: { p: Picture; whole?: boolean; small?: boolean }) {
  const turn = useNow(QUARTER) / QUARTER, [state, setState] = useState<'waiting' | 'ready' | 'none'>('waiting'), [tries, setTries] = useState(0);
  useEffect(() => {
    if (state !== 'none') return;
    const id = setTimeout(() => setTries((n) => n + 1), 60_000);
    return () => clearTimeout(id);
  }, [state, tries]);
  // A new address every quarter of an hour fetches the newer picture; the old one stays until it is there
  return (
    <div className="sun-disc" data-whole={whole || undefined} data-ready={state === 'ready' || undefined} role="img" aria-label={state === 'none' ? 'No picture' : `The sun now: ${p.what}`}>
      <img src={`/api/v2/sun/${p.kind}?t=${turn}.${tries}`} alt="" draggable={false} style={whole ? undefined : { transform: `scale(${(p.disc > 0.9 ? 1 : 0.88) / p.disc})` }}
        onLoad={() => setState('ready')} onError={() => setState('none')} />
      {state === 'none' && <p>{small ? 'No picture' : 'NASA\'s picture can\'t be had right now. Trying again every minute.'}</p>}
    </div>
  );
}

export function Sun({ big }: PanelProps) {
  const feed = useData((s) => s.now?.space), weekly = useData((s) => s.now?.outlook.data ?? null), now = useNow(60_000);
  const { timeMode } = useSettings(), [kind, setKind] = useState(PICTURES[0].kind), box = useRef<HTMLDivElement>(null), { w, h } = useSize(box);
  const p = PICTURES.find((x) => x.kind === kind)!, ssn = feed?.data?.ssn ?? null, sfi = feed?.data?.sfi ?? null, em = rem();
  const tall = !big && h > w * 0.62 && h > 12 * em;

  // What the flux will do as this side turns away and the other one comes round
  const ahead = (weekly ?? []).filter((d) => d.day > now && d.day < now + 14 * DAY), peak = ahead.length ? ahead.reduce((a, d) => (d.sfi > a.sfi ? d : a)) : null;
  const start = sfi?.value ?? weekly?.[0]?.sfi ?? null;
  const coming = peak && start !== null
    ? peak.sfi >= start * 1.12 ? `Flux should rise to about ${peak.sfi} by ${dayName(peak.day + DAY / 2, timeMode, now)}: a livelier side is coming round.`
      : Math.min(...ahead.map((d) => d.sfi)) <= start * 0.88 ? `Flux should fall to about ${Math.min(...ahead.map((d) => d.sfi))} within two weeks as this side turns away.`
        : 'Flux should stay about where it is for the next two weeks.' : null;

  return (
    <Body feeds={[]} className="sun">
      <div ref={box} className="sun-in" data-tall={tall || undefined} data-big={big || undefined}>
        <Disc key={p.kind} p={p} whole={big} />
        <div className="sun-side">
          <div className="sun-number" data-tip={ssn ? `NOAA's sunspot number for ${dayName(ssn.at, timeMode, now)}: ten for every group of spots, plus one for every spot.` : undefined}>
            <b>{ssn ? Math.round(ssn.value) : '–'}</b><span>sunspot number{ssn && <small>{dayName(ssn.at, timeMode, now)}</small>}</span>
          </div>
          <p className="sun-what">{big ? p.more : p.what}</p>
          {(tall || big) && coming && <p className="sun-what">{coming}</p>}
          {!big && (
            <div className="chips" role="group" aria-label="Picture">
              {PICTURES.map((x) => <button key={x.kind} type="button" aria-pressed={x.kind === kind} onClick={() => setKind(x.kind)} data-tip={x.what}>{x.name}</button>)}
            </div>
          )}
          {big && (
            <div className="sun-all">
              {PICTURES.map((x) => (
                <button key={x.kind} type="button" aria-pressed={x.kind === kind} onClick={() => setKind(x.kind)}>
                  <Disc p={x} small /><span><b>{x.name}</b>{x.what}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Body>
  );
}
