import { createContext, useEffect, useRef, useState } from 'react';
import { useApp, useSettings, useStation, type Banner as Wish } from '../data/store.ts';
import { useTheme } from '../data/theme.ts';
import { loadAtlas, type Atlas } from '../map/atlas.ts';
import { useDraw, useSize } from '../ui/canvas.ts';
import { paintBanner } from './scenes.ts';

/** In rem, for a window `high` rem high: as chosen, but never more than a slice of it. */
export function bannerWanted(b: Wish, high: number, phone: boolean): number {
  return b.scene === 'off' ? 0 : Math.min(high * (phone ? 0.2 : 0.15), (phone ? [4, 5, 6.5] : [5, 6.5, 8.5])[b.size - 1]);
}
/** The height it really got, in px. */
export const BannerHeight = createContext(0);

/** The strip across the top, if the operator wants one. */
export function Banner({ h }: { h: number }) {
  const { banner } = useSettings();
  return <div className="banner" style={{ height: h }}><BannerPicture wish={banner} /></div>;
}

/** Fills the box around it. `bare` leaves out the words, for the small samples in the settings. */
export function BannerPicture({ wish, bare }: { wish: Wish; bare?: boolean }) {
  const box = useRef<HTMLSpanElement>(null), canvas = useRef<HTMLCanvasElement>(null), size = useSize(box);
  const look = useTheme(), here = useStation(), own = useImage(useApp((s) => s.picture));
  const scene = wish.scene === 'theme' ? look.scene : wish.scene === 'off' || wish.scene === 'own' ? 'plain' : wish.scene;
  const place = !own ? null : wish.scene === 'own' ? 'all' : wish.own === 'no' || bare ? null : wish.own;
  // A picture all over the banner usually has its words in it already
  const words = bare ? '' : wish.words.trim() || (place === 'all' ? '' : here.call || 'HamHQ'), line = bare ? '' : wish.line.trim();
  const [atlas, setAtlas] = useState<Atlas | null>(null), needed = scene === 'chart' && place !== 'all';
  useEffect(() => { if (needed) loadAtlas().then(setAtlas, () => {}); }, [needed]);

  useDraw(canvas, size, (g, w, h) => paintBanner(g, w, h, { scene, words, line, photo: place && own, place, focus: wish.focus, light: look.light, here, atlas }),
    [scene, words, line, own, place, wish.focus, look, here.lat, here.lon, atlas]);
  return <span ref={box} className="banner-box"><canvas ref={canvas} role="img" aria-label={[words, line].filter(Boolean).join(', ') || 'Banner'} /></span>;
}

function useImage(src: string | null): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    let wanted = true; const i = new Image();
    if (!src) { setImg(null); return; }
    i.onload = () => { if (wanted) setImg(i); };
    i.onerror = () => { if (wanted) setImg(null); };
    i.src = src;
    return () => { wanted = false; };
  }, [src]);
  return src ? img : null;
}
