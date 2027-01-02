# handoff-compaction: reference

The detail behind the [README](../README.md), written for a model or a person who needs the exact rule: how a compaction runs, every argument of both tools, every option with its default, logs, privacy, limits. The full specification is [spec.md](./spec.md); measurements are in [benchmark.md](./benchmark.md) and [field-medians.md](./field-medians.md).

## How it works

```mermaid
flowchart LR
    A[Model works] --> B{Context past<br/>a nudge point?}
    B -- no --> A
    B -- yes --> C[Nudge: write your handoff<br/>between two steps]
    C --> D[Model calls handoff_compaction:<br/>handoff stored]
    D --> E[Next compaction:<br/>facts + handoff + later messages]
    E --> A
    B -- ceiling reached,<br/>no handoff --> F[Automatic compaction:<br/>facts + newest messages]
    F --> A
```

1. **Nudge.** After a tool result, once the context has reached the nudge start (`HANDOFF_COMPACTION_START`, 125k tokens, held at the ceiling / 1.6 where a small window needs it: 75k for a main chat on a 200k window), the point from which a call compacts, the model reads one line saying how large its context is, the most it may reach (250k), and asking it to call `handoff_compaction` at the end of the edit or check in hand. Another line follows every fifth of the start (25k), and no two read alike: each is worded more firmly than the one before, from timing the call within the step in hand to stopping where it is, then a last notice, before the ceiling, that the plugin is about to compact by itself. A model that holds a handoff is asked for only what changed since, and reads the handoff behind the line, each sentence of an item under a letter of its own (`[2a] … [2b] …`), so it can remove or replace one sentence; one that holds none is asked for its first. From the same point on a tool result ends with `[Context-size: 152k of 250k]` at each new whole percent of the max context. A model on the ignore list, or a loop that was not offered `handoff_compaction`, gets neither. After a compaction the next nudge waits for the nudge start, or one step past the size the wake landed at when that is larger, so a handoff never loops. Setting `HANDOFF_COMPACTION_MAIN_NUDGE_ROOM` or `HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM` makes the first nudge come that working room above the floor instead of at the nudge start; a party's floor is its first context reading ever, after a compaction the larger of its first two readings, or any lower reading. The rules that always hold (when to call, how to keep the frontier clean, what goes in storage, how to read a wake) stand in the tool's description, which every chat offered the tool reads before its first message.
2. **Handoff.** The model calls `handoff_compaction` with what changed since its last call, by item number. The plugin writes the change to its files on disk and installs nothing yet; a second call before the install applies on top of the first. A call that leaves no open goal or no `next`, or one whose last field arrived as broken JSON that the plugin repaired, waits one request before it installs: the first compaction ask Claude Code makes after it is skipped, so the next request can send the rest of the frontier, and the ask after that installs it as it stands, its wake naming what it lacks. A model's response can end right after a leaked tool-call tag, so a call can arrive carrying only its first fields; a repaired field with another field after it ended nothing, and its call installs at once. A call whose whole input arrives as JSON that does not parse is repaired and read the same way, and waits only when its text reads as cut short. A call made before the context has reached the point where a notice asks only updates the handoff and compacts nothing: the reply says so, and a notice asks for the call once the context has grown enough. A call with `rewrite` compacts at any size, and so does a main chat call that changes its model or its prompt-cache length, as both begin only at a compaction.
3. **Install.** A handoff stored from the nudge start on installs: the main chat's at the end of its turn, and a sub-agent's at Claude Code's next compaction ask. Everything before the call is replaced by the facts the plugin recorded and the handoff, and the messages after the call are kept, as many as fit. The handoff is shown part by part: the orders, places and closed threads, then each thread with its goals, steps left, finished steps, rulings and what it found out, then `next`. A step that waits is followed by the live state of the agent it names, from the agent list: running, completed, gone; or by `waiting on the user`. A handoff stored by an earlier version, in lists, is read into threads as it loads.
4. **Ceiling.** A chat that reaches 60% of its window with no handoff (80% for a sub-agent) is compacted automatically, keeping the recorded facts, its newest messages and a note that no handoff was written. A main chat that a compaction leaves near or past that size (many tools, large memory files) is instead held until it has grown its nudge room (15% of its window, never more than a quarter of the ceiling; a set `HANDOFF_COMPACTION_MAIN_NUDGE_ROOM` whole) past it, or a request no longer fits, so it is not compacted at every step for nothing; one line after each compaction says so and names the largest part of what no compaction removes.

