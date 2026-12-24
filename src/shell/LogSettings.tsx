import { useState, type FormEvent } from 'react';
import type { LogBook } from '../data/types.ts';
import { askBook, forgetLog, useLog } from '../data/log.ts';
import { useApp, useSettings } from '../data/store.ts';
import { LOG_DAYS } from '../lib/log.ts';
import { PERIOD } from '../panels/Log.tsx';

const about = (b: LogBook) => [
  b.contacts !== null && `${b.contacts.toLocaleString('en-US')} ${b.contacts === 1 ? 'contact' : 'contacts'}`,
  b.countries !== null && `${b.countries} ${b.countries === 1 ? 'country' : 'countries'}`,
].filter(Boolean).join(', ');

/** The key to the operator's logbook at QRZ. */
export function LogSettings() {
  const key = useApp((s) => s.qrzKey), setKey = useApp((s) => s.setQrzKey), set = useApp((s) => s.set), { logDays, hidden } = useSettings(), { book, refused, error } = useLog();
  const [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [say, setSay] = useState<string | null>(null);

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    // Copied from a web page it often comes with spaces, and with long dashes
    const k = typed.replace(/[‐-―−]/g, '-').replace(/\s/g, '').toUpperCase();
    if (!/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/.test(k)) { setSay('A key looks like 1A2B-3C4D-5E6F-7A8B.'); return; }
    setBusy(true); setSay('Asking QRZ…');
    try {
      const found = await askBook(k);
      forgetLog(); useLog.setState({ book: found }); setKey(k); setTyped(''); setSay(null);
      set({ logFront: true, hidden: hidden.filter((p) => p !== 'log') });
    } catch (err) { setSay((err as Error).message); }
    setBusy(false);
  };
  const forget = () => { setKey(''); forgetLog(); set({ logFront: false }); setSay('The key is gone from this browser.'); };

  return (
    <fieldset className="log-set"><legend>Your logbook at QRZ</legend>
      {key && (
        <p className="pair"><span><b>{book?.call ?? 'Connected'}</b> {refused ? <span className="bad">{error}</span> : book ? about(book) : `key ending in ${key.slice(-4)}`}</span><button type="button" className="quiet" onClick={forget}>Disconnect</button></p>
      )}
      {(!key || refused) && (
        <form className="log-key" onSubmit={connect}>
          <span className="pair">
            <input id="qrz-key" value={typed} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} data-1p-ignore data-lpignore="true" placeholder="1A2B-3C4D-5E6F-7A8B" aria-label="API key of your QRZ logbook" onChange={(e) => { setTyped(e.target.value); setSay(null); }} />
            <button type="submit" className="quiet" disabled={busy || !typed.trim()}>Connect</button>
          </span>
        </form>
      )}
      {say && <p className="say" role="status">{say}</p>}
      {key && !refused
        ? <div className="chips" role="group" aria-label="How far back">{LOG_DAYS.map((d) => <button key={d} type="button" aria-pressed={logDays === d} onClick={() => set({ logDays: d })}>{PERIOD[d][0]}</button>)}</div>
        : <p className="hint">Shows your contacts in a list and on the map. QRZ gives you the <a href="https://www.qrz.com/docs/logbook30/api" target="_blank" rel="noopener noreferrer">API key</a> of your logbook in its settings; it works with a paid QRZ subscription.</p>}
      <p className="hint">The key stays in this browser. Our server passes it on to QRZ, keeps nothing, and only reads. Treat it like a password: whoever has it can change your log.</p>
    </fieldset>
  );
}
