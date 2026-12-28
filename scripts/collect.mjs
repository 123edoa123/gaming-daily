#!/usr/bin/env node
/**
 * GAMING DAILY – raccolta giornaliera.
 * Legge la libreria Steam, scarica Steam News + feed RSS, classifica, deduplica,
 * aggiorna lo storico in data/ e scrive lo stato dell'esecuzione (anche in caso di errore).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson, mergeNews } from './lib/store.mjs';
import { fetchLibrary, pickLibraryGames, fetchSteamNews } from './lib/steam.mjs';
import { fetchRssSource, buildGameMatcher } from './lib/rss.mjs';
import { mapLimit } from './lib/util.mjs';
import { runDeals } from './deals.mjs';
import { runTiktok } from './tiktok.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function run({ rootDir = ROOT, fetchImpl = globalThis.fetch, now = new Date(), env = process.env, log = console.log } = {}) {
  const cfg = await readJson(path.join(rootDir, 'config/config.json'), null);
  if (!cfg) throw new Error('config/config.json mancante o non valido');
  const L = cfg.limits || {};
  const dataDir = path.join(rootDir, 'data');
  const files = {
    news: path.join(dataDir, 'news.json'),
    status: path.join(dataDir, 'status.json'),
    library: path.join(dataDir, 'library.json'),
  };

  const runId = now.toISOString();
  const startedAt = Date.now();
  const errors = [];
  const sources = [];
  const opts = { timeoutMs: L.requestTimeoutMs || 15000, fetchImpl };

  const prevNews = await readJson(files.news, { items: [] });
  const prevStatus = await readJson(files.status, { runs: [] });
  const prevLibrary = await readJson(files.library, { games: [] });
  const manual = await readJson(path.join(rootDir, 'config/library-manual.json'), { games: [] });

  // 1) Libreria Steam (non blocca mai)
  const lib = await fetchLibrary({
    steamId: cfg.steamId,
    apiKey: (env.STEAM_API_KEY || '').trim(),
    manualGames: manual.games || [],
    cachedGames: prevLibrary.games || [],
    log,
    ...opts,
  });
  if (lib.method !== 'steam-api') {
    const first = lib.attempts.find((a) => a.method === 'steam-api');
    errors.push({ scope: 'Libreria Steam', message: `Steam Web API non disponibile (${first?.error}). Metodo usato: ${lib.method}.`, severity: lib.method === 'none' ? 'warning' : 'info' });
  }

  const libSet = new Set(lib.games.map((g) => g.appid));
  const monitoredLib = pickLibraryGames(lib.games, L.maxLibraryGames ?? 40, cfg.pinnedAppIds || []).map((g) => ({ ...g, inLibrary: true }));

  // 2) Giochi da interrogare su Steam News: libreria (prioritaria) + famosi
  const steamGames = new Map();
  for (const g of monitoredLib) steamGames.set(g.appid, g);
  for (const g of cfg.famousGames || []) {
    if (g.appid && !steamGames.has(g.appid)) steamGames.set(g.appid, { ...g, inLibrary: libSet.has(g.appid) });
  }

  const sinceMs = now.getTime() - (L.lookbackDays ?? 10) * 864e5;
  const steamResults = await mapLimit([...steamGames.values()], L.concurrency ?? 6, async (g) => {
    try {
      return { ok: true, items: await fetchSteamNews(g, { count: L.steamNewsPerGame ?? 8, sinceMs, inLibrary: g.inLibrary, ...opts }) };
    } catch (err) {
      return { ok: false, game: g.name, error: String(err.message || err) };
    }
  });
  const steamItems = steamResults.flatMap((r) => r.items || []);
  const steamFailed = steamResults.filter((r) => !r.ok);
  sources.push({
    name: 'Steam News API',
    ok: steamFailed.length < steamResults.length || steamResults.length === 0,
    items: steamItems.length,
    detail: `${steamResults.length - steamFailed.length}/${steamResults.length} giochi letti`,
    error: steamFailed.length ? `${steamFailed.length} giochi non letti (es. ${steamFailed[0].game}: ${steamFailed[0].error})` : null,
  });
  log(`Steam News: ${steamItems.length} notizie, ${steamFailed.length} errori su ${steamResults.length} giochi`);

  // 3) Feed RSS (fonti ufficiali e giornalistiche)
  const matcherGames = [
    ...lib.games.map((g) => ({ ...g, aliases: [], inLibrary: true })),
    ...(cfg.famousGames || []).map((g) => ({ ...g, inLibrary: libSet.has(g.appid) })),
  ];
  const matchGame = buildGameMatcher(matcherGames);
  const rssResults = await mapLimit(cfg.rssSources || [], L.concurrency ?? 6, async (src) => {
    try {
      const items = await fetchRssSource(src, { matchGame, sinceMs, maxItems: L.maxRssItemsPerSource, maxUnmatched: L.maxUnmatchedPerSource, ...opts });
      return { name: src.name, ok: true, items };
    } catch (err) {
      return { name: src.name, ok: false, items: [], error: String(err.message || err) };
    }
  });
  for (const r of rssResults) {
    sources.push({ name: r.name, ok: r.ok, items: r.items.length, error: r.error || null });
    log(`RSS ${r.name}: ${r.ok ? `${r.items.length} notizie` : `ERRORE ${r.error}`}`);
  }
  const rssItems = rssResults.flatMap((r) => r.items);

  // 4) Unione con lo storico (prima le fonti ufficiali, così vincono sui duplicati)
  const incoming = [...steamItems, ...rssItems].sort((a, b) => (b.sourceType === 'official') - (a.sourceType === 'official'));
  const failedSources = sources.filter((s) => !s.ok);
  for (const s of failedSources) errors.push({ scope: s.name, message: s.error, severity: 'warning' });
  if (steamFailed.length && sources[0].ok) errors.push({ scope: 'Steam News API', message: sources[0].error, severity: 'info' });

  const totalFailure = sources.length > 0 && failedSources.length === sources.length;
  let newsItems = prevNews.items || [];
  let added = [];
  if (!totalFailure) {
    ({ items: newsItems, added } = mergeNews(newsItems, incoming, { runId, now, historyDays: L.historyDays ?? 120, maxItems: L.maxHistoryItems ?? 3000 }));
    await writeJson(files.news, { updatedAt: runId, count: newsItems.length, items: newsItems });
    await writeJson(files.library, {
      updatedAt: runId,
      method: lib.method,
      profileUrl: `https://steamcommunity.com/profiles/${cfg.steamId}/`,
      displayName: cfg.displayName,
      monitored: monitoredLib.map((g) => g.appid),
      games: lib.games,
    });
  } else {
    errors.unshift({ scope: 'Aggiornamento', message: 'Tutte le fonti hanno fallito: conservo le notizie precedenti.', severity: 'error' });
  }

  const summary = {
    runId,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    durationSec: Math.round((Date.now() - startedAt) / 100) / 10,
    ok: !totalFailure,
    partial: !totalFailure && failedSources.length > 0,
    newCount: added.length,
    totalCount: newsItems.length,
    libraryMethod: lib.method,
    libraryCount: lib.games.length,
    trigger: env.GITHUB_EVENT_NAME || 'manual',
  };
  await writeJson(files.status, {
    timezone: cfg.timezone,
    dailyRunTime: cfg.dailyRunTime,
    lastRun: { ...summary, sources, errors, libraryAttempts: lib.attempts },
    lastSuccessAt: summary.ok ? summary.finishedAt : prevStatus.lastSuccessAt || null,
    lastSuccessRunId: summary.ok ? runId : prevStatus.lastSuccessRunId || null,
    runs: [summary, ...(prevStatus.runs || [])].slice(0, 30),
  });

  // 5) Offerte Steam: un errore qui non deve mai rompere la raccolta delle notizie
  try {
    await runDeals({ rootDir, fetchImpl, now, env, log, cfg });
  } catch (err) {
    log(`Offerte Steam: errore imprevisto (${err.message})`);
  }

  // 6) Video TikTok: stessa regola, un errore qui non blocca il resto
  try {
    await runTiktok({ rootDir, fetchImpl, now, log, cfg });
  } catch (err) {
    log(`Video TikTok: errore imprevisto (${err.message})`);
  }

  log(`Fatto: ${added.length} nuove notizie, ${newsItems.length} nello storico${summary.partial ? ' (con fonti non disponibili)' : ''}`);
  return summary;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  run()
    .then((s) => process.exit(s.ok ? 0 : 1))
    .catch((err) => {
      console.error('Errore fatale:', err);
      process.exit(1);
    });
}
