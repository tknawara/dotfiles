# Tarek's dotfiles

## Install

Inside Ubuntu, as your normal user, run this from the dotfiles checkout:

```bash
./install.sh && exec bash -l
```

On a new machine, clone the repo first:

```bash
mkdir -p ~/workspace
git clone https://github.com/tknawara/dotfiles.git ~/workspace/dotfiles
cd ~/workspace/dotfiles
```

The installer bootstraps Gripsack **1.0.1**, registers this checkout as your home workspace, checks the committed lock, previews the changes and applies them. It then installs any missing Codex, Claude Code and Pi CLIs using their native installers, then restores Pi's user packages. Existing CLIs are kept. For an unattended fresh Pi install, provide Node.js 22.19+ and npm. Sign in when you first launch each CLI. Both installers run as your Linux user. On WSL the profile also deploys Tarek's PowerShell theme on C:.

On later runs, use `git pull --ff-only && ./install.sh` from your checkout. To preview the locked changes, run `./install.sh plan`. After installation, `grip status` shows the active generation and `command -v hx rg tmux` shows which executables your shell uses.

## What's managed

| | |
|---|---|
| shell | bash + [flyline](https://github.com/HalFrgrd/flyline) (readline replacement, Catppuccin Mocha palette), a pure-bash retro prompt with async git status, atuin history (Ctrl+R / Up), zoxide `cd`; fish + starship kept as a fallback |
| rust coreutils | eza (`ls`), bat (`cat`, `man`), dust (`du`), procs (`ps`), bottom (`top`), xh (`http`), ripgrep, fd, sd, delta, hyperfine |
| editors | helix (default `$EDITOR`), strop, neovim (LazyVim) |
| diagrams | [D2](https://d2lang.com/) for graphs and flows; [Typst](https://typst.app/) for typeset figures; shared `diagrams` agent skill |
| typing practice | [Cadence](https://cadence-typing.github.io/) (development preview); run `cadence` to start. Only the tool is managed, not your settings or practice history |
| git & review | lazygit, gitui, tuicr, hunk, gh-dash, worktrunk, gh |
| everything else | yazi, tmux + TPM, htop, fastfetch, herdr, jq, strace |
| python | conda-forge Python 3.13 with numpy, pandas, polars, scipy, httpx, rich, … shadowing Ubuntu's `python3` |
| rust | conda-forge Rust 1.98.0 (cargo, rustfmt, clippy) with `cc` from conda gcc for linking; the same version gripsack's Docker gates use |
| claude code | statusline (same retro style), settings (tracked copy) |
| pi | Claude Code–inspired theme (select `claude-code` in `/settings`), `● Verb(argument)` tool headings with neutral paths, tinted write previews and syntax-highlighted edit diffs, subtly shaded `❯` user messages, a one-line preview of your latest prompt at the top only while scrolled away from live output in fullscreen mode (toggle with `/pin-prompt`), rotating Pi tips while working, and a matching retro statusline (toggle with `/retro-footer`); Pi's local settings and authentication are not managed |
| windows (WSL) | the matching oh-my-posh theme for PowerShell |

## Drawing with agents

After `./install.sh profile`, ask Pi **`/skill:diagrams draw the request path through this service`**, or ask an agent to draw a figure in plain language. In an already-running Pi, use `/reload` first. The [skill and examples](home/.agents/skills/diagrams/) install under `~/.agents/skills/diagrams/`. No Pi drawing plugin is required: agents can edit the source and invoke the same local CLIs you can.

To try both examples without changing the installed templates:

```sh
examples=~/.agents/skills/diagrams/examples
d2 "$examples/pipeline.d2" /tmp/pipeline.svg
typst compile "$examples/timeline.typ" /tmp/timeline.svg
```

Open the SVGs in a browser. For your own diagram, copy the `.d2` or `.typ` into the project and edit that; the source, not the SVG, is what the next agent should change.

## Maintaining the profile

- `gripsack.toml` declares the tools, environments and file destinations. `home/` mirrors `~`: every file in it is linked to the same path under your home, and `[files]` lists only the exceptions (tracked copies, `.bashrc`/`.profile` blocks, files from tools). `configs/` keeps the Windows-side PowerShell theme, and `hooks/clangd-gcc15.bash` configures clangd for projects under `~/workspace/cpp`.
- `configs/pi/packages.txt` pins third-party Pi packages (one `pi install` source per line). Edit it and run `./install.sh agents` to restore them without reapplying the profile. This adds or updates the listed packages; it doesn't remove other packages or copy Pi credentials. Local extensions and the theme live in `home/.pi/agent/` and deploy with `./install.sh profile`. Run `/reload` in an open Pi after either change.
- `gripsack.lock` records exact artifacts and Conda packages. To change a pinned GitHub release, edit its version in the manifest, run `grip lock`, review the diff, and commit both files. Installs use the committed lock.
- `cppenv` opens the GCC 15 environment in the current directory. For a single command, use `grip --home --locked run -e cpp -- g++ --version`. Exit the shell to return to the host compiler.
- `home/.claude/hooks/herdr-agent-state.sh` is herdr's Claude integration hook (`herdr integration install claude`), tracked so the SessionStart hook in `settings.json` always has its script. When `herdr integration status` reports it outdated after a herdr upgrade, regenerate it with `HOME=$(mktemp -d) herdr integration install claude` and copy the new script in. `home/.config/herdr/config.toml` sets `host_cursor = "native"` so the terminal's own cursor shape (a bar in Windows Terminal) shows inside herdr on WSL.
- `grip plan` reports drift. Review any conflicting local file before authorizing a takeover of that path. If Gripsack reports legacy 0.x state (E0502), preserve the old state and deployed files before migrating them. [Gripsack migration guide](https://github.com/gripsack-dev/gripsack/wiki/Migrating-to-1.0)
