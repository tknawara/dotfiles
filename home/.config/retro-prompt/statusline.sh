#!/usr/bin/env bash
# Retro statusline (Catppuccin Mocha, green):   OPUS 5.5 :: ~/workspace/gripsack :: main* :: ctx 48% :: 14:32
# Usage: statusline.sh MODEL DIR CONTEXT_PERCENT (percent may be empty).
# Shared by Claude Code (via ~/.claude/statusline.sh) and Pi (retro-footer.ts).
# The branch comes from .git/HEAD without running git; the marks come from
# `git --no-optional-locks status`, which never takes the index lock.
model=${1^^}; dir=${2:-$PWD}; pct=$3
source ~/.config/retro-prompt/lib.bash
SEP=" ${__RP_OV}::${__RP_R} "

__rp_git "$dir"; __rp_path "$dir"
out="${__RP_OSC}${__RP_OS}${__RP_R} ${__RP_GRN}${__RP_B}${model}${__RP_R}${SEP}${REPLY}"
if [[ -n $__RP_BRANCH ]]; then
  out+="${SEP}${__RP_YEL}${__RP_BRANCH}${__RP_R}$(cd "$dir" && ~/.config/retro-prompt/git-marks.sh)"
fi
if [[ -n $pct ]]; then
  p=${pct%.*}; col=$__RP_GRN; (( p >= 50 )) && col=$__RP_YEL; (( p >= 80 )) && col=$__RP_RED
  out+="${SEP}${col}ctx ${p}%${__RP_R}"
fi
out+="${SEP}${__RP_OV}$(printf '%(%H:%M)T')${__RP_R}"
printf '%s' "$out"
