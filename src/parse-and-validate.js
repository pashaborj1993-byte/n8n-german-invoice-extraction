// n8n Code node: "Parse & Validate"  (mode: Run Once for All Items)
// Parses Claude's extraction and runs deterministic German bookkeeping checks.
// The AI reads the document; plain code decides whether the numbers add up.

const docs = $('Build Claude Request').all();
const TOL = 0.02; // rounding tolerance in EUR

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const near = (a, b, tol = TOL) => a != null && b != null && Math.abs(Number(a) - Number(b)) <= tol + 1e-9;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const blank = (s) => s == null || String(s).trim() === '';

// ISO 13616 mod-97 check.
const ibanValid = (raw) => {
  const iban = String(raw || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if (iban.startsWith('DE') && iban.length !== 22) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
};
const vatIdValid = (s) => /^DE\d{9}$/.test(String(s || '').replace(/\s+/g, '').toUpperCase());
const taxNumberPlausible = (s) => /^[\d\s/]{10,16}$/.test(String(s || '').trim()) && String(s).replace(/\D/g, '').length >= 10;

function validate(inv) {
  const checks = [];
  const add = (id, ok, severity, message) => checks.push({ id, ok: Boolean(ok), severity, message });
  const s = inv.supplier || {};
  const r = inv.recipient || {};
  const gross = inv.total_gross;
  // § 33 UStDV: invoices up to 250 EUR gross need fewer mandatory fields.
  const smallAmount = gross != null && Number(gross) <= 250;

  add('document_type', inv.document_type === 'invoice' || inv.document_type === 'credit_note', 'error',
    `Document type is "${inv.document_type}".`);

  // --- § 14 Abs. 4 UStG mandatory fields -------------------------------------------
  add('supplier_name_address', !blank(s.name) && !blank(s.address), 'error', 'Supplier name and address (§ 14 Abs. 4 Nr. 1 UStG).');
  if (!smallAmount) {
    add('recipient_name_address', !blank(r.name) && !blank(r.address), 'error', 'Recipient name and address (§ 14 Abs. 4 Nr. 1 UStG).');
    add('supplier_tax_id', !blank(s.vat_id) || !blank(s.tax_number), 'error', 'Supplier USt-IdNr. or Steuernummer (§ 14 Abs. 4 Nr. 2 UStG).');
    add('invoice_number', !blank(inv.invoice_number), 'error', 'Unique invoice number (§ 14 Abs. 4 Nr. 4 UStG).');
    add('service_date', !blank(inv.service_date), 'warning', 'Delivery/service date (§ 14 Abs. 4 Nr. 6 UStG). May be omitted only if it equals the invoice date and the invoice says so.');
  }
  add('invoice_date', isDate(inv.invoice_date), 'error', 'Invoice date in a valid format (§ 14 Abs. 4 Nr. 3 UStG).');

  if (!blank(s.vat_id)) add('vat_id_format', vatIdValid(s.vat_id), 'warning', `USt-IdNr. "${s.vat_id}" is not in DE + 9 digits format (foreign IDs: check manually).`);
  if (!blank(s.tax_number) && blank(s.vat_id)) add('tax_number_format', taxNumberPlausible(s.tax_number), 'warning', `Steuernummer "${s.tax_number}" looks implausible.`);

  // --- Arithmetic ----------------------------------------------------------------------
  const lines = Array.isArray(inv.line_items) ? inv.line_items : [];
  const breakdown = Array.isArray(inv.vat_breakdown) ? inv.vat_breakdown : [];
  add('has_amounts', inv.total_net != null && inv.total_gross != null, 'error', 'Net and gross totals present.');

  if (lines.length) {
    const lineErrors = lines.filter((l) => l.quantity != null && l.unit_price != null && l.net_amount != null && !near(l.quantity * l.unit_price, l.net_amount));
    add('line_math', lineErrors.length === 0, 'error',
      lineErrors.length ? `Quantity × unit price ≠ line total for: ${lineErrors.map((l) => l.description).join('; ')}` : 'Line totals match quantity × unit price.');
    const sumLines = round2(lines.reduce((a, l) => a + Number(l.net_amount || 0), 0));
    add('lines_sum_to_net', near(sumLines, inv.total_net), 'error', `Line items sum to ${sumLines.toFixed(2)}, net total is ${inv.total_net}.`);
  }

  if (breakdown.length) {
    const bad = breakdown.filter((b) => b.net != null && b.vat != null && b.rate != null && !near(b.net * b.rate / 100, b.vat));
    add('vat_math', bad.length === 0, 'error',
      bad.length ? `VAT amount does not match rate for: ${bad.map((b) => `${b.rate} %`).join(', ')}` : 'VAT amounts match their rates.');
    add('breakdown_sum_net', near(round2(breakdown.reduce((a, b) => a + Number(b.net || 0), 0)), inv.total_net), 'error', 'VAT breakdown net amounts add up to the net total.');
    add('breakdown_sum_vat', near(round2(breakdown.reduce((a, b) => a + Number(b.vat || 0), 0)), inv.total_vat), 'error', 'VAT breakdown amounts add up to the VAT total.');
    const odd = breakdown.filter((b) => ![19, 7, 0].includes(Number(b.rate)));
    add('vat_rates_german', odd.length === 0, 'warning', odd.length ? `Unusual VAT rate(s) for Germany: ${odd.map((b) => b.rate).join(', ')} %.` : 'VAT rates are 19 %, 7 % or 0 %.');
  }

  if (inv.total_net != null && inv.total_vat != null && inv.total_gross != null) {
    add('net_plus_vat_is_gross', near(Number(inv.total_net) + Number(inv.total_vat), inv.total_gross), 'error',
      `Net ${inv.total_net} + VAT ${inv.total_vat} should equal gross ${inv.total_gross}.`);
  }

  const zeroVat = inv.total_vat != null && Number(inv.total_vat) === 0;
  if (zeroVat) {
    add('zero_vat_reason', inv.reverse_charge || inv.small_business, 'error',
      'No VAT charged, but no reason stated (reverse charge § 13b or Kleinunternehmer § 19 UStG).');
  }

  // --- Payment -------------------------------------------------------------------------
  if (!blank(inv.iban)) add('iban_checksum', ibanValid(inv.iban), 'error', `IBAN ${inv.iban} fails the checksum. Do not pay before verifying it with the supplier.`);
  if (isDate(inv.due_date) && isDate(inv.invoice_date)) add('due_after_invoice', inv.due_date >= inv.invoice_date, 'warning', 'Due date is not before the invoice date.');

  const failed = checks.filter((c) => !c.ok);
  return {
    checks,
    errors: failed.filter((c) => c.severity === 'error').map((c) => c.message),
    warnings: failed.filter((c) => c.severity === 'warning').map((c) => c.message),
    status: failed.some((c) => c.severity === 'error') ? 'needs_review' : 'ok',
    small_amount_invoice: smallAmount,
  };
}

return $input.all().map((item, i) => {
  const doc = { ...(docs[i] ? docs[i].json : {}) };
  delete doc.claude_request;
  const res = item.json;
  const fail = (msg) => ({ json: { ...doc, status: 'needs_review', errors: [msg], warnings: [], checks: [], invoice: null } });

  if (doc.error) return fail(doc.error);
  if (res.error) return fail(`Claude API error: ${res.error.message || JSON.stringify(res.error)}`);
  if (res.stop_reason === 'refusal') return fail('Claude declined to process this document (refusal).');
  if (res.stop_reason === 'max_tokens') return fail('Extraction was cut off (max_tokens). Raise max_tokens for very long invoices.');

  let inv;
  try {
    inv = JSON.parse((res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
  } catch (e) {
    return fail(`Could not parse Claude JSON: ${e.message}`);
  }

  const result = validate(inv);
  // Flat row for a spreadsheet, lexoffice/sevDesk import or a DATEV-style CSV.
  const rates = (inv.vat_breakdown || []).reduce((acc, b) => ({ ...acc, [`net_${b.rate}`]: b.net, [`vat_${b.rate}`]: b.vat }), {});
  const booking_record = {
    status: result.status,
    supplier: inv.supplier?.name ?? null,
    supplier_vat_id: inv.supplier?.vat_id ?? inv.supplier?.tax_number ?? null,
    invoice_number: inv.invoice_number,
    invoice_date: inv.invoice_date,
    due_date: inv.due_date,
    currency: inv.currency,
    total_net: inv.total_net,
    total_vat: inv.total_vat,
    total_gross: inv.total_gross,
    ...rates,
    iban: inv.iban,
    file_name: doc.file_name,
  };
  return { json: { ...doc, ...result, booking_record, invoice: inv, usage: res.usage || null } };
});
