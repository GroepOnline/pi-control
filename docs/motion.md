# Motion model

The terminal surface is the product here. A status line that steps between
strings, changes width, or stays on screen after the work is done reads as
unfinished; a status line that moves continuously on one cadence reads as an
instrument. This document is the contract for the second kind.

## Audit — the surface before this layer

`grep` for `setInterval|setTimeout|requestAnimationFrame|Math.random` across
`extensions/pi-control` returned nothing. The extension had no motion code, no
timer, and no progress model at all. That is the actual defect: not timers that
step, but a surface that never moved and never settled.

| Entry point                                                     | What it drew                                  | What was wrong                                                                                                                |
| --------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `guardrails.ts` `turn_start`                                    | `setStatus("pi-control", "Turn N gestart")`   | A discrete string: the width changed with `N`, the line never cleared at `turn_end`, and there was no progress to read.       |
| `guardrails.ts` `session_before_switch` / `session_before_fork` | `ui.confirm(...)`                             | Modal, fine — but the status line behind it stayed stale.                                                                     |
| `tools.ts` `pi_session compact`                                 | `onUpdate("Sessie compacteren...")`           | Compaction is the one long operation of the extension and it rendered zero frames: no spinner, no elapsed time, no end state. |
| `tools.ts` `pi_session fork` / `switch` / `navigate`            | `onUpdate("…")` strings                       | Ad-hoc wording per action, no shared layout.                                                                                  |
| `tools.ts` `pi_verify tool`                                     | ` Tools: ${active.size}/${all.length} actief` | Rendered `undefined` — `active` is an array, so `.size` is always `undefined`.                                                |
| `commands/pi-demo` / `pi-verify` / `pi-qa`                      | `ui.notify(hint)`                             | Static help text; correct as one-shot, left as is.                                                                            |
| `index.ts` `session_start`                                      | `ui.notify(...)`                              | One-shot startup line; correct, left as is.                                                                                   |

No place changed size or position abruptly _on update_ because nothing updated.
Every place changed size and position abruptly _between_ states.

## One clock

`motion/clock.ts` exports one `MotionClock` (`motionClock`) for the process.
Nothing else may schedule frames.

- A surface **leases** frames: `clock.lease({ id, render, hz })` returns a
  release function.
- The clock keeps at most **one** pending timer for all leases, planned for the
  earliest due frame.
- `frameIntervalMs()` clamps any requested cadence into
  `MOTION.cadence.minHz … maxHz`; `defaultHz` is the cadence every surface uses
  today.
- Timers are `unref()`'d, so a pending frame never holds the process open.
- `stop()` drops every lease; `resetMotion()` in `motion/status.ts` clears every
  surface and stops the clock at `session_shutdown`.

There is no `setInterval` in the extension, and `tests/motion/integration.test.ts`
fails the build if one appears.

## Phase comes from time, not from frames

Every animation derives its phase from wall-clock time:

```ts
phase = ((((now - anchor) % period) + period) % period) / period; // phaseOf()
```

A frame that arrives late therefore advances the phase by the elapsed time:
the animation keeps wall-clock speed, so a late frame skips over intermediate
positions instead of drifting behind. A frame-count implementation would
desynchronise from the clock the moment repaint jitters, which is the
"timers that step" symptom this layer exists to prevent.

The clock passes the frame's `now` into every `render(now)` callback, so no
renderer reads the clock itself.

## Tokens

`motion/tokens.ts` is the single source for motion numbers. Renderers pick a
name.

| Token                                            | Value                                  | Meaning                                                |
| ------------------------------------------------ | -------------------------------------- | ------------------------------------------------------ |
| `MOTION.cadence.defaultHz`                       | 12                                     | Cadence for every animated surface                     |
| `MOTION.cadence.minHz` / `maxHz`                 | 4 / 30                                 | Clamp for any requested cadence                        |
| `MOTION.periods.travel`                          | 1200 ms                                | One round of the travelling pulse                      |
| `MOTION.periods.settle`                          | 240 ms                                 | Last correction before a surface rests                 |
| `MOTION.durations.enter` / `progress` / `settle` | 120 / 400 / 240 ms                     | Bounded transitions, ramp length, hold before clearing |
| `MOTION.easing.enter` / `progress` / `settle`    | `expoOut` / `cubicInOut` / `sineInOut` | Curve per role                                         |
| `MOTION.amplitude.trail`                         | 3 cells                                | Tail behind the travelling bead                        |
| `MOTION.amplitude.overshoot`                     | 0.07                                   | First peak of the spring curve                         |

`motion/easing.ts` provides pure curves: `linear`, `sineInOut`, `cubicInOut`,
`expoOut`, `spring`. `easeSpring()` derives its decay from the amplitude token,
so the first overshoot equals `MOTION.amplitude.overshoot` exactly and the curve
lands on exactly `1`.

