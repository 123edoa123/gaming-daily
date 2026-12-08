import { createHash } from 'node:crypto';

/** fetch con timeout e un retry su errori di rete / 5xx / 429. */
export async function fetchWithTimeout(url, { timeoutMs = 15000, retries = 1, fetchImpl = globalThis.fetch, headers = {} } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'GamingDaily/1.0 (+https://github.com; personal news reader)',
          'Accept-Language': 'en-US,en;q=0.9,it;q=0.8',
          ...headers,
        },
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
      } else if (!res.ok) {
        throw Object.assign(new Error(`HTTP ${res.status}`), { noRetry: true });
      } else {
        return res;
      }
    } catch (err) {
      lastErr = err.name === 'AbortError' ? new Error(`timeout dopo ${timeoutMs} ms`) : err;
      if (err.noRetry) break;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < retries) await sleep(1500 * (attempt + 1));
  }
  throw lastErr;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Esegue fn su ogni elemento con concorrenza limitata. Restituisce i risultati nello stesso ordine. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

export function hash(str) {
  return createHash('sha1').update(String(str)).digest('hex').slice(0, 16);
}

/** URL normalizzato per deduplicare (senza tracking, frammenti e slash finali). */
export function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|ref$|fbclid|gclid|mc_)/i.test(p)) u.searchParams.delete(p);
    }
    u.protocol = 'https:';
    u.hostname = u.hostname.replace(/^www\./, '');
    return u.toString().replace(/\/$/, '');
  } catch {
    return String(url || '').trim();
  }
}

export function normalizeTitle(t) {
  return String(t || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export function decodeEntities(s) {
  return String(s || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Rimuove HTML e BBCode di Steam e restituisce testo pulito. */
export function cleanText(s) {
  let t = String(s || '');
  t = t.replace(/<!\[CDATA\[|\]\]>/g, '');
  t = t.replace(/\[(img|previewyoutube|video)[^\]]*\][\s\S]*?\[\/\1\]/gi, ' ');
  t = t.replace(/\{STEAM_CLAN_IMAGE\}\S*/g, ' ');
  t = t.replace(/\[\/?[a-z0-9*]+(=[^\]]*)?\]/gi, ' ');
  t = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ');
  t = t.replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, '. ');
  t = t.replace(/<[^>]+>/g, ' ');
  t = decodeEntities(decodeEntities(t));
  t = t.replace(/https?:\/\/\S+/g, ' ');
  t = t.replace(/\s*\.\s*(\.\s*)+/g, '. ');
  t = t.replace(/\s+/g, ' ').trim();
  t = t.replace(/^[.\s]+/, '');
  return t;
}

/** Riassunto estrattivo: primi caratteri del testo originale, troncati su confine di parola. */
export function excerpt(text, max = 280) {
  const t = cleanText(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:–-]+$/, '') + '…';
}

export function toIso(d) {
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Ora locale "HH:MM" e offset in minuti per un fuso orario. */
export function zonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset',
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const m = /GMT([+-]\d+)?(?::(\d+))?/.exec(parts.timeZoneName || '');
  const offsetMin = m && m[1] ? Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] || 0) : 0;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    offsetMin,
  };
}
