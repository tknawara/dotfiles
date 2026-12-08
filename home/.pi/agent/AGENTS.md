# Workstation instructions

- Follow the workspace and repository `AGENTS.md` files for project-specific work. For changes to this workstation's managed tools, skills, or Pi defaults, edit `~/workspace/dotfiles`, not generated files under `~/.local/share/gripsack/current/`. Keep credentials and session history out of dotfiles.
- For a website UI change on WSL, verify the affected page in the browser when the task permits it. Use the `wsl-browser-check` skill: it explains how to start the dedicated Chrome bridge on demand, check desktop/mobile rendering, and stop what you started. Prefer a page screenshot over a full desktop capture. If you could not run the check, say so.
- For a recording, use `video_overview` for context and `video_frames` to inspect a particular timestamp, when those tools are available. For an editable architecture or data-flow diagram, use the `diagrams` skill.
