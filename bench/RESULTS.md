# Benchmark results

Every measured run, newest first, so a change can be compared with what came before. Add a row for each new run, with the commit it measured; never edit old rows.

Rows recorded before this repository was published cite commits from its earlier history, which cannot be looked up here.

## Machines

- **Reference machine:** Intel Iris Xe laptop (ANGLE, Direct3D 11), Windows, Chrome 157. Viewport 2255×1165 CSS px at device pixel ratio 1.5.
- **Node runs:** the same laptop, in WSL2 (16 threads, 7.7 GB RAM), Node 22. Timings vary by about ±20% from run to run.

## Browser (reference machine)

Run: `npm run build && npm run preview`, then open `http://localhost:4173/?bench=100000` in a fresh tab, and `?bench=500000` in another fresh tab. Then read Chrome's Task Manager (Shift+Esc) before closing the tab.

Columns:
- **Open → frame:** opening up to the first frame the GPU has finished.
- **Idle work:** the spatial index and picking BVHs, built in idle time after opening.
- **Page memory:** measured after a garbage collection; this is the figure the memory target counts.
- **Tab / GPU process:** Chrome's Task Manager memory footprint. The GPU process is shared with the browser and other tabs, so it is recorded but not counted.
- \* Rows marked \* were run by Claude, not by hand. Windows Chrome was launched from WSL with a separate, fresh profile (no extensions, no bookmarks bar), maximized on the 2560×1440 monitor, and the report was read from Chrome's log (`--enable-logging`). The viewport is 2255×1199 CSS px, 3% more pixels than the hand-run rows (2255×1165). Task Manager figures are not available for these rows.
- **GPU time** (in Notes, from `977bf4a` on): the GPU milliseconds per frame at the opening view, everything / faces only / edges only. It is not rounded up to the 60 Hz refresh, so it shows gains the fps columns hide. Compare it only between runs on the same machine.