## Sub-cell resolution

One row of characters is coarse. The glyphs use what the terminal already has:

- **Braille meter** (`brailleBar`): each cell is 2 dots wide, so a 12-cell meter
  has 25 distinct fill states (24 increments) instead of 12. A half-filled cell is `⡇`, a full cell
  `⣿`.
- **Travelling pulse** (`travellingPulse`): one braille bead with a 3-cell tail
  for indeterminate work. Same width as the meter, so switching from
  indeterminate to determinate moves nothing else on the line.

Both draw from the same `GLYPHS.braille` set, so the determinate and
indeterminate meters share one visual rhythm rather than two.

## Idle costs nothing

- No lease, no timer, no frames.
- `StatusSurface` renders only when the composed line actually differs, so a
  still surface produces no `setStatus` calls.
- `turn_end` clears the turn line; `session_shutdown` clears everything. At rest
  the status key is empty.
- A bounded ramp holds its lease only for `MOTION.durations.progress` plus
  `MOTION.durations.settle`, then clears itself.

## Deterministic

- No `Math.random()` in rendering. Noise, if ever needed, must be seeded.
- No `Date.now()` inside a renderer: the clock injects `now` into `render(now)`,
  so a virtual clock reproduces any frame exactly.
- Every visual change is pinnable: see `tests/motion/`.

## The status line

One layout for every owner, produced by `renderStatus()`:

```text
|turn                  Turn 3 gestart                         |
|compact  ⠿        ⠂⠂⠢ Sessie compacteren                   0s|
|compact   ⠂⠂⠢⠿        Sessie compacteren                   4s|
|verify   ⣿⣿⣿          Claim getest                           |
|verify   ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿ Claim getest                           |
```

The travelling pulse wraps: with the bead at the left edge its tail sits at the
right edge, so the eye follows one continuous path instead of a jump.

| Column  | Width | Content                                         |
| ------- | ----- | ----------------------------------------------- |
| label   | 8     | owner name, padded or truncated with `…`        |
| meter   | 12    | braille fill, travelling pulse, or blank        |
| message | 34    | status text, padded or truncated with `…`       |
| elapsed | 4     | `0s` … `999s`, right-aligned, blank when static |

Columns are joined by single-space gaps, so the total width is constant:
8 + 12 + 34 + 4 + 3 = 61 (`STATUS_WIDTH`). Because the meter column is
the same width whether it shows a pulse or a fill, an indeterminate job that
becomes determinate does not shift the message.

Owners stack: the most recently set owner is on top. Clearing it falls back to
the previous one; clearing everything empties the status key.

## Adding a surface

```ts
import { statusSurfaceFor } from "./motion";

const surface = statusSurfaceFor(ctx.ui);

// Indeterminate: leases frames until you clear it.
surface?.activity("compact", {
  label: "compact",
  message: "Sessie compacteren",
});

// Determinate result: the meter fills to `progress`, holds, then clears itself.
surface?.ramp("verify", {
  label: "verify",
  message: "7/8 checks geslaagd",
  progress: 0.875,
});

// Static line: draws once, no frames.
surface?.set("turn", { label: "turn", message: "Turn 3 gestart" });

// Done: always clear, so nothing is left at rest.
surface?.clear("compact");
```

Rules:

1. Never start a timer. Lease frames or draw synchronously.
2. Always release: `clear(owner)` in every completion and error path.
3. Pick tokens; do not inline durations, easings, or widths.
4. Keep the width steady — let `renderStatus` do the padding and truncation.

## Tests

| File                               | Pins                                                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `tests/motion/easing.test.ts`      | Endpoints, bounds, monotonicity, spring amplitude, determinism                                                          |
| `tests/motion/glyphs.test.ts`      | Fixed widths, 2 states per cell, wrapped phases, bounded per-frame travel                                               |
| `tests/motion/progress.test.ts`    | Monotone progress on a virtual clock, clamp at the end, determinism                                                     |
| `tests/motion/clock.test.ts`       | One timer for many leases, time-anchored phase, no frames when idle, release/stop, failing render isolation             |
| `tests/motion/status.test.ts`      | Steady width across transitions, render dedupe, owner stack, lease cleanup                                              |
| `tests/motion/integration.test.ts` | Turn status and compact tool on the shared clock, no `setInterval`/`setTimeout`/`Math.random` outside `motion/clock.ts` |

## Packaging

`extensions/pi-control/motion/` is listed in the root `package.json` `files`
array, so the seven motion modules ship in the npm tarball and the
`verify:pi-package` gate traverses them from `pi.extensions`. The layer adds no
dependencies.
