# Interactive redstone in Voxelume

## Try Switchback

In AI Generate, type **Build a furnished cottage with a retractable floor and basement**. Choose the upstairs and basement buttons, an entire 2×6 floor, and toggle until pressed again. Press Generate after each set of choices. Or import [the example](../outputs/redstone/Switchback.schem) directly.

The interview uses English text cues, not a separate model call. It asks about missing choices such as activation, extent, concealment and whether a button should latch. Type a custom answer instead of clicking an option, or select **Let AI decide** to use the recommendation. Editing the draft prompt clears pending answers. Resolved instructions are included in the chat and saved plan for refinements (last 4,000 characters of requirements). A fully specified request can go straight to generation.

Recognized compact requests use local designs. Examples: **Piston door with a lever**, **Secret entrance with a lever**, **Redstone lamp with a lever**. The open demonstration door closes when powered; the stone passage starts closed. The cottage supports 2×4, 2×5 and 2×6 moving decks. References, refinements and custom requests use the existing provider pipeline with Java block-state instructions. For AI-generated circuit validation failures, the panel automatically requests up to two repairs, including for refinements. Each sends the rejected operations and diagnostic along with the original request and references. These extra provider calls can add time and cost. Cancel to stop. Local presets and provider errors do not trigger repair requests. A failed build is not a new saved revision. The interview and preset matching are heuristics, not a general parser: check custom constraints against the preview.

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

The simulator reads palette states and cell positions, not a mechanism identifier. It covers horizontal dust with attenuation, redstone blocks, standing torches, stone buttons and plates, levers, unlocked repeaters (1–4 ticks), bulb readout via comparators, lamps, and straight piston pushes (up to 12 blocks) with single-block sticky pulls. It uses discrete 100 ms steps, not interpolated motion. Static palettes do not start a circuit timer. Generation validates up to 512 circuit components and 16 controls. It exercises controls separately, checks supports, signal response, movement and return, and checks opposed deck timing and clearance. Local clearance checks are not whole-building pathfinding.

Not a full Java emulator: no general analog comparators, vertical dust, locking, quasi-connectivity, observer clocks, slime/honey assemblies, entity pushing, torch burnout or exact update ordering. Simultaneous controls, mixed fluid circuits and arbitrary imported contraptions can behave differently. Validation is not proof that a custom plan matches every natural-language requirement. Live AI behavior was not tested; browser regressions use a mock provider and the cottage uses a local design.

Run `npm test`, `node_modules/.bin/tsc --noEmit`, `npm run build`, `npm run test:browser`, `node tests/redstone-browser.mjs`, then `node scripts/audit-switchback.mjs`. The last script reads the browser download via gzip and NBT without importing any Voxelume code. Browser tests require Chrome and Playwright video support. The standard build and legacy browser tests rewrite example artifacts, so use a scratch checkout when preserving them.
