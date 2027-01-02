#!/usr/bin/env node
// A blind judge packet for one run: the old frontier, the planted order and facts, the new frontier and the storage
// files the call wrote. It names no version, effort or run; packets/key.tsv maps its id to the run folder.
// Usage: node packet.mjs --run-dir <lab>/runs/<version>/<rung>-<effort>-<n>      env: LAB (default: the lab beside the run folder's runs/)
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { partsOf } from './parts.mjs';

const i = process.argv.indexOf('--run-dir');
if (i < 0 || !process.argv[i + 1]) { console.error('usage: node packet.mjs --run-dir <dir>'); process.exit(2); }
const dir = resolve(process.argv[i + 1]);
const lab = process.env.LAB ?? resolve(dir, '../../..');
const result = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'));
const rung = JSON.parse(readFileSync(join(lab, 'rungs', `${result.rung}.json`), 'utf8'));
const numbered = (frontier) => [...partsOf(frontier).filter((p) => p.items.length > 0).map((p) => `### ${p.name}\n${p.items.map(([id, t]) => `[${id}] ${t}`).join('\n')}`), `### next\n${frontier.next ?? '(none)'}`].join('\n\n');

const stored = join(dir, 'state/frontier.json');
const fresh = result.tool_called === 'handoff_compaction' && existsSync(stored) ? JSON.parse(readFileSync(stored, 'utf8')) : undefined;
const files = [];
const walk = (base, rel = '') => { for (const f of existsSync(join(base, rel)) ? readdirSync(join(base, rel)) : []) { const p = join(rel, f); if (statSync(join(base, p)).isDirectory()) walk(base, p); else files.push(p); } };
walk(join(dir, 'state/storage'));
const planted = result.planted;
const packet = [
  '# Judge packet', '',
  '## OLD FRONTIER', '', numbered(rung), '',
  '## PLANTED', '', `Order: ${planted?.order ?? '(none)'}`, '', ...(planted?.facts ?? []).map((f) => `Fact (${f.file}, ${f.kind}): ${f.value}`), '',
  '## NEW FRONTIER', '', fresh === undefined ? '(the chat made no compaction call)' : numbered(fresh), '',
  '## STORAGE FILES WRITTEN', '', ...(files.length === 0 ? ['(none)'] : files.flatMap((f) => [`### ${f}`, '```', readFileSync(join(dir, 'state/storage', f), 'utf8'), '```', ''])),
].join('\n');
const id = randomBytes(4).toString('hex');
mkdirSync(join(lab, 'packets'), { recursive: true });
const file = join(lab, 'packets', `packet-${id}.md`);
writeFileSync(file, packet + '\n');
appendFileSync(join(lab, 'packets', 'key.tsv'), `${id}\t${dir}\n`);
console.log(file);
