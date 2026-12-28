#!/usr/bin/env node
/**
 * GAMING DAILY – video TikTok.
 * Legge i video più recenti dal riquadro pubblico del profilo (tiktok.com/embed/@utente, nessuna chiave richiesta),
 * li aggiunge a quelli già noti e scrive data/tiktok.json. Nel repository finiscono solo link e testi, mai i video.
 * Non lancia mai eccezioni verso collect.mjs: se TikTok non risponde conserva l'elenco precedente.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson } from './lib/store.mjs';
import { fetchWithTimeout } from './lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULTS = { enabled: true, username: '', titles: {}, extraVideos: [], hide: [] };
const MAX_PINNED = 3; // TikTok permette di fissare in alto fino a 3 video, anche vecchi

const profileUrl = (user) => `https://www.tiktok.com/@${user}`;
const videoUrl = (user, id) => `${profileUrl(user)}/video/${id}`;
const num = (v) => (Number.isFinite(v) ? v : null);

/** I primi 32 bit dell'ID di un video TikTok sono la data di pubblicazione in secondi. */
export function dateFromId(id) {
  return new Date(Number(BigInt(id) >> 32n) * 1000).toISOString();
}

/** "Testo del video 👀 #gta6 #steam" -> { title: "Testo del video 👀", tags: ["gta6", "steam"] } */
export function splitDescription(desc) {
  const text = String(desc || '');
  const tags = [...text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]);
  const title = text.replace(/#[\p{L}\p{N}_]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return { title, tags: [...new Set(tags)] };
}

/** Le copertine di TikTok sono link firmati con scadenza (parametro x-expires, in secondi). */
export function coverExpiry(url) {
  const m = /[?&]x-expires=(\d+)/.exec(String(url || ''));
  return m ? new Date(Number(m[1]) * 1000).toISOString() : null;
}

/** HTML di tiktok.com/embed/@utente -> { profile, videos }. Lancia un errore se il formato non è leggibile. */
export function parseEmbed(html, username) {
  const raw = /<script[^>]*id="__FRONTITY_CONNECT_STATE__"[^>]*>([\s\S]*?)<\/script>/.exec(String(html || ''))?.[1];
  if (!raw) throw new Error('dati del profilo non trovati (formato della pagina cambiato?)');
  const page = Object.values(JSON.parse(raw)?.source?.data || {}).find((d) => d && Array.isArray(d.videoList));
  if (!page) throw new Error('elenco dei video non trovato (formato della pagina cambiato?)');
  const u = page.userInfo || {};
  if (String(u.uniqueId || '').toLowerCase() !== username.toLowerCase()) throw new Error(`il profilo ricevuto non è @${username}`);

  const videos = page.videoList
    .filter((v) => v && /^\d+$/.test(v.id) && !v.privateItem)
    .map((v) => ({
      id: String(v.id),
      url: videoUrl(username, v.id),
      ...splitDescription(v.desc),
      publishedAt: dateFromId(v.id),
      views: num(v.playCount),
      cover: /^https:\/\//.test(v.coverUrl || '') ? v.coverUrl : null,
      coverExpiresAt: coverExpiry(v.coverUrl),
    }));
  return { profile: { nickname: u.nickname || username, followers: num(u.followerCount) }, videos };
}

/**
 * Unisce i video appena letti a quelli già noti. TikTok mostra solo i più recenti, quindi quelli vecchi restano.
 * Un video noto che manca pur essendo più recente di altri (più di quanti se ne possano fissare in alto)
 * è stato eliminato o reso privato: viene tolto.
 */
export function mergeVideos(known, fresh) {
  const freshIds = new Set(fresh.map((v) => v.id));
  const kept = known.filter((v) => {
    if (freshIds.has(v.id)) return false;
    const older = fresh.filter((f) => BigInt(f.id) < BigInt(v.id)).length;
    return older <= MAX_PINNED;
  });
  return [...fresh, ...kept];
}

/** Applica le scelte fatte a mano in config/config.json: video aggiunti, titoli riscritti, video nascosti. */
export function applyConfig(videos, { username, titles = {}, extraVideos = [], hide = [] }) {
  const byId = new Map(videos.map((v) => [v.id, v]));
  for (const extra of extraVideos) {
    const e = typeof extra === 'string' ? { url: extra } : extra || {};
    const id = /\/video\/(\d+)/.exec(e.url || '')?.[1];
    if (!id || byId.has(id)) continue;
    byId.set(id, { id, url: videoUrl(username, id), ...splitDescription(e.title), publishedAt: dateFromId(id), views: null, cover: null, coverExpiresAt: null });
  }
  const hidden = new Set(hide.map(String));
  return [...byId.values()]
    .filter((v) => !hidden.has(v.id))
    .map((v) => (titles[v.id] ? { ...v, title: titles[v.id] } : v))
    .sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
}

export async function runTiktok({ rootDir = ROOT, fetchImpl = globalThis.fetch, now = new Date(), log = console.log, cfg } = {}) {
  const config = cfg || (await readJson(path.join(rootDir, 'config/config.json'), {}));
  const o = { ...DEFAULTS, ...(config.tiktok || {}) };
  if (!o.enabled || !o.username) return { ok: true, skipped: true };

  const file = path.join(rootDir, 'data/tiktok.json');
  const prev = await readJson(file, { updatedAt: null, items: [] });
  let items = prev.items || [];
  let profile = { nickname: prev.nickname || o.username, followers: prev.followers ?? null };
  let error = null;

  try {
    const res = await fetchWithTimeout(`https://www.tiktok.com/embed/@${encodeURIComponent(o.username)}`, { timeoutMs: config.limits?.requestTimeoutMs || 15000, fetchImpl });
    const read = parseEmbed(await res.text(), o.username);
    if (!read.videos.length) throw new Error('nessun video ricevuto');
    items = mergeVideos(items, read.videos);
    profile = read.profile;
  } catch (err) {
    error = String(err.message || err);
  }

  const ok = !error;
  items = applyConfig(items, o);
  await writeJson(file, {
    updatedAt: ok ? now.toISOString() : prev.updatedAt,
    username: o.username,
    profileUrl: profileUrl(o.username),
    ...profile,
    count: items.length,
    items,
    lastRun: { at: now.toISOString(), ok, error },
  });
  log(`Video TikTok: ${ok ? `${items.length} video` : `ERRORE, conservato l'elenco precedente (${error})`}`);
  return { ok, count: items.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runTiktok().then((r) => process.exit(r.ok ? 0 : 1)).catch((e) => { console.error(e); process.exit(1); });
}
