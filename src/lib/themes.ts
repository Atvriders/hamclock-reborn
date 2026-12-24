// The looks there are to choose from. Their colours are in styles/tokens.css, one
// block for each; a test holds every one of them to the same contrasts.

export type SceneId = 'hill' | 'stone' | 'neon' | 'chart' | 'waterfall';
export type ThemeId = 'night' | 'black' | 'deep' | 'stone' | 'neon' | 'amber' | 'green' | 'red' | 'day' | 'paper' | 'outdoor';

export interface Theme {
  id: ThemeId;
  name: string;
  light: boolean;
  /** the banner that goes with it */
  scene: SceneId;
  /** what it's for, where the name doesn't say */
  hint?: string;
}

export const THEMES: Theme[] = [
  { id: 'night', name: 'Dark', light: false, scene: 'hill' },
  { id: 'black', name: 'Black', light: false, scene: 'waterfall', hint: 'Strong contrast on true black, for OLED screens' },
  { id: 'deep', name: 'Deep blue', light: false, scene: 'hill' },
  { id: 'stone', name: 'Stone age', light: false, scene: 'stone' },
  { id: 'neon', name: 'Neon', light: false, scene: 'neon' },
  { id: 'amber', name: 'Amber', light: false, scene: 'waterfall', hint: 'Like an old amber monitor' },
  { id: 'green', name: 'Green screen', light: false, scene: 'waterfall', hint: 'Like an old green monitor' },
  { id: 'red', name: 'Red light', light: false, scene: 'hill', hint: 'Keeps your eyes used to the dark' },
  { id: 'day', name: 'Light', light: true, scene: 'hill' },
  { id: 'paper', name: 'Paper', light: true, scene: 'chart' },
  { id: 'outdoor', name: 'Outdoors', light: true, scene: 'hill', hint: 'Readable in bright sunlight' },
];
export const theme = (id: ThemeId): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0];

export const SCENES: { id: SceneId; name: string }[] = [
  { id: 'hill', name: 'Antenna hill' }, { id: 'stone', name: 'Stone age' }, { id: 'neon', name: 'Neon' }, { id: 'chart', name: 'Chart' }, { id: 'waterfall', name: 'Waterfall' },
];
