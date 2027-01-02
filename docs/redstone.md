# Interactive redstone in Voxelume

## Try Switchback

In AI Generate, type **Build a furnished cottage with a retractable floor and basement**. Choose the upstairs and basement buttons, an entire 2×6 floor, and toggle until pressed again. Press Generate after each set of choices. Or import [the example](../outputs/redstone/Switchback.schem) directly.

The interview uses English text cues, not a separate model call. It asks about missing choices such as activation, extent, concealment and whether a button should latch. Type a custom answer instead of clicking an option, or select **Let AI decide** to use the recommendation. Editing the draft prompt clears pending answers. Resolved instructions are included in the chat and saved plan for refinements (last 4,000 characters of requirements). A fully specified request can go straight to generation.

Recognized compact requests use local designs. Examples: **Piston door with a lever**, **Secret entrance with a lever**, **Redstone lamp with a lever**. The open demonstration door closes when powered; the stone passage starts closed. The cottage supports 2×4, 2×5 and 2×6 moving decks. References, refinements and custom requests use the existing provider pipeline with Java block-state instructions. Background jobs can request up to eight automatic repairs after the first draft, stopping early for repeated faults. Corrections include the rejected operations, original intent and diagnostics and may add time and API cost. Cancel to stop. A failed build is not a new saved revision. The interview and preset matching are heuristics, not a general parser: check custom constraints against the preview.

## 3×3 vault and item sorter

Use the exact prompts below in AI Generate, or open the [offline viewer](../outputs/Voxelume.html) and import one of these Sponge schematics. In Orbit, **Front** faces the external wall. Click or tap a lever without dragging, or use the circuit controls.

| Prompt | Operation |
| --- | --- |
| [3×3 無痕活塞門](../outputs/automation/Vault.schem) | **Open door** retracts the threshold and two adhesive carriages. Wait for **9/9 clear**. Walk through any of the three lanes. Move clear before closing or resetting. **Cutaway** exposes the double extender. |
| [自動物品分類倉庫](../outputs/automation/Warehouse.schem) | **Start sorting** unlocks the intake. Five items yield 1 iron ingot, 2 gold ingots, 1 diamond and 1 cobblestone in Overflow. **Lock intake** stops new pulls, not items in flight. **Add batch** repeats the sample after draining. |
| [3×3 無痕活塞門同自動物品分類倉庫](../outputs/automation/VaultWarehouse.schem) | Open the vault, use **Walk** and **R** to start in front, then **W** to enter the warehouse. The intake and door are independent. **Reset circuit** restores both the door and original stock. |

For custom plans, use `vaultOrigin` (14×8×15) and/or `sorterOrigin` (14×8×11), with non-overlapping bays. Both face +Z. The combined sample puts the vault at `[0,0,11]` and the sorter at `[0,0,0]`. The origins expand once into editable block operations and inventories, not preview triggers. Combined validation requires two levers with a direct intake lock. It tests nine matching face blocks, three walkable lanes in both directions, two resets, filter strengths 2 → 3 → 2, two mixed batches, bin contents and retained filter stock. The movement safety interlock and refill button are viewer controls, not extra blocks exported to Java.

The sorter models one-item hopper transfers with a four-step cooldown and a bounded 160-step run. It uses stocked containers, not dropped item entities or minecarts. The sample uses four renamed filler sticks in each filter. Keep those names intact. Verify paste updates, movable assemblies, filters and timing in a disposable Java world before relying on them; the offline simulator cannot reproduce every Java update. The separate server checks below replay AI builds before saving. Run `node tests/automation-browser.mjs` with the scoped browser launcher after building the offline viewer.

## Logic lab

Enter one of these exact prompts in AI Generate, or import the linked schematic into the offline viewer. The local examples are editable blocks. Custom requests use the provider; acceptance runs on the resolved blocks, not on an example identifier.

| Prompt | What to try |
| --- | --- |
| [XOR staircase lamp](../outputs/logic-lab/Staircase.schem) · 雙控樓梯燈 | Flip either lever. The light is on only when their positions differ. |
| [T flip-flop lamp](../outputs/logic-lab/Toggle.schem) · 單掣記憶燈 | Press once, wait for release, then press again. A copper bulb stores the bit. |
| [Repeater D latch](../outputs/logic-lab/Latch.schem) · 中繼器鎖存器 | First lever: data. Second: lock. Change data while locked, then unlock to update the lamp. Test both dark and lit. |
| [3-bit binary counter](../outputs/logic-lab/Counter.schem) · 三位元二進制計數器 | Wait for each button release. The lamps show 000 through 111 then wrap. The bulb nearest the button is the low bit. Also available in 2 and 4 bits. |
| [Observer pulse extender](../outputs/logic-lab/Pulse.schem) · 偵測器脈衝延長器 | Each lever edge causes a one-tick observer pulse. After five ticks the piston pushes the gold block out for four ticks and pulls it back. |

