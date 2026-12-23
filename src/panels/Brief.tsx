import type { BriefItem } from '../data/types.ts';
import { useData } from '../data/api.ts';
import { useApp, useSettings } from '../data/store.ts';
import { useNow } from '../data/clock.ts';
import { useBrief } from '../data/derive.ts';
import { ahead, time, until } from '../lib/format.ts';
import { region as regionInfo } from '../lib/geo.ts';
import { HOUR } from '../lib/sun.ts';
import { Body, Rows, type PanelProps } from '../ui/Panel.tsx';
import { Dial, Sign } from '../ui/marks.tsx';

const PROOF: Record<BriefItem['proof'], string> = {
  heard: 'Stations are being heard on this path right now', spotted: 'Someone reported it on the air',
  forecast: 'From the ionosphere forecast, nobody has confirmed it yet', scheduled: 'From a published schedule', measured: 'Measured by instruments',
};

/** The short list: what is worth doing now, and what to be ready for. */
export function Brief({ big }: PanelProps) {
  const items = useBrief(), now = useNow(60_000), { timeMode } = useSettings();
  const answered = useData((s) => s.lastAnswer !== null || s.silentSince !== null);
  const act = (b: BriefItem) => {
    const app = useApp.getState();
    if (b.band) app.pickBand(b.band);
    if (b.to) app.aim({ ...b.to, name: b.kind === 'dx' || b.kind === 'dxpedition' ? b.title.split(' ')[0] : b.region ? regionInfo(b.region).name : b.title, region: b.region ?? null });
    if (!b.band && !b.to && b.panel) app.open(b.panel);
  };
  const hours = (b: BriefItem) => {
    if (b.start !== null && b.start > now) return b.start - now < 3 * HOUR ? until(b.start - now) : `${b.start - now < 18 * HOUR ? 'from ' : ''}${ahead(b.start, timeMode, now)}`;
    return b.end !== null && b.end > now && b.end - now < 18 * HOUR ? `until ${time(b.end, timeMode)}` : 'now';
  };
  return (
    <Body feeds={[]} empty={!items.length && (answered ? 'Nothing stands out right now. The bands panel shows what is open.' : 'Listening…')}>
      <Rows big={big} items={items} height={3.5} max={1.35} id={(b) => b.id} className="brief" render={(b) => (
        <button type="button" className="brief-item" data-tone={b.tone} data-when={b.when} onClick={() => act(b)}>
          {b.bearing !== undefined ? <Dial deg={b.bearing} /> : <Sign kind={b.kind} />}
          <span className="brief-title">{b.title}</span>
          <span className="brief-when">{hours(b)}</span>
          <span className="brief-detail">{b.detail}</span>
          <span className="brief-proof" data-proof={b.proof} data-tip={PROOF[b.proof]}>{b.proof}</span>
        </button>
      )} />
    </Body>
  );
}
