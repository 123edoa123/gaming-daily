import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../scripts/collect.mjs';
import { categorize } from '../scripts/lib/categorize.mjs';
import { cleanText, excerpt, normalizeUrl } from '../scripts/lib/util.mjs';
import { parseFeed, buildGameMatcher } from '../scripts/lib/rss.mjs';
import { mergeNews } from '../scripts/lib/store.mjs';
import { shouldRun } from '../scripts/should-run.mjs';
import { steamContentImage } from '../scripts/lib/steam.mjs';
import { NOW, mockFetch, testConfig, rssFeed, atomFeed } from './helpers.mjs';

async function sandbox(config = testConfig, manual = { games: [] }) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gd-'));
  await mkdir(path.join(dir, 'config'), { recursive: true });
  await writeFile(path.join(dir, 'config/config.json'), JSON.stringify(config));
  await writeFile(path.join(dir, 'config/library-manual.json'), JSON.stringify(manual));
  await cp(new URL('../data', import.meta.url), path.join(dir, 'data'), { recursive: true });
  return dir;
}
const read = async (dir, f) => JSON.parse(await readFile(path.join(dir, 'data', f), 'utf8'));
const quiet = () => {};

test('categorize: regole principali EN/IT', () => {
  assert.equal(categorize('Hotfix 1.2.1'), 'hotfix');
  assert.equal(categorize('Scheduled maintenance tonight'), 'server');
  assert.equal(categorize('New DLC: Shadow of the Erdtree'), 'dlc');
  assert.equal(categorize('Season 5 Battle Pass'), 'eventi');
  assert.equal(categorize('Ranked matchmaking changes'), 'multiplayer');
  assert.equal(categorize('GTA VI release date announced'), 'uscite');
  assert.equal(categorize('Patch 2.0 notes'), 'patch');
  assert.equal(categorize('Aggiornamento 1.5 disponibile'), 'patch');
  assert.equal(categorize('Note della patch 3.1'), 'patch');
  assert.equal(categorize('Developer blog: our roadmap'), 'sviluppatori');
  assert.equal(categorize('Some random headline'), 'notizie');
  assert.equal(categorize('Some random headline', '', { steamOfficial: true }), 'sviluppatori');
});

test('cleanText rimuove BBCode Steam e HTML', () => {
  const t = cleanText('[img]{STEAM_CLAN_IMAGE}/1/a.png[/img][h1]Title[/h1] <b>Bold</b> &amp; more [url=https://x]x[/url]');
  assert.equal(t, 'Title Bold & more x');
  assert.ok(excerpt('word '.repeat(200), 50).endsWith('…'));
  assert.equal(steamContentImage('[img]{STEAM_CLAN_IMAGE}/123/abc.png[/img]'), 'https://clan.akamai.steamstatic.com/images/123/abc.png');
});

test('parseFeed legge RSS 2.0 e Atom', () => {
  const rss = parseFeed(rssFeed);
  assert.equal(rss.length, 4);
  assert.equal(rss[0].title, 'Test Shooter servers down for scheduled maintenance');
  assert.equal(rss[0].image, 'https://img.example.com/ts.jpg');
  const atom = parseFeed(atomFeed);
  assert.equal(atom.length, 1);
  assert.equal(atom[0].link, 'https://blog.example.com/showcase');
});

test('matcher: nomi corti solo nel titolo, nomi lunghi prima', () => {
  const m = buildGameMatcher([{ name: 'Path of Exile' }, { name: 'Path of Exile 2' }, { name: 'Rust' }]);
  assert.equal(m('Path of Exile 2 patch notes').name, 'Path of Exile 2');
  assert.equal(m('Something', 'body mentions rust in passing'), null);
  assert.equal(m('Rust update').name, 'Rust');
});

test('mergeNews deduplica per id, URL e titolo, e conserva lo storico', () => {
  const now = NOW;
  const a = { id: 'steam-1', title: 'Patch 1', game: 'G', url: 'https://a.com/x?utm_source=1', publishedAt: now.toISOString(), sourceType: 'official' };
  const r1 = mergeNews([], [a], { runId: 'r1', now });
  assert.equal(r1.added.length, 1);
  const dupUrl = { title: 'Different title', game: 'G', url: 'https://www.a.com/x', publishedAt: now.toISOString() };
  const dupTitle = { title: 'PATCH 1!', game: 'G', url: 'https://other.com/y', publishedAt: now.toISOString() };
  const fresh = { title: 'Patch 2', game: 'G', url: 'https://a.com/z', publishedAt: now.toISOString() };
  const r2 = mergeNews(r1.items, [dupUrl, dupTitle, fresh], { runId: 'r2', now });
  assert.equal(r2.added.length, 1);
  assert.equal(r2.items.length, 2);
  assert.equal(r2.items.find((x) => x.id === 'steam-1').runId, 'r1');
  const old = { id: 'old', title: 'Old', game: 'G', url: 'https://a.com/old', publishedAt: new Date(now - 200 * 864e5).toISOString() };
  const r3 = mergeNews([old, ...r2.items], [], { runId: 'r3', now, historyDays: 120 });
  assert.ok(!r3.items.some((x) => x.id === 'old'));
  assert.equal(normalizeUrl('http://www.a.com/x/?utm_medium=y#top'), 'https://a.com/x');
});

