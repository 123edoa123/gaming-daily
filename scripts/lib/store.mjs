import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { hash, normalizeUrl, normalizeTitle } from './util.mjs';

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Scrittura atomica: un JSON a metà non arriva mai sul sito. */
export async function writeJson(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
}

export function itemId(item) {
  return item.id || `n-${hash(normalizeUrl(item.url))}`;
}

const rank = (it) => (it.sourceType === 'official' ? 2 : 0) + (it.inLibrary ? 1 : 0);

/**
 * Unisce le notizie nuove allo storico senza duplicati.
 * Duplicato = stesso ID/URL normalizzato, oppure stesso titolo normalizzato per lo stesso gioco.
 * Restituisce { items, added }.
 */
export function mergeNews(existing, incoming, { runId, now = new Date(), historyDays = 120, maxItems = 3000 }) {
  const byId = new Map();
  const byTitle = new Map();
  const titleKey = (it) => `${normalizeTitle(it.game)}|${normalizeTitle(it.title)}`;

  for (const it of existing) {
    byId.set(it.id, it);
    byId.set(`u:${normalizeUrl(it.url)}`, it);
    byTitle.set(titleKey(it), it);
  }

  const added = [];
  for (const raw of incoming) {
    const { _hashKey, ...clean } = raw;
    const it = { ...clean, id: itemId(clean) };
    const urlKey = `u:${normalizeUrl(it.url)}`;
    const prev = byId.get(it.id) || byId.get(urlKey) || byTitle.get(titleKey(it));
    if (prev) {
      // Aggiorna solo il flag libreria (può cambiare) e preferisce la fonte più autorevole.
      prev.inLibrary = prev.inLibrary || it.inLibrary;
      if (rank(it) > rank(prev) && prev.runId === runId) Object.assign(prev, { ...it, id: prev.id, firstSeen: prev.firstSeen, runId: prev.runId });
      continue;
    }
    const entry = { ...it, firstSeen: now.toISOString(), runId };
    byId.set(entry.id, entry);
    byId.set(urlKey, entry);
    byTitle.set(titleKey(entry), entry);
    added.push(entry);
  }

  const cutoff = now.getTime() - historyDays * 864e5;
  const all = [...new Set(byId.values())]
    .filter((it) => new Date(it.publishedAt || it.firstSeen).getTime() >= cutoff)
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
    .slice(0, maxItems);

  return { items: all, added };
}
