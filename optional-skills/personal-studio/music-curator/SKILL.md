---
name: music-curator
description: Analyzes local user-owned music exports, listening histories, taste profiles, playlist sequencing, and parametric EQ curves without vendor lock-in. Use when profiling music archives, building playlists, or tuning audio EQ.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Music Curator

Operational guide for analyzing user-owned music archives, building nuanced taste and vibe-memory profiles, sequencing cohesive playlists, and designing clipping-safe parametric/graphic EQ curves—built for local-first personal music tools (such as Pan) and exported streaming histories with zero vendor lock-in.

Treat a listener's history as personal cultural memory, not an opaque recommendation black box: compute honest numbers from raw exports, preserve emotional and textural nuance, keep every derived artifact in open portable files (JSON, CSV, M3U8, EqualizerAPO text), and never mutate original archive files.

## 1. Archive & Input Routing Decision Tree

Inspect the source format first using compact bounded scripts—never dump thousands of track records into context:

| Source Format | Typical Files | Primary Parsing Approach |
|---|---|---|
| Spotify Extended Streaming History | `Streaming_History_Audio_*.json`, `YourLibrary.json`, `Playlist1.json` | Streaming Python JSON aggregator across all shards (handle `ts`, `ms_played`, `skipped`, `master_metadata_*`) |
| Apple Music / iTunes Export | `Apple Music Play Activity.csv`, `Library.xml` | Python `csv` or `plistlib` parser normalizing play duration, skip counts, and date added |
| Last.fm / ListenBrainz Scrobble Exports | `scrobbles.csv`, `listens.jsonl` | Streaming Python line parser normalizing UTC timestamps and artist/track canonical keys |
| Local Audio Library & Playlists | `.flac`, `.mp3`, `.m4a`, `.opus`, `.m3u8`, `.pls` | `ffprobe` / `mutagen` metadata scanner writing a portable `library_index.json` |

### Data Sovereignty & Hygiene Rules
- **Read-only source archives:** Never edit exported JSON/CSV/XML files in place; write all derived profiles, indexes, and playlists into a clean sibling `derived/` or `curated/` folder.
- **Canonical track normalization:** Strip trailing remaster/deluxe noise (`- 2011 Remaster`, `(Deluxe Edition)`) only in a separate `normalized_key` column while keeping original track/album metadata intact for exact playback lookups.
- **Separate music from podcasts/audiobooks:** Filter out `episode_name` / `audiobook_title` records (or report them separately) so 2-hour podcast episodes never distort music artist hours.

## 2. Honest Taste Metrics & Discovery Analysis

Go far beyond shallow "Top 5 Artists" lists. Always compute and report exact sample span, total records, and filtering rules:

1. **Intentional Plays vs Skips:**
   - Separate **full-intent listens** (`ms_played >= 30_000` and `skipped != true`) from **quick skips** (`ms_played < 15_000` or `skipped == true`).
   - Measure both **total listening hours** and **completion-weighted play count** (short punk tracks and 9-minute ambient pieces rank very differently under raw play counts vs hours).
2. **Skip-Rate & Loyalty Ratios:**
   - Compute per-artist and per-track skip rate (`skips / total_starts`, requiring `total_starts >= 5` to avoid small-N noise). High-start / high-skip tracks indicate playlist fatigue or algorithmic intrusion rather than true favorites.
3. **Temporal & Era Arcs:**
   - Aggregate listening hours by **hour-of-day** (morning vs workday vs nocturnal), **day-of-week**, and **year/season** to reveal true listening eras rather than flattening 8 years into one static list.
4. **Deep-Cut Rediscoveries:**
   - Surface tracks with high historical completion (`>= 4` full plays, `< 15%` skip rate) that have been **dormant for >= 12 months**—often the highest-signal personal gems in any archive.

## 3. Vibe-Memory Profiling (Preserving Nuance)

Genre tags alone flatten listening taste ("Electronic" covers both 3am ambient drone and 140 BPM club breaks). Build portable **Vibe-Memory Profiles** across five orthogonal axes, anchored in concrete exemplar tracks from the user's actual history:

| Axis | Descriptor Spectrum (Examples) |
|---|---|
| **Mood / Valence** | Nocturnal-reflective, bittersweet-warm, tense-cinematic, buoyant-bright |
| **Energy & Dynamics** | Sparse-intimate, slow-burn swell, steady-hypnotic groove, dense-driving peak |
| **Tempo & Pulse** | Rubato/ambient, downtempo (`65–90 BPM`), mid-pocket (`95–118 BPM`), urgent (`122–150+ BPM`) |
| **Texture & Timbre** | Warm analog tape, dry acoustic close-mic, sub-heavy synth, reverberant shoegaze wash |
| **Situational Anchor** | Late-night deep work, rainy commute, Sunday morning coffee, high-output sprint |

Always separate **Archive-Grounded Insights** (directly measured from the user's export) from **Adjacent Discovery Suggestions** (new tracks/artists clearly labeled as outside the user's current history).

## 4. Playlist Architecture & Sequencing Craft

