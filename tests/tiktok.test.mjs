import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTiktok, parseEmbed, mergeVideos, applyConfig, splitDescription, dateFromId, coverExpiry } from '../scripts/tiktok.mjs';

const NOW = new Date('2026-12-28T14:31:00Z');
// ID realistico: i primi 32 bit sono la data di pubblicazione
const idAt = (iso, n = 0) => String((BigInt(Math.floor(Date.parse(iso) / 1000)) << 32n) + BigInt(n));
const ids = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'].map((d) => idAt(`${d}T10:00:00Z`));

const raw = (id, extra = {}) => ({ id, desc: `Video ${id} #gta6`, playCount: 10, privateItem: false, coverUrl: `https://img.example/${id}.jpg?x-expires=1798603200&x-signature=abc`, ...extra });
const page = (videoList, uniqueId = 'tester') => {
  const state = { source: { data: { '/embed/@tester': { userInfo: { uniqueId, nickname: 'Tester', followerCount: 5 }, videoList }, strategy: {} } } };
  return `<html><script id="__FRONTITY_CONNECT_STATE__" type="application/json">${JSON.stringify(state)}</script></html>`;
};
const answer = (body, status = 200) => async () => new Response(body, { status });
const quiet = () => {};

async function sandbox(prev, tiktok = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gd-tiktok-'));
  await mkdir(path.join(dir, 'data'), { recursive: true });
  await mkdir(path.join(dir, 'config'), { recursive: true });
  await writeFile(path.join(dir, 'config/config.json'), JSON.stringify({ limits: { requestTimeoutMs: 1000 }, tiktok: { username: 'tester', ...tiktok } }));
  if (prev) await writeFile(path.join(dir, 'data/tiktok.json'), JSON.stringify(prev));
  return dir;
}
const read = async (dir) => JSON.parse(await readFile(path.join(dir, 'data/tiktok.json'), 'utf8'));

test('splitDescription separa testo e hashtag, anche accentati e ripetuti', () => {
  assert.deepEqual(splitDescription('Novità su GTA 6 👀 #gta6 #novità #gta6'), { title: 'Novità su GTA 6 👀', tags: ['gta6', 'novità'] });
  assert.deepEqual(splitDescription('#horror #steam'), { title: '', tags: ['horror', 'steam'] });
  assert.deepEqual(splitDescription(undefined), { title: '', tags: [] });
});

test('data dall’ID e scadenza della copertina', () => {
  assert.equal(dateFromId('7723663498932161814'), '2026-12-26T17:19:03.000Z');
  assert.equal(coverExpiry('https://x.example/a.jpg?dr=1&x-expires=1798603200&t=2'), '2026-12-30T04:00:00.000Z');
  assert.equal(coverExpiry('https://x.example/a.jpg'), null);
});

test('parseEmbed: legge profilo e video, salta quelli privati', () => {
  const r = parseEmbed(page([raw(ids[1]), raw(ids[0], { privateItem: true })]), 'tester');
  assert.deepEqual(r.profile, { nickname: 'Tester', followers: 5 });
  assert.equal(r.videos.length, 1);
  assert.equal(r.videos[0].url, `https://www.tiktok.com/@tester/video/${ids[1]}`);
  assert.equal(r.videos[0].views, 10);
  assert.equal('playAddr' in r.videos[0], false);
});

test('parseEmbed: pagina non leggibile o di un altro profilo -> errore', () => {
  assert.throws(() => parseEmbed('<html>verifica che sei umano</html>', 'tester'), /dati del profilo/);
  assert.throws(() => parseEmbed(page([raw(ids[0])], 'altro'), 'tester'), /non è @tester/);
});

test('mergeVideos: tiene i vecchi fuori elenco e toglie quelli eliminati', () => {
  const v = (id) => ({ id });
  // il più vecchio non è più tra i recenti di TikTok: resta
  assert.deepEqual(mergeVideos([v(ids[0]), v(ids[1])], [v(ids[2]), v(ids[1])]).map((x) => x.id), [ids[2], ids[1], ids[0]]);
  // manca il più recente mentre se ne vedono 4 più vecchi: è stato eliminato
  assert.deepEqual(mergeVideos([v(ids[5])], ids.slice(0, 4).map(v)).map((x) => x.id), ids.slice(0, 4));
  // solo 3 più vecchi: potrebbero essere video fissati in alto, quindi non si toglie nulla
  assert.equal(mergeVideos([v(ids[5])], ids.slice(0, 3).map(v)).length, 4);
});

test('applyConfig: video aggiunti a mano, titoli e video nascosti', () => {
  const out = applyConfig([{ id: ids[2], title: '' }, { id: ids[1], title: 'Da nascondere' }], {
    username: 'tester',
    titles: { [ids[2]]: 'Titolo scelto' },
    extraVideos: [`https://www.tiktok.com/@tester/video/${ids[4]}?lang=it`, { url: `https://www.tiktok.com/@tester/video/${ids[0]}`, title: 'Vecchio #retro' }, 'non un link'],
    hide: [ids[1]],
  });
  assert.deepEqual(out.map((v) => v.id), [ids[4], ids[2], ids[0]]);
  assert.equal(out[1].title, 'Titolo scelto');
  assert.deepEqual([out[2].title, out[2].tags], ['Vecchio', ['retro']]);
});

test('runTiktok: aggiorna l’elenco, dal più recente', async () => {
  const dir = await sandbox({ updatedAt: '2026-12-27T14:31:00Z', items: [{ id: ids[0], title: 'Storico' }] });
  const r = await runTiktok({ rootDir: dir, fetchImpl: answer(page([raw(ids[1]), raw(ids[2])])), now: NOW, log: quiet });
  assert.deepEqual(r, { ok: true, count: 3 });
  const d = await read(dir);
  assert.deepEqual(d.items.map((x) => x.id), [ids[2], ids[1], ids[0]]);
  assert.equal(d.updatedAt, NOW.toISOString());
  assert.equal(d.followers, 5);
});

test('runTiktok: se TikTok non risponde o l’elenco è vuoto conserva quello precedente', async () => {
  const prev = { updatedAt: '2026-12-27T14:31:00.000Z', nickname: 'Tester', followers: 4, items: [{ id: ids[0], title: 'Storico' }] };
  for (const fetchImpl of [answer('bloccato', 403), answer(page([]))]) {
    const dir = await sandbox(prev);
    const r = await runTiktok({ rootDir: dir, fetchImpl, now: NOW, log: quiet });
    assert.equal(r.ok, false);
    const d = await read(dir);
    assert.equal(d.items[0].title, 'Storico');
    assert.equal(d.updatedAt, prev.updatedAt);
    assert.equal(d.followers, 4);
    assert.ok(d.lastRun.error);
  }
});
