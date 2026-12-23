// Is the antenna safe, and is there static coming? Official warnings first, then
// one sentence about the antenna, then the next 24 hours.
import { useMemo, useRef } from 'react';
import type { LocalWeather } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useSettings, type Settings } from '../data/store.ts';
import { useViewTime } from '../data/clock.ts';
import { dayName, speed, temperature, time, when, type TimeMode } from '../lib/format.ts';
import { DAY, HOUR } from '../lib/sun.ts';
import { Body, Stat, type PanelProps } from '../ui/Panel.tsx';
import { Sign } from '../ui/marks.tsx';
import { rem, useSize } from '../ui/canvas.ts';
import './weather.css';

export const about = 'Forecast for your station from Open-Meteo, given your place to about 10 km. In the USA the National Weather Service adds its official warnings. Coral hours are the ones to act on: thunder, or gusts strong enough to bend a beam or a mast. A thunderstorm anywhere within a few hundred kilometres already crackles on 160, 80 and 40 m.';

type Units = Settings['units'];
type Hour = LocalWeather['hours'][number];
// The same limits as in lib/brief/conditions.ts, so that this panel and the brief agree
const THUNDER = 95, GUST = 70;
/** From here on a gust is worth a mention, km/h. */
const WINDY = 50;

/** WMO weather codes as people say them. */
const SKY: Record<number, string> = {
  0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'light showers', 81: 'showers', 82: 'heavy showers',
  85: 'snow showers', 86: 'heavy snow showers', 95: 'thunderstorm', 96: 'thunder and hail', 99: 'thunder and hail',
};
export const sky = (code: number | null): string | null => (code === null ? null : SKY[code] ?? null);
const isSnow = (code: number | null) => code !== null && ((code >= 71 && code <= 77) || code === 85 || code === 86);
const isIce = (code: number | null) => code !== null && [56, 57, 66, 67].includes(code);
/** The snow that sticks: heavy, and close to melting. */
const isWetSnow = (h: Hour) => (h.code === 75 || h.code === 86) && h.tempC !== null && h.tempC > -2 && h.tempC < 2;
/** The server also expects a storm where the air is very unstable, which the hour's own code doesn't show. */
const isThunder = (h: Hour, w: LocalWeather) => (h.code !== null && h.code >= THUNDER) || h.t === w.stormAt;

/** The hours still to come, a day of them. */
const ahead = (w: LocalWeather, now: number): Hour[] => w.hours.filter((h) => h.t + HOUR > now).slice(0, 24);

export interface Verdict {
  /** bad: do something about the antenna now or before then */
  tone: 'bad' | 'good';
  /** the sentence, short enough for one line together with `act` */
  say: string;
  act: string;
  /** what else helps, the most useful first, where there is room for it */
  more: string[];
}

