#!/usr/bin/env node
import { writeFile, mkdir } from 'node:fs/promises';
import { fetchAllChains, openYahooSession, SYMBOLS } from '../yahoo.mjs';

const session = await openYahooSession();
const symbols = {};

for (const symbol of SYMBOLS) {
  process.stderr.write(`Fetching ${symbol}...\n`);
  symbols[symbol] = await fetchAllChains(symbol, session);
}

const payload = {
  asOf: new Date().toISOString(),
  source: 'yahoo',
  delayed: true,
  note: 'Listed put quotes for F, PFE, and T. Used only if live quotes cannot load.',
  symbols
};

await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../data/chains.json', import.meta.url),
  JSON.stringify(payload)
);
process.stderr.write(`Wrote data/chains.json as of ${payload.asOf}\n`);
