// One polite fetcher for everybody.
//
// Every outside source is asked once by this process, on its own timetable, no
// matter how many people have the page open. The last good answer is kept, with
// the time it was fetched, through failures and restarts; the screen decides
// what to do with something old, so nothing here ever invents freshness.
//
// Rules for feeds:
//   * parse in a pure exported function so tests need no network
//   * throw on a wrong-looking answer: the previous data stays, the error shows
//   * use conditional requests where the source sends ETag / Last-Modified
//   * null means "the source didn't say", never 0 or ''
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../env.js';

// Sources ask to be told which program is calling, and where to find somebody if
// it misbehaves. Whoever runs a public copy should give a name of their own, e.g.
// HAMHQ_CLIENT_NAME="MyShack/1.0 (+https://…)".
export const CLIENT_NAME = env('CLIENT_NAME') || 'HamHQ/2.0 (+https://hamhq.app)';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CACHE_DIR = env('CACHE_DIR')
  ? path.resolve(env('CACHE_DIR'))
  : path.resolve(HERE, '..', '..', 'data', 'cache');

const MAX_BYTES = 12 * 1024 * 1024;

/** Thrown for a 304: the caller keeps what it has and counts as refreshed. */
export class NotModified extends Error {
  constructor() { super('not modified'); this.name = 'NotModified'; }
}

const validators = new Map(); // url -> { etag, modified }

