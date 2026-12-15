bin="$HOME/.local/bin"
mkdir -p "$bin"
for v in $(compgen -v LINK_); do
  dest="$bin/${v#LINK_}"
  rm -f "$dest"
  printf '#!/bin/sh\nexport PYTHONPYCACHEPREFIX="${PYTHONPYCACHEPREFIX:-$HOME/.cache/python}"\nexec %q "$@"\n' "${!v}" >"$dest"
  chmod 755 "$dest"
done