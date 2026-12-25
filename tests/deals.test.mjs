import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runDeals, parseFeatured, parseSearchHtml, parsePriceString, mergeDeals } from '../scripts/deals.mjs';

const NOW = new Date('2026-12-25T14:30:00Z');
const expiry = Math.floor(NOW.getTime() / 1000) + 3 * 86400;

const featured = {
  specials: { id: 'cat_specials', items: [
    { id: 1245620, type: 0, name: 'ELDEN RING', discounted: true, discount_percent: 30, original_price: 5999, final_price: 4199, currency: 'EUR', header_image: 'https://img.example/er.jpg', discount_expiration: expiry, windows_available: true, mac_available: false, linux_available: false },
    { id: 999, type: 0, name: 'Cheap &amp; Cheerful', discounted: true, discount_percent: 5, original_price: 1000, final_price: 950, currency: 'EUR' },
    { id: 555, type: 0, name: 'Not on sale', discounted: false, discount_percent: 0, original_price: 1000, final_price: 1000, currency: 'EUR' },
    { id: 777, type: 4, name: 'A bundle', discounted: true, discount_percent: 50, original_price: 2000, final_price: 1000, currency: 'EUR' },
  ] },
  top_sellers: { id: 'cat_topsellers', items: [
    { id: 1245620, type: 0, name: 'ELDEN RING', discounted: true, discount_percent: 30, original_price: 5999, final_price: 4199, currency: 'EUR' },
  ] },
  url: 'https://not-a-section',
};

const row = (id, name, pct, fin, orig) => `<a href="https://store.steampowered.com/app/${id}/x/?snr=1_7" data-ds-appid="${id}" class="search_result_row ds_collapse_flag">
<div class="col search_name ellipsis"><span class="title">${name}</span><div class="platform_img win"></div><div class="platform_img linux"></div></div>
<div class="col search_discount_and_price responsive_secondrow"><div class="discount_block search_discount_block" data-price-final="${fin}" data-discount="${pct}"><div class="discount_pct">-${pct}%</div><div class="discount_prices"><div class="discount_original_price">${orig}</div><div class="discount_final_price">x</div></div></div></div></a>`;

const searchHtml = [
  row(1086940, "Baldur&#39;s Gate 3", 20, 4799, '59,99€'),
  row(1245620, 'ELDEN RING', 30, 4199, '59,99€'),
  row(2000, 'Big Game', 75, 1499, '59,99€'),
  `<a href="https://store.steampowered.com/bundle/1/x" data-ds-appid="1,2" class="search_result_row"><span class="title">Bundle</span><div data-price-final="100" data-discount="10"></div></a>`,
].join('\n');

function mockFetch({ failFeatured = false, failSearch = false } = {}) {
  const calls = [];
  const fn = async (url) => {
    const u = String(url);
    calls.push(u);
    const json = (o) => new Response(JSON.stringify(o), { status: 200 });
    if (u.includes('featuredcategories')) return failFeatured ? new Response('x', { status: 503 }) : json(featured);
    if (u.includes('/search/results/')) {
      if (failSearch) return new Response('x', { status: 503 });
      return json({ success: 1, results_html: new URL(u).searchParams.get('start') === '0' ? searchHtml : '' });
    }
    return new Response('nope', { status: 404 });
  };
  fn.calls = calls;
  return fn;
}

async function sandbox(library = { games: [{ appid: 1245620, name: 'ELDEN RING' }] }, prevDeals) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gd-deals-'));
  await mkdir(path.join(dir, 'data'), { recursive: true });
  await mkdir(path.join(dir, 'config'), { recursive: true });
  await writeFile(path.join(dir, 'config/config.json'), JSON.stringify({ limits: { requestTimeoutMs: 1000 }, deals: { searchPages: 2 } }));
  await writeFile(path.join(dir, 'data/library.json'), JSON.stringify(library));
  if (prevDeals) await writeFile(path.join(dir, 'data/deals.json'), JSON.stringify(prevDeals));
  return dir;
}
const read = async (dir) => JSON.parse(await readFile(path.join(dir, 'data/deals.json'), 'utf8'));
const quiet = () => {};

