#!/usr/bin/env bash
# Test the checkout against the same Pi version as the installed `pi`, with its own npm peers.
# The Gripsack-managed `pi` is a self-contained binary without node_modules, so the peers come
# from the lockfile Pi publishes with each release, installed once per version into a cache.
set -euo pipefail
cd "$(dirname "$0")/.."
for cmd in node npm curl sha256sum; do
  command -v "$cmd" >/dev/null || { echo "check-pi: missing $cmd (apply the Gripsack profile)" >&2; exit 1; }
done

modules=${PI_TEST_MODULES:-}
if [[ -z $modules ]]; then
  command -v pi >/dev/null || { echo 'check-pi: no pi on PATH; set PI_TEST_MODULES or apply the profile' >&2; exit 1; }
  version=$(pi --version)
  [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "check-pi: unexpected pi --version: $version" >&2; exit 1; }
  peers=${XDG_CACHE_HOME:-$HOME/.cache}/dotfiles/pi-test/$version
  modules=$peers/node_modules
  if [[ ! -f $peers/.complete ]]; then
    echo "check-pi: installing Pi $version test peers into $peers" >&2
    stage=$(mktemp -d)
    trap 'rm -rf -- "$stage"' EXIT
    release=https://github.com/earendil-works/pi/releases/download/v$version
    for asset in SHA256SUMS pi-coding-agent-install-package.json pi-coding-agent-install-package-lock.json; do
      curl -fsSL --retry 3 -o "$stage/$asset" "$release/$asset"
    done
    (cd "$stage" && grep -E ' (pi-coding-agent-install-package(-lock)?\.json)$' SHA256SUMS | sha256sum --check --strict --quiet)
    mv "$stage/pi-coding-agent-install-package.json" "$stage/package.json"
    mv "$stage/pi-coding-agent-install-package-lock.json" "$stage/package-lock.json"
    # The release lock pins every package, as Pi's own installer uses it; no install scripts run.
    (cd "$stage" && npm ci --ignore-scripts --omit=dev --include=optional --no-fund --no-audit --loglevel=error)
    rm -rf -- "$peers"
    mkdir -p -- "$(dirname -- "$peers")"
    mv -- "$stage" "$peers"
    trap - EXIT
    touch "$peers/.complete"
  fi
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp -r --parents home/.pi/agent configs/pi gripsack.toml tests/pi-presentation.mjs tests/fixtures/claude-code "$work"
ln -s "$(realpath "$modules")" "$work/node_modules"
cd "$work"
COLORTERM=truecolor PI_OFFLINE=1 node --test tests/pi-presentation.mjs
