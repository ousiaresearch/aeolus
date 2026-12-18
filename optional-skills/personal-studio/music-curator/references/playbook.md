# Music Curator — Extended Playbook & Checklists

Companion reference to [`SKILL.md`](../SKILL.md). Contains drop-in streaming-archive analyzer scripts, portable Vibe-Memory and playlist schemas, acoustic frequency maps, and EqualizerAPO / Pan-compatible EQ templates.

---

## 1. Spotify Extended Streaming History Analyzer (Python 3)

Aggregates across all `Streaming_History_Audio_*.json` shards cleanly, separating music from podcasts, computing skip rates, listening eras, hour-of-day arcs, and dormant deep-cut rediscoveries:

```bash
python3 - <<'PY' path/to/spotify_export_dir
import collections, datetime as dt, glob, json, os, sys

export_dir = sys.argv[1]
files = sorted(glob.glob(os.path.join(export_dir, "Streaming_History_Audio_*.json")))
if not files:
    raise SystemExit(f"No Streaming_History_Audio_*.json files found in {export_dir}")

total_records = 0
music_records = 0
podcast_records = 0
full_plays = 0
quick_skips = 0
total_music_ms = 0

artist_ms = collections.Counter()
artist_starts = collections.Counter()
artist_skips = collections.Counter()
track_stats = {}  # (artist, track) -> {ms, full, skips, first, last}
by_year_ms = collections.Counter()
by_hour_ms = collections.Counter()
min_ts, max_ts = None, None

for fp in files:
    with open(fp, "r", encoding="utf-8") as f:
        rows = json.load(f)
    for r in rows:
        total_records += 1
        ts_raw = r.get("ts")
        ms = int(r.get("ms_played") or 0)
        if r.get("episode_name") or r.get("audiobook_title"):
            podcast_records += 1
            continue
        track = r.get("master_metadata_track_name")
        artist = r.get("master_metadata_album_artist_name")
        if not track or not artist:
            continue

        music_records += 1
        total_music_ms += ms
        skipped = bool(r.get("skipped")) or ms < 15_000
        is_full = ms >= 30_000 and not bool(r.get("skipped"))
        if is_full:
            full_plays += 1
        if skipped:
            quick_skips += 1

        artist_ms[artist] += ms
        artist_starts[artist] += 1
        if skipped:
            artist_skips[artist] += 1

        if ts_raw:
            t = dt.datetime.fromisoformat(ts_raw.replace("Z", "+00:00"))
            min_ts = t if min_ts is None or t < min_ts else min_ts
            max_ts = t if max_ts is None or t > max_ts else max_ts
            by_year_ms[t.year] += ms
            by_hour_ms[t.hour] += ms
            date_str = t.strftime("%Y-%m-%d")
        else:
            date_str = ""

        key = (artist, track)
        st = track_stats.setdefault(key, {"ms": 0, "full": 0, "skips": 0, "first": date_str, "last": date_str})
        st["ms"] += ms
        st["full"] += int(is_full)
        st["skips"] += int(skipped)
        if date_str and (not st["first"] or date_str < st["first"]):
            st["first"] = date_str
        if date_str and date_str > st["last"]:
            st["last"] = date_str

cutoff = (max_ts - dt.timedelta(days=365)).strftime("%Y-%m-%d") if max_ts else ""
deep_cuts = []
for (artist, track), st in track_stats.items():
    starts = st["full"] + st["skips"]
    skip_rate = st["skips"] / starts if starts else 1.0
    if st["full"] >= 4 and skip_rate < 0.15 and cutoff and st["last"] <= cutoff:
        deep_cuts.append({
            "artist": artist, "track": track, "full_plays": st["full"],
            "hours": round(st["ms"] / 3_600_000, 2), "last_played": st["last"],
        })
deep_cuts.sort(key=lambda x: (-x["full_plays"], x["last_played"]))

top_artists = [
    {
        "artist": a,
        "hours": round(ms / 3_600_000, 2),
        "starts": artist_starts[a],
        "skip_rate_pct": round(artist_skips[a] / artist_starts[a] * 100, 1),
    }
    for a, ms in artist_ms.most_common(15)
]

print(json.dumps({
    "shards_scanned": len(files),
    "date_span_utc": [min_ts.strftime("%Y-%m-%d") if min_ts else None, max_ts.strftime("%Y-%m-%d") if max_ts else None],
    "total_records": total_records,
    "music_records": music_records,
    "podcast_records_excluded": podcast_records,
    "music_hours": round(total_music_ms / 3_600_000, 2),
    "full_intent_plays": full_plays,
    "quick_skip_rate_pct": round(quick_skips / music_records * 100, 1) if music_records else 0.0,
    "hours_by_year": {str(y): round(ms / 3_600_000, 1) for y, ms in sorted(by_year_ms.items())},
    "hours_by_utc_hour": {f"{h:02d}": round(by_hour_ms[h] / 3_600_000, 1) for h in range(24)},
    "top_15_artists_by_hours": top_artists,
    "top_15_dormant_deep_cuts": deep_cuts[:15],
}, indent=2))
PY
```

