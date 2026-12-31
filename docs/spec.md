# handoff-compaction — behaviour reference

This is the full behaviour of the plugin: every rule, limit and edge case the code holds. Start with the [README](../README.md) to install it; option defaults live only in the reference's [Options](./reference.md#options) table.

The rules of lists and goals, item titles, sizes, the wake's sections, line ranges and an item's row breaks are `core/`, shared with the omp extension ([reference](./reference.md#omp)); this document is the behaviour of the Claude Code adapter.

## What a compaction keeps

- ✍️ **The model writes the frontier, change by change.** `handoff_compaction`
  takes `next` as a text and `orders`, `goals`, `decisions`, `done`,
  `remaining`, `blocked` and `findings` as numbered lists the model changes
  by item number; whatever a call leaves out stays. Several goals can be open
  at once. The plugin holds the
  frontier in files on disk, never summarized, and renders the wake from it,
  flat; one with no open goal or no next, or one whose call ended at a field repaired
  from broken JSON, waits one request before it installs, and installs as it
  stands, its wake naming what it lacks.
- 🧾 **Facts are recorded, never reconstructed.** The user's messages (main
  chat) or the brief (sub-agent), the messages delivered to it, the skills
  loaded, the agents and the background shells come from typed hook events as
  they happened. Nothing is grepped out of a transcript or re-read from disk.
  A user's message is recorded once it enters main's conversation, from the
  row Claude Code appends (`session.append`, door `prompt`, `delivery` or
  `command`; ledger.ts `enteredOf`), never when Enter is pressed: a prompt
  typed over a running turn only queues, so one pulled back from the queue is
  never said, and one still queued when a compaction installs is not in that
  wake and is recorded once Claude Code delivers it. Each is recorded at the
  time its row entered, so the wake's oldest-first list is in the order the
  model read them; a prompt or delivery the plugin holds no submission for (one
  a plugin reload forgot) is recorded as the model read it, a delivery's
  reminder whole. A prompt an install keeps behind the frontier is appended
  again by Claude Code under a new id; that copy is no new message
  (`KeptCopies`, kept.ts), so the ledger holds the prompt once, while the same
  words typed again are a new message.
  Each party's recorded facts (its messages and answers, a sub-agent's brief
  and what was delivered to it, notices, the skills it loaded, its finished
  work), its frontier, its storage and the plugin's own state for it live in
  its files ([State on disk](#state-on-disk)), so a plugin reload
  (`/reload-plugins`) and a restarted or resumed chat keep them with every
  number. A chat begun on a build that kept no facts on disk has them read
  once from its transcript, through `look_back`'s reader. The files touched and the task list come from each finished tool call.
- ⏩ **The messages after the call are kept.** The model need not stop after it
  compacts: the newest messages from the call on stay in the new context as
  they were, as many as fit, and any left out are named as not carried. Anything delivered between
  the call and the install that those messages lack (a notification of an
  agent or command finishing, the user's message, a coordinator's message)
  is carried in the wake under its own heading, as the model has not read it.
- 👥 **Every party.** The main chat and every sub-agent use the same tool;
  each has its own stored frontier, nudges, readings and ceiling. A model on
  the ignore list (Haiku by default) gets no nudge and is held to its ignore
  ceiling (250k by default), where Claude Code's own summary compacts it
  ([Ignored models](#ignored-models)).
- 🛟 **A ceiling as the safety net.** A party that never compacts is
  compacted mechanically at its ceiling: the same recorded facts and its
  newest messages, kept verbatim.
- 📜 **Every decision logged** to a JSONL file per session, and every step
  to a debug log, with the numbers as Claude Code's API gave them.

## How it works

```mermaid
flowchart LR
    A[Tool call] --> B{Past a<br/>nudge point?}
    B -- no --> A
    B -- yes --> C[Nudge after the result:<br/>compact at a clean point]
    C --> D[Model calls handoff_compaction:<br/>frontier stored]
    D --> E[Next compaction door:<br/>facts + frontier + every later message]
    E --> A
    B -- at the ceiling,<br/>nothing stored --> F[Mechanical wake:<br/>facts + newest messages]
    F --> A
```

A party's context is its last measured reading: the input, cache-read,
cache-write and output tokens of its last completed request, as `turn.step`
reports them. The nudge, the ceiling and the mechanical decision use it, so a
nudge may come one step late. Three numbers are estimated from characters: the size of what a wake carries
(`renderFacts`, `trimmedBelow`), which decides only what the wake leaves out;
whether the plugin's own request fits once Claude Code refused the fork
(`completeFits`); and the held frontier's size, which the
over-sized-frontier check reads at a measured characters-per-token ratio, no
native count existing for text held outside a request: a
party with no reading at all, none yet or none since an install, gets no nudge
and no ceiling, and an automatic ask from it with nothing stored is held as
`no-reading` until its next reading decides.

1. **Nudges.** Each party has a floor: its first context reading ever, or
   after an install the larger of its first two readings (the first sets it
   and marks it settling, the second makes it the larger, because only the
   second request after a compaction carries what Claude Code sends back: its
   skill, tool and agent listings), or any lower reading than a settled floor
   (a compaction this plugin did not make, after which the nudges start
   over as after an install); the plugin keeps it in the
   party's folder (`state.json`, `floor` and `settled`). On
   load a floor without `settled: true` (an install's first reading alone, and
   every floor file an earlier version wrote) is not taken: the party's next
   reading is its floor.
   The first nudge comes with the first tool result at which a call would
   compact (`compactsFrom`, one point for both, see Compacting): once the
   party's context has reached its nudge start
   (`HANDOFF_COMPACTION_{MAIN|SUBAGENT}_NUDGE_START`, default `125k` tokens,
   the same on every max context), for main its finish start
   (`HANDOFF_COMPACTION_MAIN_FINISH_START`, default `125k`) and one
   `NUDGE_EVERY` above its floor when that is sooner, the model reads one line
   saying how large its context is, in tokens. One more follows every
   `HANDOFF_COMPACTION_{MAIN|SUBAGENT}_NUDGE_EVERY` of growth (default
   `25k`). The shipped sizes are these because of measurement: over the last
   200 sessions on two machines, 264 of 714 sub-agent cycles passed 250k,
   because the first notice came too late, the steps were too wide, and the
   first plain order to compact came near 400k. After an install the next
   nudge waits for the nudge start, or one `NUDGE_EVERY` past the size the
   wake landed at when that is larger, main's finish start applying as
   before.
   A nudge start, or main's finish start, that lies above two `NUDGE_EVERY`
   below the party's ceiling is held there, never under one `NUDGE_EVERY`
   above its floor, so two nudges come before the mechanical wake: a main
   chat on a 200k window (ceiling 120k) is nudged at 70k and 95k, after a
   wake that landed at 60k from 85k, and a sub-agent on a 200k max context
   (ceiling 160k) from 110k.
   A wake's size says nothing of what a compaction frees when the wake was
   mechanical, or landed above the context it replaced: after one, the size
   these points count from is the smallest a lean wake of the party (any
   wake, a mechanical one too, that did not land above what it replaced)
   settled at since its model or fixed context last changed, and with none
   measured the point is the plain nudge start (held as above), nothing added. A compaction
   left to Claude Code, or a reading below the floor, ends that. A state saved
   by an earlier version is read the same way when the party's last card shows
   a wake that grew its context.
   `HANDOFF_COMPACTION_MAIN_NUDGE_ROOM` and
   `HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM` have no default: set, the party's
   first nudge goes out once its context has grown that room above its floor
   instead of at its nudge start, and after each install again that room
   above the new floor; the room is held to two `NUDGE_EVERY` below the
   ceiling so a nudge still comes before the mechanical wake, and is never
   under one `NUDGE_EVERY`. A set room wins over the nudge start, which then
   decides nothing and raises no start-below-the-ceiling warning. An invalid
   room is named in the options errors and the party has no room.

   Every notice and size line name the most a party's context may reach
   (`mostContext`): five `NUDGE_EVERY` past its nudge start (250k with the
   defaults), never above its ceiling, and no wake moves it. A party whose
   first size line or notice since its last compaction comes past that (a wake
   that landed high) is told that reading plus one `NUDGE_EVERY`, so no
   notice opens on a limit already passed. A party that ignores notices past
   the limit keeps reading the same one. The base prompt names the limit the
   configured sizes give, the smallest of main's and the sub-agents'
   (`configuredMost`), main's taken on the window Claude Code reports when the
  tool is registered (120k on 200k), 250k where nothing says.

   Each line is worded by its count since the party's last install, so no two
   read alike and each is firmer than the one before. The first lets the party
   pick the moment within the step in hand and says how small a step is (the
   one edit or check it is in the middle of, never the whole piece of work);
   the second makes the frontier its next call; the third puts it before any
   other call or text; from the fourth on the line says to stop where it is
   and call, and names how many notices went unanswered. The last nudge before
   the ceiling, the one that one more `NUDGE_EVERY` of growth would carry to
   it, says instead that the plugin compacts next, with no frontier from the
   model. A party holding a frontier is asked for only what changed since its
   last one, and that frontier stands last in the nudge, each sentence of an
   item with its letter (`heldText`, `src/nudge.ts`), behind main's prompts
   since its last call; an over-sized one, asked for a rewrite, is not shown.
   A party holding none is asked for a first
   frontier (goals, next, and what the rest of the work needs in orders,
   decisions, done, remaining and findings), a sub-agent with the rules of its
   brief that still bind in orders, in its words. Every line names the party's
   storage folder; the standing rules (why a call goes between two steps, how
   to keep the frontier clean, what goes in `storage` or `load_files`) are the
   base prompt's, and what each field takes the schema's
   ([The tool](#the-tool)), each said there once. The first two close on the
   only case a party may answer otherwise: a party whose very next message
   ends its work (main passes its final reply in the call as `reply`, a
   sub-agent sends its final report instead). No line names a window; only the
   last names the ceiling. A held compaction ask adds no nudge of its own.
   After an install the party's first two readings settle its new floor (a
   sub-agent's floor of system prompt, tools and skills is already 55-60k). A
   wake lands near or above the old nudge point, and a nudge a few thousand
   tokens later makes the party compact in a loop. No nudge goes within one
   `NUDGE_EVERY` of the last one. A model on the ignore list, and a loop that
   was not offered `handoff_compaction`, gets no nudge, and its call is
   declined ([Ignored models](#ignored-models)). No other call is ever refused
   or held back: a party that does not compact is compacted mechanically at
   its ceiling (an ignored model or a loop without the tool by Claude Code's
   own summary at its ignore ceiling).

   From the same point on a tool result ends with one line of its own, before
   any nudge, `[Context-size: 152k of 250k]` (`contextSizeLine`): the party's
   context and the limit its notices name, each time it reached a new whole
   percent of its max context since the last shown, the current size when
   several were passed. It starts over after a compaction. An ignored model
   and a loop without the tool get none, nor does any party below the point
   where its call compacts.

   The finish rule: the main chat also compacts when its whole work is
   finished, with its final report passed as `reply`, `remaining` "none" and
   `next` naming what follows the report. The report is written on the whole
   context; the call ends the turn, and the plugin delivers the report as
   main's final message (see Installing). A finished chat otherwise holds a
   large context until the user replies, and a reply after the prompt cache
   expired re-sends all of it. Main's first two nudges say what to do when its
   very next message is that reply. The plugin detects no sub-agent's finish
   and holds no turn end of one. A sub-agent whose brief asks for it calls
   with its final report passed as `reply`: the report is written on its whole
   context and delivered as its message to its parent, and a later message
   that resumes it (its parent's SendMessage, a child's notification) meets a
   small context (see Installing).
2. **Compacting.** The model calls `handoff_compaction` (the model sees
   `mcp__handoff-compaction__handoff_compaction`). The plugin applies the
   call's changes to that party's frontier, writes them to its files, and
   never refuses the call: an argument it cannot use is skipped, and the
   result names it. Whether the call also compacts is decided at the call
   (`callCompacts`, `Parties.compacts`) by the context reading that stands at the moment
   the call is judged, after the call's own writes (Claude Code measures the
   calling request while the call is answered, so a call in the first request
   after a compaction, or in a chat's first request, is judged by that
   request's reading), and the marks its nudges go by: it compacts once the party's context has reached
   the point its nudges start at since its last install (`compactsFrom`: the
   nudge start (held below a low ceiling, Nudges), after a wake one `NUDGE_EVERY` past the size it landed at when
   that is larger, with a nudge room set that room above the floor instead,
   after a mechanical wake or one that grew the context counted from the
   smallest lean one (Nudges); for main its finish start and one
   `NUDGE_EVERY` above its floor when that is sooner). Below that point
   the call only changes the held frontier: its lists, texts, storage and
   load_files are applied and written to disk, and nothing compacts (but for a
   `rewrite: true` or `now: true` call, which compacts at any size): Claude
   Code's asks stay skipped (`compact` row, decision `skip`, why `waiting`),
   main's turn end does not compact, and nudges still go
   out when due. A party with no marks (window unknown), a party on the ignore
   list and a party with no reading yet are not judged and the call compacts;
   a woken party with no reading since its wake does not compact, a listed
   type below included. A sub-agent spawned as one of the agent types in
   `HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS` (comma-separated, trimmed,
   matched exactly, default none; `PartyState.type`, set from `agent.spawn`'s
   `subagentType` or `$.agent.list()`'s `type`; `Parties.typed`) is not judged
   by its context size either: `callCompacts` passes `always` to
   `Parties.compacts` and its call compacts at any size, for an agent whose
   definition tells it when to shed its context; it installs as any
   sub-agent's stored frontier does, at Claude Code's next compaction ask. A
   main chat call that changes the model main continues on or its prompt-cache
   length (a `model` name taken, a `cache_1h` other than the length last set)
   is not judged by its context size either: both begin only at a compaction
   of main, so the call compacts at any size, and so does each later call of
   main's the model writes while that switch or length still waits for its
   compaction (`switchCompacts`, `cacheCompacts`): a call held for its missing
   goals or `next` passes it on, and the later call's result repeats the
   asking call's line. Its `stored` row carries `forced: true`. The
   `start` decision row carries `subagentCallCompacts`. The stored
   call carries `compacts` (`StoredFrontier.compacts`), and the `stored`
   decision row logs `compacts: true|false` (`true` at any `tokens` for such a
   party); a later call from the notice
   point on applies on top of the earlier one and compacts. A second call
   before the install applies on top of the first. A frontier with no open goal or no next, or a call that ended at a field repaired from
   broken JSON, waits one request (see Installing) and then installs as it
   stands, its wake naming what it lacks.
3. **Installing.** A stored call that compacts installs at the next door Claude Code
   opens: for the main chat at the end of the turn (the plugin asks Claude
   Code to compact) or at an automatic ask if one comes first; for a
   sub-agent at Claude Code's next automatic ask. No summarizer request runs.
   A call that waits (`callWaits(missing, endedBroken)`: it leaves the frontier
   without an open goal or `next`, or its last argument was repaired from broken
   JSON or its whole unparsed input reads as cut, `ParsedCall.endedBroken`) stores `StoredFrontier.waits`; the first automatic ask after it is
   skipped (`compact` row, decision `skip`, why `unfinished`, built in `decide`
   from `DecideInput.waits`), so the party's next request can send the rest of
   the frontier; each further waiting call renews the wait, and the ask after
   that installs the frontier as it stands, its wake naming what it lacks
   (`Parties.waited(key)` marks the held ask as passed). A call with
   `reply` (`ParsedCall.reply`) ends the party's turn: the plugin holds the
   text with the party (`Parties.holdReply`) and answers that party's next
   request itself, its `turn.step` hook yielding the text and an `end_turn`
   stop without calling the model, so the reply is the party's final message,
   byte for byte, and no copy of it exists: the main chat's reply to the
   user, or a sub-agent's message to its parent, whose run then ends with the
   text as the agent's result. Claude Code's automatic ask comes between the
   call and that request, so a reply call that compacts installs there, as a
   mid-turn call does, and the reply lands after the compaction as its last
   row; one that compacts nothing is delivered the same way. When no ask came
   first (a model or cache change below the ask point, a call that waits),
   main's turn end installs the frontier after the delivery, the reply kept
   behind it. A message that joined the conversation after the call (a
   notification, a prompt typed during the turn, seen at `session.append`)
   changes the step (`replyStep`, decide.ts): main's reply is still
   delivered, and once the turn has completed the plugin raises the message
   again with one short prompt of its own (`$.prompt.submit`, opening
   `[handoff-compaction: a message arrived]`, one sentence that Claude Code
   draws itself under its plugin-prompt label), so the
   next turn answers it; a sub-agent's request goes to its model and the
   reply is dropped, so the message is read before its run ends. A reply its
   turn ends without delivering (an interrupted turn) is dropped. The typed
   `/compact` fork's call ignores `reply`. A sub-agent's frontier stays stored
   when its run ends; a later message that resumes it installs it at Claude
   Code's first automatic ask of that run, before its first request, the
   resuming message delivered ([The wake](#the-wake)). When that request
   makes a tool call instead, the next ask installs, the messages after the
   call kept behind the frontier. A compaction the
   plugin starts itself (the main chat's turn end) and an ask that reports the
   request too long install at once and never wait. A managed party's call is
   never refused ([Ignored models](#ignored-models)).
4. **The ceiling.** An automatic ask with nothing stored is held. Once the
   party reaches its ceiling with still
   nothing stored, or Claude Code asks again with no response in between
   (its "prompt is too long" recovery), the plugin installs a mechanical wake.
   A held ask ends with its turn, completed, aborted or errored: the next ask is
   fresh, whatever order it and the next turn's start arrive in, and a plugin
   reload forgets the held ask.
   Main's compaction point (`compactionPoint`) is its ceiling, or its nudge
   room (a set `HANDOFF_COMPACTION_MAIN_NUDGE_ROOM`, else its nudge start, held
   to a quarter of its ceiling so a ceiling set low on a large window still
   holds) above the size its last compaction left when that is higher: the first
   reading after a wake or Claude Code's own summary (`compactedAt`); before
   the first compaction, main's floor stands in. A chat whose fixed context or wake sits
   near its ceiling would otherwise be compacted again at every ask, each
   freeing next to nothing. Between the ceiling and that point an ask with
   nothing stored is held (`compact` row, decision `skip`, why `floor`, the
   point as `point`), for a main chat on an ignored model and under
   `HANDOFF_COMPACTION_CEILING_NATIVE` too; a stored frontier installs and a
   request too long compacts as anywhere. The point never lies past the
   window Claude Code reports, as a context that fills it fits no request.
   Main's last notice, its receipts and its wake lines name that point as its
   ceiling. When it lies past Claude Code's ask point, the first ask held there
   after each compaction says so once, on screen and as a `floor-held` warning:
   the size main woke at, until when it is held, and the largest part of its
   fixed context. A sub-agent has its plain ceiling.

### The tool

`handoff_compaction({reply, changes, storage, load_files, keep_skills, model, cache_1h, now, rewrite})`,
with its schema in the prompt's tool list (not deferred), its description
the base prompt (`BASE_PROMPT`: what handoff-compaction is, when to call, that
a call sends only changes and holds every message's outcome; what
`changes`, `storage` and `load_files` take is said in the
schema), ahead of the system prompt and every message; a sub-agent reads
one note besides in its first request (`SUBAGENT_SUFFIX`, sent when its tool
list is first offered the tool): what becomes of its brief. So a nudged model
needs no ToolSearch. The plugin holds each party's frontier as one text and
seven numbered lists, and a call sends only changes: whatever it leaves out
stays.

- `changes`: one text, the changes to the frontier as plain lines
  (`readPatch`, `core/patch.ts`, the same in both engines). A line with a
  list's name (`## remaining`) says which list the lines under it change:
  `+ text` adds an item, `+ before 2: text` puts a step before step 2,
  `[2] text` gives item 2 a new text, `[2b] text` its sentence b alone,
  `[4] += text` adds to its end, `- 1, 2b` removes item 1 and sentence b of
  item 2. Under `goals`, `[2] closed: result` closes one. Under `places`,
  `key: place` sets one and `- key` removes it. `next: text` sets the next
  step. A value that is no text is a note and changes nothing.
  The bullets below say what these changes do, in the terms of the fields a
  call sent before `changes`: `next`, `places` and one object per list. No
  schema names those fields now, and a call that sends them is still read. In
  a call with both, a list takes the changes of both, and `next` and `places`
  come from `changes` where it has them.
- `changes` that ended inside its text (a call that arrived cut off) loses the
  change it ended inside of where half of it would do harm (`beforeCut`,
  `src/frontier.ts`): a numbered item, a removal, a heading, a place. A new
  item and `next` keep what arrived, and so does a numbered item of a
  `rewrite`.
- `next`: a text — the first concrete action after the wake. A text sent
  replaces the stored one, which goes to its history; one left out keeps it.
  The result says `next set`, `next replaced` or `next unchanged`, and
  `next kept: {text}` when the call left `next` out over a stored one. A blank
  text or one that is no string is skipped with a note.
- `goals`: a list — one goal per separate piece of work the user asked for,
  its text a short name for it; a new ask is a new goal,
  never an edit of another. It takes `{add, edit, close}`: no `remove`, as a
  goal leaves only by `close: [{id, result}]`, the result saying whether it
  was finished or dropped. A close removes the goal from `goals` and adds
  one done item, `Goal {id} closed: {text} — {result}`; the items of the other
  lists stay as they are, and the result line asks the model to remove or edit
  every item only that goal needed and review the orders given only for it, as
  the plugin lifts none. A `remove`, a close of a goal not
  open or a close with no result is a note, never a refusal (a close with no
  result closes with `(no result given)`).
- In `remaining`, a step whose text ends in `(waits on X)` waits on X, an
  agent's id or name, or `user` ([The wake](#the-wake) prints its live state);
  an `add` or `edit` entry may carry it as `"waits"`.
- An `add` or `edit` entry of any list may carry `"title"`, two or three words
  naming the item, as may the opening words of an item in `changes`
  (`+ Parser merge: 41 tests pass`); it is kept with the item on disk, on one line, without a
  closing colon or period, cut at 32 characters (`titleOf`, `TITLE_MAX_CHARS`,
  `core/items.ts`). An edit that sends none keeps it, one that sends it blank
  clears it, and an edit of the title alone leaves the item's round as it was;
  a title that is no text is ignored with a note. The wake, the fork prompt and
  the saved replaced frontier show the title before the item's text (`[2]
  Parser merge: 41 tests pass`), unless the text already says it; an `add` that
  sends back a held item's text, with or without that title before it, is
  skipped as already held. A result line carries no title. A plain text is
  still read as an item with no title. A closed goal's done item takes the
  goal's title, or one cut from the goal's text.
- A call that still sends `objective`, a text no schema names now, is taken
  and never refused: with no open goal it adds one, with one it edits that
  goal, with several it adds one; one note says which.
- `orders`, `decisions`, `done`, `remaining`, `blocked`, `findings`: lists —
  the user's orders that bind the rest of the work, in the user's words; every
  ruling the user gave on how something gets done; the finished pieces, each
  with how it was verified; every step left, in order; what waits on whom;
  the party's own choices, errors verbatim, the commands it will need again.
  Each takes one object `{add, remove, edit}`, every key optional: `add` an
  array of texts, `remove` an array of item numbers, `edit` an array of
  `{id, text}`. In `remaining` alone an `add` entry may be `{before, text}`:
  the new step is shown before the live step with that number, or last, with
  a note, when that number is not live.
- The list rules are `core/frontier.ts` and `core/items.ts`, shared with the
  omp extension; each engine words its own notes. An `add` entry with a title
  and no text takes the title as its text. A step's text that ends in
  `(waits on X)`, copied back from a wake, loses it and waits on X. An item's
  `waits` sent `null` is cleared, and `remove` sent as one text of numbers
  (`"1, 3"`) removes each.
- An item's number is per list, starts at 1, never shifts and is never
  reused, across restarts too. In one call a list's removes and edits apply to
  the numbers the model saw, then its adds; a number both removed and edited
  is removed, with a note. Goals close last. An edit replaces the item's whole
  text and keeps its number and its place; an edit to the text and
  waits it already holds is a note.
  An added text equal to a live item of the same list, compared with its
  spacing collapsed and in lower case, is skipped as `already [n]`.
- An order is removed by its number under `orders`, with no proof asked.
  The live orders open every wake ([The wake](#the-wake)). The model removes
  one the user lifted and, by itself, one given only for a goal now closed:
  the result of a close asks the model to review the orders given only for
  that goal, and what `changes` says of orders leaves every other order to
  the user. An order carries no goal, and the plugin removes none itself.
- A managed party's call is never refused ([Ignored models](#ignored-models)). A plain text sent to a list is one added item (a text that is only an
  operation's name excepted, below), one item sent straight to a list is one added item and an array its adds; a single number or `{id,
  text}` where an array was due is read as one; a number that is not live, a
  blank text or a malformed entry is skipped. Each is answered by one note
  naming its place (`done.remove[1]: [9] is not a live item: skipped.`).
  `standing_orders` entries are taken as `orders.add`; `lifted` is answered
  with a note naming the line that lifts an order; `drop_files`, `drop_skills` and a load
  file's `later` are ignored with a note. A field
  the tool does not take joins `findings` as one item,
  `[{name}, an argument handoff_compaction does not take]` then its value,
  and the note lists the fields; one that holds nothing (null, a blank text,
  an empty array or object) is ignored, with a note.
- A list, `places`, `storage`, `load_files` or `keep_skills` value that arrives as the text of its own
  JSON is read as that JSON, with one note. A value whose JSON does not parse
  is repaired (`repairJson`): its brackets balanced (a closer missing, a
  closer misplaced, a string left open), bare `add:`/`remove:`/`edit:`
  operations braced (operations named by leaked tool-call tags,
  `<parameter name="add">[…]</parameter>`, the closing tag optional and a
  namespace prefix before `parameter` allowed, are read the same way, with the
  same note; a tag inside an item's string stays text), and a value closed early read together with the
  arguments written after it inside the same text; each repaired field gets
  one note. A repaired field that is the call's last argument makes the call
  wait one request before it installs (`callWaits`, `ParsedCall.endedBroken`): a
  model's response can end right after a leaked tool-call tag, so the call
  arrives carrying only its first fields. A repaired field with an argument
  after it ended nothing, and its call installs like a whole one: held one
  request, a main chat's reply to the user is written before the install and
  kept behind it, where the user reads it twice. A list sent as an object
  that holds other fields beside its operations
  (`done: {add: […], findings: {…}}`) gives each up as its own field, with one
  note; a key that is no field, or a field the call also sent, leaves the
  object as it arrived. A call whose whole input did not parse reaches the
  tool from Claude Code as `{__unparsedToolInput: {raw, len}}`, `raw` the text
  the model wrote: `unparsedCall` balances its brackets and the call is read
  from the result like any other, with one note; a text no repair reads joins
  `findings` whole (`[this call's arguments, as they arrived]`), with a note
  asking for the arguments again. Such a call waits unless its text closed
  its own object, or its end is one closer short and its last argument held a
  field written after its operations: there the model dropped that list's
  closer and wrote on, so nothing after it is missing. An item's text loses a number the model typed before it
  (`[9] Parser merged`); an edit's text only its own number. A list's text
  that is an empty array or object changes nothing. A text that is no
  JSON stays one added item, except a text that is only an operation's name
  (`add`, `remove` or `edit`, any case, spaces around it ignored): it changes
  nothing and is answered by the note `{list} was only the word "{op}", an
  operation with no item: nothing changed.` A field taken back out of a text that holds
  its own closing tag then `<parameter name="…">` (the model's call markup
  closed it early; a list, `places`, `storage`, `load_files` or `keep_skills` field is
  read as JSON, a list one that is no JSON as text) is one note; one that
  cannot be (no field, one the call also sent, or a `storage`, `load_files` or
  `keep_skills` one that is
  not JSON) stays in the text it arrived in, under
  `[{name}, as it arrived inside {field}]`.
- `places` (optional): `{key: place}`, where things are, kept per party across
  every compaction like the lists (`placesApply`, `core/frontier.ts`). A key, trimmed,
  sent with a text takes that place; sent with `null` it leaves. An empty key,
  a blank text, a value that is neither text nor `null` and the removal of a
  key not held are each one note. The result says `Places: 2 set, 1 removed`;
  the size line counts them as one list more, keys and places. The wake and the
  fork prompt show them as `## Places`, `- {key}: {place}`, omitted while
  empty; a frontier stored before places were kept reads as holding none.
- `now` (optional, boolean): `true` only when the user asks to compact now; the
  call compacts at any context size.
- `rewrite` (optional, boolean): taken at any frontier size, when a notice says
  it is over-sized (`HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS`) or the user asks
  for it, and the call compacts at any context size (`frontierApply`, `core/frontier.ts`,
  the same in both engines). A rewrite replaces the whole frontier:
  each list by its items in `changes`, numbered or with `+` (or its `add` items,
  or an array sent straight to it), a list left out emptied, `next` as sent (left out: cleared), `places` replaced when sent
  with a place in it or empty and kept when not; a map of `null`s alone removes
  those keys. A list sent as `edit`s or `remove`s alone keeps its items and takes
  those changes, one sent as nothing that can be read is kept, and a `close`
  closes the goal and keeps its result, listed again or not. A cut-off call
  empties nothing it did not reach: lists left out, places and `next` stay. A
  rewrite with no item to add is no rewrite: it is applied as any other call,
  compacts only where one would, and is answered by the note `rewrite held no
  item: your frontier stays, changed only as the lines here say.` The frontier
  replaced is saved whole first, and the result and next wake name its file. An
  item sent again with the text it had, or as the wake showed it, its title
  before it (compared without case and spacing), keeps its title.
- `storage` (optional): `{add, remove}`, markdown files the party keeps for a
  later step and reads or edits itself with Read and Edit, by the absolute
  path the wake gives. `add` takes `{name, description, value}` entries: a
  name is lower-case letters, digits and dashes ending `.md`; one sent
  without `.md` gets it, and another is rewritten to that form (`API Survey`
  → `api-survey.md`) and cut to 100 characters before `.md`, the result
  naming the name stored. The value is
  written whole, with no size cap, and the entry listed: `Stored {name} ({n}
  characters)`. An existing file is overwritten after its old content is
  copied to the history. An `add` without `value` changes a listed entry's
  description only (`Described {name}`), lists an unlisted file already in
  the folder (`Stored {name} ({n} characters, as it is in the folder)`),
  copies one the model wrote there under another spelling of the name to its
  storage name (`Stored {name} ({n} characters, copied from {file} in the
  folder)`), and is skipped with a note when there is no such file. `remove` takes names:
  each entry is unlisted (`Storage no longer lists {name}`) and its content
  copied to the history, a name already there numbered before `.md`
  (`survey.2.md`); a value the same call wrote is the one copied when that
  call overwrites or removes it. The plugin never deletes it, so
  the removed file stays in the storage folder, unlisted.
- `load_files` (optional): `{path, lines?, why?}` entries, as many as the
  party needs, each a path to a regular file, `lines` a range like `10-40` or
  `1-60,160-185`, `why` one line. A call that sends `load_files` replaces the
  earlier call's; one that leaves it out keeps them. A relative path is
  resolved against the session's directory (`$.session.cwd()`), or carried as
  given when that read fails; a `why` past 200 characters is cut to 200, and
  a missing one carries the file without it; `lines` that are no range carry
  the file from line 1. Only an entry with no path is skipped. Their size
  never refuses the call. Each file is read when the frontier installs and
  carries at most 250 lines: of its `lines` ranges when given, else from
  line 1. A file holding a NUL character is binary: it is named as `not a
  text file` and never carried. When lines are left past the 250th, the
  file's block ends with one line, `[N more lines not carried: Read {path}
  from line L]`, N the lines left in the ranges or the file and L the next
  one. There is no room for the files together. A file that is missing, or
  whose ranges hold no line, is named under `## Files not carried` with why.
- `keep_skills` (optional): names of skills or commands the party loaded,
  carried whole in the wake that installs this call's frontier and in no
  other. Each call's array is the whole list: a call that leaves it out or
  sends it empty keeps none, a list an earlier call named included, and an
  install spends it. A single text is read as one name, any other value that
  is no array as none, with a note; a name the party
  never loaded, or an entry that is no non-blank text, is skipped with a note
  naming its place; a pinned name is answered as carried already; a call
  that compacts nothing carries nothing for it, and says so. A fork's frontier
  installs with its own list. The result names what the coming compaction
  carries and what was skipped, after the list notes.
- `model` (optional): the model the main chat continues on, sent only when
  the user asked for it in their own words ([A model
  switch](#a-model-switch)); one line after the install line says what
  happens with it.
- `cache_1h` (optional, boolean): the main chat's prompt-cache length from
  the compaction the call feeds on, `true` 1 hour, `false` 5 minutes; absent,
  it stays as it is. A compaction rewrites main's cache anyway, so the length
  changes only there, never inside a cached context: a call asking a length
  other than the one the plugin last set in this process (unknown before its
  first) compacts at any size, the length waits for that compaction, a later
  call's replacing it, and is set once it is handed back with its
  `messages` and its hook not aborted, the doors that arm a model switch,
  before main's next request, through Claude Code's own
  `CLAUDE_CODE_PROMPT_CACHE_TTL` (`$.env.set`, in this process). The result's
  last line says when: `cache_1h {true|false}: main's prompt cache lasts {1
  hour|5 minutes} from this compaction on.` A call asking the length last set
  changes nothing, compacts nothing on its account and drops a length still
  waiting: `cache_1h {true|false}: main's prompt cache already lasts
  {length}; nothing changes.` Once set, an info row says `main's prompt cache now lasts
  {length} (CLAUDE_CODE_PROMPT_CACHE_TTL={1h|5m}), from this compaction on.`;
  a set Claude Code refuses or that throws says one error line on screen,
  `setting main's prompt cache to {length} failed ({why}); its cache length
  may be unchanged.`, and the compaction stands. The prompt-cache length is one per Claude Code process, set by the main
  chat and shared by every sub-agent; a sub-agent's `cache_1h` changes nothing
  and its answer says exactly: `cache_1h: the prompt-cache length is one per
  Claude Code process, set by the main chat and shared by every sub-agent; a
  sub-agent cannot set its own, so nothing changes.` Nor does main's
  `true` while `FORCE_PROMPT_CACHING_5M` is `1`, which keeps Claude Code's
  cache at 5 minutes: `cache_1h true: FORCE_PROMPT_CACHING_5M=1 keeps main's
  prompt cache at 5 minutes, so this call changes nothing.` A value that is
  no boolean is read as the text `true` or `false` with a note, else ignored
  with a note. The waiting length is kept in main's `state.json`, so a plugin
  reload and a restart keep it; a length already set counts as set only while
  the process still runs with it.
- `reply` (optional, text, the schema's first property): the party's final
  message of this turn, whole: the main chat's reply to the user, a
  sub-agent's message to its parent. The call ends the turn and the plugin
  delivers the text, byte for byte, as that message (see Installing); `next`
  names what follows it. A text holding only whitespace is ignored with a
  note, so nothing is delivered and the turn goes on; a value that is no text
  is ignored with a note.

Each call's changes are applied and written to the party's files when it
arrives ([State on disk](#state-on-disk)), so the result can give numbers; a
second call before the install applies on top of the first. The result is
one line per change, then the notes, then the sizes, then when the frontier
installs:

- `Added to {list}: [7], [8]`, `Removed from {list}: [2] {its text}`,
  `Edited in {list}: [4], was: {its old text}`, `Skipped in {list}: already
  [3]`, and the texts' and storage lines above; an item that left (removed,
  or the text an edit replaced) shows its first 80 characters, then `…`, its
  whole text staying in the list's history file;
- one note per skipped, malformed or unknown entry, naming the field and the
  place, and per `load_files` entry resolved from a relative path, with a cut
  or bad `why` or bad `lines`, absent, not a regular file or that could not
  be checked; a call with no `tool_use_id`, which the wake cannot place, is
  named too;
- per file the plugin could not write, `Not saved to disk yet: {list, text or
  storage entry} ({the error, the path of a list's, text's or history file
  replaced by …, a storage file's keeping its place in the folder}); it is held
  and saved again at your next call.` The change stays applied in memory,
  the error is logged and shown on screen, and the next call writes it again;
- `Frontier: {n} characters in {m} items ({list} {n}, …)`, counting every
  live item, the goals among them, and next, listing the lists that hold
  items; past `HANDOFF_COMPACTION_FRONTIER_WARN_CHARS`, a frontier with no
  item but its goals also gets `Frontier is {n} characters, over {threshold}:
  in your next handoff_compaction call send shorter goals and next.`; one whose
  other lists hold items is asked nothing. Nothing is cut and no call is refused;
- `Storage: none`, `Storage: 1 file (notes.md)` or `Storage: 2 files (survey.md,
  gate-recipe.md)`, on every call after the size line(s) and before the receipt
  sentence: the listed storage files by name, in listed order;
- a call that does not compact: `Frontier updated{…}. Nothing compacts: a call
  compacts from {N}k and your context is at {M}k. Carry on; a handoff-compaction notice asks for the call once it has grown enough.`
  Where both round to the same size it reads `your context is just under that`;
- `Frontier stored`, with `with {n} files to load` when it carries any, and
  `, without {goals|next}: send it before it installs, or the wake names
  it missing` when the frontier holds no open goal or no next; `A broken field can
  end a call early: if the lines above lack something you meant to send, send
  it before it installs.` when the call ended at a repaired field; then when it
  installs — for the main chat at or past Claude Code's ask point, inside
  this turn, before its next request (`It installs before your next request,
  inside this turn: what you have read is gone then, and the rest of the turn,
  your reply to the user included, is written from the frontier. The newest
  messages after this call that fit are kept verbatim behind it, the rest
  named as not carried.`), for the main chat below the ask point at the end of
  this turn or at Claude Code's next ask if one comes first, for a sub-agent at
  Claude Code's next ask (with where that ask comes) — and, when an earlier
  call since the last wake was stored, `This call applied on top of your
  earlier one since the last wake.` For a call that waits, the installing
  sentence says so: the main chat past the ask point, `It installs after your
  next request, inside this turn`; the main chat below it, at the end of this
  turn or at Claude Code's second compaction ask from here if that comes
  first; a sub-agent, after its next request, or at Claude Code's second ask
  when none has come yet. It prints no context size: the plugin
  measures none for that moment. A call with `reply` asks for nothing after
  it: a call that compacts nothing drops `Carry on…`, one with a missing text
  drops `send it before it installs`, and one that compacts says `It installs
  at Claude Code's compaction ask before your reply is delivered, or when the
  turn ends if no ask comes first.` (a sub-agent: `before your message is
  delivered, or at its next ask if a later message resumes you.`) in place of
  the installing sentence. It then adds one line: for the main chat `Your reply is delivered word for word
  as your final message to the user, and your turn ends with it: write
  nothing after this call.`, for a sub-agent `Your message is delivered word
  for word as your final message to your parent, and your run ends with it:
  write nothing after this call.`

A frontier with no open goal or no next installs at the same doors as a complete
one, one request later (see Installing): the frontier message names what it lacks and says to re-establish it
from the user's messages (main) or the brief (sub-agent) and send it in the
next call, and a warning row names it. The decision log's `stored` row and
the installing `compact` row name it as `incomplete`.

Every answer ends with one line saying the
plugin is experimental and asking the model to append a short note of any
trouble to `issues.md` in the level-log directory (the reply itself when no
directory resolves).

### The wake

The installed context is, oldest first: one facts
message, one frontier message, then the messages after the call, returned as
Claude Code holds them. The frontier message carries the call's own result, since the install
replaces the message that held it, and, like a mechanical wake's message,
ends with the experimental line and where to note any trouble.

On screen the two built messages are user-role rows, which Claude Code's
fullscreen view draws whole. Outside the expanded view (the ctrl+o
transcript, `--verbose`, an export) the plugin draws nothing for the facts
message and a card of at most four rows for the message after it, each row
within 80 columns, coloured by the theme's tokens: what happened
(`handoff-compaction installed the frontier`, green, or `handoff-compaction
compacted mechanically`, yellow) and `· ctrl+o shows it in full`; a bar of
the context before → after, scaled to the party's window
(` 312k → 41k of 1M context`); the frontier's open goals, items (the goals
among them) and characters (`frontier 2 goals · 14 items · 3,120 chars`, the
goals left out when none is open; or `no frontier was written`), the facts sections and the storage files listed;
the skills carried whole, by name, as many as fit the row and the rest
counted. The sizes are the party's last reading before the install and its
first after it, as Claude Code reported them; a missing reading before is
said as `unknown`. Until the first request after the install arrives the bar
shows the size estimated at the install (` 233k → ≈56k of 1M context`, the
`≈` marking the estimate; `unknown` when none could be made): what the
compaction leaves in place, plus the wake's characters at the party's
measured characters per token (3.5 while unmeasured). For main what stays is
read from its context breakdown: when a turn's first request measures it (a
turn-end install, one before a call's `reply` is delivered, `/compact`),
every used row but the messages; within its turn, the system prompt, tools
and memory files alone, as Claude Code sends its listings again only with a
turn's first request. For a sub-agent, whose wake keeps its start, it is the
party's first reading of the session, taken only while the party is managed
and has no floor, so after a plugin reload the card says `unknown`.
Once the request measures it, the plugin asks Claude Code to draw the rows
again (`$.ui.invalidate('ui.render')`) with the measured size. The card's figures are
kept per row (`wake-row.ts` `rowKey`, `WakeCard`) in the session's `$.state`
(`cards`, kept with the conversation), so a plugin reload and a resumed chat
draw it the same; a row with no card (a session written before 2.12.0, or one
after `/clear`) draws the one line. A mechanical wake over a frontier no call
had compacted shows that frontier's items and characters `as last held`;
with none held it says `no frontier was written`.
The fold is a drawing only: the stored messages, the ones the model reads,
keep every character, and the expanded view draws them as Claude Code does.
A row folds only when Claude Code marks its message as built by a hook
(origin `unclassified` in the main view, `coordinator` in a sub-agent's view,
where it sits under "From main") and it opens as a wake message does, so the
same text typed or pasted by the user is drawn whole.

A reply main's turn end keeps (a reply call that compacted with no ask before its delivery), and a user's prompt any install of main keeps,
is handed back by handle, and Claude Code appends it again as a new row under
the original the user already read; that copy draws nothing (`KeptCopies`,
kept.ts; `copyRow`, `wake-row.ts`). The plugin keeps in the session's `$.state` (`copies`) the
uuid of each kept prompt's copy as it enters (Claude Code draws a user row
under its row's uuid, and a typed prompt under a placeholder id until its row
is appended, which can come after the install), and the ids each assistant
text was drawn under; the first drawing of a kept reply under an id it was not
drawn under before the install is the copy, hidden under that id ever after.
A plugin reload reads that table back, so a copy stays hidden; a resumed chat
starts with none, and as it draws only from its last compaction boundary, the
copy is then the one instance on screen and draws as Claude Code draws it.

A `handoff_compaction` call's own row is drawn the same way (`callRow`,
`callResultRow`, `call-row.ts`). Outside the expanded view the call's row draws
what the call did in place of its raw arguments, as an index, and the result
block under it draws nothing (`statLines`, `callStats`). What Claude Code
measured of the call's request is kept per call in the session's `$.state`
(`calls`), kept with the conversation as the cards are, so a plugin reload and a
resumed chat draw the row the same.

```text
● handoff_compaction  frontier updated · compacts from 125k, the context is at 41k
  ⎿    next       ~ Start step 1: batch the inserts in `importer/loader.py`, then run `pytest tests/test_loader.py -q`.
     ────────────────────────────────────────────────────────────────
     ▸ orders     1    Push and tests
     ▸ goals      1    Speed up the shop's CSV importer
     ▸ decisions  1    + Batch size
     ▸ done       2    Baseline measured · Hotspots profiled
     ▾ remaining  3    - Stream parsing
        ▌ 1  Batch inserts     Rewrite the row insert loop in `importer/loader.py` to use `executemany` in…
        ▌ 2  Stream parsing    Replace `csv.DictReader` plus `list()` in `importer/reader.py` with a gener…
        ▌ 3  Add benchmark     Create `tests/bench/test_import_speed.py` that imports the 200k-row fixture…
        ╭──────────────────────────────────────────────────────────────────────────────────────────────╮
        │ 4  Review with user                                                                          │
        │ ⧖ waits on user                                                                              │
        │ Show the timing table and the diff of importer/loader.py and importer/reader.py to the user  │
        │ · wait for their answer on whether to commit                                                 │
        │ · do not push                                                                                │
        ╰──────────────────────────────────────────────────────────────────────────────────────────────╯
        open all 4
     ▸ findings   3    ~ Insert cost
       empty      blocked
     ────────────────────────────────────────────────────────────────
       storage    1 file  baseline.md
       reply      550 chars, the final message below
       size       frontier 1,594 chars in 11 items · call 1,082 chars, 1,494 tokens · context 58k of 250k
```

A call that compacts has the same block under the head `frontier stored ·
compacts {when}`. The head line reads `writing the frontier` while the call
runs; `frontier stored · compacts {when}` with the receipt's own words for
when; `frontier updated · compacts from {N}k, the context is at {M}k` (`is just
under that` where both round alike); and
`· without {goals|next}` when the receipt names one missing.

The block has three parts with a dim line between them (64 characters, cut at
the surface's width):

1. `next`: the next step's text as the frontier holds it after the call, up to
   three rows: the text the call sent, marked green `+` when it is the first
   and yellow `~` when it replaced one, unmarked when it equals the one held;
   the text the frontier kept when the call sent none (read from the result's
   `next kept:` line); red `missing` when the frontier holds none.
2. One line for each list that holds or changed an item, a toggle (`▸`, opened
   `▾`): the list's name, how many items it holds, then by name what the call
   added (green `+`), edited (yellow `~`) and removed or closed (red `-`); a
   list the call left alone draws dim the names of the items it holds. A name
   is the item's title; for an untitled item the label its text opens with (one
   to four words before a colon and a space, `labelOf`, `core/rows.ts`), for a
   goal its own text cut at a title's length, else its number as `[n]`. Names
   are drawn up to 56 characters per kind of change, at least one, then `+N
   more`. Lists that hold nothing and did not change share one dim line `empty`
   naming them; a list the frontier lacks (goals on a first call without one)
   draws red `missing`.
   The places come after the lists, a toggle of the same kind, only for a
   frontier that holds or changed one: how many it holds, then by name what the
   call added, replaced and removed, or the names it holds. Opened, one row a
   place, its name and its location in two aligned columns of different
   colours, a long location wrapping under its own column; the bar `▌` takes
   the change's colour.
3. One labelled row for each thing the call brings, absent when it has nothing
   to say, then `size`:
   - `storage`: the file count, the files it stored (green `+`), described
     (yellow `~`) and unlisted (red `-`), and the rest dim. It is a toggle when
     a description is at hand or a name is left out; opened, one row a file,
     its name and description.
   - `skills`, only on a call that compacts (a call still running, or one that
     compacts nothing, has no such row): those the wake drops (red, `dropped`)
     and keeps (green, `kept`),
     one the call's keep_skills carries marked `(keep_skills)`; a toggle when a
     name is left out, opened one row a skill.
   - `load N files`; `reply N chars, the final message below`; `model` and
     `cache`, the model and the prompt-cache length when the call sent one
     (changes green with when, one that waits yellow, one not taken red with
     why, already so or ignored dim).
   - `size`, always: `frontier N chars in N items · call N chars, N tokens ·
     context Nk of Mk`, the tokens and the context absent until Claude Code
     reports them. Labels and units are dim; the frontier's numbers blue, the
     call's bright, the context's green below the size a call compacts at,
     yellow from it, red once no nudge is left before the most it may reach
     (`Mk`).

Every toggle line of the block (a list's, the places', a fold of storage or
skills, an item's index row, `open all N`) is one screen row at any width, its
end cut: the engine wraps a toggle's own text, so each stands in a box one row
high that hides the rest.

A click on a list's line opens its index under it: one row an item
(`indexRow`), a toggle holding a bar `▌` in the change's colour (dim for an
item the call left alone), the item's number and its name in a column as wide
as the list's widest name; beside it, cut at the surface's width, who a step
waits on (`⧖ user`) and the start of its text, dim. An untitled item's row
holds its opening words (up to 28 characters, whole words) in the name's
place. A removed or closed item stays in the index, dim, with a red bar.

A click on an item's row opens its card (`card`): a round-bordered box in the
change's colour (dim border for an untouched item), at most 100 columns wide
and narrower where the surface is; its head, a toggle that closes it, holds
the number, the name and what the call did in a word (`added`, `edited`,
`removed`, a goal `closed`); then who a step waits on; then its whole text set
as rows by `pageOf` (`item-page.ts`, its row breaks `core/rows.ts`): a line break in the text is a row break,
each clause after a semicolon is a bullet row (`· `), a period before a
capital, a quote or a code span ends a row, nothing inside brackets, a code
span or double quotes splits, and no word is changed (only the separator a row
break replaces and a code span's backticks leave); code spans are coloured.
Under an edited item's text its change stays on one line (words lost red, an
arrow, words gained green, between the nearest unchanged words), and under a
dim `before` the old text stands whole, set the same way and dim. A removed
item's card is dim.

Under an index of two or more items the line `open all N` turns every item of
the list over (opened ones closed, closed ones opened; it then reads `close
all N`).

The items are held with the call's measures, in at most 90,000 characters of
the `calls` value, the newest calls first, an item the calls share held once. A
call whose items no longer fit, or one older than the value holds, draws what
its arguments and its result name (an added item with the title and waits it
was sent with, a removed or edited item's old text cut at 80 characters) and
says its other items are not known. Which folds are open is held in memory, so a
reload or a restart folds them. Fold keys: a list's
`handoff-compaction:call:{call key}:{list}` (`foldKey`), an item's the same
plus `:{item number}` (`itemKey`), the turn-over's plus `:all` (`allKey`); the
places', storage's and skills' folds take `places`, `storage` or `skills` where
a list's key has its name. The places are held with the call's measures too; an
older call draws the ones it sent and says the others are not known.

- A call that failed, errored or was interrupted, the expanded view, and every
  other tool keep Claude Code's own drawing. The stored result the model reads
  is unchanged.

The facts message opens with the plugin version that built the wake
(`compacted by handoff-compaction 2.2.5`), so a chat on an old build shows
it; a sub-agent's whose frontier holds its task (an open goal and a next,
`holdsTask`) adds `Your brief is not carried: your frontier holds the task, its
orders hold where they differ from the brief, and look_back finds the brief
word for word. Edit your orders when your parent changes them.`, one that does
not adds the base prompt's sub-agent note (`SUBAGENT_SUFFIX`), which the
compaction dropped. It holds, each section only when it has content:

- the standing orders, first, under `## Standing orders — each binds until
  the user lifts it or the goal it was given for is closed`: each live
  order on its own line as `[n] text`, with the
  unchanged tag the frontier message describes, carried whole, outside the
  budget. A mechanical wake carries them the same way,
  and the frontier message and the mechanical wake's message both say to
  continue within them;
- what arrived after the frontier and the kept messages lack: every
  notification, message from the user or the coordinator, and message that
  resumed a sub-agent, verbatim, first;
- plan mode and the plan file, when the party's plan-mode attachments
  (Claude Code's `prompt.attachment` rows `plan_mode`, `plan_mode_reentry`,
  `plan_mode_exit`) named them, as Claude Code's own compaction carries them:
  `## Plan mode` while the party is in plan mode, naming its plan file, and
  `## Plan file` with the file's path and its content read whole at install,
  in plan mode or after it ended; a plan file not written yet is left out,
  one that could not be read is named. Both are carried whole, outside the
  budget;
- the brief (sub-agent), verbatim under `## Your brief`, only while its
  frontier does not hold its task, in a frontier wake and a mechanical one
  alike: its parent may have changed the brief since, so what still binds
  stands in the frontier's orders, or the user's newest typed messages that fit the word budget (`PROMPT_WORDS_KEPT`, 4,000 words: the newest always whole, each older one only while the total stays within it, the first that would overflow and every older one left out, none cut) and every answer they gave to an AskUserQuestion, however old (main chat),
  oldest first, always carried whole, whatever their size. An answer, which
  reaches the model as the tool's result, never as a prompt, is headed
  `(the user answering your question)` and holds each question, its
  `Answer:` and any `Notes:`. The heading counts what is carried of the messages
  the plugin recorded (`N of M recorded`; the record is kept on disk, so a
  plugin reload and a resume bring all of it back),
  the answers among it, and the oldest recorded typed messages left out, which
  look_back finds. Under a main chat's message whose reply the wake drops, one line
  `(your reply: look_back entry N)` names the transcript line of the turn's last assistant
  text, read from the transcript at each wake and left out for the newest message, whose turn
  may still run, and when it cannot be told. A
  wake carries text only: each `[Image #N]` in them reads
  `[Image #N] (image not carried: the wake cannot hold images)`. A resumed
  sub-agent's resuming message is a delivered message, never part of its
  brief;
- the documents the sub-agent's brief names (sub-agent, every wake), read from
  disk at install under `## The documents your brief names, read at install`
  (`BRIEF_FILES_HEADING`), its first line `Where your frontier differs from
  one of them, your frontier holds.`
  (`BRIEF_FILES_NOTE`), then one `### {path}` block per document (` lines 1-N`
  after the path when cut). A
  brief that hands its rules to a file would lose that file's text with the
  dropped context. A document is picked (`briefFiles`, `src/brief-files.ts`)
  when its path is named in the brief, absolute or under `~` once the home
  directory is known, and ends in one of `BRIEF_FILE_EXTENSIONS` (`md`,
  `markdown`, `txt`, `rst`, `adoc`); one of the sub-agent's own calls opened it
  (a Read of it, or a shell command naming it as a whole path); the sub-agent
  did not write or edit it; and its frontier does not list it in `load_files`.
  Source, data and log files a brief names are never carried this way. They
  are read in the brief's order, all together within `BRIEF_FILES_MAX_CHARS`
  (`LOAD_FILE_MAX_CHARS`, 40,000 characters), outside the budget below: one that
  fits what is left is carried whole, the one that crosses it is cut at its
  last line that fits and ends with `[N more lines not carried: Read {path}
  from line K]`, and one with no room left, or unreadable, empty or binary, is
  named under `## Files not carried` with its problem;
- the newest messages delivered to the sub-agent that fit the same word budget (its coordinator's, the
  returns of the agents it started, and the notifications that resumed it) or
  the notifications delivered (main chat); one delivered into a running
  sub-agent is recorded from the row Claude Code appends as it delivers it
  (`session.append`, door `delivery`), as the model reads it, and one that
  resumes it from the turn it starts;
- the results of the tool calls made in the same response as the frontier;
- the skills and commands the party loaded, the latest load of each, newest
  first. Only a pinned one (its file's frontmatter sets
  `handoff-compaction-keep: true`, `HANDOFF_COMPACTION_KEEP_SKILLS` names it,
  or that list holds `*`) or one the `keep_skills` of the call whose frontier
  the wake installs names is carried whole, under `## Skills in force, as
  loaded`, its heading saying `pinned` or `named in your keep_skills`; a
  mechanical wake carries only the pinned ones. Every other one is listed under
  `## Skills not carried`, after one sentence saying its text is gone and the
  `Skill` tool loads it again, as `- {name} ({source}, {path}): {description}`,
  the description its frontmatter's, left out when it has none. A sub-agent's
  skills follow the same rule as the main chat's. The skills carried whole
  stay within Claude Code's own limits after its compaction: newest loaded first, each cut past 20,000
  characters to its first characters and Claude Code's marker
  `[... skill content truncated for compaction; use Read on the skill path if
  you need the full text]`, and all of them together within 100,000
  characters (Claude Code's 5,000 tokens a skill and 25,000 in all, at its 4
  characters a token: design budgets in characters, never a measured token
  count). A skill that does not fit what is left is skipped, and a smaller one
  after it may still fit; each skipped one is named under `## Skills not
  carried` with the `Skill` call, and the path to `Read` when known, that
  loads it again. A skill Claude Code loaded
  without saying which party loaded it is named, not carried, in every
  party's wake, with the call that loads it again;
- the files the party touched, newest first, at most 15 paths, each tagged R
  read, E edited or W written (its strongest touch), from its finished `Read`,
  `Edit`, `MultiEdit`, `Write` and `NotebookEdit` calls; a denied or failed
  call touched nothing;
- the shell commands the party ran, newest first, under `## Shell commands
  you ran, newest first`: each finished `Bash` call's command verbatim under its
  `description`, a failed one too (it is the command to rerun), a denied one
  never, never their output; at most 20, a command run again kept at its
  newest run, the older ones named as not carried;
- the task list as last set, from `TodoWrite` or `TaskCreate`/`TaskUpdate`,
  whichever moved last, carried whole, never fitted;
- the agents, listed at install (at most 50 rows): for main every agent, for a
  sub-agent only the agents it spawned (`parentId` its own id); then each agent
  the party spawned that the list no longer holds, as `not in the list
  (finished, stopped or gone)`, so a frontier's "still running" is not
  trusted; past the cap the newest of those stay;
- the background shells and crons, from the newest Stop event, with its age;
  before any Stop event it says the running shells are unknown. A plugin
  reload keeps the newest snapshot (Claude Code's session state, no `lasts`);
  a new process does not, as its shells are gone. A Bash call answered with
  a background task id (asked for, or moved there by its timeout, the user or a
  plugin) and a Monitor are recorded the same way (`tasks` in session state),
  with what ended them: a completion notification, a TaskStop, a later snapshot
  that lacks them, or, for one Claude Code says dies with it, its sub-agent's
  final response. When saving that record or the snapshot to session state
  fails, a mark in main's folder (`unsaved-tasks`, `unsaved-shells`) says so
  until a later save of it succeeds: a record that failed to save is said
  unknown, a plugin reload brings back neither the older record nor, under
  either mark, the older snapshot, and says them unknown (a disk that refuses
  the mark too leaves the older one trusted). One started after the snapshot and not known to have ended is
  listed as `{type} {task id} started since the snapshot: {command}`;
  `(none running)` stands only when no row is left. A reload that finds a
  snapshot with no such record (an earlier build's) says those commands are
  unknown. Main's wake
  (`## Background shells and crons (session-wide, from the Stop event {age}
  before install…)`) lists every cron of that snapshot and every task not known to have
  ended since (an agent, workflow or teammate task stays, as a resumed one keeps
  its id). A
  sub-agent's (`## Background shells and agents you started (from the Stop
  event {age} before install…)`) lists only the tasks tied to it: a shell
  whose command equals a command one of its own Bash calls sent (a Stop event
  names a shell by the command its call sent) and an agent it spawned; crons
  are not listed. Every other task and cron of the session, the sub-agent
  itself left out, is counted in one line with no id and no command, `(not
  listed: N other background task(s) or cron(s) of this session, not recorded
  as yours)`, absent when N is 0 (`Facts.otherTasks`; the filtered
  `Facts.shells`). A command
  started since the snapshot is listed to the sub-agent only when it started it,
  else counted in that line; main lists every party's. The
  commands a party ran are kept with its facts on disk, so after a plugin
  reload a shell the sub-agent started before the reload is still listed;
- the files the frontier asked to carry, each at most 250 lines;
- the storage, when it lists an entry, under `## Storage — files in
  {absolute storage folder}/`: one line per entry, `{name} — {description}`;
- the load files not carried, with why;
- in a mechanical wake only, under `## Files you were working on, newest
  first, read at install`: the 5 newest files the party touched, a document
  carried under the brief's documents above left out so it appears once, read from
  disk at install, each at most 250 lines with the same `[N more lines not
  carried: …]` line and at most 40,000 characters, a longer one ending `[cut
  at 40000 characters: Read {path} for the rest]`, as Claude Code's own compaction restores its 5 most
  recent files because it fires uninvited. One that could not be read is
  named in place with why. A frontier's wake carries only the files the
  frontier asked for, and the wake an error falls back to, built without
  any read, carries neither these files nor the plan file.

Its size is held to a budget of half Claude Code's ask point (the
`autoCompactThreshold` that `$.session.usage` reports, held at or below the
party's max context: 31,500 tokens at `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000`),
turned into characters at the party's measured characters per token: the
characters over the tokens it has grown since its base, its live window's
characters (from `$.session.messages({ as: 'api' })`, the messages its next
request is built from) and reading at its first reading since it started or
was last compacted, so the system prompt, tools and skills every reading
counts cancel. It is unmeasured until the reading has grown 5,000
tokens past the base, or outside 1 to 8 characters a token. Unmeasured, the
sections with a share are capped at 2.5 characters a token and no message is
fitted: a frontier's wake carries every message after the call, and a
mechanical wake keeps no earlier message. The standing orders, the brief or the user's newest typed messages that fit the word budget and every answer, a sub-agent's delivered messages that fit the same budget,
the brief's documents (within their own 40,000 characters) and the task list are carried whole, outside the budget; the skills and
commands within their own limits above, the plan file whole, and the files
each within 250 lines, are outside it too. Every other section has a share — what arrived after the frontier 25%,
main's notifications 5%, sibling results 10%, the shell
commands 5% — and is carried whole or named as
not carried, never cut. A mechanical wake estimated above 90% of the context it
replaces, what stays beside it counted, and adding more than a tenth of it or
taking the context past its old size, leaves parts out until it is below, counted at
the ratio the card's estimate uses, else the measured one (2.5 unmeasured),
each named: main's notifications, the
re-read files, the shell commands, then the kept messages; standing orders,
the user's messages and the frontier stay. A
wake under a tenth of that context that no leaving out fits under it stays
whole. The room left goes to the messages after the call: the
oldest are dropped whole until the rest fits, and the frontier message says
how many were dropped.

The frontier message opens `[handoff-compaction: frontier] Below is your
frontier as handoff-compaction holds it: continue from its ## Next`, with
`, within the standing orders above` while an order is live. The frontier follows, rendered from the lists, never from
text the model wrote whole, flat: `## Goals` with one `[id] {text}` line per open
goal, then `## Remaining`, `## Blocked`, `## Decisions`, `## Findings`,
`## Places` and `## Done`, then `## Next`.
Each list's live items show one per line as `[n] text`, and an empty list is left out. A remaining step that waits is followed by
`(waits on {name}: {state})`, its state the agent's status in the agent list
the wake builds (`running`, `completed`, …), `gone, not in the agent list`
when the list holds no agent of that id or name, or `state unknown, the agent
list could not be read`; one waiting on `user` by `(waiting on the user)`; a
mechanical wake after an error lists no agents, and shows the waits alone. An item of
any list, an order included, ends with `[N rounds unchanged]` (` [1 round
unchanged]`) once N compactions were installed since it was added or last
edited, and with nothing before its first. The plugin counts the rounds, the model writes
none, and a tag sent back at the end of an add or edit text is stripped.
Where a tag shows, the opening line adds `An item tagged [N
rounds unchanged] has passed N compactions with no change: keep it only
while it is still true and still needed, and a standing order while it
binds.` The next and the storage entries carry no tag. A
frontier with no open goal or no next names what it lacks; then the message says how
many later messages follow. No model-facing text names the path of a list's
file or of the history; the storage files are the
files of the party's folder a wake names. A mechanical wake replaces it with a message saying
how many of the newest messages were kept and how many are gone. With no
frontier held it says the party had not called `handoff_compaction`, and to
re-establish the goals and next step from the user's messages or the brief.
With a frontier held it says the context reached the ceiling before a
`handoff_compaction` call compacted it, and shows the frontier as the party's
last call left it: what the party did after that call is missing from its Done,
Remaining and Next and shows in the recorded facts (files touched, shell
commands run, messages). It says to continue from where the messages leave off,
or from its Next less every step the facts show done, and to bring the frontier
up to date at its next milestone with one call sending only changes by item
number.

Each install writes one line, measured: it waits for the party's first
reading after the install, and is an info row in the logs, never on screen.
A frontier the model chose:
`main frontier landed — 164k → 46k context, measured; 4,812 characters, 3 facts, 5 transcript entries kept verbatim.`
A mechanical wake:
`Explore 3f2a9c had no frontier at 125k (ceiling 120k) — mechanical wake installed, 125k → 38k context, measured.`
With a frontier held that no call had compacted, `had no frontier` reads `had not compacted its frontier`.
Before is the party's last reading before the install, after its first one
since. A party that ends before a request measures it gets its line at its
end, with after said as unknown, never guessed.

### What else happens at a compaction

- A user's `/compact` runs Claude Code's own summary untouched; a stored
  frontier that compacts is dropped, and the screen says so; one that does not
  compact says nothing, as there was no install to lose.
- A message the user sends after the call does not cancel a stored frontier:
  it is among the messages kept after the call.
- A stored frontier whose call is no longer in the party's transcript
  (something else compacted it), or that came with no `tool_use_id`, still
  installs: it is carried with the newest messages that fit, as a mechanical
  wake keeps them (none when no ratio is measured), the frontier message says
  which messages followed the call is unknown, and a warning row names it.
- An engine loop that is not one of the session's sub-agents (a fork Claude
  Code runs itself) is left to Claude Code.
- A `precompute` ask is skipped: it is never used.
- A conversation with no messages has nothing to compact: the hook is matched
  out, and Claude Code answers as it does without the plugin.
- An error inside the compaction hook never reaches Claude Code: the plugin
  installs a mechanical wake instead, built without any read, and if that
  fails too, Claude Code's own summary runs. Either way the error is on the
  screen.
- When the main chat's turn-end install is skipped or rejected, the frontier
  stays stored for the next turn end or ask, as nothing was compacted; a skip is a warning row
  (`turn-end-skipped`), a rejection an error row (`turn-end-rejected`) said on
  screen, or an info row off the screen when the cause lies outside the plugin
  (a queued prompt already started the next turn, too few messages, an abort).
- When the main chat's turn-end compaction ran without installing the frontier,
  Claude Code's own summary ran: its built-in `cc-plugin-sec-default`, seated on
  a Team or Enterprise account and on a machine with managed settings that do
  not set `prependPlugins`, passes every personal plugin over at
  `session.compact`, whatever the trigger, or the hook's dispatch was aborted.
  Each compacting call gets one such try: a warning row
  (`turn-end-passed-over`) names the cause, no later turn end compacts for that
  frontier, a restarted process included, and it stays held for Claude Code's
  next compaction ask. The plugin works around no such policy.
- A party's context that falls to half or less with no compaction this
  plugin handled (another plugin or Claude Code compacted it) is a warning
  row (`unseen-compaction`).

### A typed /compact written by a fork

With `HANDOFF_COMPACTION_MAIN_FORK` on, a `/compact` the user types in an
idle main chat gets a frontier a fork writes (`src/fork.ts`). The model writes
its own frontier everywhere else: nudges, every automatic,
plugin-raised, precompute and reactive ask and the ceiling are decided as with
the option off, and sub-agents and ignored models never fork.

- Idle (`forkIdle`): main's newest assistant message or tool result is an
  assistant message with no tool call. A `/compact` typed while a turn runs
  goes to Claude Code's own summary, the stored frontier dropped.
- The ask (`decide`, decision `fork`, why `manual`) awaits `$.model.fork`
  with a fixed prompt (`forkPrompt`): the turn-end stand, the text typed
  after `/compact` when the ask carries it (`The user typed this with
  /compact: …`); the storage entries; the fields of the
  tool's own schema; how to write the changes; and last the stored frontier,
  each sentence with its letter as a nudge shows it. The stored frontier is not
  dropped: the fork brings it up to date. The fork names
  `HANDOFF_COMPACTION_MAIN_FORK_EFFORT` when it is set.
- The reply's first top-level JSON object (`forkReply`; a code fence or prose
  around it noted, broken JSON repaired by `repairJson`) is stored as one
  `handoff_compaction` call through the same door a model's call uses: its
  `stored` row has `writer: "fork"`, and it never waits. The ask installs it:
  its `compact` row has decision `install`, why `fork`.
- The wake after a fork is a frontier wake: main's last assistant message
  (`forkTrailing`) and every one after it kept verbatim, fitted as the
  messages after a call are, the fork's `load_files` read in, and the same
  closing instruction.
- Claude Code refuses a fork when it holds no snapshot of main's thread (a
  reopened chat, until one turn has run): outcome `nothing-to-fork`, or
  `no-fork` for a Claude Code without `$.model.fork` (its `TypeError`). No
  fork request was made, so the plugin makes the request itself with
  `$.model.complete`: main's current model, `maxTokens` 32000, the effort
  `HANDOFF_COMPACTION_MAIN_FORK_EFFORT` names when set, and as the prompt the
  `session.compact` input's messages rendered as text (`forkTranscript`, each
  message under its role, tool calls and tool results whole) followed by the
  same fork prompt. A transcript and prompt that cannot fit main's window with
  that reply (`completeFits`, three characters a token), or a main whose model
  is not known, skip the request. Its reply goes through `forkReply`, the
  same store door and the same fork wake; the `fork` row has `route:
  "complete"` and `refused:` the refusal, a fork's `route: "fork"`, and the
  screen lines say the frontier came from the plugin's own request.
- A `handoff_compaction` call of main's own stored while the reply was being
  written wins: the fork's reply is dropped, as it would store the same items
  again, and main's frontier installs; the `fork` row says `overtaken: true` and
  one screen line says so.
- A failure never holds the `/compact`: an abort, an API error, an empty
  reply, a reply holding no JSON object, a call that threw, a reply the store
  did not take, or a transcript too large for the own request (`too-large`)
  each end in Claude Code's own summary with the stored frontier dropped; the
  `compact` row carries `fork:` with the outcome, and one screen line says the
  fork or the own request failed and Claude Code's own compaction ran, and
  that the stored frontier was dropped when one that compacts was (its
  `dropped` row a warning). When the fork was refused, the own request
  failed (not an abort) and main holds a frontier (an item or next), no
  summary runs: main gets its mechanical wake carrying that frontier, held as
  it is; the `compact` row has decision `mechanical`, why `fork-failed` and
  `fork:` the outcome, and one screen line says the fork was refused, the own
  request failed and why, and that main woke on its last stored frontier.
- Each fork writes a `fork` row: trigger `manual`, the route, the outcome (`applied` or
  the failure), its wall time, the effort sent, the reply's usage whole
  (input, cache read, cache written, output), the prompt's and the reply's
  characters; a failure is an error row, its start and an applied fork info
  rows. A `fork-prompt` debug row carries the prompt's section sizes.

### A model switch

- A main chat call carrying `model`, a model name or alias, asks that main
  continue on that model. A sub-agent's call carrying `model`, sent only when
  its brief asks, switches that agent alone by main's rules but for
  when it begins: one trial request, then the switch is active at once, so
  every later request of that agent goes out on the new model (a plugin
  cannot force a sub-agent's compaction, which only Claude Code's own ask
  makes); the call's result says `you continue on it from your next
  request`, and the frontier it stores still installs at the agent's next
  compaction ask; begun mid-context, it pays one prompt-cache miss, the agent's whole context written once more on the new model. A call made before any request of the agent is read, or a switch suspended by an unrestored request, waits
  as main's does. It ends when Claude
  Code names that agent another model, on an ask-back of its own model, or
  when the first answer comes from its `from`. Its screen lines name the party
  `agent {id}` where main's say `main`. A sub-agent's ignore judgement reads
  the model its switch sends, so one switching to an ignored model (Haiku by
  default) is no longer offered `handoff_compaction`. Its switch is kept in
  its own folder's `state.json` (`agents/{agent id}/`), so a resumed
  sub-agent keeps it. The switch costs only the system-and-tools prefix
  written once on the new model, as a prompt cache belongs to one model: it
  begins at main's first request after a compaction of main that the plugin
  knows of before that request leaves, whose context past that prefix the
  compaction rewrites anyway. Measured 2026-12-04: a same-model compaction
  read 31,172 and wrote ~50K; a switch to Opus read 0 and wrote 81,549 (that
  prefix plus the same ~50K); a Haiku 1h→5m change read 0 and wrote 46,651,
  and the next request read all 46,651. While a
  name taken waits unarmed, every main call the model writes compacts at any
  size, whichever call asked (`switchCompacts`), so the switch begins at the
  compaction the call feeds; when that one never stands (the user's own
  `/compact` drops the stored frontier, a skip or an abort compacted nothing),
  it waits for main's next. The doors that arm it: this plugin's wake or mechanical wake,
  and Claude Code's own summary, each once the `session.compact` result
  handed back holds the compacted `messages` and its hook was not aborted (a
  skip compacted nothing, and an aborted dispatch went on without the hook's
  result). A compaction no hook of this plugin handled, seen only by the
  fall of the request after it (`unseen-compaction`), starts nothing: that
  request already went out on the model main is on and cached the new context
  there, and a rewind falls the same with its old cache alive; the switch
  waits for a later compaction. The result's line after the install line says
  when: `model {name}: you continue on it from the first request after this
  compaction.`
- A name main is not on is set only once Claude Code answered one trial
  request naming it: a request rewritten to a name Claude Code does not serve
  is dropped and run again on its fallback model. After the held frontier is
  written to disk, and before the call is stored for the next door, the call
  awaits `$.model.complete` with `SWITCH_TRIAL`
  (`src/model-switch.ts`: the prompt `Reply with the single word OK.`, a
  4-token reply cap, a 30 s limit), which counts toward the session's cost. A
  trial not answered (an API error such as `model_not_found`, an empty reply,
  no answer within the limit) or rejected (a name outside the user's model
  allowlist) changes nothing: the result's line is `model {name}: not taken
  ({why}); you stay on {model}.`, and one warning screen line says `main stays
  on {model}: a trial request naming {name} was not answered ({why}).`,
  `{why}` as Claude Code gave it. A non-name, the model the party is on, and
  Claude Code's own model asked back during a switch run no trial; a failed
  trial is not tried again.
- The switch rewrites each of main's requests in the `turn.step` hook: the
  request goes out naming the asked model in place of the one Claude Code
  named. Claude Code's own model is untouched, so its header and `/model` keep
  showing the earlier model; no setting is written, and the saved default of
  new chats stays. Claude Code's identity sentence in main's system-prompt
  section and in its `model` attachment (a sub-agent's too, a following fork's
  by its follow) names the model the requests go out on, by id once one
  answered, its knowledge-cutoff sentence dropped (`switchIdentity`); the
  section is asked again at each switch change, its answer landing at main's
  next compaction, never breaking the prompt cache. A fork of main (`agent.spawn`'s `fork`) spawned while the
  switch is active shares main's cached prefix: each of its requests named
  the switch's `from` goes out on the switched model for the fork's whole
  life, and so does each of a fork spawned by such a fork
  (`parentAgentId`). A fork spawned while the switch only waits, or with no
  switch, had its context cached on Claude Code's model and is never
  rewritten, also once main switches later. Each follow is kept in main's
  `state.json` (`modelSwitch.forks`, by agent id), so it holds across
  `/reload-plugins` and a restart, a resumed fork keeping the follow it had
  (a resume starts none), and it outlives main's switch: a fork that followed
  keeps its model after main's switch ends. A spawn can be the first hook
  after a plugin reload, what main kept not restored yet: the fork's follow
  is then taken as that restore lands (failed too), the spawn not waiting for
  it, before any request that waited for the restore goes on; a fork whose
  parent's request went out unswitched meanwhile follows nothing. A fork's
  answers never begin or end main's switch. A fork of main that sets its own
  switch uses its own over main's follow from then on. A sub-agent with no
  switch of its own and no follow is never rewritten, and one that inherits
  its model still gets Claude Code's.
- Out of the switch's reach, as no hook is handed their request: Claude
  Code's prompt suggestion after each turn (`prompt.suggest` fires once its
  text exists, and `turn.step` never sees its request), its own summary at a
  typed `/compact` (`session.compact` carries no model) and `$.model.fork`
  (no `model` field). Each names Claude Code's own model, so in a switched
  chat it sends main's context there. Measured on Claude Code 2.1.331: after
  a turn of a switched chat the suggestion request had written main's whole
  context to that model's prompt cache, beside main's own on the switched
  model. `"promptSuggestionEnabled": false` in Claude Code's settings stops
  the suggestion.
- The switch records the model Claude Code named main's requests when it was
  asked, or at its begin when main made no request yet in this process
  (`from`), and holds while Claude Code keeps naming it. A request named
  another (`/model`, a relaunch, or Claude Code's own fallback) ends it for
  good, pending or active, with one screen line: `the switch to {model}
  ended: Claude Code now gives main {given}.`
- A switch is said once on screen as it begins, before its first rewritten
  request is answered: `main switches to {model} from this request; Claude
  Code's header and /model still show {from}.` (a sub-agent's, begun by its
  call: `agent {id} switches to {model} from its next request; …`).
- The first rewritten request settles it by the model that answered (the
  response's `usage.model`). Another model than `from` means it took, a log
  row only. Its id is kept as `answered` in
  `state.json`'s `modelSwitch`, replaced whenever a later answer is another model.
  A switch that begins in place of an earlier one that took keeps `was` (that
  one's `answered`, else its `model`) in its `active` until this first answer
  settles it; if `from` itself then answers, the switch ended by asking
  back, said at info: `main is back on {answered}: the switch to {was}
  ended.` (`ended` row reason `asked-back`, the `begin` row carrying `was`).
  Without `was`, `from` itself (an alias of `from`, which its
  trial passes) ends the switch with one warning line: `main
  stays on {answered}: its request named {model} and was answered by
  {answered}; the switch ended.` No name is checked against a list of models;
  two ids are one model when they differ only by a trailing `[1m]` marker or
  a `-YYYYMMDD` date.
- A call naming the model main is on (Claude Code's, or the switch's) changes
  nothing and drops a switch still pending: `model {name}: you are already on
  it; nothing changes.` Naming Claude Code's own model during a switch asks
  main back, also from the first request after main's next compaction: from
  it on, main's requests go out as Claude Code names them, said once: `main is back on {given}: the switch to {model}
  ended.`
- A `model` that is no text, or blank, is ignored: `model must be a model
  name; got {kind}: ignored.`
- The switch lives in main's `state.json` as `modelSwitch` ([State on
  disk](#state-on-disk)), a sub-agent's in its own, `agents/{agent id}/state.json`, so it survives `/reload-plugins` and a restarted or
  resumed chat, and still ends at the first request named another model than
  its `from`. A switch armed by a compaction is read back armed: main's next
  request, in the new process too, is still the first after that compaction,
  as any request since would have begun the switch. A request in the new
  process, main's or a sub-agent's (whose follow main's switch holds), waits
  for the restore of what main kept, a sub-agent's for its own too (one this process saw spawn, not resumed, has
  nothing of its own on disk and waits for main's alone), so a kept switch or follow applies to it;
  the wait is bounded by `SWITCH_RESTORE_WAIT_MS` (`src/model-switch.ts`,
  2 s), and past it the request goes out as Claude Code named it, with a
  `restore-past-bound` debug row. Once the restore lands, and only when a
  switch of main's, the party's follow or its own switch turns out to exist,
  one warning row names its party: `main's request goes out on {given},
  unswitched: restoring what main kept did not finish within 2 s.` (or
  `agent {id}'s request …`, restoring what main and agent {id} kept). The wait happens at most once: after a request
  ran past the bound, every later one goes out as named at once, said by
  none. Once the restore lands, each party that went out unswitched stays on
  the model its context is now cached on (`switchMissed`): an arm is spent
  (that request was the first after the compaction) and the switch waits for
  main's next compaction; an active switch becomes pending again, `model` and
  `from` kept, and begins again after main's next compaction, said once at
  warning level: `the switch to {model} waits for main's next compaction: a
  request went out on {from} while restoring what main kept ran past 2 s.`
  (a newer ask still pending takes its place); a fork's follow ends for good.
  A sub-agent's own switch does the same once its own restore lands, said as
  `agent {id}'s next compaction` and `what agent {id} kept`.
  A restore
  that fails has still loaded main's files, so that request and every later
  one are given the switch they hold, and the failure is said once as an
  error: `restoring what main kept failed: {error}; its request goes on with
  what its files restored`. No request waits on a switch file write.
- Each step writes a `model-switch` debug row with its `phase`: `tried`
  (`asked`, `outcome`: `answered`, Claude Code's `reason` or `rejected`;
  `why` when not answered; `ms`), `pending` (`asked`, `from`), `ignored`,
  `already-on`, `armed` (the compaction a switch waited for, known before
  main's next request), `passed` (a compaction or a summary that started
  nothing, `why` `seen-late`, `skipped` or `aborted`, or an arm spent by a
  request that went out unswitched, `why` `unrestored`), `begin`, `step` (each
  rewritten request of main's: `given`, `sent`, `answered`), `took`,
  `answered` (a later answer by another model: `asked`, `answered`, `was`), `follow`
  (a fork that follows, its `party`, `asked`, `from` and `parent`),
  `unrestored` (the warning above: its `party`, `given`, `why` `timed-out`,
  `waitMs`), `suspended` (an active switch pending again: `asked`, `from`,
  `why` `unrestored`), `unfollow` (a fork's follow ended, its `party`, `asked`,
  `from`, `why` `unrestored`), and `ended` with its `reason` (`model-changed`,
  `not-taken`, `asked-back`). The line a switch's begin or
  end says is on screen at its level, info or warning.

### Look back

`look_back` (`mcp__handoff-compaction__look_back`), its schema in the prompt's
tool list like `handoff_compaction`'s (not deferred), searches only the caller's
own transcript before its latest compaction, however many compactions ago, back
to the start of the transcript, for an exact detail the wake no longer holds. Supply `query` (case-insensitive words; double quotes keep a
phrase whole) or `entry: N` to fetch one entry whole. Results rank by how
many terms an entry holds, then newest first. Every call is logged as a
compaction miss, with what was looked up.

## Windows, contexts and state

### The window rule

A plugin can hold a compaction back, but it can't make Claude Code ask
sooner. The plugin reads where Claude Code asks from `$.session.usage`: the
breakdown's `autoCompactThreshold` (about 63k with
`CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000`), against its compaction window
`rawMaxTokens`. When auto-compaction is off, or no breakdown is reported, a
warning row says which, and the ask point is taken as `rawMaxTokens`, else the
window. A sub-agent's frontier installs only at such an ask, so
`CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000`, an option, makes it install sooner:
when the compaction window Claude Code reports is above 100000 a warning row
says so once at start, with that window, its source and the ask point. It also says once at start when main's
fixed context (its system prompt, tools, memory files and listings, everything
but its messages) is at or above where main with no frontier is compacted, the
higher of its ceiling and its ask point: no compaction goes below that
context, so main is then held until it has grown its nudge room past the size
each compaction leaves ([The ceiling](#how-it-works)). Past the ask point Claude Code asks
before every request, so a stored call that compacts installs at the party's
next request; a sub-agent resumed below that point gets no ask, so a frontier
its earlier run stored installs only once the resumed run grows past it. The low window is there so the plugin can install a frontier
as soon as a call compacts, never to force one: a held ask changes no
nudge, and the model keeps picking its milestone until the ceiling. The main chat does not wait for an ask: its frontier installs at the
end of its turn.

Letting a plugin start a compaction for any sub-agent from code would remove
this rule. It is requested upstream in
[anthropics/claude-code#91870](https://github.com/anthropics/claude-code/issues/91870#issuecomment-5848066352).

### A chat the plugin is not running in

Claude Code can install the plugin and still not load its hooks module: a
build that does not know an event the module hooks refuses the whole module,
and its own rollout switch for function hooks, saved off on the machine by an
earlier session, keeps every installed plugin's module out. Nothing is then nudged or held. Or
it loads the module, and its built-in `cc-plugin-sec-default` (a Team or
Enterprise account, managed settings) keeps it out of compaction: the model is
nudged and its handoff stored, but no ask reaches the plugin. Either way,
with `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` Claude Code's own summary
compacts main at that window, over and over when its fixed context fills most
of it.

A settings hook, which Claude Code runs even then, says so on screen at a
chat's start or resume. On a Claude Code older than the plugin needs the line
names both versions and the fix, `claude update`. Otherwise it says that the
plugin is not running or is kept out of compaction, and that a set
`CLAUDE_CODE_AUTO_COMPACT_WINDOW` compacts the chat early. It never blocks the start and changes nothing. A chat
the module runs in is told apart by a mark, `HANDOFF_PLUGIN_RUNNING_IN`
set to the session's id around that hook; the id keeps a chat started from
inside another from reading its parent's mark as its own. The variable is
internal, never an option. Where Claude Code runs no plugin's hooks at all
(`disableAllHooks`, managed hooks only, `--bare`), nothing of the plugin can
say anything.

### Max contexts

Sizes are percentages of each party's max context or token counts; a
party's nudge sizes default to token counts (125k, then every 25k), the same
on every max context, as does the main chat's finish start. A `[Context-size:
…]` line shows once per whole percent of the same max context. The main chat's max context is the
window Claude Code reports through `$.session.usage()`, read at session
start, at the main chat's first request when not read yet, and again when its
model changes (`/model`); `HANDOFF_COMPACTION_MAIN_MAX_CONTEXT` sets it
instead. Until it is known (set, or reported) the main chat gets no nudge and
no ceiling. Claude Code's API reports only the main chat's window, so a
sub-agent's comes from the model id its steps report: one carrying the API's
own `[1m]` context marker is measured against 1,000,000, one on the model id
the main chat's last request named against the main chat's reported window,
every other against the context window the Anthropic Models API states for
its id: `max_input_tokens` of `GET https://api.anthropic.com/v1/models/{id}`.
The marker is the id's literal and the window the API's answer, never a table
of model names. `HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT`, when set, is every
sub-agent's max context instead, and no model is looked up. An ignored (Haiku)
sub-agent's ceiling comes from the same per-model max context.
Claude Code's ask point for a party is held at or below its max context.

A model is looked up once in a session, with the session's own Anthropic
credential through Claude Code's plugin API (`$.session.authorize()`, then
`$.http.fetch`). The request starts beside the first step that names the
model, is read when that step ends, and counts as failed after 5 seconds.
While a model's window is not known, the sub-agent is measured against
200,000, the smallest window the API lists: a ceiling reached early costs a
mechanical wake, one set too high a request too long. That holds for a
sub-agent no step has named a model for yet, a session with no credential the
API takes (a third-party provider), a request Claude Code refuses
(`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`), a failed request, and a model
the API does not list. A failed lookup is tried again at a later step of a
sub-agent on that model: after 1 step, then 2, 4 … up to 64; a model the API
does not list is not asked again.

The decision log's `window` row records the max context a sub-agent is
measured against, once a step has named its model and each time it changes:
`{party, label, model, maxContext, source, ceiling}`, `source` being `option`,
`marker`, `main`, `models-api` or `fallback`. A `fallback` row carries
`unknown`, the reason the window is not known, and goes to `warnings.jsonl`
as `window-unknown`.

The Models API states a model's own window. With
`CLAUDE_CODE_DISABLE_1M_CONTEXT`, Claude Code takes 200k for a model the API
lists at 1M, and the plugin API reports that for the main chat's model alone:
set `HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT=200k` with it.

### Ignored models

A party whose model id holds an entry of `HANDOFF_COMPACTION_IGNORE_MODELS`
(`haiku` by default, case-insensitive) gets no nudge. Its `handoff_compaction`
call is declined: nothing is stored and nothing changes (the held frontier,
files, model switch, prompt-cache length, `reply`), and the result reads
`Nothing stored: on this model Claude Code compacts your context by itself, and
handoff_compaction does nothing. Do not call it again. Continue your work.`,
with `Your reply was not delivered: write it as your message.` added when the
call carried a `reply`. A frontier stored before the party's model became
ignored still installs. Its loop is never offered `handoff_compaction` in its
tool list (`look_back` stays offered), through Claude Code's `tool.offer`
event; a sub-agent is judged at spawn, on the model the spawn resolved. A party
that becomes or stops being ignored has its tool list asked again; the change
reaches the model at its next compaction (the prompt cache is kept), and its
calls are declined until then. A loop that was not offered
`handoff_compaction` (an agent definition whose tools leave it out) is left
the same way, on any model: no notice, no size line, and Claude Code's own
summary compacts it at the ignore ceiling, its `ignore` row matching `no
handoff_compaction tool`. The plugin learns it from the `tool.offer` events:
the loop was asked about its other tools and never about
`handoff_compaction`, and has had a request answered. It says so only of the
main chat and of a sub-agent it saw spawned, not as a fork or a resume, with
the tool registered; a fork keeps its parent's list, so a fork of a loop
without the tool is left the same way, and any other fork, a resumed loop or one
older than a plugin reload is asked only for what joins later, so those keep
their notices. A hook that answers `tool.offer` itself, without passing the
event on, is not seen. Every other party's call is never refused. With
nothing stored, every automatic compaction ask is held until its ceiling:
`HANDOFF_COMPACTION_IGNORE_CEILING` (250000 tokens by default, a size) against
its max context, or its own percent ceiling when that is lower (160k on a 200k
sub-agent). There its ask passes to Claude Code's own summary, whatever
`HANDOFF_COMPACTION_CEILING_NATIVE` says, never the mechanical wake; Claude
Code's "prompt is too long" recovery passes at once. It is never compacted at
Claude Code's early ask; a held ask is asked again before every later request,
so with `CLAUDE_CODE_AUTO_COMPACT_WINDOW` at `100000` (an ask from about 63k)
the first request at or past the ceiling compacts it. The error fallback
(an ask whose handling threw) still installs the mechanical wake. A manual `/compact` runs Claude Code's summary as for
any party. A party is judged at spawn when it is a sub-agent, each time a request names its model, and again
after `/model`; a party, the main chat included, that no request has named a
model for yet is judged `unknown`, never `managed`, and a request that names no
model keeps the judgement it has. The decision log's `ignore` row records each
judgement with the entry matched, only when it is first made or changes; the
judgement is kept in the party's `state.json`, so a plugin reload or a restart
writes no row for one that holds. A held ask's row carries `why: ignored-model`; the ask that passes at
the ceiling writes a `compact` row `decision: native` with `matched`, and a
`native` row naming the party's `model` and the entry `matched`. A declined
call writes a `declined` row (`party`, `model`, `matched`, `tokens`, `argChars`,
`reply`); each withholding of the tool writes a `withheld` row at debug level
(`party`, `tool`, `model`, `matched`).

With the defaults, on a 200k sub-agent max context (on 1M the ceiling is
800k; a managed sub-agent is nudged every 25k, from 110k on 200k, as its 125k start
is held below that ceiling, and from 125k on 1M):

| Sub-agent | Nudges | Held | Compacted |
| --- | --- | --- | --- |
| Managed | at 110k, then every 25k, the one at 135k the last on 200k | every ask below 160k with nothing stored | mechanical wake at 160k |
| Ignored (Haiku) | none | every ask below 160k (250k on 1M), Claude Code's 63k ask included | Claude Code's own summary at 160k (250k on 1M) |

### State on disk

| Path | What | Retention |
| --- | --- | --- |
| `~/.local/state/handoff-compaction/logs/decisions/{session}.jsonl` (`$PLUGIN_LOG_DIR/handoff-compaction/decisions/` when set) | decision rows: every frontier stored (with `argChars`, the characters the call's arguments held; `titles`, over the items the call added: how many, how many with a title, the characters of those titles and of the added texts; `lists`, per list it changed `{added, removed, edited, skipped}`; `frontier`, `{chars, items}` after it; `storage`, `{added, removed}`; `warned`, true when the size warning fired; `files`, the files to load; `notes`, the count of notes its result named; `writeFailed`, the files it could not write, when any; `waits`, true when the call waits one request before it installs; `replyChars`, the characters of the reply a call passed; `keep`, when a call sent `keep_skills`, `{kept, pinned, unknown}`, the names its wake carries, those pinned already and those it never loaded; and `incomplete`, the texts it lacks, when any), what Claude Code measured of each call's request (`measured`: `call`, the call's key; `argChars`; `output`, the output tokens the request wrote; `context`, the context at the call; each `null` when the request reported none), every nudge (with `notice`, its count since the party's last install, and `last`, true for the last one before the ceiling), every compaction decision (a `skip` row with why `unfinished` for the one ask a waiting call holds; an installing one with `skills`, `{carried, listed}`, the skills carried whole and the lines under `## Skills not carried`, `frontier`, `{chars, items}`, and `storage`, the entries listed), every `reply-delivered` row (`{party, chars, joined, raise}`, a reply the plugin delivered as the party's final message, `joined` the messages that joined after its call, `raise` true when main raises them after the turn), `reply-passed` (`{party, joined}`, a sub-agent's request sent to its model as a message joined), `reply-dropped` (`{party, reason}`, a turn ended with a reply undelivered) and `raised` (`{party}`, the prompt that raises a joined message sent), every `landed` row (`{party, kind, before, after, read, written, line}`, `kind` being `frontier` or `mechanical`, `before` and `after` the measured readings or `null`, `read` and `written` what the first request after the install read from and wrote to the prompt cache, written with the landed line), every `ignore` row (`{party, label, model, judged, matched}`, `judged` being `managed`, `ignored` or `unknown`, `matched` the ignore-list entry or `null`, written when a party's judgement is first made or changes), every `window` row (`{party, label, model, maxContext, source, ceiling}`, with `unknown` on the `fallback` source, written when a sub-agent's max context is first known or changes); a held-ask streak is its first `compact` skip row and one folded `skips` row, written when the streak closes (at the party's next compaction decision, or at an ask held for another reason, its `why`, which is written as a row of its own and opens the next streak) and stamped with its last ask's time, so it can follow later rows; rows past the first 500 that come before the environment layer is read are counted in one `rows-lost` row | a file over 8 MiB moves to `.1`; other sessions' files older than 14 days, then all but the newest 200, are deleted |
| `~/.local/state/handoff-compaction/logs/{errors,warnings,info}.jsonl` (`$PLUGIN_LOG_DIR/handoff-compaction/` when set) | the plugin's errors, warnings and info: every decision event lands at its level — errors and warnings in their files, every other operational event (nudge, stored, each compaction decision, party, skill, tool-registered, look-back, the lines said) in `info.jsonl`, a held-ask streak folded into its first row and one `skips` row. Each row's `event` names what happened (never a bare `error` or `warning`), and an error or warning row's `where` names the function that raised it. One failure is one row: a tool that fails to register writes one error row and one screen line, and is tried again at each `turn.start`: at once for its first three tries, then after a wait of 30 seconds that doubles with each failure, up to 15 minutes, for the rest of the session. Rows a write could not append (the lock held past its 10-second wait, the writer killed at its 15-second bound, any failure) stay queued, order kept, and are retried with the next write: a row may be written twice, never lost or torn. Only past 2,000 held rows are the oldest dropped, and their count goes to `errors.jsonl` (`plugin-log-rows-dropped`) once a write succeeds. A lock stage or broken lock whose writer died is cleared | a level file over 20 MiB moves to `.1`, the older ones to `.2` … `.5`, the oldest of five deleted |
| `debug.jsonl` in the same directory (with `HANDOFF_COMPACTION_DEBUG` on) | a row at every step: each hook entry (hook, party, trigger, model), each `$` answer the plugin decides on (`session.usage` figures, the `agent.list` count, each `turn.step` reading with its four counts and model, `fs.stat` results), the options and variables resolved, each ratio base and each ratio, measured or not and why, with the base's characters and tokens and the characters and reading now, each wake's section sizes and files (`briefFiles` the picked brief documents, which also stand in `carried` or `notCarried`), its `kept`, `dropped`, `skills` and `storage` counts, each nudge sent or withheld and why, each context-size line shown, and every decision row whole; numbers as the API gave them | as the level files: `.1` … `.5` |
| `issues.md` in the same directory | notes a model appends when the plugin gave it trouble, as each tool answer asks | not managed by the plugin |
| `~/.local/state/handoff-compaction/{project}/{session}/`, each sub-agent's under `agents/{agent id}/` in it; `{project}` the name of the session's project directory without a leading dot | the party's frontier, its facts and the plugin's own state for it, written by the plugin alone, each file whole to a temporary file beside it and renamed over it, so none is ever read part written (a write or rename Claude Code refuses with `EBUSY` is tried three times in all, each under a new temporary name; on a Claude Code whose plugin API has no `$.fs.rename` each file is written in place, a JSON or JSONL file first whole to a copy beside it, `{file}.whole`, so a write cut short tears one of the two and never both (the file first where its last write did not land): a load that finds a JSON file torn or missing reads the copy, puts it back and names the file in a warning, and a JSONL file missing or holding only the first part of its copy is read from the copy the same way; a text file (a stored value, a skill's text, a replaced frontier) has no copy, as the model reads it by its own path, and a write cut short can leave it partly written; an earlier layout's files stay where they are; the calls the API lacks, `$.fs.rename` and `$.fs.remove`, are found at the plugin's start and named once, on screen and as an `api-missing` warning, with the advice to update): `frontier.json`, written when a call or an install changes it, every list (`orders`, `goals`, `decisions`, `done`, `remaining`, `blocked`, `findings`), each `{next_id, items: [{id, text, round, added, waits}]}` in shown order, `waits` a remaining step's agent or `user`, left out when absent, `round` the party's count of installed compactions when the item was added or last edited, left out at 0, `added` when the item was added, an ISO 8601 UTC time from Claude Code's clock (`$.clock.now()`), kept through an edit and left out on an item stored before it was kept (none is invented, and one that is no such time is dropped at load), and `next`, a text or `null`, and `places`, `{key: place}`, left out while none is held; a file written by an earlier version also holds `objective`, read once at load as goal 1 when no goal is open, and an item's `goal`, `from` or `stepless` an earlier build stored is dropped at load; `storage.json`, the listed `[{name, description}]`; `storage/{name}.md`, each value; `state.json`, `{floor, settled, rounds, modelSwitch, kept}`, written over with no history: `rounds`, that count, written right after each install of a party that holds a list item; `floor` and `settled`, the party's floor (its first reading ever, after an install the larger of its first two readings, or any lower reading than a settled one), which its nudges are timed from; `modelSwitch`, `{pending?: {model, from?, armed?}, active?: {model, from, took?, answered?}, forks?: {"{agent id}": {model, from}}}`, main's model switch and the forks that follow it, or a sub-agent's own ([A model switch](#a-model-switch)), `{}` once none is left; `kept`, written at the end of each hook that changed one: `party`, the plugin's own values for the party (its label, type and model, its ignore judgement, its nudges and the context size last shown, its ratio base, a stored frontier waiting to install and the wake waiting for its landed line, among them), and in main's `session`, the session's (main's model and window, the compaction ask point, the cache length waiting or set, the parties compacted since their last reading); `facts/{NNNN}.jsonl`, from `0001`, the party's recorded facts (its messages and answers, its brief and what was delivered to it, notices, the skills it loaded, files touched, commands run and tasks), one JSON line each, oldest first, a fact the record takes back out (a resumed sub-agent's message said twice) retracted by a `{"drop": line}` line, at most 200 to a file: the newest file is written whole as facts join it, then the next is begun; `skills/{name}.md`, the text of each skill loaded, its line in `facts/` naming the file. `unsaved-tasks` and `unsaved-shells`, in main's folder alone, `1` while session state holds an older record of the background commands or snapshot than the process does, empty once saved again. `frontier-replaced.md`, written by each `rewrite` call before it replaces the frontier: the whole frontier it replaced, every list numbered as it was, the goals and the next; a later rewrite takes a numbered name (`frontier-replaced.2.md`), so none is written over. The party's `kept` values hold whether its stored frontier is over `HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS` and the last such file's path. What leaves goes to `history/`, which no model reads: `history/{list}.jsonl`, one line `{id, text, left, added}` (`removed`, `edited` or `closed`; `added` the item's, when it has one) per value that left; `history/next.jsonl`, one `{text}` per next replaced; `history/storage/{name}`, a storage value replaced or removed, numbered before `.md` when the name is taken; `history/unreadable/{file}`, the content of a live file that could not be parsed at start, copied there before the first write over it (a live file that cannot be read at all is never written over: its changes wait in memory and each write reports it); `history/legacy-layout/{file}`, the files of the layout before `frontier.json` and `state.json` (`orders.json`, `data/{list or text}.json`, `rounds.json`, `floor.json`, `model-switch.json`), moved there under their own names once the new files are written (a copy moved there earlier takes a numbered name, `floor.2.json`), at the first load that finds them (an old file newer than the new file holding its value wins, and is logged); no load reads them, and moving them back to the folder's root hands the folder back to the build before, with the values they held at that load. An item's `added` is the only date or time a file holds: no text the plugin hands a model (a wake, a call's result or notes, a nudge or notice, a `look_back` result) and nothing the user's card draws shows it. At the start of a chat process or a sub-agent, and after a plugin reload, the party's frontier, facts and state are loaded from them, a fact recorded since winning; a folder an earlier build wrote, with no `facts/` yet, is filled once from the transcript (`look_back`'s reader) and the previous build's session state; every list's next number is past every number its history holds; an unreadable live file is logged and read as an empty list, its next number also past every number its own text names, and left as it is until a call changes that list. What left is appended to the history before the live file that no longer holds it is written. A party with no frontier file takes the standing orders the previous build kept in Claude Code's session state as its first numbered orders | nothing is ever deleted |

Only errors reach the screen, and the log too, besides the warnings `floor-held` and `api-missing`, the one line a
model switch says at its begin, at each end and for a name it refuses
([A model switch](#a-model-switch)), a variable read under its former name,
and the settings hook's line in a chat the module does not run in. Warning, info and debug rows
go to their files, or nowhere when no log can hold them; while the log fails,
one line per failing streak says so, and the next successful write re-arms it.
Rows never hold frontier or transcript bodies.
