# Voxelume

![Sakura Cottage at sunset, rendered in Voxelume](docs/sunset.png)

Open **[Voxelume.html](outputs/Voxelume.html)** directly in a modern WebGL 2 browser, or use the development setup below. No account, upload service or resource pack required. An original [Sakura Cottage](public/Sakura%20Cottage.schem) is loaded through the same parser used for imports.

## AI Generate

Open **AI Generate → Provider settings** (sparkles on mobile) to save a masked API key and an optional OpenAI-compatible base URL or full Chat Completions URL. Use **Clear key** or **Clear endpoint** to remove either saved value. Both values are stored in this browser’s local storage for this site and survive reloads. Scripts on this site can read the key, so don’t save it on a shared device.

Browser settings take precedence over `VOXELUME_API_KEY` and `VOXELUME_API_ENDPOINT` independently. If no endpoint is set, Voxelume uses `https://api.openai.com/v1`. The server key is only used for the server’s effective endpoint (after normalizing the URL). Selecting a different endpoint requires a browser key, even if the server has a key. Without usable settings, you can still view or cancel existing jobs, but cannot start, refine or retry a build. Readiness checks configuration and endpoint policy, not whether the provider will accept a key.

Optional server defaults can be set in `.env.local` or the deployment environment; restart Next.js after changing them:

```dotenv
VOXELUME_API_ENDPOINT=https://ai.alpha.insea.io/openai/v1
VOXELUME_API_KEY=replace-with-your-key
```

Never prefix these variables with `NEXT_PUBLIC_`. The browser sends provider overrides, prompts, reference media and generation actions to Voxelume’s same-origin backend. Only the backend contacts the provider. It holds the resolved settings in memory for the run, does not store keys in job records, and never returns the server key. An explicit retry uses current settings. The offline HTML is for viewing only.

Generation and refinement use GPT-6.3 Astra with high reasoning. The server sends `gpt-6.3-astra`. For Alpha and custom providers, a model or ambiguous 404 triggers one retry with `openai::gpt-6.3-astra`. Model overrides are not supported. No model list is fetched.

The activity card shows elapsed time and the latest server progress. With streaming Chat Completions, draft dimensions, completed build instructions and the latest material come from the plan as it arrives. These are not a percentage or an ETA. Providers that return a single JSON response still work. Only a validated schematic replaces the previous preview.

The server must have network access to the provider. Private addresses are blocked except for the exact Alpha URL and one explicitly trusted `VOXELUME_PRIVATE_ENDPOINT` (e.g. `http://127.0.0.1:8080/v1` matching `VOXELUME_API_ENDPOINT` on the **server**). Set environment variables in `.env.local` and restart Next.js. Redirects are rejected. Limits: 24 MiB request, 4 MiB plan or JSON response, 32 MiB streaming transport. Each provider call has a 30-minute deadline and a 10-minute socket inactivity limit. The overall job is limited to 90 minutes, including time waiting for a replacement block. Configure reverse proxies to allow long requests and disable response buffering. For shared deployments use HTTPS, preserve the Host header, and put authentication, rate limits and outbound network controls in front of the service. There is no built-in account system.

Generate or refine from text, images (PNG, JPEG, WebP up to 8 MiB each), browser-playable videos (MP4, WebM up to 16 MiB each), or a combination. A request allows 10 references and 22 MiB of encoded media within a 24 MiB request. Videos are sent intact as base64 data URLs in Chat Completions `video_url` parts. The provider must support this format for Astra. There is no frame extraction or image fallback. Generation uses a limited Java 1.21 block palette and adaptive capacity. Results depend on the model; check the preview before pasting. The paste point is centered just outside the +Z face at ground level.

**Large builds.** Small requests normally use one response. Complex requests or truncated plans can switch to a shared design and 2–32 ordered sections. The progress card shows the section and page. More pages cost additional provider quota and time, including resending references. After one automatic page retry or a pause at 80 page requests, use **Retry build** to resume from the latest retained server checkpoint. Changing the request starts fresh. Only a fully assembled, validated result enters history, even when no browser is open. Check the design visually: structural checks cannot guarantee that the model understood every feature. Long refinements send a sample of operations and design context, not the entire grid; the full saved plan is still applied.

