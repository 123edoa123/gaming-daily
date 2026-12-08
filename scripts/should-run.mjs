#!/usr/bin/env node
/**
 * GitHub Actions usa l'ora UTC, mentre l'Italia alterna CET (UTC+1) e CEST (UTC+2).
 * Il workflow ha due cron (13:30 e 14:30 UTC): questo script lascia proseguire solo
 * quello che corrisponde alle 15:30 di Roma nella data corrente, anche se GitHub
 * lo avvia con qualche minuto di ritardo.
 *
 * Uso: node scripts/should-run.mjs "<cron>"  -> scrive run=true|false in $GITHUB_OUTPUT
 */
import { appendFileSync } from 'node:fs';
import { zonedParts } from './lib/util.mjs';

export function shouldRun(cron, now = new Date(), timeZone = 'Europe/Rome') {
  if (!cron) return true; // avvio manuale o push
  const m = /^(\d+)\s+(\d+)\s/.exec(cron.trim());
  if (!m) return true;
  const utcHour = Number(m[2]);
  const { offsetMin } = zonedParts(now, timeZone);
  // 14:30 UTC + 60 = 15:30 (inverno); 13:30 UTC + 120 = 15:30 (estate)
  return utcHour * 60 + Number(m[1]) + offsetMin === 15 * 60 + 30;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const cron = process.argv[2] || '';
  const ok = shouldRun(cron);
  console.log(`cron="${cron}" -> run=${ok}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${ok}\n`);
}