/** The one sentence about the antenna: lightning first, then wind, then ice. */
export function verdict(w: LocalWeather, now: number, units: Units, mode: TimeMode): Verdict {
  const hours = ahead(w, now), live = w.warnings.filter((x) => x.until === null || x.until > now);
  const at = (t: number) => time(t, mode), official = (re: RegExp) => live.find((x) => re.test(x.event));

  const thunder = hours.filter((h) => isThunder(h, w)), warned = official(/thunder|tornado/i), coded = thunder.filter((h) => (h.code ?? 0) >= THUNDER);
  // Only the hour's own code says how long it lasts
  const ends = coded.length ? [`Over by about ${at(coded[coded.length - 1].t + HOUR)}.`] : [], unplug = 'disconnect the antenna';
  const here = (w.code !== null && w.code >= THUNDER) || (thunder.length > 0 && thunder[0].t <= now) || (warned && !/watch/i.test(warned.event));
  if (here) return { tone: 'bad', say: 'Thunderstorms now', act: unplug, more: ['Ground the feed line and keep off the air.', ...ends] };
  if (thunder.length) return { tone: 'bad', say: `Thunderstorms from ${at(thunder[0].t)}`, act: unplug, more: ['Expect static on the low bands before that.', ...ends] };
  if (warned) return { tone: 'bad', say: 'Thunderstorms possible', act: unplug, more: ['The forecast shows none yet, the official warning does.'] };

  const blowing = w.gustKmh !== null && w.gustKmh > GUST ? w.gustKmh : 0, top = strongest(hours), peak = top?.gustKmh ?? 0, worst = Math.max(blowing, peak);
  const gusts = `usts of ${speed(worst, units)} ${top && peak >= blowing && top.t > now ? `around ${at(top.t)}` : 'now'}`;
  if (worst > GUST) return { tone: 'bad', say: `G${gusts}`, act: 'check the guys', more: [blowing ? 'It is blowing hard already: lower a mast only if safe.' : 'Lower masts and beams before then.'] };

  const figure = units === 'imperial' ? 1.609344 : 1, below = speed((Math.floor(worst / figure / 5) + 1) * 5 * figure, units);
  const ice = hours.find((h) => isIce(h.code)), frozen = official(/\bice\b|freezing rain|blizzard/i);
  if (ice || frozen) return { tone: 'bad', say: ice && ice.t > now ? `Ice on wires from ${at(ice.t)}` : 'Ice on wires', act: 'slacken them', more: ['Ice weighs down wires and beams: lower what you can.'] };
  const storm = official(/wind|hurricane|typhoon|cyclone|tropical storm/i);
  if (storm && !/advisory/i.test(storm.event)) return { tone: 'bad', say: 'Strong wind expected', act: 'check the guys', more: ['Lower masts and beams while it is still calm.'] };
  const wet = hours.find(isWetSnow);
  if (wet) return { tone: 'bad', say: `Wet snow ${wet.t > now ? `from ${at(wet.t)}` : 'now'}`, act: 'it can bring down wires', more: ['It sticks to wires and beams: lower what you can.'] };

  if (!hours.length) return { tone: 'good', say: 'The forecast has run out', act: '', more: ['A new one comes as soon as the source answers.'] };
  if (!hours.some((h) => h.code !== null)) return { tone: 'good', say: 'No forecast of the sky right now', act: '', more: [top ? `Gusts stay below ${below}.` : 'There are no figures for the wind either.'] };
  const span = hours.length >= 20 ? 'the next 24 hours' : `the next ${hours.length} hours`;
  if (!top) return { tone: 'good', say: `No thunderstorm in ${span}`, act: '', more: ['There are no figures for the wind.'] };
  if (worst >= WINDY) return { tone: 'good', say: `Windy, g${gusts}`, act: '', more: ['No trouble for most antennas, but check anything loose.', 'No thunderstorm in sight.'] };
  // An official warning about snow or floods stands above this line: "nothing to worry about" would contradict it
  return live.length ? { tone: 'good', say: 'No thunder and no strong wind in sight', act: '', more: [`Gusts stay below ${below}.`] }
    : { tone: 'good', say: `Nothing to worry about for ${span}`, act: '', more: [`No thunderstorm in sight, gusts stay below ${below}.`] };
}

const strongest = (hours: readonly Hour[]): Hour | null => hours.reduce<Hour | null>((a, h) => (h.gustKmh !== null && h.gustKmh > (a?.gustKmh ?? -1) ? h : a), null);

/** What is over the station at the moment on the screen. */
function present(w: LocalWeather, t: number, live: boolean) {
  const h = w.hours.find((x) => t >= x.t && t < x.t + HOUR) ?? w.hours[0];
  return live ? { tempC: w.tempC, gust: w.gustKmh, wind: w.windKmh, code: w.code } : { tempC: h?.tempC ?? null, gust: h?.gustKmh ?? null, wind: null, code: h?.code ?? null };
}

/** The figures are free to use with a link beside them; in a small panel the weather itself is the link. */
const Credit = ({ children }: { children: string }) => <a className="weather-credit" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" data-tip="Weather data by Open-Meteo.com, CC BY 4.0">{children}</a>;

