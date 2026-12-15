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

The installer bootstraps Gripsack **1.1.1**, registers this checkout as your home workspace, checks the committed lock, previews the changes and applies them. The profile includes Pi itself (its self-contained release binary) and the Node.js/npm its packages need, both pinned in `gripsack.lock`. The installer then installs any missing Codex and Claude Code CLIs using their native installers and restores Pi's managed preferences and user packages. Existing CLIs are kept. Sign in when you first launch each CLI. Both installers run as your Linux user. On WSL the profile also deploys Tarek's PowerShell theme on C:.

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
| everything else | yazi, tmux + TPM, htop, fastfetch, herdr, jq, strace, direnv, xclip (strop's clipboard reads through WSLg) |
| python | conda-forge Python 3.13 with numpy, pandas, polars, scipy, httpx, rich, … shadowing Ubuntu's `python3` |
| rust | conda-forge Rust 1.98.0 (cargo, rustfmt, clippy) with `cc` from conda gcc for linking; the same version gripsack's Docker gates use |
| claude code | statusline (same retro style), settings merged by the profile installer |
| pi | Pi itself (release binary) plus Node.js/npm for its packages; Claude Code–inspired theme (select `claude-code` in `/settings`), `● Verb(argument)` tool headings with neutral paths, tinted write previews and syntax-highlighted edit diffs, one blank row between tool calls, Claude-style subagent rows (task, current tool, tool uses and tokens), a `❯` in the editor gutter and on submitted prompts, rotating Pi tips while working, and a matching retro statusline (toggle with `/retro-footer`); **Ctrl+G** opens the current draft in Strop (`:wq` returns it to Pi without sending). Other local preferences and authentication stay local |
| windows (WSL) | the matching oh-my-posh theme for PowerShell |

## Pi: colors and live agents

**Starting Pi:** In interactive Bash, `pi` selects the newest standard `openai/gpt-…-astra` in Pi’s local model list. Pi’s own `--model astra` can also match Healthcare. The Gripsack-managed `.bashrc` loads the function from `home/.config/shell/interactive.bash`; it does not pin `defaultModel`. Subcommands, session restores, custom agent directories and explicit model choices pass through unchanged. Use `command pi` to bypass the function or `pi update --models` to refresh the catalog.

The theme in `home/.pi/agent/themes/claude-code.json` maps Claude Code 2.1.337's dark roles to Pi: terracotta for the working indicator, periwinkle (`#b1b9f9`) for suggestions and inline code, gray for secondary text, and white for prose. The normal prompt border stays gray (`#888888`) regardless of reasoning level; the footer shows the level. [Anthropic's token reference](https://code.claude.com/docs/en/terminal-config#match-the-color-theme) describes the roles, not a Pi theme. Markdown and reasoning levels are Pi mappings. Tool headings use the same filled dot for pending (blinking gray), success (green), and failure (red); error text stays visible. Under this theme, tool cards use Pi's self-framed shell (`renderShell: "self"`), so consecutive calls are one blank row apart, as in Claude Code, instead of Pi's three; Pi fixes a card's shell when it is built, so a theme switch applies to new cards. Submitted prompts get a leading `❯` through Pi's Markdown transformer hook unless they open with block syntax (a code fence, heading, list, quote or table); the session and the model still see the prompt as typed. The renderer uses separate line and word backgrounds for paired edits; the retro footer intentionally matches this workstation's custom Claude footer.

**Code colors:** The theme maps Claude Code 2.1.337’s dark Monokai Extended foregrounds onto Pi’s syntax roles, and Pi’s own highlighter applies them in Markdown code fences and tool previews: keywords are pink, strings yellow, numbers purple, types cyan, function names green and comments muted olive. Claude additionally colors declarations such as `const` cyan and parameters orange; reproducing that would mean hooking Pi’s private highlighter, so we don’t. Other themes keep Pi’s native highlighting.

**Tool previews:** Successful Bash calls show the first three wrapped rows, and Write previews show ten source lines. Press **Ctrl+O** (or your configured expand key) for full output. See [the fixture comparison](research/claude-code-parity.md) for what matches Claude Code and what stays native to Pi.

**Pastes:** Pi 1.8 collapses large bracketed pastes in the editor (over 10 lines or 1,000 characters) and expands them on submit. The transcript shows the full Markdown on a continuous `userMessageBg` background, including blank lines. There is no custom scrollback pin or transcript truncation. [Why we use native prompt rendering](research/prompt-rendering.md).

**Path completion:** Type `@directory/` to browse its immediate children, then a few letters of the filename to filter fuzzily. For example, `@/mnt/c/Users/tarek/Downloads/scr1947` can match `Screenshot 2026-12-07 194716.png`. Downloads lists newest files first; other directories list folders first. Paths with spaces are quoted on insertion. Bare `@name`, slash commands and ordinary Tab completion still use Pi’s native provider.

**Retro footer:** It sits in Pi’s own footer slot and runs `~/.config/retro-prompt/statusline.sh`, the same renderer as the Claude Code statusline (`~/.claude/statusline.sh` only parses Claude’s JSON and calls it). The top row shows model, path, git branch with status marks, context use and time. The branch is read from `.git/HEAD` without running git; the marks come from `git --no-optional-locks status`, which never takes the index lock. It refreshes after each turn, tool call, prompt and model change, at once when Pi sees the branch change, and every 15 seconds for changes made outside Pi. Below that, the left side shows the active tool policy, if any. Use `/mode` to choose, or type `/mode plan`, `/mode ask`, or `/mode normal`. **Plan** declares only Pi's built-in `read`, `ls`, `find` and `grep` to the model (turning on the three Pi leaves off by default) and blocks every other call; leaving it restores the tools it replaced, even after `/reload` or a resume. **Ask** lets those through and prompts for every other call (including shell, writes and delegation): allow it once, or allow that tool until the mode changes. Cancelling or lacking a UI denies the call. **Normal** adds no restrictions or badge. The policy follows the session branch across reloads and resumes. It gates agent tool calls, not user commands, code inside trusted extensions, or already-running processes. The separate `shell` hint appears only while drafting `!command` (`shell (no context)` for `!!command`). Beside it, `ready` or `⏵⏵ working` shows agent activity, with a count of in-flight Bash/PowerShell tool calls, not detached processes. The right side shows `pi-usage`’s status; ChatGPT plan percentages get a bar showing quota **remaining** in each window. Narrow terminals drop the bars before wrapping percentages and reset times. The separate `ctx` percentage still means context **used**.

**Watch subagents:** A foreground subagent call renders like Claude's agent rows: `● scout(task)` with `⎿ Grep(…)` and `7 tool uses · 12.4k tokens · 42s` while it runs, then `⎿ Done (…)`. Parallel and chain runs show one tree row per child with its task, usage and current tool. **Ctrl+O** adds each child's recent tools and the final output. Management actions, workflows and errors keep pi-subagents' own summary row.

**Live roster:** Below the connected retro status and quota lines, the footer shows `● main`, up to five `○` children (including parallel runs), then `+N more`. Elapsed time and total tokens stay on the right as the terminal narrows. The roster disappears when the last child finishes. Both built-in widgets are off, so there’s no duplicate list above the footer.

The footer refreshes on activity, not a polling timer. It uses foreground progress rows with their own stats and checks the public v1 fleet and async snapshots for unambiguous background activity. A reported update or tool description such as `Reading login.ts` falls back to the session name, label or goal when available. Use a short, distinct `label` for similar agents: [the fleet API](https://github.com/nicobailon/pi-subagents/issues/3514) doesn't yet identify which progress record belongs to each row. No extra model calls or transcript reads.

Claude's **`/tasks`** command is an alias here for **`/subagents-fleet`**: it opens the live subagent inspector directly, including recent children (not background shell jobs). The inspector shows the selected child's transcript/tool activity. Close it to return to your prompt; this doesn't stop the child.

**Upgrading Pi or pi-subagents:** `claude-tools.ts` reads Pi’s Edit diff text, Bash result details and pi-subagents’ progress details, and `prompt-marker.ts` decorates the editor’s first row; none of these is a documented contract. `testedPi`/`testedSubagents` in `claude-tools.ts` record the versions they were verified against (Pi 1.10.0, pi-subagents 0.90.0); the checks fail when the installed Pi, the `pi` pin in `gripsack.toml` or the pi-subagents pin in `packages.txt` differs, and a live session warns at startup if Pi's version is not the tested one. `pi update` cannot replace the Gripsack binary (`pi update --extensions` still updates packages). To upgrade Pi, bump its `version` in `gripsack.toml`, run `grip lock` and `./install.sh profile`, check tool cards, subagent rows and the prompt marker in a live session, then bump `testedPi` and commit all three files.

After changing the theme or renderers, run `bash tests/check-pi.sh`. The `pi` binary has no `node_modules`, so the first run for a Pi version installs that release's published lockfile (checked against its `SHA256SUMS`, no install scripts) into `~/.cache/dotfiles/pi-test/VERSION`; set `PI_TEST_MODULES` to use another `node_modules` directory. The checks exercise Pi's theme loader and actual terminal components without sending prompts. Deploy with `./install.sh profile`, then `/reload`.

## Browser, screenshots and recordings in Pi

`./install.sh` installs the pinned Pi browser and video packages and applies the Gripsack profile (media tools and capture helpers). Run `/reload` in an existing Pi session. Nothing opens a browser, enables debugging, or captures the screen at login or install time.

- **Browser:** Ask Pi **“Verify this layout at desktop and mobile widths.”** The WSL-only `wsl-browser-check` skill tells it how to start `pi-chrome.service` itself. The service runs `pi-chrome` in the background and waits for the browser to be ready: no open terminal or sudo needed. To do it manually, run `systemctl --user start pi-chrome.service`, then `/browser-setup` in Pi. Without user systemd, run `pi-chrome` in a spare WSL terminal instead.
- **Lifecycle:** The service is installed, not enabled on login. `systemctl --user status pi-chrome.service` shows its state; `systemctl --user stop pi-chrome.service` closes the WSL bridge. Close the dedicated Chrome window too if it remains open on Windows. If you close Chrome first, use `systemctl --user restart pi-chrome.service` before the next check. For startup errors, see `journalctl --user -u pi-chrome.service -n 30`.
- **Connection:** This reuses your installed Windows Chrome with a separate persistent profile at `%LOCALAPPDATA%\PiChrome`; it does not inherit your everyday logins. The service expects Windows and Git for Windows in their standard C: locations and WSL interop enabled. It relays WSL `127.0.0.1:9222` to Chrome's Windows loopback port; no firewall or `.wslconfig` edits. To check connectivity, run `curl --noproxy '*' -fsS http://127.0.0.1:9222/json/version`. Keep this unauthenticated debugging port local.
- **Screenshot:** For a Windows region, **Win+Shift+S**, then **Alt+V** in Pi. For agent-initiated capture, ask **“Run `pi-screenshot` and read the PNG it prints.”** It captures the entire Windows primary monitor once, not a WSLg surface. The file is private in `$TMPDIR` (default `/tmp`); remove it when done. Prefer the browser's own screenshot tool for just a web page.
- **Recording:** Ask **“Use `video_overview` on `/path/to/demo.mp4`, then inspect the frames around 0:12.”** `ffmpeg`/`ffprobe` extract frames locally; the frames go to your current image-capable Pi model. `yt-dlp` handles supported public video URLs. No Gemini key or Whisper model is installed. This analyzes recordings; make them with your usual recorder.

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

- `gripsack.toml` declares the tools, environments and file destinations. `home/` mirrors `~`: every file in it is linked to the same path under your home, and `[files]` lists only the exceptions (tracked copies, `.bashrc`/`.profile` blocks, files from tools). `configs/` keeps the Windows-side PowerShell theme.
- [`home/.pi/agent/AGENTS.md`](home/.pi/agent/AGENTS.md) is the source of Pi’s global workstation instructions. Gripsack links it to `~/.pi/agent/AGENTS.md`; Pi loads it alongside workspace and repo context without replacing its system prompt. Keep this file short: put portable procedures in shared `~/.agents/skills/` skills, and project conventions in the repo that owns them. Run `./install.sh profile` and `/reload` after editing instructions.
- `configs/claude/settings.json` holds the shared Claude Code preferences. `./install.sh profile` (or the full installer) merges them into `~/.claude/settings.json`, leaving private `autoMode` context local instead of tracking a copy of the entire file.
- `configs/pi/settings.json` contains only the Pi preferences this repo manages. `./install.sh agents` (also run as part of `./install.sh`) merges those keys into the agent directory's `settings.json` without replacing the rest of the file.
- `configs/pi/packages.txt` pins third-party Pi packages (one `pi install` source per line). Edit it and run `./install.sh agents` to restore them without reapplying the profile. This adds or updates the listed packages; it doesn't remove other packages or copy Pi credentials. Local extensions and the theme live in `home/.pi/agent/` and deploy with `./install.sh profile`. Run `/reload` in an open Pi after either change.
- `gripsack.lock` records exact artifacts and Conda packages. To change a pinned GitHub release, edit its version in the manifest, run `grip lock`, review the diff, and commit both files. Installs use the committed lock.
- A project can carry its own `gripsack.toml` plus an `.envrc` with `direnv_load grip --locked run -- direnv dump` (see `cpp/` in [tknawara/leetcode](https://github.com/tknawara/leetcode)). After `direnv allow`, `cd` into it loads the environment and the prompt shows `🎒 NAME`. Editors started there get its `clangd`; helix and strop pass `--query-driver` for gripsack's `g++`, so clangd uses GCC's headers. There is no global C++ toolchain: each C++ project declares its own compiler.
- `home/.claude/hooks/herdr-agent-state.sh` is herdr's Claude integration hook (`herdr integration install claude`), tracked so the SessionStart hook in `settings.json` always has its script. When `herdr integration status` reports it outdated after a herdr upgrade, regenerate it with `HOME=$(mktemp -d) herdr integration install claude` and copy the new script in. `home/.config/herdr/config.toml` sets `host_cursor = "native"` so the terminal's own cursor shape (a bar in Windows Terminal) shows inside herdr on WSL.
- `grip plan` reports drift. Review any conflicting local file before authorizing a takeover of that path. If Gripsack reports legacy 0.x state (E0502), preserve the old state and deployed files before migrating them. [Gripsack migration guide](https://github.com/gripsack-dev/gripsack/wiki/Migrating-to-1.0)
