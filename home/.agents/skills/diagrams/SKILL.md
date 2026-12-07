---
name: diagrams
description: Create and render editable diagrams with D2 or Typst. Use for architecture and data-flow diagrams, typeset figures, or SVG illustrations for docs.
---

Choose D2 when the relationships determine the layout (services, flows, sequences). Choose Typst when you need precise alignment, mathematical labels, or a figure for a paper. Both starters below render offline, without a browser or package downloads.

1. Read `examples/pipeline.d2` or `examples/timeline.typ` relative to this skill. Adapt it in the **project**, not in the installed skill directory. Follow that project's naming and output conventions.
2. Give the figure one message. Use short node labels and verbs on edges. Prefer whitespace and grouping to extra colors; don't make color the only way to distinguish states.
3. Render the actual source. For example, from the directory containing your figure:

   ```sh
   d2 pipeline.d2 pipeline.svg
   typst compile timeline.typ timeline.svg
   ```

   SVG stays sharp in a README. For print, use `typst compile timeline.typ timeline.pdf`. To inspect a Typst figure with an image-reading tool, render `typst compile timeline.typ timeline.png`.
4. Check the output at its intended display width: are labels legible, edges unambiguous, and margins intact? Shorten labels or split a crowded diagram before shrinking the text. Deliver the editable source and the render path, with a one-sentence caption suitable for alt text.
