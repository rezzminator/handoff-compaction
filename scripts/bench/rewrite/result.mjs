#!/usr/bin/env node
// Builds one run's result.json from its scratch folder: the signal call, old and new frontier sizes, the storage the
// call wrote, the cost by class (meter.mjs and prices.json of the bench beside), requests and wall time; copies the
// run's records and the plugin's state folder beside it.
// Env: LAB (the lab folder holding rungs/). Usage: node result.mjs <scratch> <lab-run-dir> --rung <file> --version <v> --effort <e> --run <n> --session <id> --state <folder> --wall <s> [--failed <reason>]
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { meter, pricesFor } from '../meter.mjs';
import { readJson, readRun } from '../transcript.mjs';
import { partsOf } from './parts.mjs';
import { signal } from './signal.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const [scratch, out, ...rest] = process.argv.slice(2);
const arg = (name) => { const i = rest.indexOf(`--${name}`); return i < 0 ? undefined : rest[i + 1]; };
const CHARS_PER_TOKEN = 2; // core/frontier.ts frontierTokensOf

/** The size of a frontier, whole and by part, as core/frontier.ts `frontierSize` counts it: every item and next. */
function size(frontier) {
  const tokensOf = (chars) => Math.ceil(chars / CHARS_PER_TOKEN);
  const parts = partsOf(frontier).map(({ name, items }) => ({ name, items: items.length, chars: items.reduce((sum, [, text]) => sum + text.length, 0) }));
  const next = (frontier.next ?? '').length;
  return {
    total: { items: parts.reduce((sum, p) => sum + p.items, 0), tokens: tokensOf(parts.reduce((sum, p) => sum + p.chars, next)) },
    ...Object.fromEntries(parts.map((p) => [p.name, { items: p.items, tokens: tokensOf(p.chars) }])), next: tokensOf(next),
  };
}

mkdirSync(out, { recursive: true });
const rung = readJson(`${process.env.LAB}/rungs/${arg('rung')}`);
const transcript = join(out, 'transcript.jsonl');
cpSync(join(scratch, 'transcript.jsonl'), transcript);
for (const f of ['otel.jsonl', 'run.json', 'launch.sh', 'settings.json', 'planted.json', 'say-A.out', 'say-B.out', 'say-C.out', 'drive.log', 'pane-fail.txt']) if (existsSync(join(scratch, f))) cpSync(join(scratch, f), join(out, f));
if (existsSync(join(scratch, 'logs'))) cpSync(join(scratch, 'logs'), join(out, 'logs'), { recursive: true });
const state = arg('state');
if (state && existsSync(state)) cpSync(state, join(out, 'state'), { recursive: true });

const sig = signal(transcript);
const call = sig.call, failed = arg('failed');
const input = call?.input ?? {};
const stored = join(out, 'state/frontier.json');
const replaced = existsSync(join(out, 'state')) ? readdirSync(join(out, 'state')).filter((f) => /^frontier-replaced(\.\d+)?\.md$/.test(f)).sort().at(-1) : undefined;

const table = readJson(process.env.BENCH_PRICES || join(here, '../prices.json'));
const m = meter(out, table);
const priced = { input: 0, output: 0, cache_write: 0, cache_read: 0 };
for (const r of readRun(out).requests) {
  let p; try { p = pricesFor(r.model, table); } catch { continue; }
  const w1h = r.cacheWrite1h ?? 0, w5m = r.cacheWrite5m ?? r.cacheWrite - w1h;
  priced.input += r.input * p.input / 1e6; priced.output += r.output * p.output / 1e6; priced.cache_read += r.cacheRead * p.cacheRead / 1e6; priced.cache_write += (w5m * p.cacheWrite5m + w1h * p.cacheWrite1h) / 1e6;
}
const usd = { ...priced, total: priced.input + priced.output + priced.cache_write + priced.cache_read };
const rungName = arg('rung').replace(/\.json$/, '');
const result = {
  rung: rungName, version: arg('version'), model: m.model, effort: arg('effort'), run: Number(arg('run')),
  tool_called: failed ?? call?.tool ?? 'none', wake_line: sig.wake, call_landed: call?.landed ?? false, call_result: call?.result ?? null,
  input,
  old_tokens: size(rung),
  new_tokens: call !== null && existsSync(stored) ? size(readJson(stored)) : null,
  storage_changes: Array.isArray(input.storage) ? input.storage : input.storage === undefined ? [] : [input.storage],
  replaced_file: replaced === undefined ? null : join(out, 'state', replaced),
  planted: existsSync(join(scratch, 'planted.json')) ? readJson(join(scratch, 'planted.json')) : null,
  usd, meter_total_usd: m.run.cost_usd, reported_usd: m.run.reportedUsd, unpriced_models: m.run.unpricedModels,
  requests: m.run.requests, tokens: m.run.tokens, wall_seconds: Number(arg('wall')),
  transcript, session: arg('session'),
};
writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ tool_called: result.tool_called, old: result.old_tokens.total, new: result.new_tokens?.total ?? null, usd: result.usd, requests: result.requests, wall_seconds: result.wall_seconds }));
