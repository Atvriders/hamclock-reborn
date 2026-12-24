# How HamHQ works

For anyone who wants to change it. It says what the program is for, how the
pieces fit together, and how to add a source or a panel.

## What it is for

A full-screen dashboard that tells a radio amateur what to look for, now and over
the next day, from *their* station. Three rules decide most arguments:

1. **Useful first.** Every number should help someone decide what to do. If it
   doesn't change a decision, it doesn't get space.
2. **Honest.** Heard, spotted, forecast and scheduled are different things, and
   the screen says which is which. Unknown is `null` and shows as unknown, never
   as 0, "good" or a guess. Old data says how old it is.
3. **Plain words.** Sentence case, short words, no exclamation marks. Operators
   know kHz, CW, Kp and grid squares; they shouldn't need our internal names.

## The pieces

```
sources ──> server/src/feeds/*  ──>  /api/v2/*  ──>  src/data/*  ──>  src/lib/*  ──>  the screen
            asks each source         JSON, the       fetches,        the maths,      src/shell   frame, sky, dialogs
            once for everybody,      shapes in       shares and      no clock,       src/map     the world
            keeps the last answer    data/types.ts   dates it        no network      src/panels  eighteen panels, the log
```

- **`src/data/types.ts`** is the contract between server and screen. Its comments
  are part of it. Times are epoch milliseconds, distances km, frequencies kHz,
  angles degrees; anything a source might not say is `| null`.
- **`server/src/shared/`** holds what both sides must agree on: bands, regions of
  the world, country prefixes.
- The server is plain JavaScript modules for Node 20. The page is TypeScript and
  React, built by Vite.

## The server

### Feeds

`feeds/core.js` asks every outside source on its own timetable, once for all
visitors. It keeps the last good answer in memory and on disk, spreads the
questions after a start, waits longer and longer after failures, and introduces
itself as HamHQ, or by the name set in `HAMHQ_CLIENT_NAME`. A feed is a few lines:

```js
import { defineFeed, feed, getJson } from './core.js';

export function parseThing(raw, now) { /* pure, exported, tested */ }

defineFeed({
  key: 'thing', source: 'NOAA SWPC', everyMs: 5 * 60_000, freshMs: 15 * 60_000, delayMs: 1_000,
  load: async ({ now }) => parseThing(await getJson(URL), now),
});
export const thing = () => feed('thing'); // { data, at, freshMs, error, source }
```

- Importing a feed only defines it. Nothing is fetched until `startFeeds()`, so
  tests import freely and never touch the network.
- One slow or broken source must not blank its neighbours: one feed per address,
  joined in the exported function, with `null` for what is missing.
- A parser that meets the wrong shape throws a short plain message, because people
  will read it ("forecast run was incomplete"). A single bad row is skipped.
- Text from outside is stripped of control characters, shortened, and only ever
  shown as text.
- Follow the source's own rules about how often to ask, and credit it.

Add the new part to `types.ts`, to `api.js`, and to the source table in the
README. Answers that depend on where the visitor is (`weather.js`) use
`defineKeyed`, which shares and limits them.

### The operator's own log

`feeds/qrz.js` is no feed: it belongs to one visitor, who sends the key to their
QRZ logbook along with every question. The key can do anything to that log, so:

- It comes in the body of a POST, never in an address, and appears in no log line,
  no error message and no file. Contacts aren't kept either.
- The server knows two questions, `FETCH` and `STATUS`. No code path sends another,
  and `qrz.test.js` checks that.
- `visitors.js` limits how often one address may ask, more strictly after wrong keys,
  so that nobody can use the server to try keys out.
- `NoLog` carries a sentence for the reader. 401 and 403 mean that asking again is
  pointless, and the page stops until there is another key.

The page (`data/log.ts`) asks only while the log can be seen: the chosen period once,
newest year first, then every two minutes only for what came after the newest known
contact, and all of it again once an hour, because contacts are corrected and deleted
too. We had no subscription to test against. The parser follows QRZ's description and
one real refusal, takes several spellings, and turns what it doesn't know into `null`.

