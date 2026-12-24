// Who is asking, and how often: shared by everything on this server that has to
// put a limit on somebody.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// ── Who ─────────────────────────────────────────────────────────────────────

function normaliseIp(addr) {
  if (typeof addr !== 'string') return '';
  return addr.trim().slice(0, 45).replace(/^::ffff:/i, '').toLowerCase();
}

function isPlausibleIp(addr) {
  if (typeof addr !== 'string' || addr.length === 0 || addr.length > 45) return false;
  const a = addr.replace(/^::ffff:/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) {
    return a.split('.').every((o) => Number(o) <= 255);
  }
  return /^[0-9a-f:]{2,45}$/i.test(a) && a.includes(':');
}

// Only a proxy on loopback / RFC1918 / ULA may speak for someone else.
function isTrustedProxyAddr(addr) {
  const a = normaliseIp(addr);
  if (!a) return false;
  if (a === '127.0.0.1' || a === '::1') return true;
  if (/^127\./.test(a)) return true;
  if (/^10\./.test(a)) return true;
  if (/^192\.168\./.test(a)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(a)) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(a)) return true;      // IPv6 unique-local
  return false;
}

// Forwarding headers are honoured ONLY when the socket peer is our own proxy.
// nginx.conf takes CF-Connecting-IP from Cloudflare, but only when its own
// peer is loopback/RFC1918/ULA (the tunnel), and otherwise uses $remote_addr;
// it writes the result into X-Real-IP and REPLACES X-Forwarded-For with it
// rather than appending. So X-Real-IP is authoritative and XFF is a fallback
// read for its first hop only. Anything that can reach nginx from inside the
// trusted ranges can name its own address — the cost is the telemetry
// rate-limit key and the salted hash, nothing that authenticates. A
// direct-to-:3013 caller gets its socket address and its headers ignored --
// except one Docker's userland proxy carried in (IPv6 to the published port),
// whose peer is the bridge gateway and so is trusted; nginx.conf says the same.
export function clientIp(req) {
  const socketAddr = (req.socket && req.socket.remoteAddress) || '';
  if (!isTrustedProxyAddr(socketAddr)) return normaliseIp(socketAddr) || 'unknown';

  const real = req.headers['x-real-ip'];
  if (typeof real === 'string' && isPlausibleIp(real.trim())) return normaliseIp(real);

  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length <= 1024) {
    const first = xff.split(',')[0].trim();
    if (isPlausibleIp(first)) return normaliseIp(first);
  }
  return normaliseIp(socketAddr) || 'unknown';
}

// The first three hextets of an IPv6 address, or null if it is not one.
//
// The `::` run has to be expanded BEFORE slicing. split(':') counts the elided
// groups as a single empty field, so slicing the raw string returned the wrong
// hextets: '3fff::abcd:1234' became '3fff::abcd::/48', publishing a low-order
// group of the very address the /48 exists to hide. That branch was dead while
// every report arrived via the tunnel's IPv4 address; taking the real client
// from CF-Connecting-IP is what makes it live.
//
// A dotted-quad tail (64:ff9b::192.0.2.1) is refused rather than parsed:
// isPlausibleIp never lets one through a header, and 'unknown' is the safe
// answer for a socket address shaped like that.
function ipv6Groups(ip) {
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array(missing).fill('0'), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.map((g) => parseInt(g, 16).toString(16));
}

export function ipv6Prefix48(ip) {
  const g = ipv6Groups(ip);
  return g ? g.slice(0, 3).join(':') : null;
}

// The rate-limit bucket for a client address. IPv4 is limited per address;
// IPv6 per /64, the smallest block an ISP assigns one customer. Keyed on the
// full /128, one client could step through its own /64 — 2^64 addresses — and
// mint a fresh 10/hour bucket each time, churning the 5000-key LRU as it went.
// That only became possible once nginx passed CF-Connecting-IP through: before,
// every visitor arrived as the tunnel's IPv4 address. An IPv6 string that does
// not parse shares one bucket, so varying the garbage buys nothing. The hash in
// a stored report still uses the full address.
export function rateKey(ip) {
  if (typeof ip !== 'string' || !ip.includes(':')) return ip;
  const g = ipv6Groups(ip);
  return g ? `${g.slice(0, 4).join(':')}::/64` : 'ipv6-unparsed';
}

// ── How often ───────────────────────────────────────────────────────────────

/** Counts per key in fixed windows, for at most `maxKeys` keys: the key map is itself a DoS vector. */
export function createRateLimiter({ perHour, perDay, maxKeys }) {
  const buckets = new Map();   // key -> { hStart, hCount, dStart, dCount }; Map keeps insertion order

  return function check(key, now = Date.now()) {
    // Amortised cleanup: retire the least-recently-seen bucket once its day
    // window has fully expired. Combined with the hard cap below the map can
    // never grow without limit.
    const oldestKey = buckets.keys().next();
    if (!oldestKey.done) {
      const oldest = buckets.get(oldestKey.value);
      if (oldest && now - oldest.dStart >= DAY_MS) buckets.delete(oldestKey.value);
    }

    let ent = buckets.get(key);
    if (!ent) ent = { hStart: now, hCount: 0, dStart: now, dCount: 0 };
    if (now - ent.hStart >= HOUR_MS) { ent.hStart = now; ent.hCount = 0; }
    if (now - ent.dStart >= DAY_MS) { ent.dStart = now; ent.dCount = 0; }

    let result;
    if (perDay !== undefined && ent.dCount >= perDay) {
      result = { allowed: false, retryAfter: Math.max(1, Math.ceil((ent.dStart + DAY_MS - now) / 1000)) };
    } else if (ent.hCount >= perHour) {
      result = { allowed: false, retryAfter: Math.max(1, Math.ceil((ent.hStart + HOUR_MS - now) / 1000)) };
    } else {
      ent.hCount += 1;
      ent.dCount += 1;
      result = { allowed: true, retryAfter: 0 };
    }

    // Re-insert to move to the back → the map is LRU-ordered by last request.
    buckets.delete(key);
    buckets.set(key, ent);
    while (buckets.size > maxKeys) {
      const victim = buckets.keys().next();
      if (victim.done) break;
      buckets.delete(victim.value);
    }
    return result;
  };
}
