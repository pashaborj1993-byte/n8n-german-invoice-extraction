// Minimal stand-in for the n8n Code node runtime, so the exact JS embedded in
// the workflow can be unit-tested and demoed without an n8n instance.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const wrapItems = (items) => items.map((it) => (it && it.json ? it : { json: it }));

/**
 * @param {string} file   file in src/
 * @param {object} ctx    { items, nodes: { [nodeName]: items[] }, mode, itemIndex, execution, helpers }
 */
export async function runCode(file, ctx = {}) {
  const code = readFileSync(join(root, 'src', file), 'utf8');
  const items = wrapItems(ctx.items || []);
  const nodes = Object.fromEntries(Object.entries(ctx.nodes || {}).map(([k, v]) => [k, wrapItems(v)]));
  const idx = ctx.itemIndex || 0;
  const $ = (name) => {
    const list = nodes[name];
    if (!list) throw new Error(`Node "${name}" has no data in this test context`);
    return { all: () => list, first: () => list[0], item: list[idx] || list[0] };
  };
  const $input = { all: () => items, first: () => items[0], item: items[idx] };
  const $execution = ctx.execution || { id: 'test', resumeUrl: 'https://n8n.example.com/webhook-waiting/test' };
  const fn = new AsyncFunction('$input', '$', '$json', '$execution', 'helpers', code);
  const self = { helpers: ctx.helpers || {} };
  const out = await fn.call(self, $input, $, items[idx]?.json, $execution, self.helpers);
  return Array.isArray(out) ? out.map((o) => o.json) : out.json;
}

export const configFromWorkflow = () => {
  const wf = JSON.parse(readFileSync(join(root, 'workflows', 'invoice-extraction.json'), 'utf8'));
  const cfg = wf.nodes.find((n) => n.name === 'Config');
  return Object.fromEntries(cfg.parameters.assignments.assignments.map((a) => [a.name, a.value]));
};
