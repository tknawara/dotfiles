# Prefer the personal tools in ordinary shells. A Gripsack subshell already
# puts its selected environment first (for example the cpp toolchain).
if [ -z "${GRIPSACK_SHELL:-}" ]; then
  case "${PATH:-}:" in
    "$HOME/.local/bin:"*) ;;
    *) export PATH="$HOME/.local/bin${PATH:+:$PATH}" ;;
  esac
fi

# gripsack.toml's [env] (EDITOR, PYTHONPYCACHEPREFIX, the Rust linker, ...)
# as the active generation wrote it.
__grip_env=${GRIPSACK_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/gripsack}/current/session/env.sh
[ -r "$__grip_env" ] && . "$__grip_env"
unset __grip_env
