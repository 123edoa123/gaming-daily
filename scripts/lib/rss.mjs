import { XMLParser } from 'fast-xml-parser';
import { fetchWithTimeout, cleanText, excerpt, toIso, normalizeTitle, decodeEntities } from './util.mjs';
import { categorize } from './categorize.mjs';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: '#cdata',
  // Le entità vengono decodificate da noi: alcuni feed (es. Steam) superano il limite di sicurezza del parser.
  processEntities: false,
});

const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const txt = (x) => {
  if (x == null) return '';
  if (typeof x === 'string' || typeof x === 'number') return decodeEntities(String(x));
  if (Array.isArray(x)) return txt(x[0]);
  if (x['#cdata'] != null) return String(x['#cdata']);
  return decodeEntities(String(x['#text'] ?? ''));
};
const attr = (v) => (v == null ? v : decodeEntities(String(v)));

function pickLink(item) {
  if (typeof item.link === 'string') return attr(item.link).trim();
  for (const l of arr(item.link)) {
    if (typeof l === 'string') return attr(l).trim();
    if (l?.['@_href'] && (!l['@_rel'] || l['@_rel'] === 'alternate')) return attr(l['@_href']);
    if (l?.['#text']) return attr(l['#text']).trim();
  }
  const guid = txt(item.guid);
  return /^https?:\/\//.test(guid) ? guid : '';
}

function pickImage(item, html) {
  const media = arr(item['media:content']).concat(arr(item['media:thumbnail']));
  for (const m of media) if (m?.['@_url'] && !/\.(mp4|webm|mp3)(\?|$)/i.test(m['@_url'])) return attr(m['@_url']);
  for (const e of arr(item.enclosure)) if (e?.['@_url'] && /^image\//.test(e['@_type'] || 'image/')) return attr(e['@_url']);
  const m = /<img[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html);
  return m ? m[1] : null;
}

/** Converte un feed RSS 2.0 o Atom in elementi grezzi. */
export function parseFeed(xml) {
  const doc = parser.parse(xml);
  const raw = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? doc?.['rdf:RDF']?.item;
  return arr(raw).map((it) => {
    const html = txt(it['content:encoded']) || txt(it.description) || txt(it.content) || txt(it.summary);
    return {
      title: cleanText(txt(it.title)),
      link: pickLink(it),
      date: toIso(txt(it.pubDate) || txt(it.published) || txt(it.updated) || txt(it['dc:date'])),
      html,
      image: pickImage(it, html),
    };
  }).filter((x) => x.title && x.link);
}

/**
 * Costruisce un matcher che associa titolo/testo a un gioco noto.
 * I nomi più lunghi vengono provati prima (es. "Path of Exile 2" prima di "Path of Exile").
 */
export function buildGameMatcher(games) {
  const entries = [];
  for (const g of games) {
    for (const n of [g.name, ...(g.aliases || [])]) {
      const norm = normalizeTitle(n);
      if (norm.length < 3) continue;
      // Nomi corti o generici (es. "Rust", "Dota") richiedono la corrispondenza nel titolo.
      entries.push({ norm, game: g, strict: norm.length < 6 });
    }
  }
  entries.sort((a, b) => b.norm.length - a.norm.length);
  return (title, body = '') => {
    const t = ` ${normalizeTitle(title)} `;
    const b = ` ${normalizeTitle(body).slice(0, 400)} `;
    for (const e of entries) if (t.includes(` ${e.norm} `)) return e.game;
    for (const e of entries) if (!e.strict && b.includes(` ${e.norm} `)) return e.game;
    return null;
  };
}

/** Scarica un feed e restituisce notizie normalizzate già filtrate. */
export async function fetchRssSource(src, { matchGame, sinceMs, maxItems = 40, maxUnmatched = 4, timeoutMs, fetchImpl }) {
  const res = await fetchWithTimeout(src.url, { timeoutMs, fetchImpl, headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } });
  const xml = await res.text();
  const items = parseFeed(xml).slice(0, maxItems);
  if (!items.length && !/<(rss|feed|rdf)/i.test(xml)) throw new Error('la risposta non è un feed RSS/Atom valido');

  const out = [];
  let unmatched = 0;
  for (const it of items) {
    const published = it.date ? new Date(it.date).getTime() : NaN;
    if (!Number.isFinite(published) || published < sinceMs || published > Date.now() + 864e5) continue;
    const bodyText = cleanText(it.html);
    const game = matchGame(it.title, bodyText);
    if (!game) {
      // Le notizie non legate a giochi noti vengono tenute con parsimonia e solo da fonti ufficiali o se molto rilevanti.
      if (src.type !== 'official' || unmatched >= maxUnmatched) continue;
      unmatched++;
    }
    out.push({
      title: it.title,
      game: game ? game.name : 'Generale',
      appid: game?.appid || null,
      summary: excerpt(it.html, 300),
      publishedAt: it.date,
      url: it.link,
      source: src.name,
      sourceType: src.type === 'official' ? 'official' : 'press',
      category: categorize(it.title, bodyText),
      image: it.image || (game?.appid ? `https://cdn.akamai.steamstatic.com/steam/apps/${game.appid}/header.jpg` : null),
      inLibrary: !!game?.inLibrary,
      origin: 'rss',
    });
  }
  return out;
}