The main chat also writes its handoff when its whole work is finished, passing its final report in the same call (`reply`): the plugin delivers that text as the chat's final message, word for word, and the turn ends there. A finished chat otherwise sits on a large context until you reply, the prompt cache expires meanwhile, and your reply, whatever it says, re-sends all of it at full price. The main chat reads that rule in its first three nudges. A sub-agent is never asked on its own: one whose brief asks for it passes its final report in its last call, which is still written on everything it read and reaches its parent as its result, so a later message that resumes it meets a small context.

### What the model wakes up with

After a compaction the model's context holds, oldest first:

1. **The facts the plugin recorded as they happened:** your standing orders; anything that arrived after the handoff call; the plan file when in plan mode; for a sub-agent, the documents its brief names (below); your newest messages that fit 4,000 words, each whole and each once it reached the model (one you pull back from the queue never does), and every answer you gave (a sub-agent's brief instead, only while its handoff holds no open goal or no next action: past that the handoff's orders hold what still binds, and `look_back` finds the brief word for word); the skills in use, each listed by name and description, its text carried only when it is pinned; the agents and background shells; the shell commands it ran; the files it touched; the task list; any files the handoff asked to carry; and the model's storage, each file by name and description under the folder it reads them from.
2. **The handoff as the plugin holds it**, each item under its number, with an instruction to continue from its next action.
3. **The messages after the call, word for word**, as many as fit. Any dropped are named as not carried.

A brief that hands its rules to a file ("build per /flight/spec.md") would lose that file's text with the context a compaction drops. So every wake of a sub-agent, handoff or mechanical, reads in the documents its brief names: each path in it, absolute or under `~`, ending in `md`, `markdown`, `txt`, `rst` or `adoc`, that the sub-agent itself opened and did not write or edit, and that its handoff does not already carry; where the handoff differs from one of them, the handoff holds. They are read from disk at install within 40,000 characters together, the one that crosses the limit cut at its last line that fits with a line saying where to Read on, and one with no room left or that cannot be read is named as not carried. Source, data and log files a brief names are never carried this way. On a mechanical wake such a document is left out of the newest files, so it appears once.

On your screen the facts and the handoff fold to a card of at most four rows, where Claude Code's fullscreen view would otherwise draw them whole; the transcript view (ctrl+o) shows both in full. The card says what happened, draws the context before → after as a bar scaled to the window (`312k → 41k of 1M context`, the size after measured at the first request after the install), and names the frontier's items and characters, the facts, the storage files and the skills carried whole; it survives a plugin reload and a resume. Only the drawing folds: the model reads every word.

Claude Code can also precompute its own compaction summary in the background (the `/config` row "Precompute compaction"). That summary could be swapped in at the ask point and replace the handoff this plugin installs, so the plugin turns the setting off when it loads, once, and says so; a setting locked by managed settings is left on with a warning.

Every figure, limit and edge case is in the [behaviour reference](./spec.md).

## The tools

### `handoff_compaction`

The model keeps its handoff as threads, one for each piece of work it moves forward, and four parts that hold for all of them: `orders`, `places`, `closed` and `next`. Each call sends only what changed, as plain lines in `changes`; whatever it leaves out stays:

```text
handoff_compaction({
  "changes": <the lines below, as one text>,
  "storage": { "add": [{ "name": "survey", "description": "the API survey", "value": "…" }] },
  "load_files": [{ "path": "/abs/plan.md", "why": "the plan I am executing" }],
  "keep_skills": []
})
```

```text
## orders: all hold
## places: 4 moved
[4] src/parse/index.ts:40 parseAll
## T1 Log parser
goals: 7 open
todo: 12 done
x 12: merged, 41 tests pass (`make test`)
+ before 13: Ask reviewer: is the API final? (waits on user)
done: all holds
rulings: all hold
known: 15 wrong
- 15
[8b] the new text of its second sentence
## T2 Login bug: finished
closed: cookie path fixed, live since 3 pm
## new Invoice export
goals:
+ CSV: last month's invoices as a CSV
next: T1, ask the reviewer
```

| Line | What it does |
| --- | --- |
| `## T1 …`, `## new Name`, `## orders`, `## places` | Opens a part; `new` opens a thread. The words behind a name are the model's own look through it and change nothing. |
| `goals:`, `todo:`, `done:`, `rulings:`, `known:` | Opens a list of the thread. |
| `+ Title: text` | Adds an item; `+ before 13: …` puts a step ahead of step 13. |
| `x 12: result` | Ticks a step or a goal off; its text becomes what came out of it. |
| `- 16`, `- 9b`, `- 12-15` | Removes item 16, the second sentence of item 9, or a range. |
| `[8] text`, `[8b] text` | Replaces item 8's text, or its second sentence. `[8] += text` puts words behind it. |
| `> 12, 14-20` | Moves items into the thread the line stands under. |
| `closed: result` | Closes the thread: one line in `closed` keeps the result. |
| `next: text` | Replaces the next action. |

