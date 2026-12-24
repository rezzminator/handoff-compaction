<div align="center">

# handoff-compaction

**Claude Code compaction without the wait. The model writes its own handoff while it still remembers everything, so your exact words carry through.**

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](https://docs.claude.com/en/docs/claude-code/plugins)
[![Version](https://img.shields.io/badge/version-5.0.0-blue)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![Tests](https://img.shields.io/badge/tests-1727%20passing-brightgreen)](#more)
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

You need Claude Code with function hooks, an early-access feature. Where Claude Code leaves them off, the plugin [says so at the chat's start](docs/reference.md#limits).

**1.** Add this to `~/.claude/settings.json`:

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1",
    "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "100000"
  }
}
```

**2.** Install the plugin:

```sh
claude plugin marketplace add rezzminator/professor
claude plugin install handoff-compaction@professor
```

**3.** Start a new session. There is nothing else to set. The plugin sends one anonymous install ping a day, no prompts or paths; `DO_NOT_TRACK=1` turns it off ([what it sends](docs/reference.md#install-count)).

Coming from forward-compaction? It [moves over by itself](docs/reference.md#renamed-from-forward-compaction).

## How it works

1. As the context grows, Claude is told how full it is.
2. Between two steps, Claude calls `handoff_compaction` and writes down only what changed: your orders, goals, decisions, what is done, what is left, what comes next.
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

## More

- [Reference](docs/reference.md): every option, both tools, logs, limits, FAQ
- [Specification](docs/spec.md): every rule and edge case
- [llms.txt](llms.txt): the same map, for your model
- [Changelog](CHANGELOG.md)

Pull requests go to `develop`; `npm install && npm test` runs the tests. Built with [Professor](https://github.com/rezzminator/professor). MIT.