test('parsePriceString gestisce i formati europei e USA', () => {
  assert.equal(parsePriceString('59,99€'), 5999);
  assert.equal(parsePriceString('€59.99'), 5999);
  assert.equal(parsePriceString('1.299,00 €'), 129900);
  assert.equal(parsePriceString('$1,299.50'), 129950);
  assert.equal(parsePriceString('Free'), null);
});

test('parseFeatured: solo app davvero in sconto, niente bundle né duplicati di sezione', () => {
  const items = parseFeatured(featured);
  assert.deepEqual(items.map((d) => d.appid).sort(), [999, 1245620, 1245620].sort());
  const er = items.find((d) => d.appid === 1245620);
  assert.equal(er.discountPercent, 30);
  assert.equal(er.finalPrice, 4199);
  assert.equal(er.originalPrice, 5999);
  assert.equal(er.endsAt, new Date(expiry * 1000).toISOString());
  assert.deepEqual(er.platforms, ['windows']);
  assert.equal(items.find((d) => d.appid === 999).name, 'Cheap & Cheerful');
});

test('parseSearchHtml: legge nome, sconto e prezzi; salta i bundle', () => {
  const items = parseSearchHtml(searchHtml);
  assert.equal(items.length, 3);
  const bg = items.find((d) => d.appid === 1086940);
  assert.equal(bg.name, "Baldur's Gate 3");
  assert.equal(bg.discountPercent, 20);
  assert.equal(bg.finalPrice, 4799);
  assert.equal(bg.originalPrice, 5999);
  assert.deepEqual(bg.platforms, ['windows', 'linux']);
  assert.equal(mergeDeals([parseFeatured(featured), items]).filter((d) => d.appid === 1245620).length, 1);
});

test('runDeals: unisce le fonti, segna i giochi posseduti, ordina per sconto', async () => {
  const dir = await sandbox();
  const r = await runDeals({ rootDir: dir, fetchImpl: mockFetch(), now: NOW, env: {}, log: quiet });
  assert.equal(r.ok, true);
  const d = await read(dir);
  assert.deepEqual(d.items.map((x) => x.appid), [2000, 1245620, 1086940]); // 5% escluso da minDiscount
  assert.equal(d.items.find((x) => x.appid === 1245620).owned, true);
  assert.equal(d.items.find((x) => x.appid === 2000).owned, false);
  assert.ok(d.items.find((x) => x.appid === 1245620).endsAt);
  assert.equal(d.updatedAt, NOW.toISOString());
  assert.equal(d.lastRun.ok, true);
  assert.equal(d.lastRun.partial, true); // la pagina 2 è vuota -> segnalata, ma le altre sono valide
});

test('runDeals: se Steam non risponde conserva le offerte precedenti e segnala l\u2019errore', async () => {
  const prev = { updatedAt: '2026-12-24T14:30:00.000Z', count: 1, items: [{ appid: 1, name: 'Old Deal', discountPercent: 50, originalPrice: 2000, finalPrice: 1000 }] };
  const dir = await sandbox(undefined, prev);
  const r = await runDeals({ rootDir: dir, fetchImpl: mockFetch({ failFeatured: true, failSearch: true }), now: NOW, env: {}, log: quiet });
  assert.equal(r.ok, false);
  const d = await read(dir);
  assert.equal(d.items.length, 1);
  assert.equal(d.items[0].name, 'Old Deal');
  assert.equal(d.updatedAt, prev.updatedAt);
  assert.equal(d.lastRun.ok, false);
  assert.equal(d.lastRun.errors[0].severity, 'error');
});

test('runDeals: una fonte guasta non blocca le altre', async () => {
  const dir = await sandbox();
  const r = await runDeals({ rootDir: dir, fetchImpl: mockFetch({ failSearch: true }), now: NOW, env: {}, log: quiet });
  assert.equal(r.ok, true);
  const d = await read(dir);
  assert.deepEqual(d.items.map((x) => x.appid), [1245620]);
  assert.ok(d.lastRun.errors.some((e) => e.scope.includes('ricerca')));
});
