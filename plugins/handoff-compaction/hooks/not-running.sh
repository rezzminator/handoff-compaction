#!/bin/sh
# Says once at a chat's start that Claude Code did not load the hooks module (handoff-compaction.ts), where nothing else
# of the plugin runs. A settings hook still runs then. An older Claude Code gets old-claude-code.sh's line. Any other cause
# (function hooks switched off, or Claude Code's built-in cc-plugin-sec-default, which where seated keeps the module from
# this hook and from compaction alike) gets the one here. The module puts the session's id in HANDOFF_PLUGIN_RUNNING_IN
# around this hook (its classic.SessionStart), so a chat it runs in reads nothing; a chat started from another one
# inherits that one's id, which is not in its own input.
input=$(cat)
old=$(sh "${0%/*}/old-claude-code.sh" handoff-compaction 2.1.333)
if [ -n "$old" ]; then printf '%s\n' "$old"; exit 0; fi
if [ -n "$HANDOFF_PLUGIN_RUNNING_IN" ]; then
  case $input in *"$HANDOFF_PLUGIN_RUNNING_IN"*) exit 0 ;; esac
fi
window=''
case $CLAUDE_CODE_AUTO_COMPACT_WINDOW in
  '' | *[!0-9]*) ;;
  *) window=", early, at your CLAUDE_CODE_AUTO_COMPACT_WINDOW of $CLAUDE_CODE_AUTO_COMPACT_WINDOW" ;;
esac
printf '{"systemMessage": "%s"}\n' "handoff-compaction is not running in this chat: Claude Code did not load it, or keeps it out of compaction, as on a Team or Enterprise account. Claude Code's own summary compacts the chat$window."