A 1,024-block span can fit, but density, surface complexity, and empty space matter. The editor estimates memory from device hints, packed grids and operation storage, reduces gzip batch size under pressure and can defer live preview. Sponge dimensions use 16-bit fields. The dense viewer still accepts at most 16,777,216 positions including air and 750,000 visible faces. Repeated overlays, block entities, decompression, storage and device memory have separate safeguards.

**Privacy:** Anyone with access to the generation route can use the server’s quota. The endpoint and key are server-only. The app removes the old `voxelume.provider` entry when browser storage is accessible. Each submission sends resized images, original videos (including audio and metadata), conversation and current plan through Next.js to the configured provider, which may retain them or charge for use. Importing, opening or previewing a Model does not contact the AI provider. Submitting or retrying a generation or refinement request for an imported Model shares the derived plan context (dimensions, positions, block states), recent conversation, references and request with the configured provider. The original .schem stays on the server. Generated versions use new metadata and the standard paste point. Unsupported entities, block data, offsets or size limits can make imports view-only. Check the preview before using a generated version.

### Models and Projects

Start on the shared library home. Choose **New Model** for AI or **Import .schem** for a file. Search by name, open a Project, or use the ••• menus to rename, move, duplicate, download or delete. Projects have no subfolders. Removing one returns its Models to Unorganized. `/?viewer` is for local viewing without adding a Model.

Generation runs in the long-lived Node server. Closing or switching tabs disconnects only the viewer. Reopen the Model to catch up on progress or see its completed version, or use **Cancel** to stop the job explicitly. A restarted server marks lost jobs interrupted after the worker lease expires (up to about 15 seconds); it never reruns them automatically. There is one active job per Model and at most two at a time per SQLite library. Keep using a persistent writable `VOXELUME_BUILD_DIR`.

The Model name in the AI panel switches builds. Bookmark the Model URL to reopen the active version across devices. Each completed generation saves a version and its conversation turn together. **Versions** previews older work, restores it without losing newer snapshots or messages, or duplicates a snapshot with an independent empty conversation. **Clear conversation** permanently removes that Model’s messages and references after confirmation, not its versions or Project. If a concurrent change prevents saving, reopen the latest Model and retry; the earlier saved version is not overwritten.

**No accounts or private content:** everyone with server access can manage all builds, messages and reference media. Successful turns (including prepared images and original videos) have no automatic expiry or truncation. Provider requests use the current plan and up to ten recent turns with references that fit. Older messages remain saved. Keep the server on a trusted network; monitor disk and memory as conversations and base64 media grow.

Use Node 22.13+ with built-in SQLite. `models.sqlite` in the build directory stores the shared workspace. First access copies legacy completed snapshots by group, preserving files, thumbnails, plans and metadata without inventing conversations. Original UUID directories remain independent archives accessible via `/api/builds`; deleting a migrated Model does not remove those archives. Allow space for both. Back up the whole directory with writes stopped; use a local disk supporting SQLite locking.

For production, provision a private persistent directory outside all release checkouts and export `VOXELUME_BUILD_DIR` in the service environment before running `npm start` (for example, `/srv/voxelume/builds`). The startup check requires an existing, writable absolute directory outside the checkout. Do not use `next start` directly or `npm run preview` in production: these bypass the check. Development and local previews default to `.voxelume/builds`.

Before switching paths, pause saves, back up every release’s `.voxelume/builds` independently and verify checksums. Copy complete UUID directories only if absent; compare existing versions and keep conflicts separate. Recheck for late saves, then restart with the same external path on every release. Check `/api/models`, open a version and compare its download to the backup.

Each version stores a Sponge `.schem`, JPEG, normalized plan and metadata together. Back up the entire directory and monitor disk usage; there is no expiry. If saving fails, download the local result before leaving the page. The standalone viewer does not use this library.

## Using the viewer