A line that begins none of these goes on with the item above it. What `changes` holds, and the other arguments:

| Argument | What goes in it |
| --- | --- |
| `reply` | The final message of this turn, whole: the main chat's reply to you, or a sub-agent's message to its parent. The call ends the turn and the plugin delivers this text as that message, word for word; the call's row shows its length, never its text. A message that reaches the main chat while the reply is being written is raised again right after the turn, so it is answered next. |
| `orders` | Your orders that bind the rest of the work, in your exact words. They open every compaction until the model removes one by its number: one you lifted, or by itself one given only for work now closed. |
| `places` | Where things are, by the words the model had to look for them under, e.g. `parser entry: src/parse/index.ts:40 parseAll`, so it opens them instead of searching again. A key sent again replaces its place. |
| a thread | One piece of your work with steps of its own. `goals`: what you ask of it, in your words; a new ask is added, never written over another, and one is ticked off when you call it finished or dropped. `todo`: every step left, in order, those that wait on you or an agent too. `done`: what is finished, each with how it was verified; a long one keeps its first sentence at a compaction, the rest in the file of what left the frontier. `rulings`: how something gets done. `known`: what the work found out, with its figures, errors and commands. |
| `closed` | One line for each finished thread. A thread whose goals are all ticked and that has no step left is folded into one by the plugin. |
| `next` | The thread to go on with and the first concrete action after the compaction. |
| `storage` | Markdown files the model keeps for a later step, each with a description; every compaction lists them, and the model reads or edits them with Read and Edit. |
| `load_files` | Files to read back in after the compaction, up to 250 lines each; a binary file is named, never carried. |
| `keep_skills` | Required on every call: the loaded skills and commands the work ahead still follows, by name, `[]` when none. Each named one is carried whole; one left out is gone from the context, only its name stays, and its rules stop applying unless the model loads it again: a mode the user switched on is kept until they lift it, a manual for a step still ahead is kept, one whose step is finished is dropped. |
| `model` | The model the main chat continues on, set only when you ask for it in your own words. A name taken makes the call compact at any context size, as does each later call of main's while the switch still waits for that compaction, and it applies from main's first request after that compaction, never earlier: that request writes the cache the compaction rewrites anyway, so the switch adds only the system-and-tools prefix written once on the new model, as a prompt cache belongs to one model. A sub-agent's call, sent only when its brief asks, switches that agent alone by main's rules but for when it begins: one trial request, then every later request of that agent goes out on the new model, with no wait for a compaction, so its first one pays one prompt-cache miss, the agent's whole context written once more on the new model, and the switch ends when Claude Code names it another model, on an ask-back of its own model, or when the first answer comes from its `from`; its switch is kept in its own folder, so a resumed sub-agent keeps it. |
| `rewrite` | `true` when a notice says the frontier is over-sized, or when you ask for a rewrite: the call then holds the whole frontier, every item with `+`, whatever it leaves out is gone, places excepted, and it compacts at any context size. One with no item to add is applied as any other call, so it empties nothing. |
| `now` | `true` only when you ask to compact now: the call compacts at any context size. |
| `cache_1h` | `true`: the main chat's prompt cache lasts 1 hour from the compaction this call feeds; `false`: 5 minutes; left out, it stays as it is. A call that changes the length compacts at any context size: the compaction rewrites the cache anyway, so the change adds only the system-and-tools prefix written once, as a prompt cache belongs to one length. One asking the length already set changes nothing. The prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent; a sub-agent's changes nothing. `true` is also ignored while `FORCE_PROMPT_CACHING_5M=1` holds the cache at 5 minutes. |