The sequential checks cover standalone lamp memory, a one-button 2–4 bit counter and lever-edge pulse extension. They do not certify arbitrary combinations with passage tests. The lamp strip lists outputs in descending grid index order, not an inferred numerical value for arbitrary imports. Hover for coordinates. Run `node tests/logic-lab-browser.mjs` with the scoped browser launcher after building the offline viewer.

## Minecraft acceptance for AI builds

Walk, circuit controls, collision previews, imports and the standalone HTML run locally. Ordinary non-circuit builds do not launch Java. For a new circuit or refinement, the job derives checks from the user request and saved circuit intent, not the proposed plan or a model-authored script.

1. **Local circuit test** checks the compiled layout, inputs, outputs, timing and relevant movement or inventories. The backend decodes the exported `.schem` again in strict mode and records the accepted actions and expected states.
2. **Minecraft circuit test** pastes the decoded blocks, states and supported inventory data into a fresh official Java 26.1 GameTestServer world. It operates the controls and samples the world each game tick. A successful process exit alone is not a pass: all steps must finish with the expected tick total and no fault. One redstone tick is two game ticks. A requested delay applies to the first requested output; lamp/piston order is checked separately. A lamp can take four game ticks to turn off.
3. **Repairing circuit** gives the provider the failing step, tick, coordinates, observed state and nearby signals. Each correction must pass both stages again. There are at most eight extra AI calls for circuit correction per run, with extra time and possible API charges. The third occurrence of the same normalized fault stops automatic repair. Missing dependencies, an invalid server result or a timeout stop the run without requesting a circuit correction.
4. **Saving to shared library** checks job ownership, revision and parent version. A failure, cancellation or stale edit does not replace the last successful version. Use **Continue repair** when a candidate is available. Fix server configuration first if the test was unavailable.

### Deploy the server check

