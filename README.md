# German Invoice Extraction with n8n + Claude (§ 14 UStG checks)

An importable **n8n workflow** that turns incoming **German invoices (Rechnungen)**, PDFs, scans or phone photos, into clean booking data. **Claude** reads the document; **plain code** then checks it against German VAT rules before anything is booked or paid.

![Workflow in n8n](docs/images/workflow.png)

> **For SMEs and Steuerberater workflows:** no more typing invoice numbers, amounts and IBANs by hand. Correct invoices flow straight into your spreadsheet or bookkeeping tool; wrong ones (bad math, missing mandatory fields, tampered IBAN) are stopped and sent to a person with the exact problem named.

## How it works

```mermaid
flowchart LR
    A[📄 Invoice PDF / photo<br/>upload or email attachment] --> B[Prepare document<br/>base64, type, size]
    B --> C[🤖 Claude<br/>reads the document,<br/>returns schema-valid JSON]
    C --> D[🧮 Deterministic checks<br/>§ 14 UStG fields, VAT math,<br/>IBAN checksum, § 19 / § 13b]
    D --> E{All checks passed?}
    E -- yes --> F[✅ Return booking record<br/>JSON / CSV row]
    E -- no --> G[✉️ Email accounting<br/>with every problem listed] --> H[⚠️ Return 422 + details]
```

**AI reads, code verifies.** The model never decides whether an invoice is correct. That is done by ordinary, tested JavaScript, so a misread number is caught instead of booked.

### Extracted fields

Supplier and recipient (name, address, USt‑IdNr., Steuernummer) · Rechnungsnummer · Rechnungsdatum · Leistungsdatum/-zeitraum · Fälligkeit · line items (description, quantity, unit, unit price, net, VAT rate) · VAT breakdown per rate · net / VAT / gross totals · IBAN / BIC · payment terms · reverse charge (§ 13b) · Kleinunternehmer (§ 19) · document type.

### Checks

| Check | Rule | Severity |
|---|---|---|
| Mandatory fields | Supplier & recipient name/address, USt‑IdNr. or Steuernummer, invoice number, invoice date (§ 14 Abs. 4 UStG) | error |
| Small invoices | Up to 250 € gross only need the reduced set (§ 33 UStDV) | relaxes the above |
| Service date | Leistungsdatum present (§ 14 Abs. 4 Nr. 6 UStG) | warning |
| Line math | quantity × unit price = line total; lines add up to net | error |
| VAT math | net × rate = VAT for every rate; breakdown adds up; net + VAT = gross | error |
| VAT rates | 19 %, 7 % or 0 % | warning |
| Zero VAT | Needs a reason: § 19 Kleinunternehmer or § 13b reverse charge | error |
| IBAN | ISO 13616 mod‑97 checksum, DE length 22 | error |
| Formats | USt‑IdNr. `DE` + 9 digits, plausible Steuernummer, due date not before invoice date | warning |

### What accounting receives when something is wrong

<img src="docs/images/review-email.png" width="520" alt="Review email listing the errors found">

### A real run in n8n (invoice with planted errors)

![Execution routed to review](docs/images/execution-needs-review.png)

*Recorded in n8n 2.50 against a local stand‑in for the Claude API (hence the `127.0.0.1` URL on the HTTP node). The PDF was uploaded to the webhook, failed six checks, was emailed to accounting and answered with HTTP 422.*

## Quick start