`model` changes the model of each of main's requests as it goes out, and nothing else: Claude Code's own header and `/model` keep showing the earlier model, and your saved default model is never touched. The name is tried first with one small request, a one-word reply that counts toward the session's cost; a name Claude Code does not answer changes nothing, and the call's reply and one warning line say why. One screen line names the model that answers, and every later wake of the main chat tells it which model its requests go out on, and from the compaction the switch begins at, Claude Code's own identity text (its system prompt's environment section and the model note after each compaction) names that model, by the id that answered once one did, its knowledge-cutoff sentence dropped, so the switched chat asked its model answers with the one answering; the state file's `answered` key holds the id that answered. A fork of the main chat started while the switch is on runs on the switched model too, as it reads main's cached context. The switch survives `/reload-plugins` and a resumed chat, and ends when Claude Code gives main another model (`/model`, a relaunch, or Claude Code's own fallback); a name the trial passes that Claude Code still does not take for main (an alias of the model main is on) is answered by the earlier model and ends the switch with a warning line.

The switch reaches the requests of a turn and nothing else. Claude Code's own requests on the main chat's context take no model from a plugin and still name the earlier model: the prompt suggestion it writes after each turn, its own summary at a `/compact` you type, and the fork that writes the frontier under `HANDOFF_COMPACTION_MAIN_FORK`. In a switched chat each of them sends the conversation to the earlier model, and the prompt suggestion keeps a second prompt cache of it there, turn after turn; `"promptSuggestionEnabled": false` in Claude Code's settings stops it.

Outside the expanded view (ctrl+o, `--verbose`, an export) the call's row in the transcript draws what the call did in place of its raw arguments, as an index to read at a glance, and the result block under it draws nothing. The model names each item it adds with a `title` of two or three words, kept with the item; an untitled item is named by the label its text opens with (`Cause found: …`), a goal by its own text. The row draws the next step, then the orders, each thread, the closed threads and the places. A thread the work goes on in shows a line for each of its lists: how many items it holds and, by name, what the call added (green `+`), edited (yellow `~`), moved there (`→`), ticked off (`✓`) and removed (red `−`), or what it holds when the call left it alone; a parked thread is one line with its counts, opening to its lists. A click on a list's line opens its index, one row an item with a bar in its change's colour, its number, its name and the start of its text; each such line stays one screen row at any width, its end cut; a click on an item's row opens its card, bordered in the same colour, with its whole text set one clause or sentence a row, code spans coloured and an edited item's change on one line; `open all` opens every card, and a second click folds each. The places fold the same way, opening to one row a place, its name and location in two columns. Under them, a row for each thing the call brings, absent when there is nothing to say: `storage` (the file count and names, opening to each file's description), `skills` (only on a call that compacts: dropped in red, kept in green, each named by its word), `load`, `reply` (its length), `model` and `cache`. `size` gives the frontier's size, the characters and output tokens of the call, and the context at the call, coloured by how full it is against the most it may reach. Both token figures are Claude Code's own readings, absent until the request reports them. A failed or interrupted call keeps Claude Code's drawing, and the stored result the model reads is unchanged.