### Addresses

`api.js` serves `/api/v2`. What is the same for everybody is written out once per
change and answered with 304 to anyone who has it already. `lat` and `lon` are
rounded to a tenth of a degree before anything else happens, and never logged;
nginx's log leaves the query out for the same reason.

`legacy.js` keeps version 1's addresses alive with their old fields, filled from
the same feeds. `page.js` serves the built page when there is one next to the
server, for installations without nginx. `server.js` ties it together and holds
the receiver for diagnostics reports from Pi 1 clients.

## What is open, and how we know

Two kinds of knowledge are kept apart all the way to the screen.

**Heard** (`feeds/reception.js`, `lib/reception.ts`). WSPR stations announce their
power, so each report can be turned into "what would 100 W have been". The server
fetches the whole world as a table of 5 x 10 degree squares, for the last 30
minutes and for each hour of the last day, and cuts each visitor's surroundings
out of it: 500 km around them, or more where stations are few. Only this decides
about signal strength: voice from +5 dB, CW from -12 dB, digital below. A single
pair of stations could be a mistake, so claims need two. Left out: Antarctica,
ships and balloons in mid-ocean, which belong to no region, and balloon telemetry,
whose "locators" are really temperatures and voltages.

**Forecast** (`feeds/forecast.js`, `lib/prop.ts`). KC2G publishes the ionosphere
for the next 24 hours, assimilated from ionosondes. For a path at a time we work
out the highest and lowest usable frequency after ITU-R P.533 and call a band
`best`, `open`, `maybe` or `closed`. The limits were fitted to 120,000 WSPR
reports.

**Both together** (`lib/witness.ts`). Openings repeat, so what was heard at the
same hour yesterday, and in the last half hour, corrects the forecast for paths
from the visitor's own station. When it was fitted (one pair of days in December
2026, half the places checking the other half), "open" came true about 80 % of the
time instead of 63 %, "closed" was wrong 5 to 6 % of the time instead of 20 %, and
the best band was the right pick about 89 % of the time instead of 75 %. More days
would be welcome. The shading on the map stays the plain forecast, because reports
know regions, not every point of the sea.

Wherever the two disagree, what was heard wins for now, and the forecast covers
later. In the tables that makes five steps: closed or unknown, maybe, should be
open, heard, heard with voice strength.

## What to look for

`lib/brief.ts` and `lib/brief/` pick at most 14 suggestions, best first. It is a
plain function: the same input gives the same list, there is no randomness and no
language model in it. Each kind of suggestion has its own file and gives a score,
a title, a sentence with the reason and the action, a time span, and `proof`: the
weakest thing the claim rests on. An opening seen in the forecast and heard
yesterday is still `forecast`.

- Everything must be doable with the operator's bands and modes.
- What is on the watch list always makes the list.
- Never claim more than the data shows.
- Any part of the input may be missing; the rest still works.

## The screen

**Time.** `useNow(every)` is the shared heartbeat, on the server's clock.
`useViewTime()` is the moment the screen shows, which the visitor can drag up to
24 hours ahead. Panels about the sky, the bands and the planner follow it.

**Layout** (`layout/solver.ts`). Sizes are in rem, and the root font grows gently
with the window, so a bigger screen gets larger type and more panels. The solver
gives the map the middle (or the top, on a tall window), fills each column exactly,
never makes a panel smaller than it can be read at, and lets panels that don't fit
share a place and take turns. `SPECS` holds each panel's smallest and comfortable
size. On phones, and in windows too small for the whole picture, everything is on
one long page.

**The log** (`panels/Log.tsx`) has no place of its own. Its name stands next to
"Next 24 hours", or next to another panel in the middle when that one is hidden, and
it never takes turns: while it is in front the map belongs to it, and shows contacts
(`map/paintLog.ts`) instead of what is open.

**Banner** (`shell/Banner.tsx`). Off until asked for. `shell/scenes.ts` draws it for any
width, in hundredths of its height, and leaves out what would stand behind the words.
Its height is taken from the stage: at most 15 % of a monitor, 20 % of a phone. An operator's
own picture is made smaller in the browser (`shell/ownPicture.ts`) until it fits what a
browser will keep, and stays there.

