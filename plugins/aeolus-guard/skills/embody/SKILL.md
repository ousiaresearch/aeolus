---
name: embody
description: Design and animate a companion's physical 32-bit pixel-art form (master sprite, 2x2 keyposes, 2x2 in-betweens, 8-frame seamless loops) on first-party agy quota and install it live for Telegram activity cards.
---

# Aeolus Companion Embodiment (`embody`)

Use this workflow whenever a user runs `/embody` or asks to design, animate, or upgrade their companion's physical sprite pack.

## Core Rules
- **100% First-Party Quota**: Always use the native `image-generator` subagent (Nano Banana). Never require third-party image API keys.
- **Stagger Image Generation (1 at a time)**: Invoke only ONE `image-generator` subagent per turn/step so you never hit transient `HTTP 503` capacity bursts.
- **True Drawn Motion**: Never rely on wobbling a single still image for action states. Generate a genuine **2×2 keypose sheet** (4 dramatically distinct silhouettes) and, for silky motion, a matching **2×2 in-between / breakdown sheet** bridging `K1 → K2 → K3 → K4 → K1`.
- **Consistent Character Lock**: Every sheet must reference the locked master sprite (and the keypose sheet when drawing in-betweens), use a uniform flat dark background (`#0E2024` or matching corner color), have NO borders/grid lines/text labels, and share an identical floor baseline per quadrant.

## Step-by-Step Procedure

### 1. Inspect Current Embodiment State
Check what states already exist in the active profile's `sprites/` directory (`idle`, `thinking`, `working`, `listening`, `celebrating`). Read `IDENTITY.md` and `SOUL.md` if no visual concept was specified.

### 2. Lock the Master Form (if none exists)
Invoke `image-generator` once to create a native 32-bit RPG full-body pixel-art character (`1024x1024`, crisp pixel clusters, flat dark background).
Preview it via `<aeolus-send-file path="..." />` and confirm the silhouette with the user before animating states.

### 3. Generate 2×2 Acted Keypose Sheets (one state at a time)
For each needed state (`thinking`, `working`, `listening`, `celebrating`, `idle`), invoke `image-generator` referencing the master sprite to draw a `1024x1024` 2×2 grid:
- **thinking**: deep ponder → holographic scan → eureka breakthrough → satisfied synthesis
- **working**: gather core → stretch wide blueprints → forward forge strike → inspect output
- **listening**: perk up hand near ear → tuning in with glowing audio waveform → resonant sonar peak → warm nod
- **celebrating**: deep crouch anticipation → mid-air fist launch → apex solar-flare V-pose → cushioned proud landing

### 4. Generate Matching 2×2 In-Between Sheets (for silky 8-frame loops)
Reference the compiled/aligned 2×2 keypose sheet and draw the 4 halfway breakdown poses (`1.5`, `2.5`, `3.5`, and loop-bridge `4.5` back into Frame 1).

### 5. Compile & Sync Live
Call the built-in MCP tool **`aeolus_embody_compile`** (or CLI `aeolus embody compile <state> <keysPath> [inbetweensPath]`):
- Automatically slices 2×2 grids (and interleaves 8 frames when `inbetweensPath` is provided), normalizes flat background, centerline- & baseline-aligns every frame (with smooth parabolic jump arc for `celebrating`), exports lossless `_sheet.png`, zero-dep looping `.gif`, crisp H.264 `.mp4` (when `ffmpeg` is present), and updates `<profileDir>/sprites/manifest.json` atomically.

### 6. Preview Inline
Emit `<aeolus-send-file path="<compiled_gif_path>" />` for each compiled state so the user sees the looping animations immediately. Remind them they can test anytime with `/sprite test <state>`.
