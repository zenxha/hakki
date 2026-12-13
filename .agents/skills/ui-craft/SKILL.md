---
name: ui-craft
description: >-
  Design and audit web UIs from the user's journey up to eliminate dashboard slop,
  cognitive dissonance, and AI-UI clichés. Use before building a new UI, when cleaning
  up or refactoring an existing interface, or when the user asks to review UX, navigation,
  layout, or visual clutter.
---

# UI Craft & User Journey Audit

Before editing or adding UI, step back and evaluate the experience from first load through the user's core journey. Preserve existing functionality unless asked otherwise, and audit every control before writing code.

## 1. Define the Core Journey & Check Sibling Parity
- Map the user's natural progression from most frequent to least frequent goals (e.g., primary exploration/action → navigation/filtering → secondary inspection/tweaking → power-user I/O).
- Check sibling views or apps in the repo before inventing new chrome; match their density, header weight, and control patterns unless diverging intentionally.
- Keep the primary workspace calm: move secondary settings, file I/O, and raw telemetry into a quiet footer or a dedicated closable surface (modal, popover, or drawer). Dismiss transient status chrome (e.g., asset loaders, setup banners) completely once ready.

## 2. Audit Every Component for Cognitive Dissonance
For each element, compare its **perceived function/pattern** against **what it actually does**:
- **Spatial proximity:** Controls belong where they act. Never let a control in one corner silently mutate a panel in another, or split tightly related controls across opposite sides of the screen.
- **Visual hierarchy over uniform text soup:** Don't flatten unrelated scopes (navigation, filters, parameters, primary actions, file I/O) into identical rows of text links. Use distinct, recognizable patterns—tabs for view switching, segmented controls for modes, selects/sliders for parameters, and clear action affordances on interactive items.
- **Honest affordances:** Every filter or mode must visibly reflect in the UI it governs. Eliminate dead/fake options, silent jumps, and mysteriously disabled buttons whose prerequisite lives elsewhere.
- **Concise, understated copy:** Labels should tell a first-time user what something *does* or *produces*—not vendor acronyms, internal jargon, instructional fluff, or forced quirkiness. Never repeat a tab/section name in an eyebrow right below it or explain obvious controls.

## 3. Strip AI-UI Clichés ("Tells" Audit)
Actively scan for and question every instance of these—keep only what directly serves the user:
- **Status dots / LEDs:** Never put colored or glowing dots on static tabs, headers, cards, or labels. Reserve them strictly for genuinely live states (recording, active playback, ticking timer, live sync/download).
- **Middot (`·`) chains & redundant eyebrows:** Replace `01 · TITLE` and `A · B · C` metadata strings with typography, spacing, or columns.
- **Nested boxes & heavy chrome:** Avoid card-in-a-card borders. Sit primary content directly on an open canvas with hairlines; reserve recessed frames for actual instruments, canvases, or inputs.
- **Gratuitous pills, chips & duplicate meters:** Cut taxonomy tags, bordered metric pills, redundant status badges, and progress bars that duplicate a number sitting right beside them. Keep chips only for active constraints or user-selected items (e.g., active filters or tags).
- **Decorative unicode & hint clutter:** Drop ornamental glyphs (`↻`, `◎`, `▸`) on plain text actions and redundant keyboard or rule reminders.

## 4. Apply Restraint to External & Shareable Outputs
Hold anything that leaves the app (copied summaries, shareable results, exported files) to the same standard:
- Follow compact, recognizable idioms for the domain rather than verbose prose dumps or raw URLs mixed into text; keep raw links on a separate `copy link` action.
- Prefer short, human-readable identifiers (e.g., concise titles, sequence numbers) over raw timestamps, internal IDs, or query strings.

## 5. Propose Before Rewriting & Visually Verify
When auditing an existing UI, present a brief component-by-component evaluation before coding (calling out recurring clutter like redundant badges, borders, or separators when relevant):
1. **Current element & behavior**
2. **Cognitive dissonance, clutter, or UX issue** (if any)
3. **Proposed alternative** and how it fits the overall layout

Implement once aligned, then verify both **interactive flows** and **rendered screenshots** (across key states, modes, and viewports) in a live browser to catch spacing, truncation, and CSS issues.