- Drag in a `.schem` or click **Import**. The filename menu can reload or download the sample.
- In **Orbit**, drag to orbit, right-drag to pan, and scroll to zoom. Touch: drag, two-finger pan, pinch. Double-click or double-tap a model surface to set the rotation pivot and bring it to the center of the viewer. Double-click or double-tap another surface to change it; empty space leaves it in place. Fitting the view, choosing a preset, or loading a different model resets the pivot. Use **F** to refit, **+** or **−** to zoom, or click a colored axis for a straight-on view.
- Lighting sets the background and floor together: **Daylight** uses off-white, **Sunset** warm gray, and **Night** blue-charcoal. Choose a **Background** swatch to override the color until you select a lighting preset again. **Reset settings** restores Daylight and off-white. **Soft shadows** adds a seamless shadow beneath the lowest visible blocks. The shadow follows the sun. The floor stays walkable even with shadows off. Reset settings restores off-white.
- Change time of day, sun angle and exposure. Turning off bloom and shadows can help on slower devices. On small screens, open settings with the sliders icon.
- **Export PNG** saves the view without the UI, centered in the full canvas. Its resolution follows the viewport and device pixel ratio, capped at about 3.2 megapixels.
- **Export → Looping rotation** downloads a loop from your current Orbit view in the web and offline viewers. Choose Circle, Sway, or Figure eight, then pick the duration, size, and smoothness. Frames stay on your device. GIF repeats automatically and keeps your viewport shape. Video exports in widescreen at 720p, 1080p, or 4K where supported; turn on repeat in your player. Video requires a supported browser encoder and uses MP4 when available or WebM as a fallback.

## Placing a schematic with WorldEdit

In Orbit, turn on **Placement** to see the standing player, facing arrow and X/Y/Z rulers. Use **Top** to compare the footprint with your Minecraft map (north is up), or **F** to fit the player and selection. The player stays visible through blocks; it is not the Walk spawn point. Guides are excluded from PNGs.

- This previews **default WorldEdit `//paste`**, using the block containing your feet. Facing is a reference you choose, not a saved player direction. Turning changes the ahead/behind and left/right readout, **not** the paste. Rotations, flips, `//paste -o`, custom placement positions and other loaders can give different results.
- Rulers measure the whole selection including air. The panel shows inclusive offsets from your feet: +X east, +Y up, +Z south. For example, X `+3 … +7` means five blocks, starting three blocks east. To put the minimum corner at a particular world block, subtract the three starting offsets from that block to find where to stand.
- For Sponge v3, the starting offsets come from `Offset`. For v1/v2 they come from `Metadata.WEOffsetX/Y/Z`, not the old world's `Offset`. Missing offsets use WorldEdit's zero default with a notice. Invalid paste offsets hide the player rather than guessing. An overlap warning checks for rendered blocks at feet or head level, not whether the location is safe in your world.

## First-person navigation

Select **Walk** to enter the build at eye level, or **Fly** to pass through walls and floors. Movement uses one block per metre. Walk supports gravity, jumping, sliding against walls, and stepping up stairs and slabs. Step off the build to walk and jump on the surrounding floor at the base of the lowest visible blocks. Switching from Fly to Walk lands on the nearest surface below, including the floor, or returns to the start if obstructed. **Orbit** returns to your previous overview. A successful import resets the camera to Orbit.

On desktop, selecting **Walk** or **Fly** in the toolbar locks the mouse so moving it turns the camera. Press **Esc** to release the cursor and stay in the current mode. **F** and double-tapping **Space** switch modes and preserve the current mouse-lock state. With the cursor free, drag the scene to look around or choose **Lock mouse** to capture it again. If the browser blocks mouse lock, the viewer shows the drag-to-look hint. Returning to **Orbit** or entering **VR** releases mouse lock.

In **Walk**, move toward a one-block ledge to jump up automatically when there is headroom. This works with keyboard movement and the touch joystick. You can still jump manually, including with the left trigger in VR.

| Action | Laptop | Touch | WebXR controllers |
| --- | --- | --- | --- |
| Move | WASD; Shift to sprint in Walk | Left joystick | Left stick, relative to headset direction |
| Look | Move the locked mouse, or drag with the cursor free | Drag the scene | Turn your head; right stick left/right turns 30° |
| Switch Walk / Fly | Double-tap Space, F or toolbar | Toolbar | Right trigger |
| Jump in Walk | Space | Jump | Left trigger |
| Rise / descend in Fly | Space or E / Shift or Q | Hold Up / Down | Right stick up / down |
| Reset position | R or circular arrow | Circular arrow | Left grip |

The on-screen coordinates are X / Y / Z in the schematic, not the original world's coordinates. The first-person camera uses a wider field of view. On touch devices first-person render resolution is capped at about 1.4 megapixels.

### Using a headset

