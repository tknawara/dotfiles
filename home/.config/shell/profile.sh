# Prefer the personal tools in ordinary shells. A Gripsack subshell already
# puts its selected environment first (for example the cpp toolchain).
if [ -z "${GRIPSACK_SHELL:-}" ]; then
  case "${PATH:-}:" in
    "$HOME/.local/bin:"*) ;;
    *) export PATH="$HOME/.local/bin${PATH:+:$PATH}" ;;
  esac
fi

# Python bytecode goes to the cache, never into the immutable gripsack store
export PYTHONPYCACHEPREFIX="$HOME/.cache/python"
export EDITOR=hx VISUAL=hx
