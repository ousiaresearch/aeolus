# Godot Craft — Extended Playbook & Checklists

Companion reference for [`SKILL.md`](../SKILL.md). Provides production-ready typed GDScript 4 patterns (platformer movement with coyote time & jump buffer, squared camera trauma, safe hitstop), collision layer/mask templates, shader/renderer compatibility checklists, headless CLI verification recipes, and `image-generator` asset-pipeline guidance.

## 1. Project Discovery & Headless CLI Validation Matrix

| Check | Command | What It Catches |
|---|---|---|
| Godot binary & version | `godot --version 2>/dev/null \|\| godot4 --version 2>/dev/null \|\| echo "missing"` | Confirms exact 4.x minor version (API differences between 4.1, 4.2, 4.3, 4.4). |
| Project settings snapshot | `head -n 120 project.godot` | Renderer backend, `InputMap` actions, `Autoload` singletons, `[layer_names]`. |
| Headless project boot check | `godot --headless --path . --quit 2>&1 \| tail -n 80` | Broken `ext_resource` paths, missing scripts, autoload errors, syntax failures. |
| Single-script parse check | `godot --headless --path . --check-only -s res://scripts/player.gd` | Static typing errors, unknown identifiers, invalid signal/method signatures. |
| Locate fragile node paths | `grep -rn 'get_node("\.\.' scripts/ scenes/ 2>/dev/null \|\| true` | Finds brittle upward parent lookups that should become signals or `@export` refs. |
| Locate unsafe time_scale writes | `grep -rn 'time_scale' scripts/ 2>/dev/null \|\| true` | Audits hitstop / slow-mo code to verify guaranteed reset to `1.0`. |

## 2. Typed GDScript 4 Reference Patterns

### A. Crisp 2D Platformer Controller (Coyote Time + Jump Buffer + Variable Jump)
Drop-in reference showing Godot 4 static typing, `@export_group`, `_physics_process` discipline, and zero `velocity * delta` bugs:

```gdscript
class_name PlayerController2D
extends CharacterBody2D

signal jumped
signal landed(impact_speed: float)

@export_group("Movement")
@export var max_speed: float = 240.0
@export var ground_accel: float = 1800.0
@export var ground_friction: float = 2100.0
@export var air_accel: float = 1200.0

@export_group("Jump & Feel")
@export var jump_velocity: float = -420.0
@export var gravity_rise: float = 1150.0
@export var gravity_fall: float = 1550.0
@export var jump_cut_multiplier: float = 0.45
@export var coyote_duration: float = 0.11
@export var jump_buffer_duration: float = 0.12

var _coyote_timer: float = 0.0
var _jump_buffer_timer: float = 0.0
var _was_on_floor: bool = false

func _physics_process(delta: float) -> void:
	var on_floor: bool = is_on_floor()
	if on_floor:
		if not _was_on_floor:
			landed.emit(absf(velocity.y))
		_coyote_timer = coyote_duration
	else:
		_coyote_timer = maxf(0.0, _coyote_timer - delta)

	if Input.is_action_just_pressed(&"jump"):
		_jump_buffer_timer = jump_buffer_duration
	else:
		_jump_buffer_timer = maxf(0.0, _jump_buffer_timer - delta)

	if _jump_buffer_timer > 0.0 and _coyote_timer > 0.0:
		velocity.y = jump_velocity
		_coyote_timer = 0.0
		_jump_buffer_timer = 0.0
		jumped.emit()

	if Input.is_action_just_released(&"jump") and velocity.y < 0.0:
		velocity.y *= jump_cut_multiplier

	var input_x: float = Input.get_axis(&"move_left", &"move_right")
	var accel: float = ground_accel if on_floor else air_accel
	if not is_zero_approx(input_x):
		velocity.x = move_toward(velocity.x, input_x * max_speed, accel * delta)
	elif on_floor:
		velocity.x = move_toward(velocity.x, 0.0, ground_friction * delta)

	var grav: float = gravity_rise if velocity.y < 0.0 else gravity_fall
	velocity.y += grav * delta

	_was_on_floor = on_floor
	move_and_slide()
```

### B. Squared Camera Trauma (Visual-Only in `_process`)
```gdscript
class_name TraumaCamera2D
extends Camera2D

@export var max_offset: Vector2 = Vector2(14.0, 10.0)
@export var max_roll_rad: float = 0.04
@export var trauma_decay: float = 2.4

var _trauma: float = 0.0

func add_trauma(amount: float) -> void:
	_trauma = clampf(_trauma + amount, 0.0, 1.0)

func _process(delta: float) -> void:
	if _trauma <= 0.0:
		offset = Vector2.ZERO
		rotation = 0.0
		return
	var shake: float = _trauma * _trauma
	offset = Vector2(
		randf_range(-1.0, 1.0) * max_offset.x * shake,
		randf_range(-1.0, 1.0) * max_offset.y * shake
	)
	rotation = randf_range(-1.0, 1.0) * max_roll_rad * shake
	_trauma = maxf(0.0, _trauma - trauma_decay * delta)
```

