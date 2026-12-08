---
name: wsl-browser-check
description: Verify a website change at desktop and mobile widths in Pi's Windows Chrome profile from WSL. Start the local browser bridge on demand; no user terminal is needed.
---

1. Start the project's dev server using its own instructions. Note the URL Windows Chrome can open (usually `http://localhost:<port>`).
2. Check `systemctl --user is-active pi-chrome.service`, then run `systemctl --user start pi-chrome.service`. Start is idempotent and waits for the loopback endpoint. No sudo, boot enablement, or background shell is needed. If startup fails, inspect `journalctl --user -u pi-chrome.service -n 30 --no-pager`. Do not attach to a personal Chrome profile or expose port 9222 to the network.
3. Use Pi's browser tools to open the site, interact with the changed UI, resize the viewport, inspect screenshots for visual defects, and check console errors. If the tools aren't available in your agent role, report that rather than claiming a visual check.
4. Close only test tabs you opened. If you started the bridge solely for this task, stop it with `systemctl --user stop pi-chrome.service`; leave a pre-existing or shared bridge alone. Stop any dev server you started solely for the check. Report what actually rendered, at which sizes, and any limits on verification.
