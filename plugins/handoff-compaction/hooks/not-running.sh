#!/bin/sh
# Says once at a chat's start that Claude Code did not load the hooks module (handoff-compaction.ts), where nothing else
# of the plugin runs: an older Claude Code, or function hooks switched off. A settings hook still runs then. Claude Code's
# built-in cc-plugin-sec-default, where seated, keeps the module from this hook and from compaction alike. The module
# puts the session's id in HANDOFF_PLUGIN_RUNNING_IN around this hook (its classic.SessionStart), so a chat it runs
# in reads nothing; a chat started from another one inherits that one's id, which is not in its own input.
input=$(cat)
if [ -n "$HANDOFF_PLUGIN_RUNNING_IN" ]; then
  case $input in *"$HANDOFF_PLUGIN_RUNNING_IN"*) exit 0 ;; esac
fi
window=''
case $CLAUDE_CODE_AUTO_COMPACT_WINDOW in
  '' | *[!0-9]*) ;;
  *) window=", early, at the CLAUDE_CODE_AUTO_COMPACT_WINDOW you set ($CLAUDE_CODE_AUTO_COMPACT_WINDOW): remove that variable until the plugin runs" ;;
esac
printf '{"systemMessage": "%s"}\n' "handoff-compaction is installed but not running in this chat: Claude Code did not load its hooks module, or keeps it out of compaction, as on a Team or Enterprise account or a machine with managed settings, so no handoff is installed and Claude Code's own summary compacts every chat$window. Update Claude Code and start a new chat. If this line comes back, start one with claude --debug-file and a path: the file's \\\"hooks module handoff-compaction\\\" line says why it did not load, a \\\"bypassed by cc-plugin-sec-default\\\" line that it is kept out."
