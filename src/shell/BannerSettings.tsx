import { useContext, useRef, useState, type ReactNode } from 'react';
import { useApp, useSettings, useStation, type Banner as Wish } from '../data/store.ts';
import { SCENES } from '../lib/themes.ts';
import { BannerHeight, BannerPicture } from './Banner.tsx';
import { readPicture } from './ownPicture.ts';

/** The banner across the top: what is drawn, what it says, and the operator's own picture. The real one shows above the settings meanwhile. */
export function BannerSettings() {
  const { banner } = useSettings(), call = useStation().call, set = useApp((s) => s.set), picture = useApp((s) => s.picture), setPicture = useApp((s) => s.setPicture);
  const file = useRef<HTMLInputElement>(null), [say, setSay] = useState<string | null>(null);
  const change = (p: Partial<Wish>) => set({ banner: { ...banner, ...p } }), on = banner.scene !== 'off', all = banner.scene === 'own', room = useContext(BannerHeight) > 0;

  const choose = async (f: File | undefined) => {
    if (!f) return;
    setSay('Reading the picture…');
    try {
      const kept = setPicture(await readPicture(f));
      // Asked for from a drawn scene it stands beside the words, otherwise it is the banner
      if (!on || all) change({ scene: 'own' }); else if (banner.own === 'no') change({ own: 'left' });
      setSay(kept ? null : 'It shows now, but this browser has no room to keep it. After a reload it will be gone.');
    } catch (e) { setSay((e as Error).message); }
  };
  const remove = () => { setPicture(null); change({ own: 'no', scene: all ? 'theme' : banner.scene }); setSay(null); };

  const card = (scene: Wish['scene'], name: string, sample: ReactNode, tip?: string, act = () => change({ scene })) => (
    <button key={scene} type="button" className="theme" aria-pressed={banner.scene === scene} data-tip={tip} onClick={act}><span className="scene">{sample}</span><span>{name}</span></button>
  );
  const drawn = (scene: Wish['scene']) => <BannerPicture wish={{ ...banner, scene }} bare />;
  return (
    <fieldset className="banner-set"><legend>Banner</legend>
      <div className="themes">
        {card('off', 'None', null)}
        {card('theme', 'To match', drawn('theme'), 'Changes with the colours')}
        {SCENES.map((s) => card(s.id, s.name, drawn(s.id)))}
        {card('plain', 'Plain', <b>{call || 'Aa'}</b>)}
        {card('own', 'Your picture', picture ? drawn('own') : <b>+</b>, picture ? undefined : 'Choose a picture from this device', () => (picture ? change({ scene: 'own' }) : file.current?.click()))}
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ''; }} />
      {on && <>
        <div className="banner-words">
          <label>Words<input value={banner.words} maxLength={40} spellCheck={false} autoComplete="off" placeholder={all ? 'none' : call || 'HamHQ'} onChange={(e) => change({ words: e.target.value })} /></label>
          <label>Line below<input value={banner.line} maxLength={80} autoComplete="off" placeholder="Name, town, club" onChange={(e) => change({ line: e.target.value })} /></label>
        </div>
        <div className="banner-row">
          <span className="chips" role="group" aria-label="Height">{([[1, 'Low'], [2, 'Middle'], [3, 'Tall']] as const).map(([n, name]) => <button key={n} type="button" aria-pressed={banner.size === n} onClick={() => change({ size: n })}>{name}</button>)}</span>
          {picture && !all && <span className="chips" role="group" aria-label="Your picture">{([['no', 'No picture'], ['left', 'Left'], ['right', 'Right']] as const).map(([p, name]) => <button key={p} type="button" aria-pressed={banner.own === p} onClick={() => change({ own: p })}>{name}</button>)}</span>}
        </div>
        {all && picture && <label className="pair">Show the part<input type="range" min={0} max={1} step={0.02} value={banner.focus} aria-label="Which part of the picture shows, from top to bottom" onChange={(e) => change({ focus: Number(e.target.value) })} /></label>}
        <div className="banner-row">
          <button type="button" className="link" onClick={() => file.current?.click()}>{picture ? 'Choose another picture' : 'Add your own picture or logo'}</button>
          {picture && <button type="button" className="link" onClick={remove}>Remove the picture</button>}
        </div>
      </>}
      {on && !room && <p className="say" role="status">This window is too low for a banner. It appears when there is room for it next to the panels.</p>}
      {say && <p className="say" role="status">{say}</p>}
      {on && <p className="hint">Your picture stays in this browser; it is never sent anywhere.</p>}
      <div className="banner-near" aria-hidden>{on && <BannerPicture wish={banner} />}</div>
    </fieldset>
  );
}