| Date | Commit | Faces | Open → frame | Idle work | Orbit | Pan | Zoom | Page memory | Tab / GPU process | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-20 | `1b367c9` | 500,000 | 3.21–5.06 s, median 3.41 s (6 runs: 5.06, 3.81, 3.33, 3.21, 3.24, 3.48) | 1.76–3.69 s | 43–56 fps | 43–52 fps | 32–51 fps | 662 MB | not read | `SmallSet` for the kernel's adjacency, A/B alternating with the `b483eae` row below, a minute's cool-down between runs*. Check and build 1,250–1,923 ms (median 1,294), parse 474–839, display 748–1,257, first draw 679–997. 5 of 6 under 4 s: run 1, the session's first, took 5.06 s while the laptop was still slow (scene built in 52.9 s against 39–41 s from run 3 on) |
| 2026-11-20 | `b483eae` | 500,000 | 3.39–4.59 s, median 3.44 s (5 runs: 4.59, 3.39, 3.44, 3.61, 3.43) | 1.80–3.53 s | 41–56 fps | 41–52 fps | 38–51 fps | 745–746 MB | not read | Baseline for the A/B above (kernel code as `bd6cc80`)*. Check and build 1,413–2,041 ms (median 1,470), parse 468–577, display 743–958, first draw 668–977. Its run 1 gave no report: the GPU process restarted about two minutes in and the page never finished |
| 2026-11-20 | `1b367c9` | 100,000 | 646 ms (open 443) | 297 ms | 60 fps | 60 fps | 60 fps | 180 MB | not read | `SmallSet` adjacency*. Phases: parse 52 ms, check and build 209, display 179, shader compilation 10, first draw 193 |
| 2026-11-18 | `bd6cc80` | 500,000 | 3.76–4.20 s, median 3.87 s (6 runs: 3.84, 4.20, 3.89, 3.87, 3.88, 3.76) | | 50–55 fps | | | 742 MB | not read | Face edges linked without a second lookup (opening work, step 2b); six runs with a minute's cool-down between them*. Check and build 1,627–1,998 ms (median about 1.70 s), parse 522–663, display 774–861, first draw 697–765. 5 of 6 under 4 s |
| 2026-11-18 | `9c4516e` / `2206aa9` | 500,000 | A/B: step 1 3.90 s, step 2 3.56 s, step 1 3.57 s, step 2 4.93 s | | | | | | not read | A/B under identical conditions, alternating*. Check and build: 1,541 / 1,427 / 1,519 / 2,557 ms; display 843 / 799 / 751 / 973 ms. The 4.93 s run (the 8th 500k run in a row) had check and build 1 s over its neighbours |
| 2026-11-18 | `9c4516e` | 500,000 | 3.69–3.79 s (open 2.98–3.04 s) | 2.0 s | 52–54 fps | 48–49 fps | 46–47 fps | 742 MB | not read | Allocating less (opening work, step 2), two runs*. Phases: parse 524–601 ms, check and build 1,588–1,748, display 768–787, shader compilation 23–28, first draw 681–730 |
| 2026-11-18 | `2206aa9` | 500,000 | 4.06–4.26 s (open 3.22–3.52 s) | 1.9 s | 49–53 fps | 50–51 fps | 46–47 fps | 742 MB | not read | Checking while building (opening work, step 1), two runs*. Phases: parse 631–689 ms, check and build 1,729–2,054, display 775–857, shader compilation 23–29, first draw 718–810 |
| 2026-11-18 | `2206aa9` | 100,000 | 782 ms (open 577) | 585 ms | 60 fps | 60 fps | 60 fps | 193 MB | not read | Step 1*. Phases: parse 78 ms, check and build 292, display 205, shader compilation 16, first draw 189 |
| 2026-11-18 | `fa2a4fd` | 500,000 | 4.66–4.80 s (open 3.86–3.98 s) | 2.0–3.8 s | 29–50 fps (run 2: 29) | 43–48 fps | 41–43 fps | 742 MB | not read | Baseline for the opening work, two runs*. Phases: parse 538–603 ms, check 741–803, build 1,739–1,777, display 797–834, shader compilation 24–27, first draw 779–790. Orbit 29 fps in run 2 (the 4th run in a row) |
| 2026-11-18 | `fa2a4fd` | 100,000 | 0.91–1.05 s (open 674–778 ms) | 457–459 ms | 60 fps | 60 fps | 60 fps | 193 MB | not read | Baseline for the opening work, two runs*. Phases: parse 68–83 ms, check 115–139, build 255–260, display 215–314, shader compilation 15–19, first draw 221–255 |
| 2026-11-18 | `0a36150` | 500,000 | 4.9 s (open 4.1 s) | 2.1 s | 45–51 fps (p95 33 ms) | 48–49 fps (p95 33 ms) | 42–49 fps (p95 33 ms; one 417 ms frame in run 1) | 742 MB | not read | Antialiasing only for still frames (step 3)*. GPU time still 30.8 / 19.9 / 14.8 ms, moving 19.5 / 12.4 / 10.2 ms. **Navigation at 500k met** |
| 2026-11-18 | `0a36150` | 100,000 | 658 ms (open 479) | 379 ms | 60 fps | 60 fps | 60 fps | 193 MB | not read | Step 3*. GPU time still 11.7 / 9.5 / 5.6 ms, moving 6.7 / 5.6 / 4.8 ms |
| 2026-11-18 | `71eca12` with `antialias: false` (scratch build, not committed) | 500,000 | 4.0 s (open 3.3 s) | 2.0 s | 47–54 fps (p95 33 ms) | 45–47 fps (p95 33 ms) | 46–50 fps (p95 33 ms) | 742 MB | not read | Diagnostic only: the canvas without MSAA*. GPU time 18.5 / 11.7 / 11.4 ms |
| 2026-11-18 | `71eca12` | 500,000 | 4.6 s (open 3.7 s) | 2.1 s | 27–30 fps (p95 50 ms) | 27–32 fps | 27–28 fps (p95 50 ms) | 905 MB | not read | Step 2 with the MSAA split*. GPU time 30.5 / 19.6 / 14.0 ms; offscreen without MSAA 19.5 / 12.2 / 9.9 ms (offscreen 4× MSAA 66.8 ms, not comparable: three resolves after each of the 3 passes) |
| 2026-11-18 | `9c2f9b9` | 500,000 | 4.1 s (open 3.3 s) | 2.1 s | 29–30 fps (p95 34–50 ms) | 28–32 fps | 28–29 fps (p95 50 ms) | 943 MB | not read | Indexed faces (step 2), A/B run 2 of 2, right after the `772f0aa` row below under the same conditions*. GPU time 29.0 / 18.8 / 13.5 ms. Drawn buffers 124 MB |
| 2026-11-18 | `772f0aa` | 500,000 | 4.2 s (open 3.5 s) | 2.2 s | 29–31 fps (p95 34–50 ms) | 27–32 fps | 27–28 fps (p95 50 ms) | 957 MB | not read | Step 1 again, A/B run 1 of 2*. GPU time 30.6 / 19.8 / 13.3 ms |
| 2026-11-18 | `9c2f9b9` | 500,000 | 4.6 s (open 3.8 s) | 3.9 s | 30–31 fps (p95 34 ms) | 32 fps | 28 fps (p95 50 ms) | 904 MB | not read | Step 2, first run in a fresh profile*: GPU time 32.2 / 23.2 / 15.7 ms. Taken as an outlier (the A/B rows above repeat it under the same conditions and do not show it) |
| 2026-11-18 | `9c2f9b9` | 100,000 | 719 ms (open 569) | 319 ms | 60 fps | 57 fps (a few 33 ms frames) | 57–59 fps | 355 MB | not read | Step 2*. GPU time 11.7 / 9.5 / 4.8 ms |
| 2026-11-18 | `772f0aa` | 500,000 | 4.5 s (open 3.7 s) | 1.3 s | 29–30 fps (median 33.3 ms, p95 50 ms) | 32 fps (p95 34 ms) | 27–28 fps (p95 50 ms) | 953 MB | 1,310 / 1,133 MB | Compact vertex format (step 1). GPU time 29.0 / 18.2 / 14.7 ms. Drawn buffers 177 MB |
| 2026-11-18 | `772f0aa` | 100,000 | 943 ms (open 705) | 191 ms | 57–60 fps (9 frames of 33 ms in run 2) | 59–60 fps | 58–59 fps | 361 MB | 457 / 876 MB | Compact vertex format (step 1). GPU time 13.5 / 10.4 / 5.8 ms. The second Task Manager figure was reported as "CPU Memory", taken to be the GPU process |
| 2026-11-18 | `977bf4a` | 500,000 | 4.7 s (open 3.8 s) | 855 ms | 24–28 fps (median 33.3 ms, p95 50 ms) | 26–28 fps | 26 fps | 1,140 MB | 1,587 / 1,614 MB | Baseline for the navigation work (code as `2a7f016`, plus the GPU-time diagnostic). GPU time 34.0 / 23.1 / 13.0 ms. Orbit at pixel ratio 1: 32 fps; edges hidden: 36; faces hidden (edges only): 60 |
| 2026-11-18 | `2a7f016` | 500,000 | 5.0 s (open 4.1 s) | 788 ms | 25–28 fps (median 33.3 ms, p95 50 ms) | 26–28 fps | 26 fps | 1,153 MB | 1,436 / 1,613 MB | Single-pass faces. Orbit at pixel ratio 1: 32 fps; edges hidden: 36; faces hidden (edges only): 60 |
| 2026-11-18 | `2a7f016` | 100,000 | 708 ms (open 486) | 152 ms | 60 fps (one 367 ms stall in run 1) | 60 fps | 56–58 fps (a few 33–50 ms frames) | 450 MB | 439 / 635 MB | Single-pass faces |
| 2026-11-18 | `fc278c3` | 100,000 | 830 ms (open 616) | 252 ms | 60 fps (one 533 ms stall in run 1) | 60 fps | 58–59 fps | 450 MB | 441 / 626 MB | Settled benchmark, one size per page |
| 2026-11-18 | `e6ea9bf` | 500,000 | 4.3 s (open 3.5 s) | 1.2 s | 23–24 fps | 21–22 fps | 24–25 fps | 1,136 MB | 1,330 / 1,576 MB | Orbit at pixel ratio 1: 27 fps; edges hidden: 30; back faces hidden: 39 |
| 2026-11-18 | `832de36` | 100,000 | 700 ms (open 514) | | 60 fps | 18 fps (stalls up to 583 ms) | 60 fps | (heap 603 MB with garbage) | | First benchmark version: both sizes in one page, no settling |
| 2026-11-18 | `832de36` | 500,000 | 4.6 s (open 3.6 s) | | 22 fps | 23 fps | 22 fps | (heap 1,810 MB with garbage) | 1,448 / 1,347 MB | Same page as the row above |

