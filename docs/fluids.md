# Fluid preview and export

Use `water` and `lava` for natural sources. The compiler also accepts the `minecraft:` prefix and Java levels 0–15. A bare source uses the default level 0. For suspended decorations the generator uses `floating_water` and `floating_lava` as **plan instructions only**. Leave one block of room below and around these shapes. After overlays, exposed sides and bottoms get real invisible, collidable barriers; existing terrain, explicit air cuts and the open top are left alone. This is per operation, not a guess from the whole prompt. An untagged source is always free to flow. Carved openings, adjacent opposite fluids or permeable terrain may defeat containment in game. Imported files never receive automatic barriers.

The viewer starts with the schematic and advances a separate collision and rendering grid. Reload to replay. A PNG shows the current view; the schematic retains only authored states and generated containment. The preview assumes a closed selection boundary, including support at the bottom. It cannot know the terrain outside the paste, dimension, server game rules, or whether the paste tool triggers neighbor updates. Java may not start flowing until a block update.

Water advances at most every 250 ms and lava every sixth step; lateral reach on flat ground is seven and three cells respectively. Falling resets reach. Water touching a lava source from above or the side produces obsidian, flowing lava produces cobblestone, and lava falling onto water produces stone. This is a bounded approximation, not the Java tick scheduler: it does not drain disconnected flows, route to the nearest drop, create infinite sources, waterlog partial blocks or model fire, evaporation or special reactions. Occupied non-fluid cells are obstacles. Frame rate can slow playback.

The preview stops after six quiet steps or 1,200 steps and limits active fluid to 8,192 cells. Models over 262,144 cells, 16,000 visible blocks, 4,096 palette entries or the initial active limit use static rendering instead. These caps do not alter the export.

## Reproduce

Run `npm test`, `npm run build`, `node scripts/fluid-sample.mjs`, then `node tests/fluid-browser.mjs`. The sample script reads back the compressed Sponge v3 file, lists the native palette and XYZ placements, and checks the outlets. The Chrome test uses the built application and its file picker. The browser recording is in `dist/fluid.webm`. Direct Java Edition/WorldEdit paste behavior has not been tested.
