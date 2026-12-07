// A single, tightly cropped figure. All dimensions refer to the final print size.
#set page(width: auto, height: auto, margin: 14pt, fill: white)
#set text(font: "Libertinus Serif", size: 11pt, fill: rgb("#20263a"))
#let accent = rgb("#51448a")
#let stage(number, title, detail) = block(
  width: 104pt, inset: 8pt, radius: 4pt, fill: rgb("#f3f1fa"),
)[
  #text(size: 9pt, fill: accent, weight: "bold")[STAGE #number]
  #v(3pt)
  *#title* \
  #detail
]

#text(size: 16pt, weight: "bold")[From source to figure]
#v(6pt)
#grid(columns: (auto, auto, auto), gutter: 6pt,
  stage[01][Describe][Write the source.],
  stage[02][Render][Compile locally.],
  stage[03][Review][Check at final size.],
)
