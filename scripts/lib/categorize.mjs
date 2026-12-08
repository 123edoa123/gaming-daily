/**
 * Classificazione per parole chiave (EN + IT) su titolo e testo.
 * L'ordine conta: le regole più specifiche vengono prima.
 */
export const CATEGORIES = [
  { id: 'server', label: 'Server e manutenzione', title: /\b(maintenance|downtime|outage|server(s)? (issue|problem|status|down|instability)|scheduled maintenance|connectivity issue|login issue|known issues|manutenzion\w*|disservizi\w*|server offline)\b/i, body: /\b(scheduled maintenance|servers? will be (offline|down|unavailable)|downtime|manutenzione programmata)\b/i },
  { id: 'hotfix', label: 'Hotfix e bilanciamento', title: /\b(hotfix|hot fix|balance|balancing|nerf(s|ed)?|buff(s|ed)?|tuning|bilanciament\w*|fix rapido)\b/i },
  { id: 'dlc', label: 'DLC e contenuti', title: /\b(dlc|expansion|add-?on|new content|content drop|content update|soundtrack pack|season pass|espansion\w*|nuovi contenuti|new (map|hero|character|agent|operator|weapon|mode)s?)\b/i },
  { id: 'eventi', label: 'Eventi e stagioni', title: /\b(event|season(al)?|battle pass|festival|anniversary|holiday|winter|halloween|lunar|tournament|major|championship|operation|stagion\w*|evento|eventi|torneo)\b/i },
  { id: 'multiplayer', label: 'Multiplayer', title: /\b(multiplayer|ranked|matchmaking|competitive|crossplay|cross-play|co-?op|pvp|lobby|anti-?cheat|competitiv\w*)\b/i },
  { id: 'uscite', label: 'Annunci e uscite', title: /\b(announc\w*|reveal(s|ed)?|release date|launch(es|ed|ing)?|out now|available now|coming (soon|to)|pre-?order|early access|trailer|delay(ed)?|rinvi\w*|annunci\w*|data di uscita|in arrivo|uscita)\b/i },
  { id: 'patch', label: 'Patch e aggiornamenti', title: /\b(patch|update|changelog|release notes|version \d|v\d+\.\d+|\d+\.\d+(\.\d+)? (is )?(live|notes)|aggiornament\w*|note della patch)\b/i },
  { id: 'sviluppatori', label: 'Novità dagli sviluppatori', title: /\b(dev(eloper)? (blog|update|diary|notes|stream|letter)|roadmap|q&a|ama|behind the scenes|community update|state of|director'?s? letter|sviluppator\w*|diario di sviluppo)\b/i },
];

export const CATEGORY_LABELS = Object.fromEntries([...CATEGORIES.map((c) => [c.id, c.label]), ['notizie', 'Notizie']]);

export function categorize(title, body = '', { steamOfficial = false } = {}) {
  for (const c of CATEGORIES) {
    if (c.title.test(title)) return c.id;
  }
  for (const c of CATEGORIES) {
    if (c.body && c.body.test(body)) return c.id;
  }
  const b = String(body).slice(0, 600);
  if (/\b(patch notes|bug fixes|fixed an issue|fixed a bug|correzioni)\b/i.test(b)) return 'patch';
  // Un annuncio ufficiale su Steam senza parole chiave è comunque una comunicazione degli sviluppatori.
  if (steamOfficial) return 'sviluppatori';
  return 'notizie';
}