### C. Safe Hitstop Guard (Zero Stuck `time_scale`)
Always restore `Engine.time_scale = 1.0` inside `_exit_tree()` as well as after the real-time timer (`create_timer(duration, true, false, true)` — fourth argument `ignore_time_scale = true` is crucial in Godot 4!):

```gdscript
func trigger_hitstop(duration_sec: float = 0.045, scale: float = 0.05) -> void:
	Engine.time_scale = clampf(scale, 0.01, 1.0)
	await get_tree().create_timer(duration_sec, true, false, true).timeout
	if is_inside_tree():
		Engine.time_scale = 1.0

func _exit_tree() -> void:
	Engine.time_scale = 1.0
```

## 3. Recommended Collision Layer & Mask Architecture

Keep layer numbering consistent in `project.godot` under `[layer_names]` and document every actor's bit contract:

| Layer # | Name | Typical Mask (What It Collides/Detects) | Notes |
|---|---|---|---|
| 1 | `world` | None (static) | TileMapLayer / StaticBody geometry. |
| 2 | `player` | `world` (1), `enemy_hurtbox` or `pickup` | Keep player body separate from soft hurtboxes so knockback does not jam movement. |
| 3 | `enemy` | `world` (1), `enemy` (3) optional | Avoid putting enemy hurtboxes on player-solid layer if player can dash through enemies. |
| 4 | `player_projectile` | `world` (1), `enemy` (3) | Never mask `player` (2) so shots cannot collide with the shooter. |
| 5 | `enemy_projectile` | `world` (1), `player` (2) | Never mask `enemy` (3) unless friendly fire is intentional. |
| 6 | `interactable` | `player` (2) (`Area2D` trigger) | Doors, chests, NPC talk zones; `monitoring = true`, `monitorable = true`. |

## 4. Renderer & Shader Debugging Checklist

- **Unique per-instance shader state:** If two sprites share a `.tres` `ShaderMaterial`, changing `flash_amount` updates all of them simultaneously. Fix via `resource_local_to_scene = true` in the `.tres` or `material = material.duplicate()` in `_ready()`.
- **Compatibility renderer (`gl_compatibility` / WebGL2):** Avoid `Forward+`-only features (`SDFGI`, compute shaders, `hint_screen_texture` quirks without mipmap checks). Test shader compilation under the exact renderer listed in `project.godot`.
- **2D pixel-art crispness:** Set `CanvasItem -> Texture -> Filter` to `Nearest` (or project default `textures/canvas_textures/default_texture_filter=0`), keep camera zoom to integer multiples when possible, and avoid sub-pixel font/sprite scaling blur.
- **Audio bus polish:** Route SFX, Music, and UI to dedicated AudioBuses (`default_bus_layout.tres`) and apply small `pitch_scale` jitter (`0.93..1.07`) on repeated impact/footstep sounds.

## 5. Pairing with `aeolus-gamedev` & `image-generator`

- **Rapid feel & level iteration:** Delegate focused playable-prototype sprints, shader experiments, or boss-pattern tuning to the **`aeolus-gamedev`** subagent with concrete file paths and scope boundaries.
- **Zero-key sprite & texture creation:** Use Antigravity's native **`image-generator`** subagent for concept art, tileset mockups, HUD icons, and character sheets:
  1. Specify exact style, palette, silhouette readability, lighting direction, and solid background color in the prompt so downstream cropping/transparency extraction is clean.
  2. Save generated PNGs into a clean repo path (e.g., `res://assets/sprites/` or `res://assets/textures/`).
  3. Remind the user (or verify `.import` presets) to configure `Nearest` filtering and disable mipmaps/lossy compression for crisp pixel-art assets.

## 6. Playtest Handoff Checklist

When finishing any Godot 4 change, hand off with:
- [ ] **Files Modified:** Exact `.gd`, `.tscn`, `.tres`, `.gdshader`, and `project.godot` paths.
- [ ] **Automated Checks Run:** Output of `godot --headless --path . --quit` / `--check-only` / unit tests (or note if `godot` binary was absent on host).
- [ ] **Controls & Test Flow:** Exact input actions and reproduction steps to playtest the feature or bug fix in the Godot editor.
- [ ] **Tunable `@export` Knobs:** List newly exposed Inspector variables and their default values.
- [ ] **Unverified Visual/Feel Items:** Honestly flag shaders, audio mix, frame pacing, or controller feel requiring live human playtest.
