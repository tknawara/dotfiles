#!/usr/bin/env bash
# Install Tarek's Gripsack home from this checkout, as its owner.
set -euo pipefail

repo=$(dirname -- "$(realpath -- "$0")")
export PATH="$HOME/.local/bin:$PATH"
version=1.1.1

stage() { printf '\n==> %s\n' "$1"; }
usage() {
  echo 'Usage: ./install.sh [all|profile|check|plan|agents]'
  echo 'With no arguments, install the home environment (including Pi), Codex CLI, Claude Code and the Pi packages.'
}

mode=${1:-all}
if (( $# > 1 )); then usage >&2; exit 2; fi
case $mode in
  --help|-h) usage; exit 0 ;;
  all|profile|check|plan|agents) ;;
  *) usage >&2; exit 2 ;;
esac
if (( EUID == 0 )); then echo 'Run as your Ubuntu user.' >&2; exit 1; fi

installer=$(mktemp)
trap 'rm -f -- "$installer"' EXIT

# Keep application-generated settings (including Claude's private autoMode context) local.
restore_settings() (
  local settings defaults tmp
  settings=$(realpath -m -- "$2/settings.json")
  defaults="$repo/configs/$1/settings.json"
  mkdir -p -- "$(dirname -- "$settings")"
  tmp=$(mktemp -- "$settings.XXXXXX")
  trap 'rm -f -- "$tmp"' EXIT
  if [[ -e $settings ]]; then
    jq -es --slurpfile managed "$defaults" '
      if length == 1 and (.[0] | type) == "object" then .[0] * $managed[0]
      else error("Expected a single settings object") end
    ' "$settings" > "$tmp"
  else
    cp -- "$defaults" "$tmp"
  fi
  if ! cmp -s -- "$tmp" "$settings"; then mv -- "$tmp" "$settings"; fi
)

install_agents() {
  if ! command -v codex >/dev/null; then
    stage 'Install Codex CLI'
    curl -fsSL --retry 3 https://chatgpt.com/codex/install.sh -o "$installer"
    sh "$installer"
  fi
  if ! command -v claude >/dev/null; then
    stage 'Install Claude Code'
    curl -fsSL --retry 3 https://claude.ai/install.sh -o "$installer"
    bash "$installer"
  fi
  # Pi and the npm its packages need come from the Gripsack profile, pinned in gripsack.lock.
  local cmd
  for cmd in pi npm; do
    [[ $(command -v "$cmd") == "$HOME/.local/bin/$cmd" ]] && continue
    echo "Missing the Gripsack-managed $cmd. Apply the profile first: ./install.sh profile" >&2
    return 1
  done
  codex --version
  claude --version
  pi --version

  stage 'Restore Pi settings'
  restore_settings pi "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"

  stage 'Restore Pi packages'
  local package
  while IFS= read -r package; do
    [[ -n $package && $package != '#'* ]] || continue
    pi install "$package"
  done < "$repo/configs/pi/packages.txt"
}

if [[ $mode == agents ]]; then
  install_agents
  exit 0
fi

if [[ ! -f $repo/gripsack.toml ]]; then
  echo "Missing $repo/gripsack.toml. Check the dotfiles checkout." >&2
  exit 1
fi
grip=$(command -v grip || true)
if [[ -z $grip || $("$grip" --version) != "grip $version" ]]; then
  stage "Install Gripsack $version"
  curl -fsSL --retry 3 "https://github.com/gripsack-dev/gripsack/releases/download/core-v$version/install.sh" -o "$installer"
  GRIPSACK_BIN="$HOME/.local/bin" sh "$installer" --version "$version"
  grip="$HOME/.local/bin/grip"
fi

stage 'Register this checkout as the Gripsack home'
"$grip" init --home "$repo"
stage 'Check the manifest and lock'
"$grip" --home --locked check
if [[ $mode == check ]]; then exit 0; fi
environment=default
if [[ -n ${WSL_DISTRO_NAME:-} || -n ${WSL_INTEROP:-} ]]; then environment=wsl; fi
stage "Preview the $environment environment"
"$grip" --locked plan "$environment"
if [[ $mode == plan ]]; then exit 0; fi
stage "Apply the $environment environment"
"$grip" --locked --verbose apply "$environment"
"$grip" status
stage 'Restore Claude Code settings'
restore_settings claude "$HOME/.claude"
# Make unit changes visible without opening a browser or enabling boot startup.
if [[ $environment == wsl && -S ${XDG_RUNTIME_DIR:-/nonexistent}/systemd/private ]] && command -v systemctl >/dev/null; then
  stage 'Reload user systemd units'
  systemctl --user daemon-reload
fi
if [[ $mode == all ]]; then install_agents; fi
