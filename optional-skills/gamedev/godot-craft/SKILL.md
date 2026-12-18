---
name: godot-craft
description: Engineer Godot 4 projects with strict typed GDScript 4, clean scene-tree composition, physics/shader debugging, game-feel juice, and headless CLI checks, pairing with aeolus-gamedev and image-generator. Use for Godot 4 work.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Godot Craft — Godot 4 Architecture, Physics, Shaders & Game Feel

Operational engineering craft guide for building, debugging, refactoring, and polishing **Godot 4.x** games—enforcing read-first scene/project inspection, strict typed GDScript 4, signal-up/call-down scene composition, deterministic physics/shader debugging, tangible game-feel polish, and headless CLI validation.

Pair naturally with Aeolus's **`aeolus-gamedev`** subagent for rapid playable-loop & feel iteration, and the native zero-key **`image-generator`** subagent for spritesheets, tile concepts, UI mockups, and stylized textures (always inspect and post-process generated art to match project pixel density, alpha transparency, and import preset).

For typed GDScript 4 patterns, physics/shader debugging checklists, game-feel tuning tables, and headless validation recipes, see [Extended Playbook & Checklists](./references/playbook.md).

## 1. Read-First Project & Scene Inspection (Mandatory)

Never guess Godot version, input map names, physics layers, or node hierarchy. Inspect the project's source-of-truth files before editing a single line:

```bash
ls -la
head -n 120 project.godot
command -v godot godot4 || true
```

### Mandatory Pre-Edit Audit
1. **Engine version & renderer (`project.godot`):**
   - Check `config/features=PackedStringArray("4.x", ...)` and `rendering/renderer/rendering_method` (`forward_plus`, `mobile`, or `gl_compatibility`)—shader features, MSAA, SDFGI, and 2D/3D lighting differ sharply across renderers.
   - Read `[autoload]`, `[input]`, and `[layer_names]` sections so you use real singleton names, real `InputMap` actions, and named physics layers instead of magic bitmasks.
2. **Scene & resource integrity (`.tscn`, `.tres`):**
   - Read the exact `.tscn` before editing it by hand. Godot 4 tracks `uid://...`, `[ext_resource id="..."]`, and `[sub_resource id="..."]`.
   - **Never** invent random duplicate `id` strings or rewrite a complex `.tscn` blindly; make surgical targeted edits preserving `load_steps`, `uid`, and existing resource IDs, or drive structural changes cleanly through typed scripts / minimal scene edits.
3. **Existing script conventions (`.gd`):**
   - Check whether the project uses `class_name`, typed signals, custom `Resource` data containers, or state-machine nodes, and match the established architecture cleanly.

## 2. Strict Typed GDScript 4 & Scene-Tree Hygiene

Write GDScript 4 as strongly typed production code so parse errors, null bugs, and refactor breakage are caught immediately:

### Typed GDScript 4 Standards
- **Annotate every variable, parameter, and return type:**
  - `var move_speed: float = 240.0`
  - `var targets: Array[Node2D] = []`
  - `func apply_damage(amount: int, knockback: Vector2) -> void:`
- **Use `@export` and `@export_group` for tuning knobs:** Expose movement speeds, coyote duration, camera trauma weights, and damage values so designers can tune live in the Inspector without touching code.
- **Cache child references cleanly with `@onready` and explicit types:**
  - `@onready var sprite: Sprite2D = $Visuals/Sprite2D`
  - Or expose `@export var hitbox: Area2D` (preferred when scene layout may shift) with an `assert(hitbox != null)` check in `_ready()`.
- **Avoid untyped `Dictionary` soup** for gameplay entities; define lightweight typed `Resource` classes (`class_name WeaponStats extends Resource`) for data-driven items, enemies, and abilities.

### Signal-Up, Call-Down Composition Rule
- **Call down:** A parent node owns and calls typed methods on its direct children (`weapon.fire()`).
- **Signal up:** A child node never reaches upward with fragile paths like `get_node("../../UI/HealthBar")`. Instead, emit a typed signal (`signal health_changed(current: int, maximum: int)`) and let the parent or an explicit coordinator connect it.
- **Prevent orphan signal leaks & stale callables:**
  - Connect signals in `_ready()` and disconnect external/autoload signals in `_exit_tree()` (or guard with `is_instance_valid()` on async/tween callbacks).
  - Never create a god-object `Autoload` holding mutable scene references that outlive `change_scene_to_file()`. Keep autoloads narrow (audio bus manager, save/settings store, event bus with strict cleanup).

## 3. Physics, Timestep & Collision Discipline

### `_physics_process(delta: float)` vs `_process(delta: float)`
- **`_physics_process(delta: float)`:** All `CharacterBody2D`/`3D` velocity updates, `move_and_slide()`, `RigidBody` forces, raycasts, hitbox overlaps, coyote timers, and deterministic gameplay state transitions. Fixed tick rate (default 60 Hz) keeps jump arcs and knockback frame-rate independent.
- **`_process(delta: float)`:** Visual-only interpolation, camera smoothing, shader uniforms, UI bars, particle tweaks, and squash-and-stretch decay. Never tie jump height or physics integration to `_process()` frame rate.

### `CharacterBody2D` / `CharacterBody3D` & Collision Layers/Masks
- **Layer vs Mask clarity:**
  - `collision_layer` = *"What I AM"* (e.g., Layer 1: World, Layer 2: Player, Layer 3: Enemy, Layer 4: Projectiles).
  - `collision_mask` = *"What I SCAN / COLLIDE WITH"*.
  - Misconfigured masks are the #1 cause of ghost pass-throughs, self-hitting projectiles, and stuck enemies.
