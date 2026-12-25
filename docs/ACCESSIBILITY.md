# Accessibility: what was checked

A drawing canvas is hard to make fully accessible; this page says what Ronin Canvas does, what was
checked and how, and what was not.

## Checked by tests

| What | How | Where |
| --- | --- | --- |
| Every control has a name | Chrome's accessibility tree (DevTools protocol `Accessibility.getFullAXTree`) is read with the Swarm example open, with a code block and a connector in the inspector, with the Mermaid drawer, the export dialog and the shortcut list open; every button, text box, select, checkbox, radio and spin button must have a computed name | `tests/e2e/app.e2e.test.mjs`, "gives every control a name ..." |
| The canvas is reached from the keyboard and shows focus | Tab from the last tool button lands on `#canvas`, whose computed outline is not `none` | same file, "edits a label in place, moves with the arrow keys and walks nodes with Tab" |
| Nodes are reachable without a mouse | Tab and Shift+Tab walk the nodes in reading order; Alt+arrow goes to the nearest node in that direction; Enter edits the label; arrows move the selection (Shift: 5 times further), each one undo step | same test |
| Enter presses a focused button | with a node selected, Enter on the focused `?` and Export buttons opens the shortcut list and the export dialog (not the label editor); back on the canvas, Enter edits the label. Added in the review (wave 2): before 0.1.1 the canvas shortcut took Enter from every button | same file, "presses a focused button with Enter even with a node selected ..." |
| Text contrast | every text colour against every surface it is drawn on reaches 4.5:1 (WCAG 2.2 AA, body text); the selection colour and rules reach 3:1 against the sheet (non-text contrast); the stylesheet uses the same colours as the canvas | `tests/unit/contrast.test.ts` |

## Built in, seen in use but not separately tested

- A visible focus style on every control (`:focus-visible` outline in `src/styles/app.css`); on the
  canvas, the focused node gets a dashed ring drawn on the overlay (screenshot 09).
- A polite live region announces what changed ("Opened the example ...", "Copied 2 nodes", import
  results, save failures), and every node type has a one-line description for it.
- Keyboard shortcuts are listed in the `?` dialog; Escape cancels a drag, leaves a tool, closes the
  editor and dialogs. The arrows and Delete act on the selection wherever the focus is outside a text
  field, also on a toolbar or panel button (as the shortcut list says); only Enter and Space are left to
  a focused button.
- Zooming the canvas scales everything drawn on it (up to 800%); browser zoom scales the panels. Small
  captions (frame tabs, code block headers) are 9.5 to 10 px at 100% zoom.
- Colour is never the only signal: service states in the example plugin are also written out (UP,
  DEGRADED, DOWN, UNKNOWN) and drawn with different marks; locked and hidden layers show different icons
  with names such as "Unlock layer Architecture".

## Not done or not checked

- The drawing itself is a `<canvas>`: a screen reader hears the focused node's description and the live
  region, not a structured outline of the whole diagram. An outline view (a tree of frames, nodes and
  connectors that can be navigated and edited) is on the roadmap.
- No test with an actual screen reader (NVDA, JAWS, VoiceOver, Narrator) was run.
- Windows high-contrast mode (`forced-colors`) is not handled: the canvas keeps its own colours.
- Connectors cannot be created from the keyboard alone except with `C`, which connects two selected
  nodes; choosing ports needs a pointer.
- Reduced motion: the app has no animations to reduce; this was not tested with the setting on.
