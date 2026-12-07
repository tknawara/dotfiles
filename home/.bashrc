# Announce truecolor support
export COLORTERM=truecolor

# Ubuntu's login profile sources .bashrc before adding ~/.local/bin.
. "$HOME/.config/shell/profile.sh"

# Interactive bash: flyline line editor + the retro prompt (pure bash, git
# status async via a flyline widget). Falls back to starship without flyline.
if [[ $- == *i* ]]; then
  if enable flyline 2>/dev/null || enable -f ~/.local/lib/bash/libflyline.so flyline 2>/dev/null; then
    source ~/.config/retro-prompt/prompt.bash
  elif command -v starship >/dev/null 2>&1; then
    export STARSHIP_CONFIG="$HOME/.config/starship/starship.toml"
    eval "$(starship init bash)"
  fi
  source ~/.config/shell/interactive.bash
fi
