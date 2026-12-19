# Living Worlds SDK

Aeolus Living Worlds are declarative, sandboxed ambient scenes that turn your companion's idle, thinking, working, listening, and celebrating states into a living visual stage across the Desktop shell, Mobile/Web PWA, Telegram, and Discord.

Worlds are data-only packs by default — no untrusted JavaScript, no external CDNs, and no access to tokens, cookies, or local files.

## Built-In 8 Worlds

| World ID | Name | Category | License | Description & Capabilities |
| --- | --- | --- | --- | --- |
| `far-watch` | Far Watch | `observatory` | MIT (Ousia Research) | Live observatory sky dome with real stars, Moon, Sun, and agents on watch (`timeOfDay`, `location`, `ephemeris`, `agents`, `companion`, `pointer`). |
| `nouns-square` | Nouns Square | `pixel` | CC0 | CC0 pixel courtyard populated by deterministic noggles agent avatars (`timeOfDay`, `agents`, `companion`, `pointer`). |
| `orrery-1911` | Orrery 1911 | `observatory` | MIT (Ousia Research) | Brass J2000 planetary orrery driven by Keplerian orbital elements (`ephemeris`, `agents`, `pointer`). |
| `wind-atlas` | Wind Atlas | `atmosphere` | MIT (Ousia Research) | Atmospheric streamline map reacting to live regional wind and cloud cover (`timeOfDay`, `location`, `weather`, `agents`, `pointer`). |
| `scriptorium` | Scriptorium | `atmosphere` | MIT (Ousia Research) | Quiet lamplit study desk tracking active companions and focus cadence (`timeOfDay`, `agents`, `companion`, `pointer`). |
| `rain-greenhouse` | Rain Greenhouse | `atmosphere` | MIT (Ousia Research) | Glass conservatory responding to live precipitation, sky light, and breeze (`timeOfDay`, `location`, `weather`, `pointer`). |
| `meadow-32` | Meadow 32 | `pixel` | MIT (Ousia Research) + BYO Packs | 32-bit pixel meadow supporting custom drop-in sprite packs (`timeOfDay`, `agents`, `companion`, `pointer`, `spritePack`). |
| `field-instrument` | Field Instrument | `focus` | MIT (Ousia Research) | Minimalist high-contrast instrument panel with reduced motion by default. |

## `world.json` Schema

Every custom world or sprite pack lives in its own directory containing a `world.json` manifest:

```json
{
  "id": "amber-meadow",
  "name": "Amber Meadow",
  "tagline": "Quiet dusk meadow with custom pixel sprites and warm sky tinting.",
  "category": "pixel",
  "license": "MIT",
  "capabilities": ["timeOfDay", "agents", "companion", "pointer", "spritePack"],
  "spritePack": true,
  "sprites": [
    "sprites/idle.png",
    "sprites/walk.gif",
    "sprites/happy.webp"
  ],
  "reducedMotionDefault": false,
  "palette": {
    "bg": "#101A16",
    "surface": "#15231D",
    "ink": "#E5DED1",
    "muted": "#9AA8A0",
    "accent": "#45A384",
    "brass": "#E5BE8B"
  },
  "phaseTints": {
    "dawn": "#2A2422",
    "day": "#162621",
    "dusk": "#261E24",
    "night": "#0E1614"
  }
}
```

### Schema Fields

- **Core metadata (`world.json`):**
  - `id` *(required)*: lowercase slug matching `/^[a-z0-9][a-z0-9_-]{0,47}$/` and the pack directory name.
  - `name` *(required)*: display label shown in selectors and CLI output.
  - `tagline` *(optional)*: short one-line summary shown in the world catalog.
  - `category` *(optional)*: `"observatory" | "pixel" | "atmosphere" | "focus" | "custom"`.
  - `license` *(optional)*: SPDX identifier or attribution note (e.g. `"MIT"`, `"CC0"`).
  - `reducedMotionDefault` *(optional)*: default to reduced motion (used by `field-instrument`).
- **Capabilities (`capabilities`):**
  - Supported flags: `"timeOfDay"`, `"location"`, `"ephemeris"`, `"weather"`, `"agents"`, `"companion"`, `"pointer"`, `"spritePack"`.
  - Declaring `spritePack: true` or listing `sprites` automatically enables the `spritePack` capability.
