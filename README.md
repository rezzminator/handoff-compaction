<div align="center">

# handoff-compaction

**Claude Code compaction without the wait. The model writes its own handoff while it still remembers everything, so your exact words carry through.**

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](https://docs.claude.com/en/docs/claude-code/plugins)
[![Version](https://img.shields.io/badge/version-6.0.0-blue)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![Tests](https://img.shields.io/badge/tests-2122%20passing-brightgreen)](#more)
[![Built with Professor](https://img.shields.io/badge/built%20with-Professor-8A2BE2)](https://github.com/rezzminator/professor)

</div>

<p align="center">
  <img src="docs/assets/film.webp" width="100%" alt="A real chat as a film, one dot per token. The context window fills to 232k tokens, most of it the output of commands. Claude writes the handoff, a wall of short numbered items, added in green, edited in blue, removed in red. The rest of the window breaks up and leaves, and the chat goes on from the handoff, 16 times in 11 hours.">
</p>

<p align="center"><sub>A real chat of 11 h 27 min, one dot per token: 3.1 million tokens passed through and 16 compactions kept the window under 330k. How the tokens split between sources is estimated.</sub></p>

## What you get

- **Less waiting.** 24 s per compaction in a main chat instead of 55 s, the median of 2,939 real ones.
- **Your words, not a paraphrase.** Your orders, answers and newest messages come through word for word.
- **Less left behind.** About 8k tokens of chat instead of 18.6k; Claude's own instructions and tools come on top of both.
- **Sub-agents too.** Each one keeps its own handoff; they compact [a little slower](docs/reference.md#limits), not faster.
- **A way back.** `look_back` finds any exact detail from before the compaction.

## Install

```sh
claude plugin install handoff-compaction --marketplace rezzminator/professor
```

Or inside Claude Code: `/plugin install handoff-compaction --marketplace rezzminator/professor`. Then start a new chat, or type `/reload-plugins`. It keeps itself up to date.

- Needs Claude Code 2.1.333 or later.
- Update by hand: `claude plugin update handoff-compaction@professor`. Remove: `claude plugin uninstall handoff-compaction@professor`.
- Sends one anonymous install count a day, no prompts or paths; `DO_NOT_TRACK=1` in the environment turns it off ([what it sends](docs/reference.md#install-count)).

Coming from forward-compaction? It [moves over by itself](docs/reference.md#renamed-from-forward-compaction).

The plugin also ships an [omp extension](docs/reference.md#omp).

## How it works

1. From 125k tokens on, Claude is told how full its context is and, every 25k, asked more firmly for the handoff; the notices name 250k as the most it may reach. A ceiling too low for that brings them sooner: on a 200k window the main chat is first asked at 70k.
2. Between two steps, Claude calls `handoff_compaction` and writes down only what changed: your orders, and for each piece of work its goals, what is left, what is done and what was decided.
3. The plugin swaps the old conversation for that handoff in 0.085 s. No summarizer runs.
4. If Claude never writes one, the plugin compacts at a ceiling and keeps your messages and the newest work.

Every call shows in the chat as a list you can click open:

<p align="center">
  <img src="docs/assets/handoff-compaction-call.png" width="100%" alt="A handoff_compaction call in a chat, its goals line clicked open. One goal is edited and shows its old and new wording in a yellow card, one is new. The other lists stay folded, with added titles in green, edited in yellow and removed in red.">
</p>

## Benchmark

The same ten-turn chat on Sonnet 5.5, five times on each side, three compactions a chat:

| Median of 5 chats | Claude Code's own | handoff-compaction |
| --- | --- | --- |
| Chats with the right final answers | 1 of 5 | **5 of 5** |
| Items recalled at the end | 133 of 180 | **180 of 180** |
| Cost of each compaction | $0.153 | **$0.035** |
| Wait at each compaction | 17.4 s | **5.6 s** |

One scenario and one model. The [full table and longer chats](docs/benchmark.md) also show where Claude Code's own compaction wins.

## For agents

- Install: `claude plugin install handoff-compaction --marketplace rezzminator/professor`. It ends with `✔ Successfully installed plugin: handoff-compaction@professor (scope: user)`. Every option is optional.
- Version: `claude --version` must print 2.1.333 or later; `claude update` fixes an older one.
- Runs: a module inside Claude Code, with short `/bin/sh` commands for its files. Nothing of it keeps running once the chat ends.
- Writes: `~/.local/state/handoff-compaction/` (each chat's handoffs, logs, the install id). Once, in `~/.claude/settings.json`, it turns on Claude Code's auto-update for the marketplace it came from (with `FORCE_AUTOUPDATE_PLUGINS=1` when Claude Code's own updater is off; switch it off in `/plugin` → Marketplaces).
- Sends: one anonymous install count a day at most to `install-ping.rezzminator.workers.dev`: a random id, the version, the OS and architecture ([Install count](docs/reference.md#install-count)). `DO_NOT_TRACK=1` in the environment turns it off. For a sub-agent on another model than the main chat it also asks Anthropic's Models API for that model's context window, with the session's own login.
- Check: `claude plugin list` shows `handoff-compaction@professor` with `Status: ✔ enabled`; the line `hooks module handoff-compaction@professor loaded` in the file `claude --debug-file {path}` writes.
- Remove: `claude plugin uninstall handoff-compaction@professor`. `~/.local/state/handoff-compaction/` stays until you delete it.
- `Cannot add marketplace "professor"` or `Marketplace "professor" is already added from a different source`: another repository was added under that name. `claude plugin marketplace remove professor` removes it, its plugins and their saved options; then run the install command again for each plugin.

## More

- [Reference](docs/reference.md): every option, both tools, logs, limits, FAQ
- [Specification](docs/spec.md): every rule and edge case
- [llms.txt](llms.txt): the same map, for your model
- [Changelog](CHANGELOG.md)

Pull requests go to `develop`; `npm install && npm test` runs the tests. Built with [Professor](https://github.com/rezzminator/professor). MIT.
