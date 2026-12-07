#!/usr/bin/env bash
# Restore the checked-out personal profile as its owner. Run from any directory.
set -euo pipefail
cd -- "$(dirname -- "$(realpath -- "$0")")"
export PATH="$HOME/.local/bin:$PATH"

case ${1:-profile} in
  profile|check)
    [[ $EUID != 0 ]] || { echo 'Run as the desktop user.' >&2; exit 1; }
    # Match this checkout's TypeScript SDK until the static workspace migration lands.
    version=$(/usr/bin/python3 - <<'PY'
import json, re
url = json.load(open("package.json"))["devDependencies"]["@gripsack/core"]
print(re.fullmatch(r"https://github\.com/gripsack-dev/gripsack/releases/download/core-v(\d+\.\d+\.\d+)/gripsack-core-\1\.tgz", url)[1])
PY
)
    grip=$(command -v grip || true)
    if [[ -z $grip || $("$grip" --version) != *" $version" ]]; then
      bin="$HOME/.local/bin"
      if [[ -n $grip ]]; then bin="${XDG_DATA_HOME:-$HOME/.local/share}/dotfiles/grip-$version/bin"; fi
      grip="$bin/grip"
      if [[ ! -x $grip || $("$grip" --version) != *" $version" ]]; then
        installer=$(mktemp)
        trap 'rm -f "$installer"' EXIT
        curl -fsSL --retry 3 "https://github.com/gripsack-dev/gripsack/releases/download/core-v$version/install.sh" -o "$installer"
        GRIPSACK_BIN="$bin" sh "$installer" --version "$version"
      fi
    fi
    if [[ ${1:-profile} == check ]]; then exec "$grip" check; fi
    "$grip" trust inspect
    "$grip" check
    "$grip" plan personal
    "$grip" apply personal
    ;;
  agents)
    [[ $EUID != 0 ]] || { echo 'Run as the desktop user.' >&2; exit 1; }
    installer=$(mktemp)
    trap 'rm -f "$installer"' EXIT
    if ! command -v codex >/dev/null; then
      curl -fsSL --retry 3 https://chatgpt.com/codex/install.sh -o "$installer"
      sh "$installer"
    fi
    if ! command -v claude >/dev/null; then
      curl -fsSL --retry 3 https://claude.ai/install.sh -o "$installer"
      bash "$installer"
    fi
    codex --version
    claude --version
    ;;
  *) echo 'Usage: ./restore.sh [profile|check|agents]' >&2; exit 2 ;;
esac
