#!/usr/bin/env node
// Usage: npm run demo                       offline, replays recorded extractions
//        npm run demo -- --live             sends the sample PDFs to Claude
//        npm run demo -- --live my.pdf      extracts your own invoice
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { processInvoice } from './pipeline.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const live = process.argv.includes('--live');
if (live && !process.env.ANTHROPIC_API_KEY) { console.error('Set ANTHROPIC_API_KEY to run live.'); process.exit(1); }

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const files = args.length ? args.map((a) => resolve(a))
  : readdirSync(join(root, 'samples', 'invoices')).filter((f) => /\.(pdf|png|jpe?g)$/i.test(f)).sort().map((f) => join(root, 'samples', 'invoices', f));

mkdirSync(join(root, 'out'), { recursive: true });
const rows = [];
const csv = [];
for (const f of files) {
  const { result } = await processInvoice(f, { root, live });
  const r = result.booking_record || {};
  rows.push({ file: basename(f), supplier: r.supplier, number: r.invoice_number, gross: r.total_gross, status: result.status, errors: result.errors.length, warnings: result.warnings.length });
  if (result.booking_record) csv.push(result.booking_record);
  writeFileSync(join(root, 'out', basename(f).replace(/\.\w+$/, '.result.json')), JSON.stringify(result, null, 2));
}
console.log(`\nInvoice extraction (${live ? 'live Claude API' : 'recorded extractions'})\n`);
console.table(rows);

if (csv.length) {
  const cols = [...new Set(csv.flatMap(Object.keys))];
  const cell = (v) => (v == null ? '' : /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  writeFileSync(join(root, 'out', 'booking-records.csv'), [cols.join(';'), ...csv.map((r) => cols.map((c) => cell(r[c])).join(';'))].join('\n') + '\n');
}
console.log('Full results: out/*.result.json · Spreadsheet: out/booking-records.csv\n');