Use a long-lived Node worker with child processes, a writable system temp directory and a full **JDK 25** (the runner uses Java source-file mode). Obtain the official **Minecraft Java Edition 26.1** server JAR from Mojang under the [Minecraft EULA](https://www.minecraft.net/eula). It is not bundled or downloaded by the app. From the [official version manifest](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json), use the entry with `id` **26.1**, then its metadata's `downloads.server.url`, not the latest release or a client JAR.

```sh
# Set these in the backend worker environment, not the browser.
export VOXELUME_JAVA=/absolute/path/to/jdk-25/bin/java
export VOXELUME_MINECRAFT_JAR=/absolute/path/to/server-26.1.jar
"$VOXELUME_JAVA" -version
shasum -a 256 "$VOXELUME_MINECRAFT_JAR"
# Expected: 98ab064389a8b34d48ac3d4c5ed858dd9433d0dfd1a12e1cbbda916448d92994
```

The default JAR is `.voxelume/gametest-26.1/server.jar` relative to the working directory. Java defaults to `/opt/homebrew/opt/openjdk@25/bin/java` if present, otherwise `java` on `PATH`. Start the worker from the project root with `scripts/CircuitServer.java` present. The `/api/models/job` Next.js trace includes this source; deploy the JDK and JAR separately. Each attempt copies and verifies the JAR before unpacking in a private temporary directory, then cleans up. No shared Minecraft world or running multiplayer server is needed.

- Each worker runs one JVM at a time (`-Xmx960m`, three active processors). Budget additional memory for native allocations and Node. Limit worker count separately; the queue is not global. Each server attempt has a 90-second deadline including queue time. The overall generation job has a 90-minute deadline.
- Replay bounds: 96 blocks per axis, 262,144 cells, 65,536 non-air blocks and 8,000 game ticks. Steps use 84 ticks for ordinary circuits, 210 for lifts and 340 for vaults or sorters. Unsafe blocks and written books are refused. The runner does not execute imported entities or demonstrate WorldEdit paste behavior.
- The registry/export remains Java 1.21.1 (Sponge v3, `DataVersion=3955`); the test server is 26.1. A pass applies to the replayed behaviors on that server, not all versions, plugins or surrounding terrain.

### Coverage and limits

The sorter checks each batch independently. Only filters matching that batch should reach strength 3 or higher, then all must return to 2. The first batch can contain just one item type. The refill exercises every filter, duplicates and overflow. Each hopper slot must return to its original item, components and count; output chests are checked by item totals. The combined vault also tests that moving its door does not unlock intake.

The **two- and three-floor** passenger lift designs passed empty recall, boarding, riding, exiting, door interlocks and return to the initial component states. The three-floor replay covers F1 → F3 → F1 empty, then F1 → F3 → F2 → F1 → F2 → F3 → F1 with a passenger. The local preview accepts 2–6 floors, but the **four-, five- and six-floor** designs opened F2 in transit in Java and were rejected. Do not use these taller presets as working lifts.

Run these separately from the project root after configuring Java. The flag enables live **tests** only; production circuit jobs always require the server check. The background test uses a fixture AI provider and temporary SQLite storage, not a paid API.

```sh
env -u NODE_TEST_CONTEXT VOXELUME_LIVE_MINECRAFT=1 node --test tests/minecraft.test.mjs
env -u NODE_TEST_CONTEXT VOXELUME_LIVE_MINECRAFT=1 node --test tests/background-generation.test.mjs
```

## Recover unfinished work

If generation stops after returning usable block operations, Voxelume keeps an **unfinished draft** in this tab. New builds preview automatically; use **Preview draft** on a failed refinement to compare it with the last working build. **Continue from draft** sends the retained layout and error back for corrections. **Retry** instead starts from the last accepted version. Only validated results enter history and the shared library.

Use **Download draft .schem** before refreshing, restarting or switching builds. This file preserves geometry, not the conversation. Malformed or unsupported operations may be skipped and circuits may not work. There is no new draft if the provider returned no usable operations. Cancelling still rolls back the current attempt.

## Operate the viewer

- The circuit strip identifies controls by type and local Y coordinate. Hover for coordinates. Use **Cutaway**, then **Show below** and **Show all** to inspect the wiring and cellar. Slicing only changes rendering, not collisions.
- Start with the deck closed. The upstairs button is Y5 and the underside button is Y3. Allow the stone button to release before pressing again. **12/12 active** means both banks are extended; **0/12** means the opening is clear. A copper bulb remembers the state after the pulse ends.
- In Walk mode move with WASD. Press **E** near a button or lever; the nearest one within 4.5 blocks is selected by distance, not line of sight. Walk onto a pressure plate to energize it. The strip also allows remote operation. Stay out of the piston path when closing.
- Enter the cottage from the front. With the floor open, use the stairs on the right or descend through the left lane. The cellar button is on the ceiling at the rear. To leave, reopen the floor and climb the stairs toward the rear landing. **Reset circuit** restores the initial grid, not your camera. Preview changes do not alter the downloaded bytes or saved plan.

## Java Edition 1.21 import checklist

Use a disposable world and a compatible WorldEdit release. Put `Switchback.schem` in its schematics folder. Use `//schem load Switchback`, then `//paste` in a clear area, including air. The 14×12×14 selection contains the foundation and cellar; local ground is at Y5. Do not paste over other redstone. WorldEdit is only for import. No command blocks or custom runtime plugin are used.

Check that the 12 planks at local X6–7, Y4, Z6–11 are present. Press the button at (6,5,4), wait several seconds, verify the entire deck remains open and walk below. Press the button at (6,3,4), verify restoration, reopen it and ascend. Repeat after a save/reload. Check for missing heads, dropped dust or changed block states after paste. **This in-game checklist has not been executed.** The [raw NBT audit](../outputs/redstone/audit.txt) checks topology, not Minecraft scheduling or paste updates.

## Supported subset and checks

The simulator reads palette states and cell positions, not a mechanism identifier. It covers horizontal and stepped dust with attenuation, redstone blocks, standing and wall torches, stone buttons and plates, levers, side-locking repeaters (1–4 ticks), observer pulses, compare/subtract comparators and all eight copper bulb variants, lamps, and piston pushes and sticky pulls including bounded slime/honey loads and retracted pistons (up to 12 blocks). It uses discrete 100 ms steps, not interpolated motion. Static palettes do not start a circuit timer. Generation validates up to 512 circuit components and 16 controls. It checks individual inputs, truth tables or sequential scenarios, checks supports, signal response, movement and return, and checks opposed deck timing and clearance. Local clearance checks are not whole-building pathfinding.

Not a full Java emulator: no general container automation beyond supported hopper paths and comparator fullness, quasi-connectivity, continuous observer clocks, arbitrary flying machines, entity pushing, torch burnout or exact update ordering. Simultaneous controls, mixed fluid circuits and arbitrary imported contraptions can behave differently. Validation is not proof that a custom plan matches every natural-language requirement. Live AI behavior was not tested; browser regressions use a mock provider and the cottage uses a local design.

Run `npm test`, `node_modules/.bin/tsc --noEmit`, `npm run build`, `npm run test:browser`, `node tests/redstone-browser.mjs`, then `node scripts/audit-switchback.mjs`. The last script reads the browser download via gzip and NBT without importing any Voxelume code. Browser tests require Chrome and Playwright video support. The standard build and legacy browser tests rewrite example artifacts, so use a scratch checkout when preserving them.