**Map** (`map/`). Drawn on canvas with d3-geo from coastlines that come with the
page. `paint.ts` draws the sea, night, aurora, reach and marks, `coverage.ts` works
out where the chosen band should reach, `RegionLabels.tsx` finds room for the names.
While it is dragged, a very large map is painted at half resolution.

**Screens on a wall** (`data/unattended.ts`) return to the present by themselves
and load a new version once it is installed, when nobody is using them.

### Adding a panel

A panel is a component that gets `{ big }` and draws what is *inside* the frame.
Frame, title, taking turns and opening large belong to the stage. `Space.tsx`
(figures and charts) and `Dx.tsx` (a list) are good ones to copy from. Then add it
to `PanelId` in `types.ts`, to `SPECS` in the solver and to `panels/index.ts`.

| From | What |
|---|---|
| `data/api.ts` | `useData((s) => s.now?.contests)` and the like: the feeds |
| `data/store.ts` | `useStation()`, `useSettings()`, and the actions `aim(target)`, `pickBand(id)`, `look(time)`, `open(panel)` |
| `data/derive.ts` | what several panels work out from the same data: `useForecast()`, `useTable()`, `useTarget()`, `useDx()`, `usePasses()` |
| `ui/Panel.tsx` | `Body` (waiting, old and empty states), `Rows` (a list that fits exactly), `Say` (sentences that are dropped whole when there is no room), `Stat`, `Note` (words at the right end of the title bar) |
| `ui/Chart.tsx`, `ui/marks.tsx` | the one time chart; headings, openness squares, signs |
| `ui/canvas.ts` | `useSize`, `useDraw`, `token('--gold')`, `rem()` for anything drawn |
| `data-tip="…"` | a tooltip on any element |

- One glance from across the room should answer the panel's question. Details go in
  the tooltip or the large view.
- It has to look right at its smallest size and use the space at its largest: more
  rows, a bigger picture. Nothing scrolls except the large view. What doesn't fit
  goes away whole; nothing is cut in half.
- Everything clickable is a `<button>`. Clicking a place aims the planner at it,
  clicking a band picks it on the map.
- Movement stops for people who asked their system for less of it.
- Styles go in a file of the panel's own, every class starting with its name.
- `export const about` says in two or three sentences where the data comes from and
  how to read it.

### Look

Colours come only from `styles/tokens.css`, which has one block per theme. The "open"
colour has four steps, green in most themes; gold is attention (rare, watched, the
sun); coral is trouble; sky blue is the moon and satellites. Text wears text colours,
and colour is never the only sign of anything: a contact is a disc for voice, a diamond
for CW and a square for digital. Saira for figures and names people scan for,
Atkinson Hyperlegible Next for sentences. Charts have one value axis, a tooltip with
exact figures, and a sentence for people who can't see them.

A new theme is a line in `lib/themes.ts` and a block in `tokens.css`; the settings, the
map and the drawings follow by themselves. `themes.test.ts` then checks that every name
is there, that words can be read, that the steps go one way, and that the three kinds of
contact can be told apart by colour-blind eyes. What is the same for all light or all
dark themes hangs on `data-tone`. Themes of a single colour set `--tint`: skies are mixed
with it (`dye` in `lib/sky.ts`), photographs are turned grey and multiplied by it. So
never write a colour into a stylesheet or a drawing; only the scenes of the banner may.

The name at the top is `Brand` in `ui/marks.tsx`. Its second H is two masts with the
sun coming up between them, and `public/icon.svg` is that same H. The two PNG icons
are the same drawing with more room around it, because phones crop them round.

## Tests

`npm test` runs everything, in seconds and without a network. Tests use only
`node:test`, pass `now` in instead of reading the clock, and must hold in any time
zone and on any date. Fixtures in `server/test/fixtures/` are real answers cut down
to the smallest piece that still proves the point. Looks can't be tested that way:
open the page at a few sizes, dark, light and in one colour, before calling a change done.