test('shouldRun: 15:30 Roma con ora solare e legale', () => {
  const winter = new Date('2026-12-08T14:42:00Z'); // ritardo di 12 minuti
  assert.equal(shouldRun('30 14 * * *', winter), true);
  assert.equal(shouldRun('30 13 * * *', winter), false);
  const summer = new Date('2026-07-08T13:35:00Z');
  assert.equal(shouldRun('30 13 * * *', summer), true);
  assert.equal(shouldRun('30 14 * * *', summer), false);
  assert.equal(shouldRun('', winter), true);
});

test('run completo: libreria via API, notizie, dedup, errori fonte', async () => {
  const dir = await sandbox();
  const fetchImpl = mockFetch();
  const s = await run({ rootDir: dir, fetchImpl, now: NOW, env: { STEAM_API_KEY: 'SECRETKEY' }, log: quiet });

  assert.equal(s.ok, true);
  assert.equal(s.partial, true); // Broken Feed fallisce
  assert.equal(s.libraryMethod, 'steam-api');
  const news = await read(dir, 'news.json');
  const titles = news.items.map((n) => n.title);

  // Notizie vecchie escluse, notizia non legata a giochi da stampa esclusa, Atom ufficiale tenuta
  assert.ok(!titles.includes('Very old patch'));
  assert.ok(!titles.includes('Best gaming chairs of the year'));
  assert.ok(titles.includes('Announcing our holiday showcase'));
  // "Counter-Strike 2 Update" presente una sola volta (Steam ufficiale vince sulla stampa)
  const cs = news.items.filter((n) => n.title === 'Counter-Strike 2 Update');
  assert.equal(cs.length, 1);
  assert.equal(cs[0].sourceType, 'official');

  const hot = news.items.find((n) => n.id === 'steam-g1');
  assert.equal(hot.category, 'hotfix');
  assert.equal(hot.game, 'Test Shooter');
  assert.equal(hot.inLibrary, true);
  assert.equal(hot.image, 'https://clan.akamai.steamstatic.com/images/123/abc.png');
  assert.ok(hot.summary.startsWith('Balance We reduced the damage of the SMG & fixed crashes'));
  for (const n of news.items) {
    for (const k of ['title', 'game', 'publishedAt', 'url', 'category', 'source']) assert.ok(n[k], `${k} mancante in ${n.title}`);
  }
  const maint = news.items.find((n) => n.url.includes('ts-maint'));
  assert.equal(maint.category, 'server');
  assert.equal(maint.inLibrary, true);

  // Solo i 2 giochi più rilevanti della libreria + famosi con appid
  const steamCalls = fetchImpl.calls.filter((u) => u.includes('GetNewsForApp')).map((u) => new URL(u).searchParams.get('appid')).sort();
  assert.deepEqual(steamCalls, ['1001', '1002', '252490', '730']);

  const status = await read(dir, 'status.json');
  assert.ok(status.lastRun.errors.some((e) => e.scope === 'Broken Feed'));
  assert.ok(!JSON.stringify(status).includes('SECRETKEY'), 'la chiave API non deve finire nei dati pubblici');
  const lib = await read(dir, 'library.json');
  assert.equal(lib.games.length, 3);
  assert.deepEqual(lib.monitored, [1001, 1002]);

  // Seconda esecuzione: nessun duplicato, nessuna notizia nuova
  const s2 = await run({ rootDir: dir, fetchImpl: mockFetch(), now: new Date(NOW.getTime() + 864e5), env: { STEAM_API_KEY: 'SECRETKEY' }, log: quiet });
  assert.equal(s2.newCount, 0);
  assert.equal(s2.totalCount, s.totalCount);
  const status2 = await read(dir, 'status.json');
  assert.equal(status2.runs.length, 2);
});

test('libreria privata e senza chiave: fallback senza bloccare', async () => {
  const dir = await sandbox();
  const s = await run({ rootDir: dir, fetchImpl: mockFetch(), now: NOW, env: {}, log: quiet });
  assert.equal(s.ok, true);
  assert.equal(s.libraryMethod, 'none');
  const news = await read(dir, 'news.json');
  assert.ok(news.items.some((n) => n.game === 'Counter-Strike 2'));
  assert.ok(news.items.length > 0);
});

test('fallback lista manuale', async () => {
  const dir = await sandbox(testConfig, { games: [{ appid: 1001, name: 'Test Shooter' }] });
  const s = await run({ rootDir: dir, fetchImpl: mockFetch(), now: NOW, env: {}, log: quiet });
  assert.equal(s.libraryMethod, 'manual');
  const news = await read(dir, 'news.json');
  assert.ok(news.items.find((n) => n.id === 'steam-g1').inLibrary);
});

test('tutte le fonti giù: storico conservato e stato di errore', async () => {
  const dir = await sandbox();
  await run({ rootDir: dir, fetchImpl: mockFetch(), now: NOW, env: { STEAM_API_KEY: 'k' }, log: quiet });
  const before = await read(dir, 'news.json');
  const down = mockFetch({ fail: ['GetNewsForApp', 'example.com', 'GetOwnedGames', 'steamcommunity'] });
  const s = await run({ rootDir: dir, fetchImpl: down, now: new Date(NOW.getTime() + 864e5), env: { STEAM_API_KEY: 'k' }, log: quiet });
  assert.equal(s.ok, false);
  const after = await read(dir, 'news.json');
  assert.deepEqual(after, before);
  const status = await read(dir, 'status.json');
  assert.equal(status.lastRun.ok, false);
  assert.equal(status.lastSuccessRunId, NOW.toISOString());
  assert.equal(status.lastRun.errors[0].severity, 'error');
});
