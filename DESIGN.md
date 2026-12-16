# Design

`public/styles.css` is the source of truth. This page explains the choices behind it.

## The idea

n8n workflows are drawn as boxes joined by wires, so the page is drawn the same way. Two records on the left run into one in the middle, and that one runs out to Airtable and HubSpot. The same three columns show a run: the approved students, n8n, and the two systems.

## Layout

- The middle box is the one in the opposite colour, because it holds the decision.
- The matches sit in a strip under the canvas, with a tick once a match is decided.
- With three or more records the columns line up at the top, so the buttons stay on the first screen.
- Below 980px the columns stack, the strip moves above them, and the two decision buttons stick to the bottom of the screen.

## Wires

| Wire | Meaning |
|---|---|
| Coral | This record is included, or this step is done |
| Grey dashes | Waiting for a decision |
| Moving dashes | n8n is writing now |
| Short coral dashes | n8n stopped here |
| No wire | Nothing will be written |

`drawWires()` in `public/app.js` measures the boxes and draws the wires, so they follow when a box changes size.

## Colour

| Token | Dark | Light | Used for |
|---|---|---|---|
| `--bg` | `#191718` | `#f2f1f1` | The canvas |
| `--node` | `#272425` | `#ffffff` | Boxes |
| `--res` | `#f6f2f0` | `#1f1b1c` | The middle box |
| `--ink` | `#f3f0ee` | `#1c1819` | Text |
| `--quiet` | `#afa7a5` | `#686061` | Labels |
| `--hot` | `#ff6d5a` | `#ff6d5a` | Wires, the main button |
| `--hot-ink` | `#ff927d` | `#b3321d` | The contact detail two records share, and staged lines in the log |

Coral is the only accent. The Airtable, HubSpot and n8n marks keep their own colours. The page starts dark, and the button in the header switches it.

## Type

Hanken Grotesk for the interface and IBM Plex Sans Arabic for Arabic names, in weights 400 to 600. Numbers are tabular so phone numbers line up.

## Motion

When a match is approved, its wires draw themselves towards Airtable and HubSpot in just under half a second. Wires move while n8n is writing. Both are off when the visitor asks for reduced motion.

## Writing

Buttons say what they do ("Write 7 matches"). The log calls anything staged "pretend". Errors say what to do next.
