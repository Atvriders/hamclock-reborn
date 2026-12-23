import { useApp, useSettings, useStation } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { time } from '../lib/format.ts';
import { Brand } from '../ui/marks.tsx';

/** UTC large, because that's what goes in the log; local time underneath. */
export function Clock() {
  const now = useNow(1000);
  const { timeMode } = useSettings();
  const station = useStation(), known = useApp((s) => s.station !== null), show = useApp((s) => s.show);
  const at = useApp((s) => s.at), look = useApp((s) => s.look);
  const main = time(now, timeMode, true).replace('Z', '');
  const other = timeMode === 'utc' ? `${time(now, 'local')} local` : time(now, 'utc');
  const date = new Date(now).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: timeMode === 'utc' ? 'UTC' : undefined });
  return (
    <div className="clock">
      <time dateTime={new Date(now).toISOString()} className="clock-time">
        {main.slice(0, 5)}<small>{main.slice(6)}</small>
      </time>
      <div className="clock-side">
        <span>{timeMode === 'utc' ? 'UTC' : 'Local time'}</span>
        <span>{date}</span>
        <span>{other}</span>
      </div>
      <div className="clock-row">
        <Brand />
        {at === null ? (
          <button type="button" className="station" data-new={!known || undefined} onClick={() => show('setup')} data-tip={known ? 'Change your callsign or place' : undefined}>
            {known ? <><b>{station.call || 'My station'}</b> {station.grid}</> : <b>Set your station</b>}
          </button>
        ) : (
          <button type="button" className="back" onClick={() => look(null)}>Back to now</button>
        )}
        <button type="button" className="gear" onClick={() => show('settings')} aria-label="Settings" data-tip="Settings">
          <svg viewBox="0 0 24 24" aria-hidden><path d="M4 7h9m5 0h2M4 17h2m5 0h9" /><circle cx="15.5" cy="7" r="2.5" /><circle cx="8.5" cy="17" r="2.5" /></svg>
        </button>
      </div>
    </div>
  );
}
