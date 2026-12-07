#!/usr/bin/env bash
# Retro statusline (Catppuccin Mocha, green):   OPUS 5.5 :: ~/workspace/gripsack :: main* :: ctx 48% :: 14:32
# Pi calls the same renderer with positional data, without needing jq.
if [[ $1 == --render && $# == 4 ]]; then
  model=$2; dir=$3; pct=$4
else
  in=$(cat)
  model=$(jq -r '.model.display_name // "claude"' <<<"$in")
  dir=$(jq -r '.workspace.current_dir // .cwd // empty' <<<"$in")
  pct=$(jq -r '.context_window.used_percentage // empty' <<<"$in")
fi
model=${model^^}; dir=${dir:-$PWD}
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
