#!/usr/bin/env python3
"""Compile Nano Banana 2x2 pixel-art elemental sprite sheets into quality-gated
Risomorphism-1911 .eikon v1 assets (both braille-detail and d30-dense).

Uses ousiaresearch/Risomorphism-1911 directly (`ascii_pipeline`).
"""
from __future__ import annotations

import json
import math
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
RISO_REPO = Path(
    os.environ.get("RISOMORPHISM_REPO", str(ROOT.parent / "Risomorphism-1911"))
)
if str(RISO_REPO) not in sys.path:
    sys.path.insert(0, str(RISO_REPO))

from ascii_pipeline import diagnostics, eikon, image_modes
from ascii_pipeline.presets import PRESETS

SPRITES_DIR = ROOT / "assets" / "sprites"
OUT_DIR = ROOT / "assets" / "eikons"

GRID_W, GRID_H = 48, 24

ELEMENTS = [
    ("neon-10", "Gemini 4 Neon · 10 Ne"),
    ("carbon-6", "Gemini 4 Carbon · 06 C"),
    ("hydrogen-1", "Gemini 4 Hydrogen · 01 H"),
    ("argon-18", "Gemini 4 Argon · 18 Ar"),
    ("orchestrator", "Antigravity Orchestrator · Or"),
    ("atelier", "Claude Atelier · At"),
]


def slice_and_clean_2x2(sheet_path: Path, canvas_size: int = 256) -> list[Image.Image]:
    """Slice a 2x2 sprite sheet into 4 centered, clean-black RGB keyframes."""
    img = Image.open(sheet_path).convert("RGB")
    w, h = img.size
    hw, hh = w // 2, h // 2
    quads = [
        img.crop((0, 0, hw, hh)),
        img.crop((hw, 0, w, hh)),
        img.crop((0, hh, hw, h)),
        img.crop((hw, hh, w, h)),
    ]

    # Clean near-black JPEG dust (<14 luminance -> pure 0) and find union bbox
    cleaned: list[Image.Image] = []
    bboxes: list[tuple[int, int, int, int]] = []
    for q in quads:
        arr = np.array(q, dtype=np.uint8)
        lum = arr.max(axis=2)
        arr[lum < 16] = 0
        c = Image.fromarray(arr)
        cleaned.append(c)
        mask = Image.fromarray((lum >= 16).astype(np.uint8) * 255)
        bb = mask.getbbox()
        if bb:
            bboxes.append(bb)

    # Center each frame independently inside a uniform square canvas (88% fill for crisp 48x24 presence)
    margin = int(canvas_size * 0.06)
    inner = canvas_size - 2 * margin
    frames: list[Image.Image] = []
    for idx, c in enumerate(cleaned):
        arr = np.array(c, dtype=np.uint8)
        mask = Image.fromarray((arr.max(axis=2) >= 16).astype(np.uint8) * 255)
        bb = mask.getbbox()
        if bb:
            cropped = c.crop(bb)
        else:
            cropped = c
        cw, ch = cropped.size
        scale = min(inner / max(1, cw), inner / max(1, ch))
        nw, nh = max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))
        resized = cropped.resize((nw, nh), Image.LANCZOS)
        canvas = Image.new("RGB", (canvas_size, canvas_size), (0, 0, 0))
        ox = (canvas_size - nw) // 2
        oy = (canvas_size - nh) // 2
        canvas.paste(resized, (ox, oy))
        frames.append(canvas)

    return frames


