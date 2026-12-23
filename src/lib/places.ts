// The everyday names of countries whose official ones don't fit a narrow list.
const SHORT: Record<string, string> = {
  'United States': 'USA', 'European Russia': 'Russia', 'Asiatic Russia': 'Asian Russia', 'Fed. Rep. of Germany': 'Germany',
  'Bosnia-Herzegovina': 'Bosnia', 'North Macedonia': 'N. Macedonia', 'Dominican Republic': 'Dominican R.', 'Republic of Korea': 'South Korea',
  'DPR of Korea': 'North Korea', 'United Arab Emirates': 'UAE', 'Trinidad & Tobago': 'Trinidad', 'Asiatic Turkey': 'Turkey', 'European Turkey': 'Turkey',
  'Czech Republic': 'Czechia', 'Slovak Republic': 'Slovakia', 'Kingdom of Eswatini': 'Eswatini', 'Republic of Kosovo': 'Kosovo',
  'Dem. Rep. of the Congo': 'DR Congo', 'Republic of the Congo': 'Congo', 'Republic of South Sudan': 'South Sudan', 'Northern Ireland': 'N. Ireland',
  'Canary Islands': 'Canaries', 'Balearic Islands': 'Balearics', 'Central African Republic': 'Central Africa', 'Sov Mil Order of Malta': 'SMOM',
  'UK Base Areas on Cyprus': 'UK Bases Cyprus', 'Tristan da Cunha & Gough Islands': 'Tristan da Cunha', 'Amsterdam & St. Paul Is.': 'Amsterdam I.',
};
export const shortPlace = (name: string | null): string => (name ? SHORT[name] ?? name : '');
