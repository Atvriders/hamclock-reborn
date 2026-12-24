// The screen's own API: what the feeds know, as JSON. The shapes are in
// src/data/types.ts. Nothing here waits for an outside source, except the answers
// that depend on the visitor: weather, sun pictures and their own logbook.
import { createHash } from 'node:crypto';
import { feed, feedStatus, plainError } from './feeds/core.js';
import './feeds/forecast.js';
import { space, outlook, notices, ratings, aurora, sunImage } from './feeds/space.js';
import { contests, dxpeditions, events } from './feeds/calendar.js';
import { nets, netsAhead } from './feeds/nets.js';
import { spots } from './feeds/spots.js';
import { sats } from './feeds/sats.js';
import { weather } from './feeds/weather.js';
import { reception } from './feeds/reception.js';
import { lookupCall } from './feeds/dxcc.js';
import { NoLog, readBook, readLog } from './feeds/qrz.js';
import { clientIp, createRateLimiter, rateKey } from './visitors.js';

const SOURCES = {
  space, outlook, notices, ratings, aurora, sunImage, contests, dxpeditions, events, nets, netsAhead, spots, sats, weather, reception,
  forecast: () => feed('forecast'),
  status: feedStatus,
  log: readLog,
  book: readBook,
};
const BUNDLE = ['space', 'outlook', 'notices', 'ratings', 'aurora', 'contests', 'dxpeditions', 'events', 'nets', 'netsAhead'];

// ── Where the visitor is ────────────────────────────────────────────────────

const NUMBER = /^[+-]?\d{1,3}(\.\d{1,20})?$/;

/** A query value as degrees, or null if it is missing, repeated, odd or out of range. */
export function degrees(value, max) {
  const n = typeof value === 'string' && NUMBER.test(value.trim()) ? Number(value) : NaN;
  return Math.abs(n) <= max ? n : null;
}

/**
 * The visitor's place to a tenth of a degree, about 10 km. That is all any
 * answer needs, and all that is ever passed on. It never goes into a log.
 */
function place(query) {
  const lat = degrees(query.lat, 90), lon = degrees(query.lon, 180);
  return lat === null || lon === null ? null : { lat: Math.round(lat * 10) / 10 + 0, lon: Math.round(lon * 10) / 10 + 0 };
}

// ── Whose logbook, and which days ────────────────────────────────────────────

const DATE = /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** What the browser asked for, or null if any of it is odd. Whatever else it sent is left behind. */
export function logQuestion(body) {
  const { key, from, to, after = 0 } = body && typeof body === 'object' ? body : {};
  if (typeof key !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(key)) return null;
  if (from === undefined && to === undefined) return { key };
  const dates = [from, to].every((d) => typeof d === 'string' && DATE.test(d)) && from <= to;
  return dates && Number.isSafeInteger(after) && after >= 0 ? { key, from, to, after } : null;
}

// ── When something breaks ───────────────────────────────────────────────────

const complained = new Map(); // name -> when; a broken part is asked many times a minute
function complain(name, err) {
  if (Date.now() - (complained.get(name) ?? 0) < 60_000) return;
  complained.set(name, Date.now());
  const line = /\n\s+at (.*)/.exec(err?.stack ?? '')?.[1] ?? 'unknown place';
  console.error(`[api] ${name} failed: ${plainError(err)} (${line})`);
}

/** Whatever a handler throws, now or later, costs that one request and nothing else. */
export const guarded = (name, handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    complain(name, err);
    if (res.headersSent) res.destroy();
    else res.status(500).set('Cache-Control', 'no-store').json({ error: 'Something went wrong on our side. Please try again in a minute.' });
  }
};

/** One part of the bundle: if it breaks, it keeps its last data and says so; its neighbours don't notice. */
function part(name, read) {
  let last = { data: null, at: null, freshMs: 0, source: '' };
  return () => {
    try {
      return (last = read());
    } catch (err) {
      complain(name, err);
      return { ...last, error: 'this part of the server has a problem' };
    }
  };
}

// ── Sending no more than needed ─────────────────────────────────────────────

const tagOf = (text) => `W/"${createHash('sha1').update(text).digest('base64url')}"`;

