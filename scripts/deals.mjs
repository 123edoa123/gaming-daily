#!/usr/bin/env node
/**
 * GAMING DAILY – offerte Steam.
 * Legge le promozioni dallo store pubblico di Steam (nessuna chiave richiesta),
 * segna i giochi già posseduti e scrive data/deals.json.
 * Non lancia mai eccezioni verso collect.mjs: se Steam non risponde conserva le offerte precedenti.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson } from './lib/store.mjs';
import { fetchWithTimeout, decodeEntities, cleanText, toIso, sleep } from './lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULTS = { enabled: true, country: 'it', language: 'italian', searchPages: 3, pageSize: 50, minDiscount: 10, maxItems: 300 };

const storeUrl = (id) => `https://store.steampowered.com/app/${id}/`;
const headerImg = (id) => `https://cdn.akamai.steamstatic.com/steam/apps/${id}/header.jpg`;

/** "59,99€" / "€59.99" / "1.299,00 €" -> centesimi. */
export function parsePriceString(s) {
  let t = decodeEntities(String(s || '')).replace(/[^\d.,]/g, '');
  if (!t) return null;
  const lastComma = t.lastIndexOf(','), lastDot = t.lastIndexOf('.');
  if (lastComma > lastDot) t = t.replace(/\./g, '').replace(',', '.');
  else if (lastDot > lastComma && lastComma !== -1) t = t.replace(/,/g, '');
  else if (lastComma === -1 && lastDot !== -1 && t.length - lastDot - 1 === 3) t = t.replace('.', '');
  const n = parseFloat(t);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function makeDeal({ appid, name, discountPercent, originalPrice, finalPrice, currency, image, endsAt, platforms, source }) {
  const pct = Number(discountPercent) || 0;
  let fin = Number.isFinite(finalPrice) ? finalPrice : null;
  let orig = Number.isFinite(originalPrice) && originalPrice > 0 ? originalPrice : null;
  if (fin == null || pct <= 0) return null;
  if (orig == null || orig < fin) orig = Math.round(fin / (1 - pct / 100));
  return {
    appid: Number(appid),
    name: cleanText(name) || `App ${appid}`,
    discountPercent: pct,
    originalPrice: orig,
    finalPrice: fin,
    currency: currency || 'EUR',
    image: image || headerImg(appid),
    url: storeUrl(appid),
    endsAt: endsAt || null,
    platforms: platforms || [],
    source,
  };
}

/** Risposta di /api/featuredcategories: sezioni con { items: [...] }. */
export function parseFeatured(json) {
  const out = [];
  if (!json || typeof json !== 'object') return out;
  for (const sec of Object.values(json)) {
    if (!sec || !Array.isArray(sec.items)) continue;
    for (const it of sec.items) {
      if (!it || !it.id || (it.type != null && it.type !== 0)) continue;
      if (!it.discounted && !(it.discount_percent > 0)) continue;
      const platforms = [it.windows_available && 'windows', it.mac_available && 'mac', it.linux_available && 'linux'].filter(Boolean);
      const d = makeDeal({
        appid: it.id,
        name: it.name,
        discountPercent: it.discount_percent,
        originalPrice: it.original_price,
        finalPrice: it.final_price,
        currency: it.currency,
        image: it.header_image,
        endsAt: it.discount_expiration ? toIso(it.discount_expiration * 1000) : null,
        platforms,
        source: 'featured',
      });
      if (d) out.push(d);
    }
  }
  return out;
}

/** HTML restituito da /search/results (campo results_html). */
export function parseSearchHtml(html) {
  const out = [];
  const rows = String(html || '').match(/<a\b[^>]*search_result_row[^>]*>[\s\S]*?<\/a>/g) || [];
  for (const row of rows) {
    const id = /data-ds-appid="(\d+)"/.exec(row)?.[1];
    if (!id) continue; // salta bundle e pacchetti ("123,456")
    const name = /<span class="title">([\s\S]*?)<\/span>/.exec(row)?.[1];
    const pct = Number(/data-discount="(\d+)"/.exec(row)?.[1] || /discount_pct">\s*-?(\d+)%/.exec(row)?.[1] || 0);
    let fin = Number(/data-price-final="(\d+)"/.exec(row)?.[1]);
    if (!Number.isFinite(fin)) fin = parsePriceString(/discount_final_price">([^<]*)</.exec(row)?.[1]);
    const orig = parsePriceString(/discount_original_price">([^<]*)</.exec(row)?.[1]);
    const platforms = ['win', 'mac', 'linux'].filter((p) => new RegExp(`platform_img ${p}`).test(row)).map((p) => (p === 'win' ? 'windows' : p));
    const d = makeDeal({ appid: id, name, discountPercent: pct, originalPrice: orig, finalPrice: fin, platforms, source: 'search' });
    if (d) out.push(d);
  }
  return out;
}

/** Unisce le fonti per appid: i dati di "featured" (scadenza, immagine) hanno la precedenza. */
export function mergeDeals(lists) {
  const byId = new Map();
  for (const list of lists) {
    for (const d of list) {
      const prev = byId.get(d.appid);
      if (!prev) byId.set(d.appid, { ...d });
      else for (const k of ['endsAt', 'platforms']) if (!prev[k] || !prev[k].length) prev[k] = d[k];
    }
  }
  return [...byId.values()];
}

export async function runDeals({ rootDir = ROOT, fetchImpl = globalThis.fetch, now = new Date(), env = process.env, log = console.log, cfg } = {}) {
  const config = cfg || (await readJson(path.join(rootDir, 'config/config.json'), {}));
  const o = { ...DEFAULTS, ...(config.deals || {}) };
  const file = path.join(rootDir, 'data/deals.json');
  const prev = await readJson(file, { updatedAt: null, items: [] });
  if (!o.enabled) return { ok: true, skipped: true };

  const library = await readJson(path.join(rootDir, 'data/library.json'), { games: [] });
  const owned = new Set((library.games || []).map((g) => g.appid));
  const opts = { timeoutMs: config.limits?.requestTimeoutMs || 15000, fetchImpl };
  const sources = [];
  const errors = [];
  const lists = [];

  try {
    const url = `https://store.steampowered.com/api/featuredcategories?cc=${o.country}&l=${o.language}`;
    const json = await (await fetchWithTimeout(url, opts)).json();
    const items = parseFeatured(json);
    lists.push(items);
    sources.push({ name: 'Steam – offerte in evidenza', ok: true, items: items.length });
  } catch (err) {
    sources.push({ name: 'Steam – offerte in evidenza', ok: false, items: 0, error: String(err.message || err) });
  }

  for (let page = 0; page < o.searchPages; page++) {
    const name = `Steam – ricerca offerte (pagina ${page + 1})`;
    try {
      const url = `https://store.steampowered.com/search/results/?query&start=${page * o.pageSize}&count=${o.pageSize}&sort_by=Reviews_DESC&specials=1&infinite=1&cc=${o.country}&l=${o.language}`;
      const json = await (await fetchWithTimeout(url, opts)).json();
      const items = parseSearchHtml(json?.results_html);
      if (!items.length) throw new Error('nessun risultato leggibile (formato della pagina cambiato?)');
      lists.push(items);
      sources.push({ name, ok: true, items: items.length });
    } catch (err) {
      sources.push({ name, ok: false, items: 0, error: String(err.message || err) });
      break; // se una pagina fallisce, le successive falliranno quasi sicuramente
    }
    if (page < o.searchPages - 1) await sleep(800);
  }

  for (const s of sources.filter((x) => !x.ok)) errors.push({ scope: s.name, message: s.error, severity: 'warning' });

  const items = mergeDeals(lists)
    .filter((d) => d.discountPercent >= o.minDiscount)
    .map((d) => ({ ...d, owned: owned.has(d.appid) }))
    .sort((a, b) => b.discountPercent - a.discountPercent || a.finalPrice - b.finalPrice)
    .slice(0, o.maxItems);

  const anyOk = sources.some((s) => s.ok);
  const ok = anyOk && items.length > 0;
  if (!ok) errors.unshift({ scope: 'Offerte', message: anyOk ? 'Nessuna offerta trovata: conservo quelle precedenti.' : 'Steam non ha risposto: conservo le offerte precedenti.', severity: 'error' });

  await writeJson(file, {
    updatedAt: ok ? now.toISOString() : prev.updatedAt,
    country: o.country,
    count: ok ? items.length : (prev.items || []).length,
    items: ok ? items : prev.items || [],
    lastRun: { at: now.toISOString(), ok, partial: ok && errors.length > 0, sources, errors },
  });
  log(`Offerte Steam: ${ok ? `${items.length} offerte` : 'ERRORE, conservate le precedenti'}${errors.length && ok ? ' (alcune fonti non disponibili)' : ''}`);
  return { ok, count: items.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runDeals().then((r) => process.exit(r.ok ? 0 : 1)).catch((e) => { console.error(e); process.exit(1); });
}