## Node (`npm run bench`)

Run: `npm run bench` (10k, 100k and 500k), or `npm run bench -- --max 100000 --check` to apply the CI thresholds.

Columns:
- **Open:** reading a saved file and building its display.
- **Prepare:** the idle-time work after opening.
- **Memory:** JS heap + typed-array buffers.

| Date | Commit | Faces | Commit | Undo | Redo | Pick + infer | Hover repaint | Open | Prepare | Save | Memory | Commit with section |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-22 | `4af3ed5` | 10,016 | 2.5 ms | 2.3 ms | 1.5 ms | 0.95 ms | 0.02 ms | 98 ms cold (parse 10 ms, check and build 46, display 42) | 44 ms | 15 ms | 59 + 3 MB | 2.9 ms |
| 2026-11-22 | `4af3ed5` | 100,000 | 2.1 ms | 2.0 ms | 1.7 ms | 2.29 ms | 0.02 ms | 781 ms cold (parse 140 ms, check and build 407, display 234) | 0.33 s | 196 ms | 265 + 32 MB | 2.0 ms |
| 2026-11-20 | `1b367c9` | 10,016 | 3.1 ms | 4.0 ms | 3.1 ms | 2.25 ms | 0.04 ms | 171 ms cold (parse 20 ms, check and build 79, display 72) | 77 ms | 28 ms | 58 + 3 MB | 5.2 ms |
| 2026-11-20 | `1b367c9` | 100,000 | 2.9 ms | 2.6 ms | 2.8 ms | 3.45 ms | 0.03 ms | 1.10 s cold (parse 212 ms, check and build 572, display 314) | 0.49 s | 300 ms | 264 + 32 MB | 3.6 ms |
| 2026-11-20 | `1b367c9` | 500,000 | 3.9 ms | 3.9 ms | 3.8 ms | 3.92 ms | 0.03 ms | 7.8 s (parse 1.31 s, check and build 3.36, display 3.17) | 2.78 s | 2.44 s | 1,106 + 159 MB | 4.2 ms |
| 2026-11-20 | `b483eae` | 10,016 | 3.3 ms | 2.1 ms | 2.3 ms | 1.55 ms | 0.03 ms | 185 ms cold (parse 18 ms, check and build 78, display 88) | 85 ms | 34 ms | 61 + 3 MB | 4.5 ms |
| 2026-11-20 | `b483eae` | 100,000 | 3.5 ms | 4.4 ms | 3.4 ms | 4.60 ms | 0.05 ms | 1.24 s cold (parse 241 ms, check and build 701, display 295) | 0.52 s | 301 ms | 297 + 32 MB | 4.7 ms |
| 2026-11-20 | `b483eae` | 500,000 | 6.0 ms | 3.5 ms | 3.8 ms | 3.34 ms | 0.04 ms | 8.5 s (parse 1.40 s, check and build 4.02, display 3.07) | 2.68 s | 2.44 s | 1,273 + 159 MB | 4.4 ms |
| 2026-11-18 | `2206aa9` | 100,000 | 3.5 ms | 2.1 ms | 2.2 ms | 3.50 ms | 0.04 ms | 1.19 s cold (parse 243 ms, check and build 665, display 280) | 0.54 s | 293 ms | 297 + 32 MB | 3.7 ms |
| 2026-11-18 | `2206aa9` | 500,000 | 5.4 ms | 4.0 ms | 3.7 ms | 2.86 ms | 0.04 ms | 6.8 s (parse 1.20 s, check and build 3.29, display 2.31) | 2.22 s | 1.59 s | 1,272 + 159 MB | 3.4 ms |
| 2026-11-18 | `0a36150` | 100,000 | 2.2 ms | 1.9 ms | 2.2 ms | 3.34 ms | 0.03 ms | 1.22 s cold | 0.46 s | 245 ms | 297 + 32 MB | 3.0 ms |
| 2026-11-18 | `ad45e56` | 100,000 | 2.4 ms | 1.9 ms | 2.1 ms | 2.53 ms | 0.03 ms | 1.12 s cold | 0.42 s | 232 ms | 297 + 32 MB | 3.1 ms |
| 2026-11-18 | `ad45e56` | 500,000 | 4.3 ms | 3.6 ms | 3.4 ms | 2.58 ms | 0.03 ms | 7.3 s | 2.16 s | 1.53 s | 1,272 + 159 MB | 3.1 ms |
| 2026-11-18 | `b006d70` | 100,000 | 2.2 ms | 1.8 ms | 1.9 ms | 2.44 ms | 0.03 ms | 1.20 s cold | 0.57 s | 257 ms | 297 + 42 MB | 2.9 ms |
| 2026-11-18 | `b006d70` | 500,000 | 3.1 ms | 2.9 ms | 3.1 ms | 2.53 ms | 0.03 ms | 7.7 s | 2.29 s | 1.20 s | 1,272 + 211 MB | 3.0 ms |
| 2026-11-18 | `29bfbf7` | 100,000 | 1.5 ms | 1.4 ms | 1.5 ms | 2.7 ms | 0.02 ms | 1.14 s cold | 0.57 s | 243 ms | 297 + 74 MB | 3.5 ms |
| 2026-11-18 | `29bfbf7` | 500,000 | 2.8 ms | 2.4 ms | 2.3 ms | 1.95 ms | 0.03 ms | 8.5 s | 1.95 s | 1.39 s | 1,272 + 369 MB | 3.1 ms |
| 2026-11-18 | `832de36` | 100,000 | 2.7 ms | 2.2 ms | 2.1 ms | 2.8 ms | 0.02 ms | 1.26 s cold, 0.89 s warm | 0.40 s | 208 ms | 297 + 73 MB | 3.3 ms |
| 2026-11-18 | `832de36` | 500,000 | 2.6 ms | 2.5 ms | 2.8 ms | 2.8 ms | 0.03 ms | 8.3 s | 2.0 s | 1.25 s | 1,273 + 364 MB | 3.5 ms |
| 2026-11-18 | `c05f2d5` | 100,000 | 2.3 ms | 2.1 ms | 2.7 ms | 2.2 ms | 0.02 ms | 1.38 s * | | 205 ms | 297 + 74 MB | 2.5 ms |
| 2026-11-18 | `c05f2d5` | 500,000 | 3.5 ms | 3.3 ms | 3.5 ms | 2.85 ms | 0.04 ms | 11.0 s * | | 1.24 s | 1,273 + 371 MB | 3.2 ms |
| 2026-11-17 | `7b24ff6` | 100,000 | 4.9 ms | 3.6 ms | 5.3 ms | 2.95 ms | 45.8 ms | 2.66 s * | | 208 ms | 468 + 79 MB | 4.8 ms |
| 2026-11-17 | `7b24ff6` | 500,000 | 9.6 ms | 10.5 ms | 4.6 ms | 2.95 ms | | 22.7 s * | | | 2,089 MB heap | 6.6 ms |