---

## 2. Portable Vibe-Memory & Playlist Schemas (Pan-Friendly)

Keep derived taste profiles and playlists vendor-agnostic so personal music apps, local players, or future scripts can consume them cleanly:

### Vibe-Memory Cluster JSON Schema
```json
{
  "schema_version": 1,
  "generated_at_utc": "2026-12-18T18:00:00Z",
  "cluster_id": "nocturnal-warm-focus",
  "label": "Nocturnal Warm Focus",
  "axes": {
    "mood": ["reflective", "grounded", "unhurried"],
    "energy": "low-to-mid steady groove",
    "tempo_bpm_range": [78, 108],
    "texture": ["warm analog synth", "soft brush percussion", "subtle tape hiss"],
    "contexts": ["late-night coding", "rainy evening walk"]
  },
  "exemplars_from_archive": [
    { "artist": "Example Artist", "track": "Example Track", "full_plays": 19, "skip_rate": 0.05 }
  ],
  "anti_patterns": ["harsh brickwalled drops", "abrupt vocal shout"]
}
```

### Portable Extended M3U8 Playlist Export
```m3u
#EXTM3U
#PLAYLIST:Nocturnal Warm Focus — 4-Act Sequence
#EXTINF:248,Artist One - Opening Track
/music/library/Artist One/Album/01 - Opening Track.flac
#EXTINF:292,Artist Two - Lift Track
/music/library/Artist Two/Album/04 - Lift Track.flac
```

---

## 3. Acoustic Frequency Band Map & Parametric EQ Reference

| Frequency Band | Hz Range | Audible Character | Over-Boost Symptom | Conservative Starting Adjustment |
|---|---|---|---|---|
| **Sub-Bass** | `20–60 Hz` | Rumble, physical weight, kick fundamental | Headroom drain, driver distortion | `Low-Shelf` `60–85 Hz`, `Q = 0.71`, `+1.5 to +3.0 dB` (if thin) |
| **Mid-Bass** | `60–200 Hz` | Punch, warmth, bass-guitar body | Bloated, wooly, masks vocals | Gentle `Peak` cut `120–180 Hz`, `Q = 1.0–1.5`, `-1.5 to -2.5 dB` if muddy |
| **Lower Midrange** | `200–500 Hz` | Chest resonance, piano/guitar fullness | Boxy, congested, "cardboard" tone | Narrow cut `250–380 Hz`, `Q = 1.5–2.5`, `-1.5 dB` |
| **Midrange** | `500 Hz–2 kHz` | Core vocal/instrument fundamentals | Honky, nasal, hollow if scooped | Touch lightly (`+/- 1.0 dB`, wide `Q = 1.0`) |
| **Upper Mid / Presence** | `2–5 kHz` | Vocal clarity, snare crack, ear-gain pinna | Shouty, fatiguing, harsh brass/guitars | Cut `2.8–4.0 kHz`, `Q = 1.8–3.0`, `-1.5 to -3.0 dB` for fatigue |
| **Brilliance / Sibilance** | `5–9 kHz` | Cymbal attack, consonant crispness (`s`/`t`) | Piercing sibilance, metallic glare | Targeted cut `5.8–7.5 kHz`, `Q = 3.5–5.5`, `-2.0 to -3.5 dB` |
| **Air** | `10–16 kHz` | Spatial openness, reverb tail shimmer | Brittle hiss, unnatural sheen | Gentle `High-Shelf` `10–12 kHz`, `Q = 0.71`, `+1.0 to +2.5 dB` |

---

## 4. Clipping-Safe EqualizerAPO / Parametric Preset Template

Notice how the positive `+2.5 dB` low-shelf and `+1.5 dB` air shelf are offset by `-3.0 dB` preamp gain (`-(2.5 + 0.5)`):

```text
# Preset: Neutral-Warm Studio Balance (Headphone / Nearfield Starting Point)
# Preamp compensates max positive boost (+2.5 dB) + 0.5 dB inter-sample headroom
Preamp: -3.0 dB
Filter 1: ON LSC Fc 85 Hz Gain 2.5 dB Q 0.71
Filter 2: ON PK  Fc 160 Hz Gain -1.5 dB Q 1.20
Filter 3: ON PK  Fc 3200 Hz Gain -1.8 dB Q 2.20
Filter 4: ON PK  Fc 6500 Hz Gain -2.0 dB Q 4.00
Filter 5: ON HSC Fc 11500 Hz Gain 1.5 dB Q 0.71
```

### Loudness-Matched A/B Listening Protocol
1. Pick 3 familiar, well-mastered reference tracks spanning: (a) clean vocal + acoustic guitar, (b) deep sub-bass + snare punch, (c) dense cymbals/strings.
2. Listen to a 20-second loop with EQ **enabled**, then toggle **bypass** while lowering system volume slightly if bypass sounds louder (or vice versa) until perceived loudness matches.
3. Evaluate for 5–10 minutes before tweaking—ears adapt rapidly to tonal shifts, and smaller `0.5–1.0 dB` adjustments hold up far better across an entire library than dramatic curves tuned to one song.
