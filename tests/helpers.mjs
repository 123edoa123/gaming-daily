// Dati finti SOLO per i test automatici: non vengono mai pubblicati sul sito.
export const NOW = new Date('2026-12-08T14:31:00Z');
const sec = (hAgo) => Math.floor((NOW.getTime() - hAgo * 36e5) / 1000);
const rfc = (hAgo) => new Date(NOW.getTime() - hAgo * 36e5).toUTCString();

export const ownedGames = {
  response: {
    game_count: 3,
    games: [
      { appid: 1001, name: 'Test Shooter', playtime_forever: 3000, playtime_2weeks: 120, rtime_last_played: sec(20) },
      { appid: 1002, name: 'Space Farm Sim', playtime_forever: 600, rtime_last_played: sec(24 * 40) },
      { appid: 1003, name: 'Old Puzzle', playtime_forever: 30, rtime_last_played: sec(24 * 900) },
    ],
  },
};

export const steamNews = {
  1001: { appnews: { appid: 1001, newsitems: [
    { gid: 'g1', title: 'Hotfix 1.2.1 – Weapon balance changes', url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/g1', is_external_url: true, author: 'dev', contents: '[img]{STEAM_CLAN_IMAGE}/123/abc.png[/img][h1]Balance[/h1] We reduced the damage of the [b]SMG[/b] &amp; fixed crashes. [url=https://x.com]link[/url]', feedlabel: 'Community Announcements', date: sec(3), feedname: 'steam_community_announcements', feed_type: 1, appid: 1001 },
    { gid: 'g2', title: 'Winter Event starts today', url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/g2', contents: 'Snow maps are back for two weeks.', feedlabel: 'Community Announcements', date: sec(30), feedname: 'steam_community_announcements', feed_type: 1, appid: 1001 },
    { gid: 'g-old', title: 'Very old patch', url: 'https://example.com/old', contents: 'old', date: sec(24 * 60), feed_type: 1, appid: 1001 },
  ] } },
  1002: { appnews: { appid: 1002, newsitems: [
    { gid: 'g3', title: 'Space Farm Sim: Seeds of Mars DLC out now', url: 'https://example.com/sfs-dlc', contents: '<p>The new DLC adds Mars crops.</p>', feedlabel: 'PC Gamer', date: sec(10), feedname: 'pcgamer', feed_type: 0, appid: 1002 },
  ] } },
  730: { appnews: { appid: 730, newsitems: [
    { gid: 'g4', title: 'Counter-Strike 2 Update', url: 'https://example.com/cs2-update', contents: '[list][*]Fixed a bug with smokes[/list]', feedlabel: 'Community Announcements', date: sec(5), feedname: 'steam_community_announcements', feed_type: 1, appid: 730 },
  ] } },
};

export const rssFeed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>Test Press</title>
<item><title><![CDATA[Test Shooter servers down for scheduled maintenance]]></title><link>https://press.example.com/ts-maint?utm_source=rss</link><pubDate>${rfc(2)}</pubDate><description><![CDATA[<p>Servers will be offline for 2 hours.</p>]]></description><media:content url="https://img.example.com/ts.jpg" medium="image"/></item>
<item><title>Counter-Strike 2 Update</title><link>https://press.example.com/cs2</link><pubDate>${rfc(4)}</pubDate><description>Valve shipped a new update for CS2.</description></item>
<item><title>Best gaming chairs of the year</title><link>https://press.example.com/chairs</link><pubDate>${rfc(6)}</pubDate><description>Not about a game.</description></item>
<item><title>Rusty old news about Rust</title><link>https://press.example.com/rust-old</link><pubDate>${rfc(24 * 30)}</pubDate><description>old</description></item>
</channel></rss>`;

export const atomFeed = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>Official Blog</title>
<entry><title>Announcing our holiday showcase</title><link rel="alternate" href="https://blog.example.com/showcase"/><updated>${new Date(NOW - 8 * 36e5).toISOString()}</updated><summary>Join us for a showcase of upcoming games.</summary></entry>
</feed>`;

/** fetch finto: risponde in base all'URL; le fonti in `fail` restituiscono errore. */
export function mockFetch({ fail = [], owned = ownedGames } = {}) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const u = String(url);
    const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
    const text = (t, status = 200) => new Response(t, { status });
    if (fail.some((f) => u.includes(f))) return text('boom', 503);
    if (u.includes('GetOwnedGames')) return json(owned);
    if (u.includes('/games/?tab=all&xml=1')) return text('<?xml version="1.0"?><gamesList><error>This profile is private.</error></gamesList>');
    if (u.includes('GetNewsForApp')) {
      const appid = new URL(u).searchParams.get('appid');
      return json(steamNews[appid] || { appnews: { appid: Number(appid), newsitems: [] } });
    }
    if (u.includes('press.example.com')) return text(rssFeed);
    if (u.includes('blog.example.com')) return text(atomFeed);
    return text('not found', 404);
  };
  fn.calls = calls;
  return fn;
}

export const testConfig = {
  steamId: '76561199204355925',
  displayName: '123edoa',
  timezone: 'Europe/Rome',
  dailyRunTime: '15:30',
  limits: { maxLibraryGames: 2, steamNewsPerGame: 8, lookbackDays: 10, maxRssItemsPerSource: 40, maxUnmatchedPerSource: 4, historyDays: 120, maxHistoryItems: 3000, requestTimeoutMs: 2000, concurrency: 4 },
  pinnedAppIds: [],
  famousGames: [
    { appid: 730, name: 'Counter-Strike 2', aliases: ['CS2'] },
    { appid: 252490, name: 'Rust', aliases: [] },
  ],
  rssSources: [
    { name: 'Test Press', url: 'https://press.example.com/feed', type: 'press' },
    { name: 'Official Blog', url: 'https://blog.example.com/feed', type: 'official' },
    { name: 'Broken Feed', url: 'https://broken.example.com/feed', type: 'press' },
  ],
};
