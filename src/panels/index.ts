import type { ComponentType } from 'react';
import type { PanelId } from '../data/types.ts';
import type { PanelProps } from '../ui/Panel.tsx';
import { Brief } from './Brief.tsx';
import { Bands } from './Bands.tsx';
import { Planner } from './Planner.tsx';
import { Dx } from './Dx.tsx';
import { Space } from './Space.tsx';
import { Dxpeditions, about as dxpeditionsAbout } from './Dxpeditions.tsx';
import { Contests, about as contestsAbout } from './Contests.tsx';
import { Activators, about as activatorsAbout } from './Activators.tsx';
import { Nets, about as netsAbout } from './Nets.tsx';
import { Outlook, about as outlookAbout } from './Outlook.tsx';
import { Xray, about as xrayAbout } from './Xray.tsx';
import { Sun, about as sunAbout } from './Sun.tsx';
import { Vhf, about as vhfAbout } from './Vhf.tsx';
import { Weather, about as weatherAbout } from './Weather.tsx';
import { Satellites, about as satellitesAbout } from './Satellites.tsx';
import { Greyline, about as greylineAbout } from './Greyline.tsx';
import { Beacons, about as beaconsAbout } from './Beacons.tsx';
import { Moon, about as moonAbout } from './Moon.tsx';
import { Log, about as logAbout } from './Log.tsx';

export interface PanelInfo {
  title: string;
  /** shown when the panel is opened large: where the data comes from and how to read it */
  about: string;
  Component: ComponentType<PanelProps>;
}

export const PANELS: Record<Exclude<PanelId, 'map'>, PanelInfo> = {
  brief: { title: 'What to look for', Component: Brief, about: 'Picked from everything on this screen for your station: what is open and being heard now, what opens next, who is on the air, and what could spoil it. Click a line to see it on the map.' },
  planner: { title: 'Next 24 hours', Component: Planner, about: 'The path between your station and the chosen place, by the KC2G model of the ionosphere, put right by what was heard on it at the same hour yesterday and in the last half hour. Dots are the hours of the last day in which stations near you and there really heard each other (WSPR).' },
  bands: { title: 'Bands now', Component: Bands, about: 'Letters are measured: automatic WSPR reports of the last 30 minutes, scaled to a 100 W station. Plain squares are the forecast: the KC2G model of the ionosphere, put right by what was heard at this hour yesterday.' },
  dx: { title: 'DX on the air', Component: Dx, about: 'Spots of the last hour from the DX clusters. Watched and rare stations come first, then those that should reach you, the newest on top. A bright square means that part of the world is being heard around you on this band, a darker one is the forecast, an empty one means probably closed.' },
  space: { title: 'Space weather', Component: Space, about: 'Measured by NOAA. Bars show the Kp index for the last day, and the forecast in outline.' },
  dxpeditions: { title: 'DXpeditions', Component: Dxpeditions, about: dxpeditionsAbout },
  contests: { title: 'Contests', Component: Contests, about: contestsAbout },
  satellites: { title: 'Satellites', Component: Satellites, about: satellitesAbout },
  outlook: { title: '27 days', Component: Outlook, about: outlookAbout },
  activators: { title: 'Parks and summits', Component: Activators, about: activatorsAbout },
  greyline: { title: 'Greyline', Component: Greyline, about: greylineAbout },
  vhf: { title: '6 m and up', Component: Vhf, about: vhfAbout },
  xray: { title: 'Flares', Component: Xray, about: xrayAbout },
  weather: { title: 'Weather', Component: Weather, about: weatherAbout },
  nets: { title: 'Nets', Component: Nets, about: netsAbout },
  beacons: { title: 'Beacons', Component: Beacons, about: beaconsAbout },
  moon: { title: 'Moon', Component: Moon, about: moonAbout },
  sun: { title: 'Sun', Component: Sun, about: sunAbout },
  // A tab on another panel, see shell/Stage.tsx
  log: { title: 'My log', Component: Log, about: logAbout },
};