- **Sprite Pack (`spritePack` & `sprites`):**
  - `spritePack`: boolean flag marking a drop-in companion sprite pack.
  - `sprites`: array of relative paths strictly inside `sprites/` (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg`).
- **Runtime-managed fields (written on install by Aeolus):**
  - `sandboxed`: always `true`.
  - `allowScript`: `false` by default (only enabled with explicit `--allow-script`).
  - `installedAt`, `source`: install timestamp and origin spec (`git:...` or local dir).
- **Optional theme/palette metadata (`palette`, `phaseTints`):**
  - Optional hex tokens (`bg`, `surface`, `ink`, `muted`, `accent`, `brass`) and optional time-of-day background tint overrides (`dawn`, `day`, `dusk`, `night`) for authoring consistent packs.

## Personal Drop-In Sprite-Pack Spec (`meadow-32`)

`meadow-32` is built to accept private, user-local drop-in sprite packs without modifying the Aeolus source tree.

> **Copyright & IP notice:** Keep third-party copyrighted IP (for example Pokémon sprites, game rips, or licensed characters) strictly inside your personal user-local directory under `~/.gemini/aeolus/worlds/<pack-id>/`. Never commit copyrighted sprite assets to the MIT-licensed Aeolus repository.

### Directory Layout

Place your pack under `~/.gemini/aeolus/worlds/<pack-id>/` (or `~/.gemini/aeolus/profiles/<profile>/worlds/<pack-id>/` when using `--profile <profile>`):

```text
~/.gemini/aeolus/worlds/my-meadow-pack/
├── world.json
└── sprites/
    ├── idle.png
    ├── walk.gif
    └── happy.webp
```

### Recommended Pixel Specs

- **Canvas dimensions:** `32×32` to `64×64` pixels (square frames work best; non-square frames center on the meadow baseline).
- **Supported formats:** `.png`, `.webp`, and `.gif` recommended for pixel sprites (`.jpg`/`.jpeg`/`.svg` are also accepted by the asset allowlist). Animated GIF/WebP loops play natively; static PNGs receive subtle breathing/bobbing motion.
- **Background:** transparent RGBA alpha channel.
- **Scaling:** crisp nearest-neighbor scaling (`image-rendering: pixelated`) — never blurry bilinear interpolation.
- **Slot mapping convention:** name files inside `sprites/` by state so `meadow-32` and activity cards can map them cleanly:
  - `idle` — calm resting companion pose (`idle` / quiet fallback).
  - `walk` — active stroll or processing pose (maps cleanly to `working` / `thinking`).
  - `happy` — joyful pose (maps cleanly to `celebrating` on completed tasks/missions).
- **Optional time-of-day background tint overrides:** specify `phaseTints` with any subset of `dawn`, `day`, `dusk`, and `night` hex colors to harmonize your backdrop with your sprite palette.

### Minimal `meadow-32` Drop-In Example

Save this to `~/.gemini/aeolus/worlds/my-meadow-pack/world.json`:

```json
{
  "id": "my-meadow-pack",
  "name": "My Meadow Companion",
  "tagline": "Private pixel companion pack for Meadow 32.",
  "category": "pixel",
  "license": "Private / Local Only",
  "capabilities": ["timeOfDay", "agents", "companion", "pointer", "spritePack"],
  "spritePack": true,
  "sprites": [
    "sprites/idle.png",
    "sprites/walk.gif",
    "sprites/happy.webp"
  ],
  "phaseTints": {
    "dawn": "#322A31",
    "day": "#1D3327",
    "dusk": "#2C232A",
    "night": "#101A16"
  }
}
```

## Security & Sandboxing Rules

Custom local and remote world packs are strictly isolated:

1. **Restricted install sources:** Remote installs accept `git:owner/repo[/subpath][@ref]` (or `github:...`) only. Post-install hooks, shell execution, and unsafe URL schemes are never allowed.
2. **Allowlisted extensions:** Allowed pack extensions are `.json`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, and `.svg`. Script files (`.js`, `.mjs`, `.cjs`) are blocked unless the owner explicitly passes `--allow-script`, and symlinks anywhere inside the pack (including `world.json`) are rejected outright.
3. **Path traversal protection:** All `sprites` paths resolve strictly inside `<pack-dir>` with no `..` traversal or absolute paths.
4. **Hard resource bounds:** `64 KB` max `world.json`, `2 MB` max per image asset, `16 MB` max total pack size, and `128` max files per pack.
5. **Coarse location privacy:** Saved coordinates for `far-watch`, `wind-atlas`, and `rain-greenhouse` are rounded to ~1.1 km (`0.01°`) so raw GPS precision is never stored in `worlds.json`.
6. **Zero token or storage access:** Worlds run sandboxed (`sandboxed: true`) with zero access to API keys, `webToken`, cookies, `localStorage`, session transcripts, or host files outside their pack directory.

## Usage Cheatsheet

### CLI (`aeolus world`)

```bash
aeolus world list                                 # Show active world, location, and catalog
aeolus world status                               # Alias for list
aeolus world use meadow-32                        # Switch active world
aeolus world use my-meadow-pack                   # Activate a personal drop-in pack
aeolus world location 37.77,-122.42 "San Francisco"  # Set coarse (~1 km) location
aeolus world location clear                       # Revert to timezone fallback
aeolus world labels on                            # Toggle constellation labels (on|off)
aeolus world install git:owner/repo[@ref]         # Install declarative pack from GitHub
aeolus world install ./my-meadow-pack             # Install from a local directory
aeolus world rm my-meadow-pack                    # Remove an installed custom world
```

### Telegram, Discord & PWA

- **Telegram:** Send `/world` (or `/world list`) to view the active scene, `/world <id>` to switch (e.g. `/world rain-greenhouse`, `/world meadow-32`), `/world location <lat>,<lon> [label]` to set coarse sky/weather coordinates, or `/world install git:owner/repo[@ref]`.
- **Discord:** Run the same `/world` subcommands in an allowed guild channel or DM to sync the active world across surfaces.
- **Web PWA & Desktop Shell:** Open the **World** switcher in the companion stage sheet to preview any built-in world or user-local drop-in pack with live `dawn` / `day` / `dusk` / `night` phase lighting.
