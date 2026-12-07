#!/usr/bin/env bash
# Existing workstation-ops checkouts call this path.
set -euo pipefail
if (( $# == 0 )); then set -- profile; fi
exec bash "$(dirname -- "$(realpath -- "$0")")/install.sh" "$@"