async function request(url, { timeout = 15_000, headers = {}, conditional = false, method = 'GET', body } = {}) {
  const h = { 'user-agent': CLIENT_NAME, accept: '*/*', ...headers };
  const known = conditional ? validators.get(url) : null;
  if (known?.etag) h['if-none-match'] = known.etag;
  if (known?.modified) h['if-modified-since'] = known.modified;
  const res = await fetch(url, { method, body, headers: h, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  if (res.status === 304) { await res.body?.cancel(); throw new NotModified(); }
  if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
  if (Number(res.headers.get('content-length')) > MAX_BYTES) { await res.body?.cancel(); throw new Error('answer too large'); }
  return res;
}

function remember(url, res) {
  const etag = res.headers.get('etag'), modified = res.headers.get('last-modified');
  if (etag || modified) validators.set(url, { etag, modified });
}

export async function getBuffer(url, opts) {
  const res = await request(url, opts);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('answer too large');
  if (opts?.conditional) remember(url, res);
  return { buf, type: res.headers.get('content-type') || '' };
}
export async function getText(url, opts) {
  const { buf, type } = await getBuffer(url, opts);
  const latin = /charset=(iso-8859-1|windows-1252|latin1)/i.test(type);
  return new TextDecoder(latin ? 'windows-1252' : 'utf-8').decode(buf);
}
export async function getJson(url, opts) {
  const text = await getText(url, opts);
  try { return JSON.parse(text); } catch { throw new Error('answer was not JSON'); }
}
/**
 * Sends a form and hands back the answer whatever its status: some sources explain
 * a refusal in the text. What is in the form goes to this address and no other, so
 * a redirect is an error.
 */
export async function postForm(url, fields, { timeout = 25_000 } = {}) {
  const res = await fetch(url, {
    method: 'POST', headers: { 'user-agent': CLIENT_NAME, accept: '*/*' }, body: new URLSearchParams(fields),
    redirect: 'error', signal: AbortSignal.timeout(timeout),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('answer too large');
  // The label may say Latin-1 while names arrive in UTF-8, so go by what fits
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1252').decode(buf); }
  return { status: res.status, text };
}
/** Forget the validators, so the next conditional request fetches in full. */
export const forget = (url) => validators.delete(url);

// ── The registry ────────────────────────────────────────────────────────────

const feeds = new Map();
let running = false;

/** Short, plain, and never a stack trace or an address. */
export function plainError(err) {
  const m = String(err?.message || err);
  if (err?.name === 'TimeoutError' || /timed? ?out|aborted/i.test(m)) return 'took too long to answer';
  if (/fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|socket|network/i.test(m)) return 'could not be reached';
  const http = /^HTTP (\d+)/.exec(m);
  if (http) return `answered with error ${http[1]}`;
  return m.replace(/https?:\/\/\S+/g, 'the source').slice(0, 120);
}

/**
 * @param {object} def
 * @param {string} def.key        unique, also the cache file name
 * @param {string} def.source     credit line
 * @param {number} def.everyMs    normal poll interval
 * @param {number} def.freshMs    how long an answer counts as current
 * @param {(ctx: {previous: any, state: object, now: number}) => Promise<any>} def.load
 * @param {number} [def.delayMs]  wait this long after start-up, to spread the load
 * @param {boolean} [def.persist] keep the last answer on disk (default true)
 * @param {(data: any) => boolean} [def.valid] last check before accepting an answer
 */
export function defineFeed(def) {
  if (feeds.has(def.key)) throw new Error(`feed ${def.key} defined twice`);
  const f = { persist: true, delayMs: 0, ...def, data: null, at: null, error: null, fails: 0, busy: null, timer: null, state: {} };
  feeds.set(def.key, f);
  return f;
}

const wait = (f) => {
  // After a failure try sooner than a long interval, then back off to it
  const retry = Math.min(f.everyMs, 30_000 * 2 ** Math.min(f.fails - 1, 6));
  const base = f.fails ? Math.max(20_000, retry) : f.everyMs;
  return base * (0.95 + Math.random() * 0.1);
};

export function refresh(key) {
  const f = feeds.get(key);
  if (!f) return Promise.reject(new Error(`no feed ${key}`));
  if (f.busy) return f.busy;
  f.busy = (async () => {
    try {
      const data = await f.load({ previous: f.data, state: f.state, now: Date.now() });
      if (data === undefined || data === null) throw new Error('no data in the answer');
      if (f.valid && !f.valid(data)) throw new Error('the answer looked wrong');
      f.data = data; f.at = Date.now(); f.error = null; f.fails = 0;
      if (f.persist) await save(f).catch((e) => console.warn(`[feeds] ${key}: could not save (${e.code || e.message})`));
    } catch (err) {
      if (err instanceof NotModified && f.data) { f.at = Date.now(); f.error = null; f.fails = 0; }
      else {
        f.fails += 1; f.error = plainError(err);
        if (f.fails === 1 || f.fails % 20 === 0) console.warn(`[feeds] ${key}: ${f.error} (${err?.message}), attempt ${f.fails}`);
      }
    } finally { f.busy = null; }
    return f;
  })();
  return f.busy;
}

/** Puts a file on disk that outlives a restart. Whole or not at all: it is written under another name first. */
export async function keep(name, content) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, name), tmp = `${file}.tmp`;
  await fs.writeFile(tmp, content);
  await fs.rename(tmp, file);
}

/** What keep() put there and when, or null. */
export async function kept(name) {
  try {
    const file = path.join(CACHE_DIR, name);
    return { buf: await fs.readFile(file), at: (await fs.stat(file)).mtimeMs };
  } catch { return null; }
}

const save = (f) => keep(`${f.key}.json`, JSON.stringify({ at: f.at, data: f.data, state: f.saveState ? f.state : undefined }));

async function restore(f) {
  try {
    const { at, data, state } = JSON.parse(await fs.readFile(path.join(CACHE_DIR, `${f.key}.json`), 'utf8'));
    // A clock that jumped can leave an answer from the future; that one is worthless
    if (data != null && Number.isFinite(at) && at <= Date.now() + 60_000 && f.at === null) {
      f.data = data; f.at = at; if (state) f.state = state;
    }
  } catch { /* first run, or an unreadable file: start empty */ }
}

export async function startFeeds() {
  if (running) return;
  running = true;
  await Promise.all([...feeds.values()].filter((f) => f.persist).map(restore));
  for (const f of feeds.values()) {
    const loop = async () => {
      if (!running) return;
      await refresh(f.key);
      if (running) { f.timer = setTimeout(loop, wait(f)); f.timer.unref?.(); }
    };
    // Something recent from before the restart can wait its turn
    const left = f.at === null ? 0 : Math.max(0, f.at + f.everyMs - Date.now());
    f.timer = setTimeout(loop, Math.max(f.delayMs, left)); f.timer.unref?.();
  }
}
export function stopFeeds() {
  running = false;
  for (const f of feeds.values()) clearTimeout(f.timer);
}

/** The Feed<T> wrapper the screen gets (see src/data/types.ts). */
export function feed(key, pick) {
  const f = feeds.get(key);
  if (!f) throw new Error(`no feed ${key}`);
  return { data: f.data === null ? null : pick ? pick(f.data) : f.data, at: f.at, freshMs: f.freshMs, error: f.error, source: f.source };
}
export const feedData = (key) => feeds.get(key)?.data ?? null;

export function feedStatus() {
  return [...feeds.values()].map((f) => ({
    key: f.key, source: f.source, at: f.at, everyMs: f.everyMs, error: f.error,
    fresh: f.at !== null && Date.now() - f.at <= f.freshMs,
  }));
}

// ── Answers that depend on where the visitor is ─────────────────────────────

/**
 * Fetch-on-demand with a shared, bounded cache: one request per place however
 * many people ask, a ceiling on requests per hour, and the old answer while a
 * new one is on its way or when the source is down.
 */
export function defineKeyed({ key, source, freshMs, maxKeys = 200, perHour = 120, load }) {
  const store = new Map(); // id -> { data, at, error, busy, used }
  let calls = [];
  const wrap = (e) => ({ data: e?.data ?? null, at: e?.at ?? null, freshMs, error: e?.error ?? null, source });
  return {
    key, source,
    async get(id, args) {
      let e = store.get(id);
      if (!e) {
        if (store.size >= maxKeys) store.delete([...store.entries()].sort((a, b) => a[1].used - b[1].used)[0][0]);
        e = { data: null, at: null, error: null, busy: null, used: 0, tried: 0 }; store.set(id, e);
      }
      e.used = Date.now();
      const old = e.at === null || Date.now() - e.at > freshMs;
      const resting = e.error && Date.now() - e.tried < 60_000;
      if (old && !e.busy && !resting) {
        calls = calls.filter((t) => t > Date.now() - 3_600_000);
        if (calls.length >= perHour) { e.error = 'too many places asked for this hour'; return wrap(e); }
        calls.push(Date.now()); e.tried = Date.now();
        e.busy = load(args).then((d) => { e.data = d; e.at = Date.now(); e.error = null; })
          .catch((err) => { e.error = plainError(err); }).finally(() => { e.busy = null; });
      }
      if (e.busy && e.data === null) await e.busy;
      return wrap(e);
    },
  };
}
