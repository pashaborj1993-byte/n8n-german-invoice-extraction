// Runs the workflow's logic for one invoice file, outside n8n.
// Offline mode replays samples/expected/<name>.json as Claude's answer;
// live mode sends the document to the Claude API (needs ANTHROPIC_API_KEY).
import { readFileSync, existsSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { runCode, configFromWorkflow } from './n8n-code-runner.mjs';

const MIME = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

export async function callClaude(request) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify(request),
  });
  return res.json();
}

export const recordedResponse = (extraction) => ({
  id: 'msg_recorded', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
  content: [{ type: 'text', text: JSON.stringify(extraction) }], stop_reason: 'end_turn',
  usage: { input_tokens: 2400, output_tokens: 700 },
});

export async function processInvoice(file, { root, live = false, response: forced } = {}) {
  const config = configFromWorkflow();
  const buffer = readFileSync(file);
  const binaryItem = { json: {}, binary: { data: { fileName: basename(file), mimeType: MIME[extname(file).toLowerCase()] || 'application/octet-stream' } } };
  const helpers = { getBinaryDataBuffer: async () => buffer };
  const [doc] = await runCode('prepare-document.js', { items: [binaryItem], helpers });
  const [built] = await runCode('build-claude-request.js', { items: [{ ...doc, ...config }], nodes: { Config: [config] } });

  let response = forced;
  if (!response && live) response = await callClaude(built.claude_request);
  if (!response) {
    const rec = join(root, 'samples', 'expected', basename(file).replace(/\.\w+$/, '.json'));
    if (!existsSync(rec)) throw new Error(`No recorded extraction for ${basename(file)}; run with --live`);
    response = recordedResponse(JSON.parse(readFileSync(rec, 'utf8')));
  }
  const [result] = await runCode('parse-and-validate.js', { items: [response], nodes: { 'Build Claude Request': [built] } });
  return { config, doc, request: built.claude_request, response, result };
}
