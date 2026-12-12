import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCode } from '../scripts/n8n-code-runner.mjs';
import { processInvoice, recordedResponse } from '../scripts/pipeline.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pdf = (f) => join(root, 'samples', 'invoices', f);
const expected = (f) => JSON.parse(readFileSync(join(root, 'samples', 'expected', f), 'utf8'));
const wf = JSON.parse(readFileSync(join(root, 'workflows', 'invoice-extraction.json'), 'utf8'));
const failedIds = (r) => r.checks.filter((c) => !c.ok).map((c) => c.id).sort();

test('workflow JSON is current with src/ (run npm run build)', () => {
  const files = { 'Prepare Document': 'prepare-document.js', 'Build Claude Request': 'build-claude-request.js',
    'Parse & Validate': 'parse-and-validate.js', 'Build Review Email': 'build-review-email.js' };
  for (const n of wf.nodes.filter((n) => n.type === 'n8n-nodes-base.code')) {
    assert.ok(files[n.name], `unexpected code node ${n.name}`);
    assert.equal(n.parameters.jsCode, readFileSync(join(root, 'src', files[n.name]), 'utf8'), `${n.name} is stale`);
  }
});

test('connections are valid and no credentials are shipped', () => {
  const names = new Set(wf.nodes.map((n) => n.name));
  for (const [from, c] of Object.entries(wf.connections)) {
    assert.ok(names.has(from));
    for (const out of c.main) for (const t of out) assert.ok(names.has(t.node), t.node);
  }
  assert.ok(wf.nodes.every((n) => !n.credentials));
  assert.ok(!/sk-ant-/.test(JSON.stringify(wf)));
});

test('PDF is sent to Claude as a base64 document block with structured output', async () => {
  const { request, doc } = await processInvoice(pdf('01-it-services-19.pdf'), { root });
  const [block, text] = request.messages[0].content;
  assert.equal(block.type, 'document');
  assert.equal(block.source.media_type, 'application/pdf');
  assert.equal(Buffer.from(block.source.data, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.equal(text.type, 'text');
  assert.equal(request.output_config.format.type, 'json_schema');
  assert.ok(!('tool_choice' in request) && !('thinking' in request));
  assert.equal(doc.file_base64.length > 0, true);
});

test('images are sent as image blocks; missing attachments are flagged', async () => {
  const [img] = await runCode('prepare-document.js', {
    items: [{ json: {}, binary: { attachment_0: { fileName: 'beleg.jpg', mimeType: 'image/jpeg' } } }],
    helpers: { getBinaryDataBuffer: async () => Buffer.from('fake') },
  });
  assert.equal(img.block_type, 'image');
  const [none] = await runCode('prepare-document.js', { items: [{ json: {}, binary: { a: { fileName: 'x.docx', mimeType: 'application/msword' } } }] });
  assert.match(none.error, /No PDF or image/);
});

test('01 IT services (19 %) passes every check', async () => {
  const { result } = await processInvoice(pdf('01-it-services-19.pdf'), { root });
  assert.deepEqual(failedIds(result), []);
  assert.equal(result.status, 'ok');
  assert.equal(result.booking_record.total_gross, 1785);
  assert.equal(result.booking_record.vat_19, 285);
});

test('02 catering, mixed 7 % / 19 %, small-amount invoice passes', async () => {
  const { result } = await processInvoice(pdf('02-catering-mixed-7-19.pdf'), { root });
  assert.deepEqual(failedIds(result), []);
  assert.equal(result.small_amount_invoice, true);
  assert.equal(result.booking_record.vat_7, 9.45);
  assert.equal(result.booking_record.vat_19, 12.35);
});

test('03 Kleinunternehmer (§ 19 UStG) with 0 % VAT passes', async () => {
  const { result } = await processInvoice(pdf('03-freelancer-kleinunternehmer.pdf'), { root });
  assert.deepEqual(failedIds(result), []);
  assert.equal(result.status, 'ok');
});

test('03 without the § 19 note would be flagged', async () => {
  const inv = { ...expected('03-freelancer-kleinunternehmer.json'), small_business: false };
  const { result } = await processInvoice(pdf('03-freelancer-kleinunternehmer.pdf'), { root, response: recordedResponse(inv) });
  assert.deepEqual(failedIds(result), ['zero_vat_reason']);
});

test('04 invoice with planted errors is routed to review with every problem named', async () => {
  const { result } = await processInvoice(pdf('04-invoice-with-errors.pdf'), { root });
  assert.equal(result.status, 'needs_review');
  assert.deepEqual(failedIds(result), [
    'due_after_invoice', 'iban_checksum', 'line_math', 'lines_sum_to_net', 'recipient_name_address',
    'service_date', 'supplier_tax_id', 'vat_math',
  ]);
  assert.ok(result.errors.some((e) => /IBAN .* checksum/.test(e)));
});

test('API errors, refusals and truncation are routed to review', async () => {
  const cases = [
    { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    { content: [], stop_reason: 'refusal' },
    { content: [{ type: 'text', text: '{"document_type":' }], stop_reason: 'max_tokens' },
    { content: [{ type: 'text', text: 'not json' }], stop_reason: 'end_turn' },
  ];
  for (const response of cases) {
    const { result } = await processInvoice(pdf('01-it-services-19.pdf'), { root, response });
    assert.equal(result.status, 'needs_review');
    assert.equal(result.errors.length, 1);
  }
});

test('IBAN checksum: valid German IBANs pass, a single changed digit fails', async () => {
  const base = expected('01-it-services-19.json');
  const ok = await processInvoice(pdf('01-it-services-19.pdf'), { root, response: recordedResponse(base) });
  assert.ok(ok.result.checks.find((c) => c.id === 'iban_checksum').ok);
  const tampered = { ...base, iban: base.iban.slice(0, -1) + ((Number(base.iban.slice(-1)) + 1) % 10) };
  const bad = await processInvoice(pdf('01-it-services-19.pdf'), { root, response: recordedResponse(tampered) });
  assert.equal(bad.result.checks.find((c) => c.id === 'iban_checksum').ok, false);
});

test('review email escapes HTML and lists the errors', async () => {
  const { result } = await processInvoice(pdf('04-invoice-with-errors.pdf'), { root });
  result.invoice.supplier.name = '<img src=x onerror=alert(1)>';
  const out = await runCode('build-review-email.js', { items: [result] });
  assert.ok(!out.review_html.includes('<img src=x'));
  assert.match(out.review_subject, /\(6 Fehler\)/);
});