1. **Import** `workflows/invoice-extraction.json` (n8n → Workflows → Import from file).
2. **Credentials**
   - `Claude: Extract Invoice`: Header Auth, name `x-api-key`, value = your [Anthropic API key](https://console.anthropic.com/).
   - `Email Accounting`: SMTP.
   - Optional `Invoices Inbox (IMAP)`: e.g. `rechnungen@your-company.de`; enable the node.
3. **Config node:** accounting email, sender email, model (`claude-opus-5-5` by default), effort (`medium`).
4. **Activate** and upload an invoice:

```bash
curl -X POST https://<your-n8n>/webhook/invoice \
  -F "data=@samples/invoices/01-it-services-19.pdf;type=application/pdf"
```

Response (shortened):

```json
{
  "status": "ok",
  "errors": [],
  "warnings": [],
  "booking_record": {
    "supplier": "Nordlicht IT-Services GmbH",
    "supplier_vat_id": "DE123456789",
    "invoice_number": "RE-2026-1148",
    "invoice_date": "2026-11-28",
    "due_date": "2026-12-12",
    "total_net": 1500, "total_vat": 285, "total_gross": 1785,
    "net_19": 1500, "vat_19": 285,
    "iban": "DE34200505501234567890"
  },
  "invoice": { "...": "full extraction incl. line items" }
}
```

HTTP `200` means ready to book, `422` means a person should look at it.

## Sample invoices

All companies, tax numbers and IBANs are invented. Regenerate with `python3 scripts/generate-sample-invoices.py`.

| File | Scenario | Result |
|---|---|---|
| `01-it-services-19.pdf` | IT services, 19 %, service period | ✅ ok |
| `02-catering-mixed-7-19.pdf` | Food 7 % + service 19 %, under 250 € | ✅ ok (small invoice rules) |
| `03-freelancer-kleinunternehmer.pdf` | Photographer, § 19 UStG, no VAT | ✅ ok |
| `04-invoice-with-errors.pdf` | Wrong line total, wrong VAT, tampered IBAN, no tax ID, no recipient address, no service date, due before issue | ⚠️ needs review (6 errors, 2 warnings) |

## Run the logic without n8n

The Code‑node JavaScript lives in [`src/`](src) and is unit‑tested; `npm run build` embeds it into the workflow JSON.

```bash
npm test                          # 12 tests
npm run demo                      # replays recorded extractions for the 4 sample PDFs
npm run demo -- --live            # sends the sample PDFs to Claude (needs ANTHROPIC_API_KEY)
npm run demo -- --live my.pdf     # your own invoice
```

The demo writes `out/<file>.result.json` and a semicolon‑separated `out/booking-records.csv` that opens directly in German Excel.

## Design decisions

- **Native document understanding.** The PDF or image goes to Claude as a document/image block, so scanned and photographed invoices work without a separate OCR step.
- **Structured outputs.** A strict JSON schema (`output_config.format`) guarantees parseable output with `null` for anything not on the page, instead of guesses.
- **Deterministic validation.** Arithmetic, legal mandatory fields and IBAN checks run in code with a 2‑cent rounding tolerance.
- **Fail safe.** API errors, refusals, truncated output and missing attachments all end in the review branch with the reason.
- **Prompt‑injection aware.** The document is declared untrusted data in the system prompt.
- **Data protection.** Invoices contain personal data. Only the document being processed is sent to the model; add Anthropic to your processing records and DPA. The 25 MB per‑file limit stays under the API's 32 MB request cap.

## Extending it

- **Book it:** after `Respond: Extracted`, add Google Sheets, Airtable, lexoffice, sevDesk or a DATEV CSV export using `booking_record`.
- **E‑invoices (XRechnung / ZUGFeRD):** since 2025, German businesses must be able to receive structured e‑invoices. For ZUGFeRD PDFs, read the embedded XML first and use Claude only as the fallback for paper and image invoices.
- **Duplicate detection:** look up `supplier_vat_id + invoice_number` in your sheet or database before booking.
- **Approval for payment:** reuse the Wait‑node approval pattern from the companion repo [n8n-ai-lead-to-crm](https://github.com/pashaborj1993-byte/n8n-ai-lead-to-crm).

## Project layout

```
workflows/invoice-extraction.json      importable n8n workflow (generated)
src/*.js                               Code-node sources (single source of truth)
scripts/build-workflow.mjs             builds the workflow JSON from src/
scripts/generate-sample-invoices.py    creates the sample PDFs + expected JSON
scripts/demo.mjs                       offline / live demo, CSV export
samples/invoices/                      4 fictional German invoices
samples/expected/                      expected extraction per invoice
test/                                  node:test suite
```

## Requirements

- n8n 1.x or 2.x (built and run on n8n 2.50); core nodes only.
- Node.js 20+ for tests and demo; Python 3 + `reportlab` only to regenerate the samples.

## Disclaimer

This is a technical demo, not tax advice. The checks cover common § 14 UStG requirements; have your Steuerberater confirm the rules for your business.

## License

[MIT](LICENSE)
