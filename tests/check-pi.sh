#!/usr/bin/env bash
# Test the checkout with the same Pi peers as the managed CLI, without installing npm deps.
set -euo pipefail
cd "$(dirname "$0")/.."
install=${PI_MANAGED_INSTALL_ROOT:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/install}
modules=${PI_TEST_MODULES:-$install/releases/$(<"$install/current-version")/node_modules}
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp -r --parents home/.pi/agent configs/pi tests/pi-presentation.mjs tests/fixtures/claude-code "$work"
ln -s "$(realpath "$modules")" "$work/node_modules"
cd "$work"
COLORTERM=truecolor PI_OFFLINE=1 node --test tests/pi-presentation.mjs
