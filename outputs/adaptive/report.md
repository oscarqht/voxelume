# Adaptive generation verification

Baseline: c504961. Local Apple Silicon (arm64), Node 26.15.1. Provider output is deterministic, not a paid or live request. No deployment.

## Reproduction

`node scripts/capacity.mjs` produced the same “Plan too large” failure for four independent inputs on the unchanged compiler. See [before](before.txt) and [after](after.txt). All four now export and decode: a 193-block row, 129×128×128 solid (2,113,536 blocks), 1,201 overlays on one cell, and nine 125³ fills (17,578,125 writes). The low-level parser still signals a provider length cutoff rather than accepting truncated data. [Recovery tests](recovery-tests.txt) exercise automatic replanning, paging, retry, abort/resume, malformed and duplicate responses, resource rejection, cumulative edits, and multibyte palette encoding.

## Fresh-process benchmarks

Run `node scripts/large-benchmark.mjs small`, then repeat with `sparse` and `dense`. One run per process; elapsed wall time includes simulated planning, verification of all input operations, compilation and gzip export, two refinements, final decode and CPU preview meshing. It excludes network, GPU, browser, disk write and service overhead. Peak resident size is process.resourceUsage().maxRSS / 1024 MiB, including Node and loaded modules; not heap alone or a device guarantee. [Measurements](measurements.txt).

| Build | Sections | Initial → final ops | Occupied | Faces | Total | Starting → peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [16×12×16](small.schem) | Single request | 1 → 3 | 3,072 | 1,280 | 22 ms | 86 → 96 MiB |
| [2048×64×64](sparse.schem) | 16/16 | 2,048 → 2,050 | 12,288 | 20,492 | 537 ms | 86 → 236 MiB |
| [1024×64×64](dense.schem) | 16/16 | 16 → 18 | 4,194,304 | 270,336 | 1,509 ms | 87 → 203 MiB |

The sparse example uses a 2×3 road along the full width, with alternating materials. The dense case is solid stone. Both check the decoded dimensions, count, all sections in order, one complete row and gold edits at both endpoints. Sparse occupancy does not eliminate the dense preview grid: the wider example has twice the volume. At a simulated 1 GiB device hint the estimator reduced batches from 262,144 to 65,536 cells for four million positions, and rejected 8,388,608 positions before allocation. This is a policy test, not a run on physical low-memory hardware.

## Browser and regression checks

[Chrome recording](recovery.mp4) · [Planning](planning.png) · [Progress](progress.png) · [Cancellation](recovery.png) · [Automatic retry](retry.png) · [Resumed](resumed.png) · [Complete](complete.png)

`node tests/adaptive-browser.mjs` used an isolated production test server and real model storage with a simulated generation endpoint. Cancelled during section 2, confirmed no partial save, retried the same request, injected an output-limit failure, then completed sections 2 and 3 without replaying section 1. Verified all 83 persisted operations, reopened and decoded the [viaduct](viaduct.schem) at 1024×96×32 with 421,376 blocks and checked material locations. A subsequent refinement saved operation 84; the decoded file contained the new diamond marker and 421,377 blocks. [Browser log](browser.txt).

[112 unit tests](tests.txt) · [Existing generator Chrome suite](generator.txt) · [Type and build checks](checks.txt) · [Production and offline output](build.txt). The generator suite injects expected failures. Vite warns about large minified chunks. The full unrelated browser matrix was not run.

Recovery checkpoints are in memory in the current editor, not persistent across reloads. A valid manifest and complete ordered pages do not prove semantic faithfulness; inspect the preview. Dense grids, 16,777,216 viewer positions, 750,000 visible faces, entity, file, provider, and memory safeguards still apply.
