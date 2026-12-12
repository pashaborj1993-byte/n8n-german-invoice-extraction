// n8n Code node: "Build Review Email"  (mode: Run Once for Each Item)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const inv = $json.invoice || {};
const eur = (n) => (n == null ? '—' : Number(n).toLocaleString('de-DE', { style: 'currency', currency: inv.currency || 'EUR' }));
const list = (arr) => `<ul style="margin:4px 0 12px;padding-left:20px">${arr.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`;

const html = `
<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:640px;color:#212529">
  <h2 style="margin:0 0 4px">Rechnung prüfen: ${esc(inv.supplier?.name || $json.file_name)}</h2>
  <p style="margin:0 0 16px;color:#868e96">${esc($json.file_name)} &middot; Nr. ${esc(inv.invoice_number || '—')} &middot; ${esc(inv.invoice_date || '—')}</p>
  <p style="font-size:20px;margin:0 0 16px"><b>${eur(inv.total_gross)}</b> <span style="color:#868e96;font-size:14px">brutto (netto ${eur(inv.total_net)}, USt. ${eur(inv.total_vat)})</span></p>
  <p style="margin:0;font-weight:600;color:#c92a2a">Fehler</p>${list($json.errors || [])}
  ${($json.warnings || []).length ? `<p style="margin:0;font-weight:600;color:#e67700">Hinweise</p>${list($json.warnings)}` : ''}
  <p style="color:#868e96;font-size:12px">Automatically extracted with Claude and checked against § 14 UStG rules. Please verify against the original document.</p>
</div>`;

return { json: { ...$json, review_subject: `Rechnung prüfen: ${inv.supplier?.name || $json.file_name} (${($json.errors || []).length} Fehler)`, review_html: html } };