A memorable playlist is sequenced like a set, not dumped in descending play-count order:

1. **Four-Act Arc:**
   - **Opener (2–3 tracks):** Establish sonic palette and acoustic space immediately; avoid starting at maximum loudness.
   - **Lift (30–40%):** Introduce rhythmic drive, brighter harmonics, or wider instrumentation cleanly.
   - **Peak (20–25%):** Anchor the emotional or energetic centerpiece(s) where tension resolves.
   - **Comedown (2–3 tracks):** Gently widen space, lower tempo/density, and leave an intentional final resonance.
2. **Transition Hygiene:**
   - Avoid abrupt tempo shocks (> `+/- 25 BPM`) unless inserting a deliberate ambient/interlude bridge track.
   - Space identical artists by at least `3` slots (unless building an intentional artist spotlight suite).
   - Watch dynamic-range jumps (e.g., heavily compressed modern masters immediately following quiet vintage acoustic recordings).
3. **Portable Exports:** Deliver both a human-readable tracklist (with arc role + transition notes) and portable machine-readable outputs (`playlist.m3u8` and/or `playlist.json`).

## 5. Acoustic & Parametric/Graphic EQ Curve Guidance

When designing EQ presets for headphones, IEMs, desktop monitors, or room correction:

### Mandatory Headroom & Anti-Clipping Rule
**Every positive EQ boost MUST be offset by negative preamp gain:**
- Set `Preamp = -(max_positive_gain_dB + 0.5) dB` (at minimum) so summed digital peaks and inter-sample overs never clip above `0 dBFS`.
- Prefer **subtractive EQ cuts** (taming mud, shout, or room resonances) before reaching for large boosts.

### Parametric Band Specification Standard
Specify every band unambiguously with four values: `(Filter Type, Center Freq Hz, Gain dB, Q)`:
- **Broad tonal shaping:** Gentle `Low-Shelf` (`80–120 Hz`, `Q = 0.71`), `High-Shelf` (`8–12 kHz`, `Q = 0.71`), or wide `Peak` (`Q = 0.7–1.8`), staying within `+/- 1.5 to 4.0 dB` unless correcting a known transducer target curve (e.g., Harman/Oratory1990 measured deficit).
- **Targeted problem-solving:** Narrower `Peak` cuts (`Q = 3.0–6.0`) for sibilance spikes (`5.5–8 kHz`), nasal/shout glare (`2.5–4 kHz`), or measured room bass modes (`40–140 Hz`).
- **Loudness-Matched A/B Check:** Always instruct the listener to level-match bypass vs EQ on a well-known reference track—an uncompensated `+3 dB` boost sounds "better" purely due to higher volume (Fletcher-Munson equal-loudness bias).

## 6. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Concrete Guardrail |
|---|---|---|
| Raw play-count distortion | 90-second interludes or podcasts dominate "top artists" | Filter podcasts out; weight by full-intent plays (`>= 30s`) and total hours |
| Digital clipping from EQ boosts | Crackling/harshness on bass hits or dense choruses | Always pair positive gains with negative preamp (`-(max_boost + 0.5) dB`) |
| Unmatched A/B EQ evaluation | Listener picks louder preset instead of cleaner tonal balance | Compensate preamp so EQ-on and bypass match perceived loudness |
| Flat genre flattening | Collapsing nuanced moods into generic "Indie / Electronic" buckets | Use 5-axis Vibe-Memory descriptors anchored in real exemplar tracks |
| Proprietary lock-in | Playlists or profiles trapped in one vendor's database | Export open `M3U8`, `JSON`, `CSV`, and EqualizerAPO `.txt` presets |
| Fabricated listening stats | Estimating play counts from a single JSON shard | Aggregate across all `Streaming_History_Audio_*.json` shards via script |

## 7. Verification Checklist & Handoff Format

Before concluding a music curation, archive analysis, or EQ session, verify:
- [ ] All relevant archive shards were parsed via script (raw files untouched; exact date range and record counts cited).
- [ ] Music tracks separated from podcasts/audiobooks; full-intent listens separated from quick skips.
- [ ] Taste and vibe-memory descriptors cite concrete exemplar tracks from the user's real history.
- [ ] Playlists follow a coherent Opener -> Lift -> Peak -> Comedown arc and export in portable format (`M3U8`/`JSON`) when requested.
- [ ] Any EQ curve specifies exact `(Type, Freq, Gain, Q)` plus negative **Preamp Gain** compensation and A/B listening instructions.

**Handoff Format:** Deliver (1) Archive Coverage Summary (files scanned, date span, music hours, skip rate), (2) Taste & Era Highlights (top hours/loyalty, nocturnal vs daytime arcs, deep-cut rediscoveries), (3) Vibe-Memory Clusters or Sequenced Playlist (with portable file paths), and/or (4) Parametric EQ Table + Preamp Gain + EqualizerAPO export block.

See [Extended Playbook & Checklists](./references/playbook.md) for drop-in Spotify/local-library Python scripts, portable Vibe-Memory JSON schemas, acoustic frequency-band maps, and EqualizerAPO preset templates.