Notes on comparing rows:
- `1b367c9` (`SmallSet` instead of `Set` for a vertex's edges and an edge's faces) was run back to back with `b483eae`, the commit before it, on the same day: the laptop was slower that day than on 2026-11-18 (Open at 500k 8.5 s for `b483eae` against 6.8 s for `2206aa9`), so the two 2026-11-20 rows compare with each other, not with older rows. The heap falls by 33 MB at 100k and 167 MB at 500k.
- `2206aa9` (opening work, step 1: checking while building) shows Open phase by phase. At 100k, check and build together took 665 ms against 194 + 594 ms as separate phases at `fa2a4fd` (`npm run bench -- --max 100000`, same day).
- `ad45e56` (indexed faces) shrinks the drawn buffers again: 42 to 32 MB at 100k and 211 to 159 MB at 500k. Commit / undo / redo at 500k came out at 4.9 / 4.3 / 4.8 ms in a first run and 4.3 / 3.6 / 3.4 ms in the second, recorded here, against 3.1 / 2.9 / 3.1 ms for `b006d70`. That may be about 1 ms slower (the chunk build now also writes an index) or it may be variation; it is far inside the 150 ms limit.
- `b006d70` (compact vertex format) shrinks the drawn buffers: 74 to 42 MB at 100k and 369 to 211 MB at 500k. A first run of the same commit gave 4.8 / 5.1 ms for commit / undo at 500k; the second run, recorded here, gave 3.1 / 2.9 ms, so that was run-to-run variation.
- `29bfbf7` (single-pass faces) changes only how faces are drawn on the GPU, so Node cannot show its gain; its rows check that nothing else got slower.
- \* Before `d7469a1`, Open measured reading the file into a new model plus building its display. It left out the second build the app did when moving the file into the model in use. From `d7469a1` on, Open goes through the same path as the app. Earlier figures understate what the app did at the time.
- "Cold" is the benchmark's single open in a fresh process. "Warm" is the median of five opens in one process.
- From `832de36` on, the spatial index and picking BVHs are built after opening (Prepare), not as part of Open.
- The `7b24ff6` 100k row was re-run with the later benchmark, which added hover repaint, save and buffers. The 500k row is from the original run (JS heap only).
