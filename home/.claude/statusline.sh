#!/usr/bin/env bash
# Claude Code statusline: read Claude's JSON, render with the shared retro statusline.
in=$(cat)
model=$(jq -r '.model.display_name // "claude"' <<<"$in")
dir=$(jq -r '.workspace.current_dir // .cwd // empty' <<<"$in")
pct=$(jq -r '.context_window.used_percentage // empty' <<<"$in")
exec bash ~/.config/retro-prompt/statusline.sh "$model" "$dir" "$pct"
