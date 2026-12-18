# Web Arcade — Extended Playbook & Checklists

Companion reference to [`SKILL.md`](../SKILL.md). Contains drop-in simulation/render scaffolds, procedural WebAudio synthesizer recipes, zero-GC object pools, responsive CSS rules, and live QA checklists for HTML5 Canvas/WebAudio micro-games.

---

## 1. Fixed-Timestep & High-DPI Canvas Scaffold

Use this baseline loop to guarantee identical physics across 60Hz, 120Hz, and 144Hz monitors while surviving background-tab pauses cleanly:

```javascript
const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.1;
const MAX_SUBSTEPS = 5;
const WORLD_W = 960;
const WORLD_H = 540;

export function createCanvasView(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  let dpr = 1;
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    scale = Math.min(rect.width / WORLD_W, rect.height / WORLD_H);
    offsetX = (rect.width - WORLD_W * scale) * 0.5;
    offsetY = (rect.height - WORLD_H * scale) * 0.5;
  }

  function toWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - offsetX) / scale,
      y: (clientY - rect.top - offsetY) / scale,
    };
  }

  function beginFrame(clearColor = "#0b0f17") {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = clearColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);
    ctx.beginPath();
    ctx.rect(0, 0, WORLD_W, WORLD_H);
    ctx.clip();
  }

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  return { ctx, resize, toWorld, beginFrame, destroy: () => ro.disconnect() };
}

export function startLoop({ onStep, onRender, onPause }) {
  let rafId = 0;
  let lastTs = performance.now();
  let accumulator = 0;
  let paused = false;

  const handleVisibility = () => {
    if (document.hidden) {
      paused = true;
      onPause?.();
    } else {
      lastTs = performance.now();
      accumulator = 0;
    }
  };
  document.addEventListener("visibilitychange", handleVisibility);

  function frame(now) {
    rafId = requestAnimationFrame(frame);
    const frameDt = Math.min((now - lastTs) / 1000, MAX_FRAME_DT);
    lastTs = now;

    if (!paused) {
      accumulator += frameDt;
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
        onStep(FIXED_DT);
        accumulator -= FIXED_DT;
        steps += 1;
      }
      if (steps === MAX_SUBSTEPS) accumulator = 0;
    }
    onRender(accumulator / FIXED_DT);
  }

  rafId = requestAnimationFrame(frame);
  return {
    setPaused(next) {
      paused = Boolean(next);
      if (!paused) {
        lastTs = performance.now();
        accumulator = 0;
      }
    },
    stop() {
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", handleVisibility);
    },
  };
}
```

### Deterministic Seeded PRNG (`mulberry32`)
Keep randomness reproducible for replay testing and automated QA:

```javascript
export function createRng(seed = 0x9e3779b9) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
```

---

## 2. Procedural WebAudio Synthesizer Module

Zero external audio files, clean gesture unlock, master compressor preventing clipping, and persistent mute state:

```javascript
export function createSynthAudio(storageKey = "arcade_muted") {
  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;

  try {
    muted = localStorage.getItem(storageKey) === "1";
  } catch {
    muted = false;
  }

  function unlock() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      ctx = new AudioCtx();
      master = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 8;
      master.gain.value = muted ? 0 : 0.35;
      master.connect(comp);
      comp.connect(ctx.destination);

      // Reusable 0.5s white-noise buffer for percussion/impacts
      const len = Math.floor(ctx.sampleRate * 0.5);
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i += 1) ch[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return true;
  }

  function setMuted(next) {
    muted = Boolean(next);
    if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.35, ctx.currentTime, 0.01);
    try {
      localStorage.setItem(storageKey, muted ? "1" : "0");
    } catch {
      // ignore storage failure in private windows
    }
  }

  function playTone({ type = "triangle", f0 = 440, f1 = 220, dur = 0.12, gain = 0.25 } = {}) {
    if (muted || !ctx || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(gain, t + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(env);
    env.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  function playNoise({ cutoff = 900, dur = 0.14, gain = 0.3 } = {}) {
    if (muted || !ctx || ctx.state !== "running" || !noiseBuffer) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff, t);
    filter.frequency.exponentialRampToValueAtTime(120, t + dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(env);
    env.connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  return {
    unlock,
    isMuted: () => muted,
    toggleMute: () => setMuted(!muted),
    sfx: {
      jump: () => playTone({ type: "square", f0: 240, f1: 540, dur: 0.11, gain: 0.18 }),
      pickup: () => {
        playTone({ type: "triangle", f0: 587, f1: 880, dur: 0.08, gain: 0.22 });
        setTimeout(() => playTone({ type: "triangle", f0: 880, f1: 1175, dur: 0.1, gain: 0.2 }), 45);
      },
      hit: () => {
        playNoise({ cutoff: 1400, dur: 0.16, gain: 0.35 });
        playTone({ type: "sawtooth", f0: 160, f1: 48, dur: 0.18, gain: 0.25 });
      },
      uiClick: () => playTone({ type: "sine", f0: 660, f1: 440, dur: 0.04, gain: 0.14 }),
    },
  };
}
```

