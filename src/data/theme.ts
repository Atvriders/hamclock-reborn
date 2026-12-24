import { useNow } from './clock.ts';
import { useSettings, useStation } from './store.ts';
import { sunElevation } from '../lib/sun.ts';
import { theme as byId, type Theme } from '../lib/themes.ts';

/** The theme that is on the screen now: the chosen one, or light and dark by the sun over the station. */
export function useTheme(): Theme {
  const { theme } = useSettings(), here = useStation(), now = useNow(60_000);
  return byId(theme !== 'sun' ? theme : sunElevation(now, here.lat, here.lon) > -2 ? 'day' : 'night');
}