export function Weather({ big }: PanelProps) {
  const feed = useData((s) => s.weather), w = feed?.data ?? null, { t, now, live } = useViewTime(60_000), { units, timeMode } = useSettings();
  const box = useRef<HTMLDivElement>(null), { h } = useSize(box), room = h / rem();
  const say = useMemo(() => w && verdict(w, now, units, timeMode), [w, now, units, timeMode]);
  if (!w || !say) return <Body feeds={[feed]}>{null}</Body>;

  const warnings = w.warnings.filter((x) => x.until === null || x.until > now), c = present(w, t, live), hours = ahead(w, now);
  // The strip keeps at least a quarter of the panel; the figures come only when there is room for both
  const figures = big || room > (warnings.length ? 13 : 10.4), shown = warnings.slice(0, big ? 6 : room > 14 ? 2 : 1);
  const split = (kmh: number | null) => (kmh === null ? [null, undefined] : speed(kmh, units).split(' ')) as [string | null, string | undefined];
  const wet = hours.reduce<Hour | null>((a, x) => ((x.rainPct ?? -1) > (a?.rainPct ?? -1) ? x : a), null), gusty = strongest(hours);
  const [wind, windUnit] = split(c.wind ?? c.gust), [gust, gustUnit] = split(gusty?.gustKmh ?? null);
  const note = [c.tempC !== null && temperature(c.tempC, units), sky(c.code), c.gust !== null ? `gusts ${speed(c.gust, units)}` : c.wind !== null && `wind ${speed(c.wind, units)}`].filter(Boolean).join(', ');
  return (
    <Body feeds={[feed]} className="weather" note={<Credit>{figures || !note ? 'Open-Meteo' : `${live ? '' : `${time(t, timeMode)}: `}${note}`}</Credit>}>
      <div ref={box} className="weather-in" data-figures={figures || undefined} data-big={big || undefined}>
        {shown.map((x, i) => (
          <p key={x.event} className="weather-warning">
            <b>{x.event}</b>{x.until !== null && <span>until {big ? when(x.until, timeMode, now) : x.until - now < DAY ? time(x.until, timeMode) : dayName(x.until, timeMode, now).split(' ')[0]}</span>}
            {i === shown.length - 1 && warnings.length > shown.length && <span data-tip={warnings.slice(shown.length).map((y) => y.event).join('\n')}>+{warnings.length - shown.length}</span>}
          </p>
        ))}
        <p className="weather-say" data-tone={say.tone} data-tip={figures ? undefined : say.more.join(' ')}><b>{say.say}</b>{say.act && `, ${say.act}`}</p>
        {figures ? <p className="say">{say.more.join(' ')}</p> : (!warnings.length || room > 6.4) && <p className="weather-more">{say.more[0]}</p>}
        {figures && (
          <div className="stats">
            <Stat label={live ? 'Now' : time(t, timeMode)} value={c.tempC !== null ? temperature(c.tempC, units) : null} hint={sky(c.code) ?? undefined} />
            <Stat label={c.wind !== null ? 'Wind' : 'Gusts'} value={wind} unit={windUnit && ` ${windUnit}`} hint={!live ? 'forecast' : c.gust !== null ? `gusts ${speed(c.gust, units)}` : undefined} />
            <Stat label="Worst gust" value={gust} unit={gustUnit && ` ${gustUnit}`} hint={gusty ? `at ${time(gusty.t, timeMode)}` : undefined} tone={gusty && gusty.gustKmh! > GUST ? 'bad' : undefined} />
            <Stat label={wet && isSnow(wet.code) ? 'Snow' : 'Rain'} value={wet?.rainPct ?? null} unit="%" hint={wet?.rainPct ? `at ${time(wet.t, timeMode)}` : undefined} />
          </div>
        )}
        {hours.length > 0 && <Strip w={w} hours={hours} at={live ? null : t} named={figures} />}
      </div>
      {big && <Table w={w} hours={hours} now={now} />}
    </Body>
  );
}

