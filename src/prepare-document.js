// n8n Code node: "Prepare Document"  (mode: Run Once for All Items)
// Picks the first PDF or image attachment of each incoming item (webhook upload
// or IMAP email) and base64-encodes it for Claude. Items without a usable file
// are passed on with an error so they end up in the review branch.

const SUPPORTED = {
  'application/pdf': 'document',
  'image/png': 'image',
  'image/jpeg': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
};
const MAX_BYTES = 25 * 1024 * 1024; // the Messages API accepts requests up to 32 MB

const out = [];
const items = $input.all();
for (let i = 0; i < items.length; i++) {
  const item = items[i];
  const binary = item.binary || {};
  const key = Object.keys(binary).find((k) => {
    const mime = String(binary[k].mimeType || '').split(';')[0].trim().toLowerCase();
    return mime in SUPPORTED || /\.pdf$/i.test(binary[k].fileName || '');
  });

  if (!key) {
    out.push({ json: { file_name: '', error: 'No PDF or image attachment found.' } });
    continue;
  }

  const meta = binary[key];
  let mime = String(meta.mimeType || '').split(';')[0].trim().toLowerCase();
  if (!(mime in SUPPORTED)) mime = 'application/pdf';
  const buffer = await this.helpers.getBinaryDataBuffer(i, key);

  if (buffer.length > MAX_BYTES) {
    out.push({ json: { file_name: meta.fileName || key, error: `File too large (${buffer.length} bytes).` } });
    continue;
  }

  out.push({
    json: {
      file_name: meta.fileName || `${key}.${mime.split('/')[1]}`,
      mime_type: mime,
      block_type: SUPPORTED[mime],
      size_bytes: buffer.length,
      file_base64: buffer.toString('base64'),
      received_at: new Date().toISOString(),
      error: '',
    },
  });
}
return out;