---

## 3. Zero-GC Particle Pool & Game-Feel Tuning Matrix

Pre-allocate particle slots at startup to eliminate garbage-collection stutters:

```javascript
export function createParticlePool(capacity = 256) {
  const pool = Array.from({ length: capacity }, () => ({
    active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 3, color: "#fff",
  }));
  let cursor = 0;

  return {
    spawn(x, y, vx, vy, maxLife, size, color) {
      const p = pool[cursor];
      cursor = (cursor + 1) % capacity;
      p.active = true;
      p.x = x; p.y = y; p.vx = vx; p.vy = vy;
      p.life = maxLife; p.maxLife = maxLife; p.size = size; p.color = color;
    },
    update(dt, drag = 0.94) {
      for (let i = 0; i < capacity; i += 1) {
        const p = pool[i];
        if (!p.active) continue;
        p.life -= dt;
        if (p.life <= 0) { p.active = false; continue; }
        p.vx *= drag; p.vy *= drag;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
    },
    render(ctx) {
      for (let i = 0; i < capacity; i += 1) {
        const p = pool[i];
        if (!p.active) continue;
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
      }
      ctx.globalAlpha = 1;
    },
    clear() {
      for (let i = 0; i < capacity; i += 1) pool[i].active = false;
    },
  };
}
```

### Game-Feel Tuning Reference

| Lever | Action / Arcade Sweet Spot | Symptom If Too Low | Symptom If Too High |
|---|---|---|---|
| Hitstop (impact freeze) | `30–55 ms` (2–3 ticks) | Hits feel floaty or weightless | Gameplay feels laggy or stuttery |
| Screen-shake trauma decay | `2.5–3.5 / sec`, max `8–14 px` | Impacts lack visceral punch | Motion sickness; obscured hazards |
| Jump / action input buffer | `80–110 ms` (5–7 ticks) | Early taps feel "eaten" | Unintended delayed actions |
| Coyote time | `80–100 ms` (5–6 ticks) | Unfair ledge drops | Player visibly walks on air |
| Game-Over restart lockout | `250–350 ms` | Accidental skip of final score | Restart feels sluggish |

---

## 4. Responsive Shell CSS & Mobile Ergonomics

```css
html, body {
  margin: 0;
  height: 100%;
  overflow: hidden;
  background: #090d14;
  color: #f3f6fb;
  font-family: system-ui, -apple-system, sans-serif;
}
#stage {
  position: relative;
  width: 100vw;
  height: 100dvh;
  display: grid;
  place-items: center;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
#game-canvas {
  width: 100%;
  height: 100%;
  display: block;
}
```

Always use `100dvh` (dynamic viewport height) so mobile browser URL bars never push bottom touch buttons off-screen.

---

## 5. Live `aeolus_browser` QA Protocol

Execute this exact verification sequence before shipping:

1. **Boot & Static Integrity:**
   - Start local loopback server (`python3 -m http.server 8765 --bind 127.0.0.1 --directory <dir>`).
   - Navigate via `aeolus_browser` to `http://127.0.0.1:8765/`.
   - Inspect console messages and network responses: assert `0` console errors, `0` uncaught exceptions, `0` failed requests.
2. **State-Machine & Input Smoke Test:**
   - Verify Title screen displays clear start prompt and mute button; capture `qa-title.png`.
   - Trigger start via `Space` or canvas click; verify simulation transitions to `PLAYING` and audio unlock does not throw.
   - Hold movement keys or dispatch pointer drags for ~1.5s; verify player coordinates/score change and canvas redraws cleanly; capture `qa-play.png`.
   - Verify Pause (`P` or `Escape`) freezes timers and resumes cleanly without physics jump.
   - Trigger `GAME_OVER` (or debug hook if exposed behind query param `?qa=1`), verify score + best score render, wait `300ms`, press restart, and confirm entities/score reset cleanly; capture `qa-gameover.png`.
3. **Mobile Viewport Check (`390x844`):**
   - Resize viewport to `390x844`, reload, confirm no horizontal scrollbar (`document.documentElement.scrollWidth <= window.innerWidth`), confirm touch controls do not overlap HUD counters, capture `qa-mobile.png`.
4. **Visual Inspection:**
   - Call `read_file` on every captured PNG to verify contrast, crisp HiDPI rendering, typography legibility, and zero visual overlap.
   - Shut down the local HTTP server and remove temporary QA screenshots from the deliverable directory before final handoff.