/** One column per hour: gusts standing up, the chance of rain or snow hanging down. Coral is for the hours to act on. */
function Strip({ w, hours, at, named }: { w: LocalWeather; hours: Hour[]; at: number | null; named: boolean }) {
  const { timeMode, units } = useSettings(), worst = strongest(hours), top = Math.max(80, (worst?.gustKmh ?? 0) * (named ? 1.25 : 1.02));
  const hourOf = (t: number) => (timeMode === 'utc' ? new Date(t).getUTCHours() : new Date(t).getHours()), wet = hours.filter((h) => (h.code ?? 0) >= 51 && (h.rainPct ?? 0) > 0);
  const what = wet.length && wet.filter((h) => isSnow(h.code)).length >= wet.length / 2 ? 'Snow' : 'Rain';
  // One sign per storm, beside the figure on the strongest gust and not on top of it
  const bolts = new Set(hours.flatMap((h, i) => (isThunder(h, w) && !(i && isThunder(hours[i - 1], w)) ? [h === worst && hours[i + 1] && isThunder(hours[i + 1], w) ? hours[i + 1] : h] : [])));
  return (
    <div className="weather-strip" role="img" aria-label={`Gusts and chance of ${what.toLowerCase()}, hour by hour, for the next ${hours.length} hours`}>
      <span className="weather-name">Gusts<small>{speed(1, units).split(' ')[1]}</small></span><span className="weather-name">{what}</span>
      <div className="weather-hours">
        {hours.map((h) => {
          const n = hourOf(h.t), thunder = isThunder(h, w);
          return (
            <span key={h.t} data-thunder={thunder || undefined} data-at={(at !== null && at >= h.t && at < h.t + HOUR) || undefined}
              data-tip={[`${time(h.t, timeMode)}${sky(h.code) ? `, ${sky(h.code)}` : ''}`, thunder && (h.code ?? 0) < THUNDER && 'Thunderstorm possible', h.gustKmh !== null && `Gusts ${speed(h.gustKmh, units)}`,
                h.rainPct !== null && `Chance of ${isSnow(h.code) ? 'snow' : 'rain'} ${h.rainPct}%`, h.tempC !== null && temperature(h.tempC, units)].filter(Boolean).join('\n')}>
              <u>
                {bolts.has(h) && <Sign kind="weather" />}
                {named && h === worst && <em>{speed(h.gustKmh!, units).split(' ')[0]}</em>}
                <i data-tone={(h.gustKmh ?? 0) > GUST ? 'bad' : undefined} style={{ height: `${((h.gustKmh ?? 0) / top) * 100}%` }} />
              </u>
              <s><i style={{ height: `${h.rainPct ?? 0}%` }} /></s>
              <b>{n % 3 === 0 ? String(n).padStart(2, '0') : ''}</b>
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Table({ w, hours, now }: { w: LocalWeather; hours: Hour[]; now: number }) {
  const { timeMode, units } = useSettings(), half = Math.ceil(hours.length / 2);
  return (
    <div className="columns">
      {[hours.slice(0, half), hours.slice(half)].map((part, n) => (
        <table key={n} className="table">
          <thead><tr><th>Hour</th><th>Sky</th><th>Gusts</th><th>Rain or snow</th><th>Temperature</th></tr></thead>
          <tbody>
            {part.map((h) => (
              <tr key={h.t}><th>{when(h.t, timeMode, now)}</th><td data-tone={isThunder(h, w) ? 'bad' : undefined}>{sky(h.code) ?? '–'}</td><td data-tone={(h.gustKmh ?? 0) > GUST ? 'bad' : undefined}>{h.gustKmh !== null ? speed(h.gustKmh, units) : '–'}</td>
                <td>{h.rainPct !== null ? `${h.rainPct}%` : '–'}</td><td>{h.tempC !== null ? temperature(h.tempC, units) : '–'}</td></tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}