- **Godot 4 `move_and_slide()` rule:** Never multiply `velocity` by `delta` before calling `move_and_slide()`—Godot 4's `move_and_slide()` applies physics `delta` internally (only multiply *accelerations* like gravity by `delta`: `velocity.y += gravity * delta`).
- **Slope & platformer tuning:** Explicitly set `motion_mode` (`MOTION_MODE_GROUNDED` for platformers, `MOTION_MODE_FLOATING` for top-down), `floor_max_angle`, `floor_snap_length`, and `up_direction`.

## 4. Shader Debugging & Game-Feel Juice

### Shader Hygiene (`CanvasItem` / `Spatial` `.gdshader`)
- Verify the active renderer (`gl_compatibility` has stricter GLES3 limits than `forward_plus`).
- Keep `fragment()` math branch-light; pass time/flash/dissolve parameters via `set_shader_parameter()` on a unique material (`resource_local_to_scene = true` or `.duplicate()`) so flashing one hit enemy does not flash every enemy sharing the same `ShaderMaterial`.
- In 2D pixel art, verify `texture_filter` (`NEAREST` vs `LINEAR`) and `CanvasItem` snapping (`rendering/2d/snap/snap_2d_transforms_to_pixel`) so sprites stay razor-sharp without shimmer.

### Concrete Game-Feel Polish Checklist
Add feel deliberately with measurable, `@export`-tunable parameters—never sloppy hardcoded constants:
1. **Coyote time (0.08–0.14s):** Allow jumping briefly after stepping off a ledge using a countdown timer reset on `is_on_floor()`.
2. **Jump / Input buffering (0.08–0.15s):** Record jump/attack presses briefly before landing or recovery ends so inputs feel responsive rather than eaten.
3. **Variable jump cut:** On jump release while rising (`velocity.y < 0.0`), damp upward velocity (`velocity.y *= jump_cut_multiplier`) for crisp arc control.
4. **Camera trauma & shake decay:** Accumulate clamped `trauma` (`0.0..1.0`), apply shake proportional to `trauma * trauma` (squared curve feels snappier), and decay smoothly.
5. **Hitstop (0.03–0.07s):** Brief impact freeze via a short scaled timer or entity freeze—never leave `Engine.time_scale` stuck below `1.0` on scene reload or pause!
6. **Audio feedback:** Randomize `pitch_scale` slightly (`randf_range(0.92, 1.08)`) on footsteps, hits, and UI clicks to eliminate robotic machine-gun repetition.

## 5. Headless CLI Validation & Playtest Handoff

Whenever `godot` (or `godot4`) is installed on the host, run headless validation before handing the build back:

```bash
godot --headless --path . --quit 2>&1 | tail -n 80
```
- Catch parse errors, missing `ext_resource` paths, cyclic `class_name` references, and invalid signal signatures directly from headless startup output.
- For individual script syntax checks (Godot 4.2+), run `godot --headless --path . --check-only -s res://path/to/script.gd`.
- If the repo includes GUT or GdUnit4 tests, run the project's test runner headlessly and report exact pass/fail counts.
- **Honesty rule:** Headless CLI validates script parsing, resource loading, and unit logic—it does **not** visually verify shaders, frame pacing, or hand-feel. Always state clearly what was verified headlessly vs what needs an interactive playtest in the Godot editor.

## 6. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Root Prevention |
|---|---|---|
| Multiplying `velocity * delta` before `move_and_slide()` | Character crawls at 1/60th speed | Multiply only acceleration/gravity by `delta`; pass raw `velocity` to `move_and_slide()`. |
| Shared `ShaderMaterial` flash | Hitting one enemy flashes all enemies white | Set `resource_local_to_scene = true` or duplicate material per instance in `_ready()`. |
| Fragile `get_node("../../...")` | Moving a UI or enemy node crashes the game | Enforce signal-up / call-down and `@export` node references with `assert()`. |
| Stuck `Engine.time_scale` | Game stays in slow motion after death/retry | Guard hitstop with cleanup on `_exit_tree()` / scene transition, or freeze only combatants. |
| Broken `.tscn` `uid`/`sub_resource` edit | Scene fails to open in Godot editor | Read `.tscn` completely first; preserve `load_steps`, `uid`, and IDs; verify with `--headless --quit`. |
| Physics logic in `_process()` | Jump height changes between 60Hz and 144Hz monitors | Move all kinematic, collision, and timer physics strictly into `_physics_process(delta)`. |
| Confused collision layer vs mask | Projectiles hit shooter or ignore walls | Read `[layer_names]` in `project.godot`; map `layer` (identity) and `mask` (targets) explicitly. |
| Untyped dynamic calls | Silent typos only explode mid-boss-fight | Use strict static typing across variables, signals, arrays, and function return types. |

## 7. Verification Checklist & Playtest Handoff

Before closing any Godot 4 task, verify:
- [ ] `project.godot` version, renderer, input map, autoloads, and layer names inspected before editing.
- [ ] All modified `.gd` scripts use strict static types, `@export` tuning knobs, and signal-up/call-down hygiene.
- [ ] Physics runs exclusively in `_physics_process(delta)` with correct collision layers/masks.
- [ ] Headless CLI check (`godot --headless --path . --quit` / `--check-only`) executed when binary is available (or explicitly noted if `godot` is not installed).
- [ ] Playtest handoff lists exact modified files, controls to test, `@export` parameters exposed for feel tuning, and any visual/feel checks still needing live editor verification.

See [Extended Playbook & Checklists](./references/playbook.md) for typed GDScript 4 templates (platformer feel controller, camera trauma, safe hitstop), shader checklists, asset-pipeline notes with `image-generator`, and headless CLI recipes.