/** Sends JSON text, or just "304, nothing new" to whoever has this version already. */
function send(req, res, tag, text) {
  res.set('ETag', tag);
  // Express has a check for this, but it gives up when the request also says
  // no-cache, and fetch adds that for every script that keeps track of tags
  const theirs = (req.get('If-None-Match') ?? '').split(',').map((t) => t.trim().replace(/^W\//, ''));
  if (theirs.includes(tag.slice(2))) return void res.status(304).end();
  res.type('json').send(text);
}

/**
 * For what is the same for everybody: written out once per change, however many
 * people ask. `read` returns one feed, or a bundle of them that is sent with the
 * server's clock.
 */
function shared(read, { bundle = false } = {}) {
  let version = null, text = '', tag = '';
  return (req, res) => {
    const now = Date.now(), answer = read();
    // Lists drop what has passed without being refreshed, so look again every minute
    const current = [Math.floor(now / 60_000), ...(bundle ? Object.values(answer) : [answer]).map((f) => `${f.at} ${f.error}`)].join();
    if (current !== version) {
      text = JSON.stringify(answer);
      tag = tagOf(text);
      version = current;
    }
    res.set('Cache-Control', 'no-cache');
    // The clock is right in every full answer, but never the reason for one
    send(req, res, tag, bundle ? `{"now":${now},${text.slice(1)}` : text);
  };
}

/** How often one visitor may have QRZ asked, how many wrong keys they may try, and how much all of them together, per hour. */
const LOG_LIMITS = { asks: 900, wrong: 20, everybody: 12_000 };

/**
 * @param {object} replace  stand-ins for any of SOURCES (tests, or a server kept off the network)
 * @param {object} limits   see LOG_LIMITS
 */
export function mountApi(app, replace = {}, limits = {}) {
  const from = { ...SOURCES, ...replace };
  const get = (path, handler) => app.get(`/api/v2/${path}`, guarded(`/api/v2/${path}`, handler));

  const parts = BUNDLE.map((name) => [name, part(name, from[name])]);
  get('now', shared(() => Object.fromEntries(parts.map(([name, read]) => [name, read()])), { bundle: true }));
  get('spots', shared(() => ({ spots: from.spots() }), { bundle: true }));
  get('forecast', shared(from.forecast));
  get('sats', shared(from.sats));

  const local = (read) => async (req, res) => {
    const here = place(req.query);
    if (!here) return void res.status(400).json({ error: 'Please give lat (-90 to 90) and lon (-180 to 180) in degrees.' });
    const text = JSON.stringify(await read(here));
    res.set('Cache-Control', 'private, no-cache');
    send(req, res, tagOf(text), text);
  };
  get('reception', local(from.reception));
  get('weather', local(from.weather));

  // The country a callsign belongs to, from the prefix list alone: which spots are DX for this operator?
  get('country', (req, res) => {
    const { call } = req.query, found = typeof call === 'string' && call.length <= 20 ? lookupCall(call) : null;
    res.set('Cache-Control', 'private, max-age=3600').json({ entity: found?.entity ?? null, dxcc: found?.dxcc ?? null });
  });

  get('sun/:kind', async (req, res) => {
    const picture = await from.sunImage(req.params.kind);
    if (!picture) return void res.status(404).set('Cache-Control', 'no-store').json({ error: 'That picture is not available.' });
    res.set({ 'Content-Type': picture.type || 'image/jpeg', 'Cache-Control': 'public, max-age=600' }).send(picture.buf);
  });

  // The operator's own logbook. The key arrives in the body, where no log of addresses sees it.
  const { asks, wrong, everybody } = { ...LOG_LIMITS, ...limits };
  const often = createRateLimiter({ perHour: asks, maxKeys: 5_000 }), total = createRateLimiter({ perHour: everybody, maxKeys: 1 });
  const mistakes = createRateLimiter({ perHour: wrong, maxKeys: 5_000 }), shut = new Map(); // visitor -> until when
  const mine = (path, read) => app.post(`/api/v2/${path}`, guarded(`/api/v2/${path}`, async (req, res) => {
    const no = (status, error, seconds) => void res.status(status).set(seconds ? { 'Retry-After': String(seconds) } : {}).json({ error });
    res.set('Cache-Control', 'no-store');
    // Only for our own page: another site has no business with a visitor's logbook
    if (['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'))) return no(403, 'This address is only for the page itself.');
    const question = logQuestion(req.body), who = rateKey(clientIp(req)), now = Date.now();
    if (!question || (path === 'log' && !question.from)) return no(400, 'That is not a logbook key as QRZ gives them.');
    const closed = Math.ceil(((shut.get(who) ?? 0) - now) / 1000), mayAsk = closed > 0 ? { allowed: false, retryAfter: closed } : often(who);
    if (!mayAsk.allowed) return no(429, closed > 0 ? 'Too many wrong keys. Please try again later.' : 'That was a lot of questions in one hour. Please try again later.', mayAsk.retryAfter);
    const room = total('all');
    if (!room.allowed) return no(503, 'Too many people are reading their logs right now. Please try again later.', room.retryAfter);
    try {
      res.json(await read(question));
    } catch (err) {
      if (!(err instanceof NoLog)) { complain(`/api/v2/${path}`, err); return no(502, `QRZ ${/^[a-z]/.test(plainError(err)) ? plainError(err) : 'gave an odd answer'}.`); }
      if (err.status === 401) {
        const again = mistakes(who);
        if (!again.allowed) { shut.set(who, now + again.retryAfter * 1000); if (shut.size > 5_000) shut.delete(shut.keys().next().value); }
      }
      no(err.status, err.message);
    }
  }));
  mine('log', (q) => from.log(q));
  mine('logbook', (q) => from.book(q));

  get('status', (_req, res) => void res.set('Cache-Control', 'no-store').json(from.status()));
  app.use('/api/v2', (_req, res) => void res.status(404).json({ error: 'There is nothing at this address.' }));
  // A body that is no JSON. Express would print it, and there may be a key in it.
  app.use('/api/v2', (err, _req, res, _next) => void res.status(err.status >= 400 && err.status < 500 ? err.status : 400).json({ error: 'That could not be read.' }));
}