An item's number never changes and is never reused. At a compaction each item shows how many compactions it has passed unchanged (`[3 rounds unchanged]`), counted by the plugin, so the model sees what has gone stale and removes it. The call is never refused: the reply gives the new numbers and one line per change, names anything it skipped, gives the handoff's size, and says when the handoff will install; past `HANDOFF_COMPACTION_FRONTIER_WARN_CHARS` a handoff with no item but its goals is also asked for shorter goals and next. A step that waits ends in `(waits on X)`: an agent's id or name, or `user`. Closing a thread takes it out with all its items, and the reply asks the model to review the orders given only for it, as the plugin lifts none. An item that left (removed, or the text an edit replaced) is shown by its first 80 characters, its whole text staying in the history. A `storage`, `load_files` or `keep_skills` value sent as the text of its own JSON is read as that JSON, and one whose JSON does not parse is repaired, each with a note in the reply, and a repaired field makes the call wait one request before it installs; the reply says so and names when the frontier installs. A field the tool does not take, an earlier version's lists among them, is ignored with a note that asks for its content in `changes`, and such a call waits one request too. Everything is written to disk as it arrives, and what leaves the handoff or the storage goes to a history folder beside it, so a restarted chat keeps every number; [State on disk](./spec.md#state-on-disk) has the layout.

### `look_back`

Searches the chat's own transcript from before its latest compaction for an exact detail: an error message, a value, something you said. It takes words to search for, or an entry number to read one entry whole.

## Configuration

### Options

Every option is an environment variable, set in the shell that starts Claude Code or in the `env` block of `settings.json`. The plugin has no `/config` screen. An unset or blank variable uses the default, and a bad value is named on screen and the default applies.

A **size** is a token count (`100000`), a number with a k or m suffix (`100k`, `0.6m`), or a percentage of the max context (`60%`). A **max context** is a token count, never a percentage. A **character count** is a number, a k suffix allowed (`12000`, `12k`). A **flag** is `1`, `0`, `true` or `false`. A **model list** is comma-separated parts of model ids, matched in any case; set to empty, it ignores no model.

| Variable | Type | Default | Meaning |
| --- | --- | --- | --- |
| `HANDOFF_COMPACTION_START` | size | `125k` | Where a chat's first nudge goes out and from where a call compacts, main chat and sub-agent alike. Held at the ceiling / 1.6, so that three notices fit below a small window's ceiling (200k window: 75k; a sub-agent there: 100k). From it follow the step between nudges (a fifth of it), the most the notices say the context may reach (twice it) and the growth a compaction first gets (half of it). `125000`, `125k`, `0.6m`, `10k` at least, or a percentage of the max context, `90%` at most. |
| `HANDOFF_COMPACTION_CEILING` | size | `60%` | With no handoff stored, the main chat's context at which it is compacted automatically; 90% of the window at most. A sub-agent's ceiling lies halfway from it to the full window (80% at `60%`), since it ends with its report. Same forms as `HANDOFF_COMPACTION_START`. |
| `HANDOFF_COMPACTION_MAIN_MAX_CONTEXT` | max context | `window` | The main chat's max context, which its sizes are a percentage of: by default the window Claude Code reports, read again after `/model`. |
| `HANDOFF_COMPACTION_MAIN_CEILING` | size | `unset` | Set, the main chat's ceiling in place of `HANDOFF_COMPACTION_CEILING`: with no handoff stored it is compacted automatically there, or its nudge room past the size its last compaction left when that is higher. |
| `HANDOFF_COMPACTION_MAIN_NUDGE_ROOM` | size | `unset` | Set, the main chat's first nudge goes out once its context has grown this much above its floor (its first size in the session, or after a compaction the larger of its first two sizes, or any lower size), instead of at its nudge start, and after each compaction again this much above the new floor. Held to two `NUDGE_EVERY` below the ceiling, never under one `NUDGE_EVERY`. A set room wins over the nudge start. An invalid value is named in the options errors and no room applies. |
| `HANDOFF_COMPACTION_MAIN_NUDGE_START` | size | `unset` | Set, the main chat's nudge start in place of `HANDOFF_COMPACTION_START`, unless `HANDOFF_COMPACTION_MAIN_FINISH_START` is reached sooner; after a compaction, this size, or half of it past the size the wake landed at when that is larger (after a mechanical wake, or one that grew the context, the smallest size a lean wake settled at counts instead; with none, this size alone). A start above two `NUDGE_EVERY` below the ceiling is held there, never under one `NUDGE_EVERY` above the floor. Decides nothing while the room is set. |
| `HANDOFF_COMPACTION_MAIN_NUDGE_EVERY` | size | `unset` | Set, how much the main chat's context grows between nudges, five of them past the nudge start then being the most the notices say the context may reach; unset, a fifth of the start `HANDOFF_COMPACTION_START` gives (25k), the most then twice the start. |
| `HANDOFF_COMPACTION_MAIN_FINISH_START` | size | `unset` | Set, the main chat's context from which, once it has also grown one `NUDGE_EVERY` above its floor, its calls compact and its nudges start, when that comes before its nudge start or room, after each compaction too; unset, the start `HANDOFF_COMPACTION_START` gives. Held below the ceiling as the nudge start is. |
| `HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT` | max context | `model` | Every sub-agent's max context when set; unset, each sub-agent's own model's: 1M for a model id carrying `[1m]`, the main chat's window for a sub-agent on the main chat's model, and for any other the context window Anthropic's Models API states for that model, asked once per model in a session; 200k while that is not known, and the decision log says so ([Max contexts](./spec.md#max-contexts)). |
| `HANDOFF_COMPACTION_SUBAGENT_CEILING` | size | `unset` | Set, every sub-agent's ceiling, at which it is compacted automatically with no handoff stored; unset, halfway from `HANDOFF_COMPACTION_CEILING` to its full window (160k on 200k, 800k on 1M). |
| `HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM` | size | `unset` | Set, a sub-agent's first nudge goes out once its context has grown this much above its floor (its first size, or after a compaction the larger of its first two sizes, or any lower size), instead of at its nudge start, and after each compaction again this much above the new floor. Held to two `NUDGE_EVERY` below the ceiling, so a sub-agent on a 200k max context is still nudged before its 160k ceiling, and never under one `NUDGE_EVERY`. A set room wins over the nudge start. An invalid value is named in the options errors and no room applies. |
| `HANDOFF_COMPACTION_SUBAGENT_NUDGE_START` | size | `unset` | Set, a sub-agent's nudge start in place of `HANDOFF_COMPACTION_START`; after a compaction, this size, or half of it past the size the wake landed at when that is larger (after a mechanical wake, or one that grew the context, the smallest size a lean wake settled at counts instead; with none, this size alone). A start above two `NUDGE_EVERY` below the ceiling is held there, never under one `NUDGE_EVERY` above the floor. Decides nothing while the room is set. |
| `HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY` | size | `unset` | Set, how much a sub-agent's context grows between nudges, five of them past the nudge start then being the most the notices say the context may reach; unset, a fifth of the start `HANDOFF_COMPACTION_START` gives, the most then twice the start. |
| `HANDOFF_COMPACTION_CEILING_NATIVE` | flag | `0` | `1`: at the ceiling with no handoff, Claude Code's own summary runs instead of the automatic compaction. |
| `HANDOFF_COMPACTION_IGNORE_MODELS` | model list | `haiku` | Models that get no nudge and are compacted by Claude Code's own summary at `HANDOFF_COMPACTION_IGNORE_CEILING`; they are not offered `handoff_compaction`, and a call of it stores nothing ([Ignored models](./spec.md#ignored-models)). |
| `HANDOFF_COMPACTION_IGNORE_CEILING` | size | `250000` | The ceiling of every party, main chat and sub-agent, on an ignored model or without `handoff_compaction` among its tools: Claude Code's own summary runs there, whatever `HANDOFF_COMPACTION_CEILING_NATIVE` says, never the automatic compaction; the party's own ceiling applies when it is lower (160k on a 200k sub-agent). Below it, its compaction asks are held. Claude Code must ask past it: with `CLAUDE_CODE_AUTO_COMPACT_WINDOW` at `100000` it asks before every request from about 63k. |
| `HANDOFF_COMPACTION_KEEP_SKILLS` | name list | `none` | Skills and commands whose text every compaction carries whole, comma-separated, `*` for all of them; a skill file's `handoff-compaction-keep: true` frontmatter does the same. Every other one is listed by name and description. |
| `HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS` | name list | `none` | Agent types, comma-separated (`flights:lander`), whose handoff_compaction call compacts at any context size: for an agent whose definition tells it when to shed its context. A sub-agent of any other type compacts only from its nudge start on; below it, a call only updates its frontier. |
| `HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS` | token count | `25000` | The size of the frontier the plugin holds (every live item, place and next), in tokens at 2 characters a token, past which it is over-sized: each compaction shows an ATTENTION block before the frontier and every notice asks for `handoff_compaction` with `"rewrite": true`, a call that rewrites the whole frontier from scratch, saving the frontier it replaced whole to `frontier-replaced.md` beside the handoff's files. Only said, never enforced: a call without `rewrite` still stores and compacts. `0` turns the flow off; a `rewrite` you ask for still works. |
| `HANDOFF_COMPACTION_FRONTIER_WARN_CHARS` | character count | `12000` | The size of the frontier the plugin holds (every live item, place and next) past which a handoff_compaction result asks for shorter goals and next, when the frontier holds no item but its goals; a frontier that holds any other item is asked nothing. Nothing is cut and no call is refused. |
| `HANDOFF_COMPACTION_DEBUG` | flag | `1` | `0`: no `debug.jsonl`, the row the plugin writes at every step. |
| `HANDOFF_COMPACTION_MAIN_FORK` | flag | `0` | `1`: a `/compact` you type in an idle main chat gets a frontier a fork writes, in place of Claude Code's own summary: the plugin forks the conversation through `$.model.fork` with a fixed prompt and the stored handoff, numbered, stores the fork's reply as one `handoff_compaction` call and installs it in that same ask. Text typed after `/compact` goes into the fork's prompt. Where Claude Code refuses the fork (a reopened chat has none until a turn has run), the plugin makes the same request itself with `$.model.complete`, the transcript as text before the same prompt. A `/compact` typed while a turn runs, or a fork or own request that fails, gets Claude Code's own summary, as with the option off, except that a chat holding a stored frontier whose fork was refused and whose own request failed wakes on that frontier (a mechanical wake). Everywhere else the model writes its own frontier: nudges and every automatic compaction are unchanged, and sub-agents never fork. |
| `HANDOFF_COMPACTION_MAIN_FORK_EFFORT` | `low`, `medium`, `high`, `xhigh` or `max` | `unset` | The effort the fork names; unset, it names none and thinks at the session's level. A level other than the session's can cost a cache write of the whole conversation on a model that takes effort per request only. |

An example `settings.json`:

```json
{
  "env": {
    "HANDOFF_COMPACTION_MAIN_CEILING": "60%",
    "HANDOFF_COMPACTION_IGNORE_MODELS": "haiku"
  }
}
```

### omp

The same foundation (`plugins/handoff-compaction/core/`) has a second adapter, an extension for omp (`plugins/handoff-compaction/omp/`). Professor's installer puts it into omp; installing this plugin in Claude Code never loads it. It reads no `HANDOFF_COMPACTION_*` variable. Its two settings are `start` and `ceiling`, what `HANDOFF_COMPACTION_START` and `HANDOFF_COMPACTION_CEILING` set here, with the same defaults and size forms, and the same start, nudge step, stated most and sub-agent ceiling following from them; they are kept in `extensions/professor-handoff.json` under omp's agent directory:

```json
{ "start": "200k", "ceiling": "70%" }
```

`/handoff-sizes` shows what is set and what follows from it on the current model, `/handoff-sizes start 200k` or `/handoff-sizes ceiling 70%` sets one, and `/frontier` opens the frontier the model holds. While a call is being written, its row stands open with each item it changes, and closes when the call ends.

Above the prompt box a panel shows what the model wrote to you with `message_for_user`, a field only omp's tool has: the answers to your questions and what it needs from you, until it writes another. Under it stand the threads with open work, the one in hand with its last finished step and its next five; a click opens a thread, or the rest of a long message. The panel takes the place of omp's todo list, so omp's `todo` tool is taken from a model that has this one.

What leaves the frontier is kept in `local://left-the-frontier.md`, which the wake lists. A Haiku model, or a window under 40,000 tokens, keeps omp's own compaction. Its tool takes no `reply`, `storage` or `cache_1h`, and it has no `look_back`.

### Logs

The plugin writes its logs to `~/.local/state/handoff-compaction/logs/`, or to `$PLUGIN_LOG_DIR/handoff-compaction/` when `PLUGIN_LOG_DIR` is set:

- `decisions/{session}.jsonl`: every handoff stored, nudge sent and compaction decided, one file per session.
- `errors.jsonl`, `warnings.jsonl`, `info.jsonl`, and `debug.jsonl` while `HANDOFF_COMPACTION_DEBUG` is on.
- `issues.md`: notes a model appends when the plugin gave it trouble.

Only errors reach the screen, besides the line a main chat held past its ceiling or a Claude Code too old for a call the plugin needs says, the one line a model switch says when it begins, ends or refuses a name, a variable read under its former name, and the line a chat the plugin is not running in says at its start. Logs never hold handoff or transcript text, and the log files rotate on their own; [State on disk](./spec.md#state-on-disk) has the sizes and retention.

## Install notes

**Sub-agents compact sooner (optional).** Set `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` in the `env` block of `~/.claude/settings.json`. A plugin can hold back a compaction Claude Code asks for, but it cannot make Claude Code ask sooner. At `100000` Claude Code asks from about 63k tokens, so a sub-agent's handoff installs soon after it is written; the main chat's installs at the end of its turn either way. The plugin holds every ask until a handoff is ready or the ceiling is reached, so the lower window never compacts you early where the plugin can install ([where it cannot](#limits)).

On its first session it turns on Claude Code's auto-update for the marketplace it was installed from (and sets `FORCE_AUTOUPDATE_PLUGINS=1` when Claude Code's own updater is off); turn it off in `/plugin` → Marketplaces.

Coming from this repository's earlier plugin? The [CHANGELOG](../CHANGELOG.md) entry for 1.0.0, "Migrating from 0.8.0", maps every old setting.

### Renamed from forward-compaction

This plugin was called forward-compaction. What moves over by itself:

- **Installed from the professor marketplace:** the `forward-compaction` entry is now a shim. At the next session start it installs `handoff-compaction@professor` at the scope it was installed at, uninstalls itself and tells you to run `/reload-plugins`. A step that fails is shown at every session start with the commands to run by hand.
- **Folders:** at load the plugin moves `~/.local/state/forward-compaction`, and `$PLUGIN_LOG_DIR/forward-compaction` when that variable is set, into its own. Where both exist, files it lacks move in, logs are joined old lines first and its own newer files stay.
- **Variables:** a `FORWARD_COMPACTION_*` variable is still read while its `HANDOFF_COMPACTION_*` name is unset. Once a session it is named: a warning on screen while your `settings.json` `env` still sets it; a log row alone once it does not, as reopening the chat then clears it.
- **pfm users:** `pfm install` does all of the above (the old plugin stays until the new one is installed and enabled), renames the plugin and variables in `pfm.config.json` (keeping a backup), and `pfm doctor` warns of anything left.

## Install count

At each session start, handoff-compaction sends at most one anonymous ping per UTC day, in the
background, to `https://install-ping.rezzminator.workers.dev/v1/ping`, so the project can count real installs; the
session start never waits for it. The ping carries exactly: a random id (a UUIDv4 generated once and kept in
`${XDG_STATE_HOME:-$HOME/.local/state}/handoff-compaction/install-id`, never derived from the machine or you), the product
`handoff-compaction`, the version from the plugin's manifest, the OS and CPU architecture (read with `uname -s -m`), an
empty plugin list, and the event: `install` until a ping is stored, `daily` after that. The day of the last stored
ping is kept beside the id in `install-ping-day`; both files are private (0600, in a 0700 directory). The counter
stores one row per day and id, with the country Cloudflare places the request in (a two-letter code); it never stores your IP address, user name or request headers, and the ping carries
no prompt, path, setting or session data.

Set `HANDOFF_COMPACTION_INSTALL_PING_OFFLINE=1` or `DO_NOT_TRACK=1` (any value but `0` or `false`) to turn it off: nothing
is sent and no file is created. Nothing is sent under CI (`CI` set to anything but `0` or `false`, or
`GITHUB_ACTIONS=true`) or from handoff-compaction's own tests. A failed ping is logged as an `install-ping-failed` warning
and not retried until the next session start.

## Limits

- **Sub-agents are slower to compact.** Writing a handoff takes a sub-agent 28.7 s at the median, against 21.5 s for Claude Code's summary. The gain there is what the handoff keeps, not speed.
- **Your own `/compact` runs Claude Code's summary.** A pending handoff does not install, and the screen says so; its items stay for the next one.
- **A quit before the install keeps the handoff and the install.** The handoff, the recorded facts and the pending install stay on disk: a restarted chat keeps every number, and its next compaction installs the handoff.
- **A sub-agent's window is asked online.** For a sub-agent on another model than the main chat, the plugin asks Anthropic's Models API for that model's context window, once per model in a session, with the session's own login. Where it gets no answer (no Anthropic login, as with a third-party provider; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`; no network), the sub-agent is measured against 200k and `warnings.jsonl` says why; `HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT` sets the figure instead, and then nothing is asked. Set it to `200k` with `CLAUDE_CODE_DISABLE_1M_CONTEXT`, since the API states a model's own window.
- **A Team or Enterprise account, or a machine with managed settings, can keep the plugin out of compaction.** Claude Code then seats its built-in `cc-plugin-sec-default` in front of the plugins a person installs, and compaction never reaches this one: it still asks for a handoff and stores it, but Claude Code's own summary runs instead of the install. The chat says so at its start, and a handoff that did not install at the end of its turn is a `turn-end-passed-over` warning in `warnings.jsonl`, tried once and then held. Only the managed settings' `prependPlugins` decides this: with that list set and `cc-plugin-sec-default@builtin` not in it (`[]`), the plugin installs as everywhere else, and personal plugins also get past the other guards that built-in keeps, so it is the administrator's call. Until then, take `CLAUDE_CODE_AUTO_COMPACT_WINDOW` out.
- **Claude Code can leave the plugin out.** It then does nothing: no nudge, no hold, no handoff, and where you set `CLAUDE_CODE_AUTO_COMPACT_WINDOW` to `100000` Claude Code's own summary compacts every chat early, again at almost every step once the system prompt, tools and memory files alone fill most of that window (a gateway that refuses tool search is sent every tool whole, tens of thousands of tokens more). The chat says so at its start; `claude --debug-file {path}` writes why, on the line `hooks module handoff-compaction` or `bypassed by cc-plugin-sec-default`. Known causes: a Claude Code too old for the plugin, and Claude Code's own rollout switch saved off, seen on machines that sign in with an API key or `apiKeyHelper` behind a gateway; no variable overrides that switch. Run `claude update`; until the plugin runs, take the window variable out. With every hook turned off (`disableAllHooks`, an organization's managed-hooks-only setting) nothing of the plugin runs, this line included.

## FAQ

### What if the model never writes a handoff?

It is reminded at each nudge point, more firmly each time. At its ceiling (60% of the main chat's window, 80% of a sub-agent's, by default) the plugin compacts it automatically: the recorded facts and its newest messages, with a note that no handoff was written. Set `HANDOFF_COMPACTION_CEILING_NATIVE=1` to let Claude Code's own summary run there instead.

### Does a sub-agent with a `tools:` allowlist get the tool?

The plugin cannot see a sub-agent's tool list, so it nudges it anyway, and the nudge tells it to carry on if the tool is not in its list. Such a sub-agent is compacted automatically at its ceiling, keeping its brief, as it holds no handoff, the list of its skills and its newest messages.

### Why not use the `PreCompact` hook?

The classic `PreCompact` hook fires for a sub-agent's compaction without the agent's id, so it cannot tell which chat is compacting ([#91910](https://github.com/anthropics/claude-code/issues/91910)). Function hooks carry `agentId` on `session.compact`, which is what this plugin decides on.

### Does a handoff survive a restart or `claude --resume`?

Yes: the handoff, the recorded facts (your messages, notices, skills, files touched, commands run) and the plugin's own state, the pending install included, live on disk in the session's folder under `~/.local/state/handoff-compaction/`, so a plugin reload and a resumed chat carry on as if nothing had stopped. A chat begun on an earlier build has its facts read once from its transcript. A sub-agent's process that ended does not come back. An earlier build's handoff is read into threads at its first load; a build before threads cannot read it back.

### Could compaction be started from a plugin instead?

Not yet for sub-agents: a plugin can only answer Claude Code's compaction ask, which is why the install step lowers the window. Letting a plugin start one directly is requested upstream in [anthropics/claude-code#91870](https://github.com/anthropics/claude-code/issues/91870#issuecomment-5848066352).