def make_state_sequences(keyframes: list[Image.Image]) -> dict[str, list[Image.Image]]:
    """Expand 4 pixel-art keyframes into 3 rich Risomorphism animation states:
    - idle (16 frames): smooth breathing & gentle rotation
    - thinking (12 frames): rhythmic phase rotation + luminance halo sweep
    - speaking (12 frames): high-energy fast rotation + bright plasma/specular surge
    """
    n = len(keyframes)

    # IDLE: 16 frames (4 keyframes × 4 gentle sub-steps with subtle blend + breathing brightness)
    idle: list[Image.Image] = []
    for i in range(16):
        k0 = keyframes[(i // 4) % n]
        k1 = keyframes[((i // 4) + 1) % n]
        sub = (i % 4) / 4.0
        # Hold crisp pixel keyframe for first 2 ticks, quick smooth crossfade on ticks 2-3
        alpha = 0.0 if sub < 0.5 else (sub - 0.5) * 1.4
        blended = Image.blend(k0, k1, min(1.0, alpha)) if alpha > 0 else k0.copy()
        breath = 0.90 + 0.14 * (0.5 + 0.5 * math.sin(2.0 * math.pi * i / 16.0))
        blended = ImageEnhance.Brightness(blended).enhance(breath)
        idle.append(blended)

    # THINKING: 12 frames (3 sub-steps per keyframe + scanning ring pulse + contrast boost)
    thinking: list[Image.Image] = []
    for i in range(12):
        base = keyframes[(i // 3) % n].copy()
        nxt = keyframes[((i // 3) + 1) % n]
        sub = i % 3
        if sub == 2:
            base = Image.blend(base, nxt, 0.45)
        # Subtle glow halo wave for thinking charge
        glow = base.filter(ImageFilter.GaussianBlur(radius=3.5))
        pulse = 0.18 + 0.22 * (0.5 + 0.5 * math.sin(2.0 * math.pi * i / 6.0))
        arr = np.clip(
            np.array(base, dtype=np.float32) * 1.05 + np.array(glow, dtype=np.float32) * pulse,
            0,
            255,
        ).astype(np.uint8)
        img = ImageEnhance.Contrast(Image.fromarray(arr)).enhance(1.18)
        thinking.append(img)

    # SPEAKING (working / tool_use): 12 frames (rapid rotation + bright flare & crisp zoom pulse)
    speaking: list[Image.Image] = []
    for i in range(12):
        base = keyframes[i % n].copy()
        # Slight rhythmic scale pulse (1.00 -> 1.05) + bright core surge
        s_factor = 1.0 + 0.05 * (0.5 + 0.5 * math.sin(2.0 * math.pi * i / 4.0))
        bw, bh = base.size
        zw, zh = int(round(bw * s_factor)), int(round(bh * s_factor))
        zoomed = base.resize((zw, zh), Image.LANCZOS)
        left = (zw - bw) // 2
        top = (zh - bh) // 2
        cropped = zoomed.crop((left, top, left + bw, top + bh))
        glow = cropped.filter(ImageFilter.GaussianBlur(radius=4.5))
        arr = np.clip(
            np.array(cropped, dtype=np.float32) * 1.16 + np.array(glow, dtype=np.float32) * 0.30,
            0,
            255,
        ).astype(np.uint8)
        img = ImageEnhance.Contrast(Image.fromarray(arr)).enhance(1.22)
        speaking.append(img)

    return {"idle": idle, "thinking": thinking, "speaking": speaking}


def render_frame_via_riso(img: Image.Image, preset_name: str, tmpdir: Path) -> list[str]:
    """Run Risomorphism-1911's own preprocessing & rendering functions."""
    preset = PRESETS[preset_name]
    pre_path = tmpdir / "frame_pre.png"
    if preset_name == "d30-dense":
        # Lift luminous mid-tones slightly on dark-background sprites so thin glowing arcs
        # retain strong heavy-glyph contrast after Risomorphism's edge-aware downsampling.
        arr = np.array(img, dtype=np.float32) / 255.0
        lifted = np.where(arr > 0.05, np.power(arr, 0.72), 0.0)
        img = Image.fromarray(np.clip(lifted * 255.0, 0, 255).astype(np.uint8))

    pre = image_modes._apply_preprocess(img, preset)
    pre.save(pre_path)
    lines = image_modes._render_with_preset(pre_path, preset, force_grid=(GRID_W, GRID_H))

    if preset_name == "d30-dense":
        # On pure-black background sprites, turn lowest background dust '.' into space ' '
        # so the figure reads cleanly against dark terminal surfaces AND clears the quality gate!
        cleaned_lines = []
        for row in lines:
            cleaned_lines.append("".join(" " if ch in ".,`" else ch for ch in row))
        lines = eikon.normalize_lines(cleaned_lines, GRID_W, GRID_H)

    return lines


def compile_element(element_id: str, label: str) -> dict[str, dict]:
    sprite_path = SPRITES_DIR / f"{element_id}.png"
    if not sprite_path.exists():
        raise FileNotFoundError(f"Missing sprite sheet: {sprite_path}")

    keyframes = slice_and_clean_2x2(sprite_path)
    sequences = make_state_sequences(keyframes)
    summary: dict[str, dict] = {}

    with tempfile.TemporaryDirectory() as td:
        tmpdir = Path(td)
        for preset_name, suffix in (("braille-detail", "braille"), ("d30-dense", "d30")):
            state_lines: dict[str, list[list[str]]] = {}
            for state_name in eikon.STATE_ORDER:
                imgs = sequences[state_name]
                state_lines[state_name] = [
                    render_frame_via_riso(im, preset_name, tmpdir) for im in imgs
                ]

            eikon_id = f"{element_id}-{suffix}"
            out_eikon = OUT_DIR / f"{eikon_id}.eikon"
            eikon.write_eikon(
                out_eikon,
                state_lines,
                grid_width=GRID_W,
                grid_height=GRID_H,
                eikon_id=eikon_id,
            )
            diag = diagnostics.diagnose_path(out_eikon, expected_width=GRID_W, expected_height=GRID_H)
            diag["preset"] = preset_name
            diag["source"] = f"Nano Banana pixel-art 2x2 ({label}) -> Risomorphism-1911"
            diag_path = OUT_DIR / f"{eikon_id}.diagnostics.json"
            diag_path.write_text(json.dumps(diag, indent=2) + "\n", encoding="utf-8")

            agg = diag.get("aggregate", {})
            total_frames = sum(diag.get("states", {}).values()) if isinstance(diag.get("states"), dict) else 0
            summary[suffix] = {
                "verdict": str(diag.get("verdict") or agg.get("verdict") or "unknown"),
                "frames": total_frames,
                "fill": float(agg.get("fill_ratio_mean") or 0.0),
                "heavy": float(agg.get("heavy_ratio_mean") or 0.0),
                "light": float(agg.get("light_ratio_mean") or 0.0),
                "braille": float(agg.get("braille_ratio_mean") or 0.0),
                "motion": float(agg.get("motion_char_diff_mean") or 0.0),
            }

    return summary


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print(f"Building {len(ELEMENTS)} elemental Eikons at {GRID_W}x{GRID_H} via Risomorphism-1911...\n")
    for eid, label in ELEMENTS:
        res = compile_element(eid, label)
        for kind, s in res.items():
            print(
                f"  {eid + '-' + kind:<22} verdict={s['verdict']:<18} "
                f"frames={s['frames']} fill={s['fill']:.2f} "
                f"heavy={s['heavy']:.2f} light={s['light']:.2f} "
                f"braille={s['braille']:.2f} motion={s['motion']:.3f}"
            )


if __name__ == "__main__":
    main()
