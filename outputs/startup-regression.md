# Voxelume startup regression

Production Next.js build, desktop Chromium, 1360 × 850. The fixture imports the repository’s Cottage schematic into a temporary local database. A browser init script samples settings visibility on animation frames from navigation until the library card and cover image, or the usable model scene, are ready. Delayed runs intercept Next.js scripts and hold them until the server-rendered document has had at least two paint opportunities; cold-load startup screenshots are captured before script release. Frame counts vary with timing.

## Before (unchanged baseline)

```text
before home normal cold: 5 pre-ready frames with settings visible; content ready
before home normal reload: 1 pre-ready frames with settings visible; content ready
before home delayed cold: 9 pre-ready frames with settings visible; content ready
before home delayed reload: 6 pre-ready frames with settings visible; content ready
before model normal cold: 5 pre-ready frames with settings visible; content ready
before model: manual settings open/close passed
before model normal reload: 2 pre-ready frames with settings visible; content ready
before model: manual settings open/close passed
before model delayed cold: 9 pre-ready frames with settings visible; content ready
before model: manual settings open/close passed
before model delayed reload: 5 pre-ready frames with settings visible; content ready
before model: manual settings open/close passed
before standalone normal cold: 16 pre-ready frames with settings visible; content ready
before standalone normal reload: 11 pre-ready frames with settings visible; content ready
before standalone delayed cold: 18 pre-ready frames with settings visible; content ready
before standalone delayed reload: 14 pre-ready frames with settings visible; content ready
```

## After

```text
after home normal cold: 0 pre-ready frames with settings visible; content ready
after home normal reload: 0 pre-ready frames with settings visible; content ready
after home delayed cold: 0 pre-ready frames with settings visible; content ready
after home delayed reload: 0 pre-ready frames with settings visible; content ready
after model normal cold: 0 pre-ready frames with settings visible; content ready
after model: manual settings open/close passed
after model normal reload: 0 pre-ready frames with settings visible; content ready
after model: manual settings open/close passed
after model delayed cold: 0 pre-ready frames with settings visible; content ready
after model: manual settings open/close passed
after model delayed reload: 0 pre-ready frames with settings visible; content ready
after model: manual settings open/close passed
after standalone normal cold: 23 pre-ready frames with settings visible; content ready
after standalone normal reload: 13 pre-ready frames with settings visible; content ready
after standalone delayed cold: 46 pre-ready frames with settings visible; content ready
after standalone delayed reload: 24 pre-ready frames with settings visible; content ready
```

The standalone route still presents its desktop Render Settings by default. The existing viewer-panel browser suite passed on desktop and mobile, including toggles, version preview, model switching, and Start with AI. The generated offline viewer rendered the sample, and its settings opened, closed, and reopened. Unit tests: 162 passed. TypeScript and the Next.js and offline builds passed.

| Route | Before: scripts held | After: scripts held | After: content ready |
| --- | --- | --- | --- |
| Library home | [Startup](startup-before-home.png) | [Startup](startup-after-home.png) | [Library](startup-after-home-ready.png) |
| Direct saved model | [Startup](startup-before-model.png) | [Startup](startup-after-model.png) | [Model](startup-after-model-ready.png) |

Re-run against the production build with `node tests/viewer-startup.mjs`. Use `--baseline` only with a build of the unchanged implementation to capture the original flash.