1. Serve the Next.js app over trusted HTTPS (or serve just `outputs/Voxelume.html` over HTTPS). A LAN address over plain HTTP is not a secure context. For a tethered headset, a browser on the same computer can use a loopback development server.
2. Open the site in a WebXR browser that supports immersive VR and floor tracking. Load a `.schem` on that device before entering VR. Imported files stay local to that browser; they are not synced between devices.
3. Choose **VR → Enter VR** and allow the headset prompt. Starting in Orbit defaults to Walk; otherwise the current first-person mode and position carry over. Use two tracked controllers with thumbsticks. Stay within the headset's physical boundary; virtual collisions do not protect against real obstacles.
4. End the session from the headset system menu or **Exit VR** on the desktop. The viewer returns to first person. Choose **Orbit** to inspect the whole build again.

VR uses direct stereo rendering and skips screen-space bloom and PNG export. Hand-only locomotion and phone cardboard viewers are not supported. If the browser reports no immersive headset, the VR dialog shows setup guidance instead. Controller layout and graphics performance can vary with headset and scene complexity.

## Development

Use a current Node release with native TypeScript stripping (Node 24+ recommended) and npm. Tested with Node 26.15.0. From this directory:

```sh
npm ci --include=dev
npm run dev
```

`npm run sample` regenerates the demo. `npm test` runs parser, mesh, movement and input tests. `npm run build` checks TypeScript, builds Next.js and uses Vite only to package `outputs/Voxelume.html`. Run `npm start` or `npm run preview` for the production server. Do not serve `dist/` as the app. After building, `npm run test:browser` uses Playwright and a locally installed Google Chrome to check the site and offline artifact and write screenshots to `outputs/`. It exercises desktop input, emulated multitouch and a stereo Quest 3 profile via IWER. Emulation is test-only and does not replace physical headset testing.

## How it renders

A browser worker decompresses gzip, zlib or raw big-endian NBT, decodes Sponge v1–3 palettes and VarInts, removes hidden faces and bakes corner occlusion and approximate light spill. Three.js renders grouped meshes with original 16×16 pixel art, transparent water and glass, directional shadows, emissive highlights, HDR bloom and tone mapping. Rendering pauses when the camera and settings are idle.

This is a stylized real-time renderer, not a path tracer or an exact Minecraft client. It approximates materials and partial-block shapes; unmapped types may appear as generic cubes. It does not import entities, custom models, `.schematic` or `.litematic` files. Limits: 32 MiB input, 96 MiB after decompression, 16,777,216 positions and 750,000 visible quads. Large models depend on available memory. Files are processed locally and not retained after reload.

Third-party runtime notices are included in the offline HTML and `dist/THIRD-PARTY.txt`.


## Block textures

Use **Render settings → Block textures → Import Java ZIP** in the web or offline viewer. **Use built-in** restores the original art without resetting the camera, lighting or schematic. No Minecraft textures are included. Use only packs you have permission to share.

In the shared library, Render settings and the entire imported ZIP save automatically to the server for the Model, across all versions. Everyone with library access can read and change them. Reopen a Model to see the last successful save. **Use built-in** removes the stored ZIP; **Reset settings** also resets lighting, effects, background and base height. Replacing a pack or deleting a Model releases its old pack storage for reuse. Standalone and offline viewers keep changes local to the session.

- Standard stored or deflated ZIP, up to 64 MiB and 20,000 entries. Place PNGs under `assets/minecraft/textures/block/` (`blocks/` also works), optionally inside one enclosing folder. No metadata required. The viewer reads matching names only, up to 1,024 candidates, 512 KiB per PNG and 16 MiB combined compressed + expanded data.
- Names include `oak_planks`, `oak_log`, `oak_log_top`, `grass_block_top`, `grass_block_side`, `grass_block_side_overlay`, `dirt`, and `furnace_front`. Stairs and slabs borrow their base material. Grayscale foliage, grass and water use fixed tints, not biome maps. Missing or unreadable tiles keep built-in art. A failed import leaves the previous selection intact.
- Power-of-two widths 8–256 px, square or vertical frame strips up to 2,048 px high (first frame only). The atlas uses up to 64 px per tile, less for large palettes. No ZIP64, encrypted packs, model or blockstate JSON, connected textures, animation, custom shaders or other namespaces.

After building, `node tests/texture-browser.mjs` checks pack switching in both viewers with a synthetic partial pack.
