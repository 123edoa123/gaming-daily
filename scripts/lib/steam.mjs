import { XMLParser } from 'fast-xml-parser';
import { fetchWithTimeout, excerpt, cleanText, hash, toIso } from './util.mjs';
import { categorize } from './categorize.mjs';

export const headerImage = (appid) => `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/header.jpg`;
export const capsuleImage = (appid) => `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/library_600x900.jpg`;
export const storeUrl = (appid) => `https://store.steampowered.com/app/${appid}/`;

function normGame(g, source) {
  const appid = Number(g.appid ?? g.appID);
  if (!appid) return null;
  return {
    appid,
    name: String(g.name || `App ${appid}`).trim(),
    playtimeMinutes: Number(g.playtime_forever ?? g.playtimeMinutes ?? 0) || 0,
    playtime2Weeks: Number(g.playtime_2weeks ?? 0) || 0,
    lastPlayed: g.rtime_last_played ? toIso(g.rtime_last_played * 1000) : (g.lastPlayed || null),
    image: headerImage(appid),
    capsule: capsuleImage(appid),
    storeUrl: storeUrl(appid),
    source,
  };
}

/**
 * Recupera la libreria con una catena di fallback; non lancia mai eccezioni.
 * 1) Steam Web API GetOwnedGames (serve STEAM_API_KEY + dettagli di gioco pubblici)
 * 2) XML pubblico della community (funziona solo per alcuni profili pubblici)
 * 3) config/library-manual.json
 * 4) ultima libreria salvata (cache)
 */
export async function fetchLibrary({ steamId, apiKey, manualGames = [], cachedGames = [], timeoutMs, fetchImpl, log = () => {} }) {
  const attempts = [];

  if (apiKey) {
    try {
      const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(apiKey)}&steamid=${steamId}&include_appinfo=1&include_played_free_games=1&format=json`;
      const res = await fetchWithTimeout(url, { timeoutMs, fetchImpl });
      const json = await res.json();
      const games = (json?.response?.games || []).map((g) => normGame(g, 'steam-api')).filter(Boolean);
      if (games.length) {
        log(`Libreria Steam: ${games.length} giochi da Steam Web API`);
        return { games, method: 'steam-api', attempts: [...attempts, { method: 'steam-api', ok: true }] };
      }
      attempts.push({ method: 'steam-api', ok: false, error: 'risposta vuota: profilo o "Dettagli di gioco" probabilmente privati' });
    } catch (err) {
      attempts.push({ method: 'steam-api', ok: false, error: String(err.message || err).replace(apiKey, '***') });
    }
  } else {
    attempts.push({ method: 'steam-api', ok: false, error: 'STEAM_API_KEY non configurata' });
  }

  try {
    const url = `https://steamcommunity.com/profiles/${steamId}/games/?tab=all&xml=1`;
    const res = await fetchWithTimeout(url, { timeoutMs, fetchImpl });
    const xml = await res.text();
    const doc = new XMLParser({ ignoreAttributes: true }).parse(xml);
    let list = doc?.gamesList?.games?.game;
    if (list && !Array.isArray(list)) list = [list];
    const games = (list || [])
      .map((g) => normGame({ appid: g.appID, name: cleanText(g.name), playtime_forever: Math.round(Number(g.hoursOnRecord || 0) * 60) }, 'community-xml'))
      .filter(Boolean);
    if (games.length) {
      log(`Libreria Steam: ${games.length} giochi da XML community`);
      return { games, method: 'community-xml', attempts: [...attempts, { method: 'community-xml', ok: true }] };
    }
    attempts.push({ method: 'community-xml', ok: false, error: doc?.gamesList?.error || 'nessun gioco nella risposta' });
  } catch (err) {
    attempts.push({ method: 'community-xml', ok: false, error: String(err.message || err) });
  }

  const manual = manualGames.map((g) => normGame(g, 'manual')).filter(Boolean);
  if (manual.length) {
    log(`Libreria: ${manual.length} giochi da config/library-manual.json`);
    return { games: manual, method: 'manual', attempts: [...attempts, { method: 'manual', ok: true }] };
  }
  attempts.push({ method: 'manual', ok: false, error: 'config/library-manual.json vuoto' });

  if (cachedGames.length) {
    log(`Libreria: uso la copia salvata (${cachedGames.length} giochi)`);
    return { games: cachedGames, method: 'cache', attempts: [...attempts, { method: 'cache', ok: true }] };
  }

  log('Libreria non disponibile: proseguo solo con giochi famosi e fonti generali');
  return { games: [], method: 'none', attempts };
}

/** Sceglie i giochi della libreria da monitorare: giocati di recente, poi per ore di gioco. */
export function pickLibraryGames(games, max, pinned = []) {
  const pinnedSet = new Set(pinned.map(Number));
  const score = (g) => {
    const recent = g.lastPlayed ? Date.now() - new Date(g.lastPlayed).getTime() : Infinity;
    return (pinnedSet.has(g.appid) ? 1e12 : 0) + (g.playtime2Weeks > 0 ? 1e10 : 0) + (recent < 180 * 864e5 ? 1e9 - recent / 1e3 : 0) + g.playtimeMinutes;
  };
  return [...games].sort((a, b) => score(b) - score(a)).slice(0, max);
}

/** Prima immagine di un annuncio Steam ({STEAM_CLAN_IMAGE} o URL diretto). */
export function steamContentImage(contents) {
  const s = String(contents || '');
  const clan = /\{STEAM_CLAN_IMAGE\}(\/[^\s\[\]"<]+\.(?:png|jpe?g|gif|webp))/i.exec(s);
  if (clan) return `https://clan.akamai.steamstatic.com/images${clan[1]}`;
  const img = /\[img[^\]]*\](https?:\/\/[^\[\s]+)\[\/img\]/i.exec(s) || /<img[^>]+src="(https?:\/\/[^"]+)"/i.exec(s);
  return img ? img[1] : null;
}

/** Notizie Steam di un gioco (endpoint pubblico, nessuna chiave richiesta). */
export async function fetchSteamNews(game, { count = 8, sinceMs, timeoutMs, fetchImpl, inLibrary = false }) {
  const url = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${game.appid}&count=${count}&maxlength=0&format=json`;
  const res = await fetchWithTimeout(url, { timeoutMs, fetchImpl });
  const json = await res.json();
  const items = json?.appnews?.newsitems || [];
  return items
    .filter((it) => it && it.title && it.url && it.date * 1000 >= sinceMs)
    .map((it) => {
      const official = it.feed_type === 1 || it.feedname === 'steam_community_announcements';
      const body = it.contents || '';
      return {
        id: `steam-${it.gid}`,
        title: cleanText(it.title),
        game: game.name,
        appid: game.appid,
        summary: excerpt(body, 300),
        publishedAt: toIso(it.date * 1000),
        url: it.url,
        source: official ? 'Steam News (ufficiale)' : (it.feedlabel || 'Steam News'),
        sourceType: official ? 'official' : 'press',
        category: categorize(cleanText(it.title), cleanText(body), { steamOfficial: official }),
        image: steamContentImage(body) || headerImage(game.appid),
        inLibrary,
        origin: 'steam',
        _hashKey: hash(it.url),
      };
    });
}
