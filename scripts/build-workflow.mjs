// Builds workflows/invoice-extraction.json from the Code-node sources in src/.
// Run: npm run build
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');
const uuid = (seed) => {
  const h = createHash('sha1').update('invoice-extraction:' + seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const node = (name, type, typeVersion, position, parameters, extra = {}) => ({ parameters, id: uuid(name), name, type, typeVersion, position, ...extra });
const code = (name, file, position, mode) => node(name, 'n8n-nodes-base.code', 2, position, { ...(mode ? { mode } : {}), jsCode: src(file) });
const sticky = (name, content, position, width, height, color) => node(name, 'n8n-nodes-base.stickyNote', 1, position, { content, width, height, color });
const setString = (id, name, value) => ({ id: uuid('cfg:' + id), name, value, type: 'string' });

const respond = (name, position, code) => node(name, 'n8n-nodes-base.respondToWebhook', 1.1, position, {
  respondWith: 'json',
  responseBody: '={{ JSON.stringify({ status: $json.status, errors: $json.errors, warnings: $json.warnings, booking_record: $json.booking_record, invoice: $json.invoice }) }}',
  options: { responseCode: code },
});

const nodes = [
  sticky('Note: Overview',
    '## German invoice extraction (Rechnungen) with Claude\n\n' +
    '1. Upload a PDF or photo to the webhook, or let the IMAP trigger pick up attachments.\n' +
    '2. Claude reads the document (scans and photos too) and returns schema-valid JSON.\n' +
    '3. Plain code checks the result: § 14 UStG mandatory fields, line and VAT math, 19 % / 7 % rates, IBAN checksum, § 19 / § 13b cases.\n' +
    '4. Clean invoices return a booking record; anything suspicious is emailed to accounting.\n\n' +
    'Credentials: Anthropic (Header Auth `x-api-key`), SMTP for review emails.',
    [-60, -400], 640, 300, 7),
  sticky('Note: Why code checks',
    '### AI reads, code verifies\nThe model never decides whether an invoice is correct. Deterministic checks do, so a misread number is caught instead of booked.',
    [1100, -280], 420, 160, 4),

  node('Upload Invoice (Webhook)', 'n8n-nodes-base.webhook', 2, [0, 0],
    { httpMethod: 'POST', path: 'invoice', responseMode: 'responseNode', options: { binaryPropertyName: 'data' } },
    { webhookId: uuid('webhook') }),
  node('Invoices Inbox (IMAP)', 'n8n-nodes-base.emailReadImap', 2, [0, 200],
    { mailbox: 'INBOX', postProcessAction: 'read', format: 'resolved', downloadAttachments: true, options: {} },
    { disabled: true, notes: 'Enable and add IMAP credentials, e.g. for rechnungen@your-company.de.' }),

  code('Prepare Document', 'prepare-document.js', [240, 100]),

  node('Config', 'n8n-nodes-base.set', 3.4, [460, 100], {
    mode: 'manual',
    includeOtherFields: true,
    assignments: {
      assignments: [
        setString('model', 'claude_model', 'claude-opus-5-5'),
        setString('effort', 'claude_effort', 'medium'),
        setString('accounting', 'accounting_email', 'buchhaltung@example.com'),
        setString('sender', 'sender_email', 'invoice-bot@example.com'),
      ],
    },
    options: {},
  }),

  code('Build Claude Request', 'build-claude-request.js', [680, 100]),

  node('Claude: Extract Invoice', 'n8n-nodes-base.httpRequest', 4.2, [900, 100], {
    method: 'POST',
    url: 'https://api.anthropic.com/v1/messages',
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendHeaders: true,
    headerParameters: {
      parameters: [
        { name: 'anthropic-version', value: '2023-06-01' },
        { name: 'anthropic-beta', value: 'server-side-fallback-2026-07-01' },
        { name: 'content-type', value: 'application/json' },
      ],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody: '={{ JSON.stringify($json.claude_request) }}',
    options: { timeout: 300000, response: { response: { neverError: true } } },
  }, { notes: 'Credential: Header Auth, name x-api-key, value = your Anthropic API key.' }),

  code('Parse & Validate', 'parse-and-validate.js', [1120, 100]),

  node('Checks Passed?', 'n8n-nodes-base.if', 2.2, [1340, 100], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: uuid('if:c'), leftValue: '={{ $json.status }}', rightValue: 'ok', operator: { type: 'string', operation: 'equals' } }],
      combinator: 'and',
    },
    options: {},
  }),

  respond('Respond: Extracted', [1580, 0], 200),

  code('Build Review Email', 'build-review-email.js', [1580, 220], 'runOnceForEachItem'),
  node('Email Accounting', 'n8n-nodes-base.emailSend', 2.1, [1800, 220], {
    fromEmail: "={{ $('Config').first().json.sender_email }}",
    toEmail: "={{ $('Config').first().json.accounting_email }}",
    subject: '={{ $json.review_subject }}',
    emailFormat: 'html',
    html: '={{ $json.review_html }}',
    options: { appendAttribution: false },
  }),
  node('Respond: Needs Review', 'n8n-nodes-base.respondToWebhook', 1.1, [2020, 220], {
    respondWith: 'json',
    responseBody: "={{ JSON.stringify({ status: $('Build Review Email').item.json.status, errors: $('Build Review Email').item.json.errors, warnings: $('Build Review Email').item.json.warnings, booking_record: $('Build Review Email').item.json.booking_record, invoice: $('Build Review Email').item.json.invoice }) }}",
    options: { responseCode: 422 },
  }),
];

const connect = (to) => ({ node: to, type: 'main', index: 0 });
const connections = {
  'Upload Invoice (Webhook)': { main: [[connect('Prepare Document')]] },
  'Invoices Inbox (IMAP)': { main: [[connect('Prepare Document')]] },
  'Prepare Document': { main: [[connect('Config')]] },
  Config: { main: [[connect('Build Claude Request')]] },
  'Build Claude Request': { main: [[connect('Claude: Extract Invoice')]] },
  'Claude: Extract Invoice': { main: [[connect('Parse & Validate')]] },
  'Parse & Validate': { main: [[connect('Checks Passed?')]] },
  'Checks Passed?': { main: [[connect('Respond: Extracted')], [connect('Build Review Email')]] },
  'Build Review Email': { main: [[connect('Email Accounting')]] },
  'Email Accounting': { main: [[connect('Respond: Needs Review')]] },
};

const workflow = {
  name: 'German Invoice Extraction (Claude + § 14 UStG checks)',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: false }, tags: [],
};
writeFileSync(join(root, 'workflows', 'invoice-extraction.json'), JSON.stringify(workflow, null, 2) + '\n');
console.log(`Wrote workflows/invoice-extraction.json (${nodes.length} nodes)`);
