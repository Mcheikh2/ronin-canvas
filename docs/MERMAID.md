# Mermaid import: the supported subset

Ronin Canvas reads Mermaid text with its own parser (`src/core/mermaid/`) and lays it out with dagre. It
does not run Mermaid itself, does not render HTML, and never fetches anything. What the parser does not
understand is either skipped with a note (styling, clicks) or refused with the line and column.

Open the drawer with **Mermaid** in the top bar, paste or load a `.mmd` file, then **Insert**
(`Ctrl+Enter`). The import lands to the right of the drawing as one undoable step, on the active layer.
Every connector stays editable; boxes become ordinary nodes.

Two examples ship in `examples/mermaid/`: `ronin-canvas-modules.mmd` (a flowchart with subgraphs, the
module map of this project) and `autosave-sequence.mmd` (a sequence diagram).

## Diagram types

| Header | Imported as |
| --- | --- |
| `flowchart` or `graph`, with `TB`, `TD`, `BT`, `LR` or `RL` (default `TB`) | boxes, frames for subgraphs, orthogonal connectors |
| `flowchart-elk` | as `flowchart`, laid out with dagre (a note says so) |
| `sequenceDiagram` | lifelines, straight message connectors, notes, frames for blocks |
| anything else (`classDiagram`, `stateDiagram`, `erDiagram`, `gantt`, `pie`, ...) | refused: "... diagrams are not supported" |

A YAML front-matter block (`---` ... `---`) is read for `title:` (it becomes the drawing title when the
drawing is untitled); line numbers in messages still count from the first line of the file.

## Flowcharts

**Nodes.** An id, optionally followed by a shape with a label:

| Syntax | Shape |
| --- | --- |
| `A[text]` | rectangle |
| `A(text)` | rectangle with cut corners (Mermaid's rounded box, drawn in this style) |
| `A([text])` | stadium |
| `A[[text]]` | subroutine |
| `A[(text)]` | cylinder (database) |
| `A((text))` | circle |
| `A(((text)))` | double circle |
| `A>text]` | flag |
| `A{text}` | decision (diamond) |
| `A{{text}}` | hexagon |
| `A[/text/]`, `A[\text\]` | parallelogram, leaning right or left |
| `A[/text\]`, `A[\text/]` | trapezoid, inverted trapezoid |
| `A@{ shape: name, label: "text" }` | the named shapes `rect`, `rounded`, `stadium`, `subproc`, `cyl`/`db`, `circle`, `dbl-circ`, `diam`/`decision`, `hex`, `lean-r`, `lean-l`, `trap-b`, `trap-t`, `doc`, `flag` and their Mermaid aliases; other names fall back to a rectangle with a note |

Ids may contain letters, digits, `_`, `-` and `.`. A node first mentioned elsewhere joins the subgraph
that lists it.

**Labels** are plain text: surrounding quotes and Markdown-string backticks are removed, `<br>` becomes a
line break, `#quot;`, `#35;` and HTML entities are decoded, and formatting tags such as `<b>` are dropped
(with a note). Nothing in a label is ever interpreted as HTML.

**Links.**

| Syntax | Line | Ends |
| --- | --- | --- |
| `A --> B`, `A --- B` | solid | arrow, none |
| `A -.-> B`, `A -.- B` | dashed | arrow, none |
| `A ==> B`, `A === B` | thick | arrow, none |
| `A --o B`, `A --x B` | solid | circle, cross |
| `A <--> B`, `A o--o B`, `A x--x B` | solid | the same marker at both ends |
| `A ---> B` (longer) | solid | arrow; each extra dash adds a rank of distance |
| `A ~~~ B` | not drawn | affects the layout only |

Labels on links: `A -- text --> B`, `A -->|text| B`, `A -. text .-> B`, `A == text ==> B`.
Chains (`A --> B --> C`) and `&` lists (`A & B --> C & D`) expand to every pair. Statements may be split
with `;`; `%%` starts a comment.

**Subgraphs.** `subgraph id [title]` ... `end`, nested to any depth, become frames that hold their
members (moving the frame moves its contents). Links may point at a subgraph id. A subgraph that no link
crosses is laid out on its own and placed as one block, and a `direction` statement inside it is used.
A subgraph that links cross is laid out together with the rest of the chart (as in Mermaid, its
`direction` is not used, and a note says so).

**Layout.** dagre places nodes (`nodesep` 44, `ranksep` 64); Ronin Canvas then routes every connector
around the boxes itself. If dagre fails on a large chart whose subgraphs links cross (dagre 3.1.5 throws
"Not possible to find intersection inside of the rectangle" on such charts), the chart is laid out again
with those subgraphs flattened; their frames are then drawn around their members and may overlap other
boxes, and the import says so.

**Skipped with a note:** `style`, `classDef`, `class`, `linkStyle` and `:::class` (the drawing's own
style is used), `click`, `href` and `callback` (no links or scripts are imported), `accTitle`,
`accDescr`, a `direction` statement outside any subgraph.

**Limits:** 200,000 characters of source, 3,000 nodes, 6,000 links. Beyond them the import is refused
with the line where the limit was reached.

**Time:** the drawer checks the source 250 ms after each pause in typing by running the whole import,
layout included, on the page's main thread, and Insert runs it again. Measured in Chrome 159 in the
review (wave 2) with generated charts: 63 ms for 300 nodes and links, 159 ms for 1,000, 543 ms for
2,999; with the nodes in 10 subgraphs that the links cross, 663 ms for 1,000 nodes and 4.7 s for
2,999, during which the page does not respond. Near the node limit, paste the source or load it as a
file rather than typing it in the drawer.

## Sequence diagrams

| Statement | Imported as |
| --- | --- |
| `participant A`, `participant A as Label`, `actor A` | a lifeline (an actor's head says ACTOR) |
| `A->>B: text`, `A-->>B`, `A->B`, `A-->B` | solid or dashed message, with or without an arrow |
| `A-xB`, `A--xB`, `A-)B`, `A--)B`, `A<<->>B`, `A<<-->>B` | cross, open arrow, arrows at both ends |
| `autonumber` | messages numbered `1.`, `2.`, ... |
| `Note left of A: text`, `Note right of A: text`, `Note over A[,B]: text` | a markdown note sized to its text |
| `loop`, `alt` / `else`, `opt`, `par` / `and`, `critical` / `option`, `break`, `rect` ... `end` | a frame per section; the sections of one block share their left and right edges |

Messages are straight connectors fixed to their row on each lifeline, so moving a lifeline keeps them
level. Activation bars (`activate`, `+` / `-`), `create` / `destroy`, `box`, `title`, `links` and
`properties` are skipped with a note. At most 2,000 statements.

## Errors

A failed import changes nothing and names the place: `flowchart TD` followed by `  A --> B ]` is
reported at `line 2, column 11` (the stray `]`). The drawer shows the message under the source; the
same messages are covered by `tests/unit/mermaid.test.ts`, including a test that feeds randomly damaged
sources and checks that every failure is a `MermaidError` with a position.
