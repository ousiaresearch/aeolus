import { describe, expect, it } from "bun:test";
import { buildLivingWorldsEngineScript, LIVING_WORLDS_META, type WorldId } from "../src/remote/livingWorldsEngine";

const ALL_WORLD_IDS: WorldId[] = [
  "far-watch",
  "nouns-square",
  "orrery-1911",
  "wind-atlas",
  "scriptorium",
  "rain-greenhouse",
  "meadow-32",
  "field-instrument",
];

interface DrawStats {
  fillRect: number;
  arc: number;
  stroke: number;
  beginPath: number;
  moveTo: number;
  lineTo: number;
  fillText: number;
  fill: number;
  clearRect: number;
  drawImage: number;
  texts: string[];
  total: number;
}

function createMockCanvas(width = 1440, height = 900) {
  const stats: DrawStats = {
    fillRect: 0,
    arc: 0,
    stroke: 0,
    beginPath: 0,
    moveTo: 0,
    lineTo: 0,
    fillText: 0,
    fill: 0,
    clearRect: 0,
    drawImage: 0,
    texts: [],
    total: 0,
  };

  const bump = (k: keyof Omit<DrawStats, "texts" | "total">) => {
    stats[k] += 1;
    stats.total += 1;
  };

  const reset = () => {
    stats.fillRect = 0;
    stats.arc = 0;
    stats.stroke = 0;
    stats.beginPath = 0;
    stats.moveTo = 0;
    stats.lineTo = 0;
    stats.fillText = 0;
    stats.fill = 0;
    stats.clearRect = 0;
    stats.drawImage = 0;
    stats.texts = [];
    stats.total = 0;
  };

  const makeGrad = () => ({ addColorStop: () => {} });

  const ctx: Record<string, unknown> = {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "12px sans-serif",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    setTransform: () => {},
    setLineDash: () => {},
    clip: () => {},
    closePath: () => {},
    createLinearGradient: makeGrad,
    createRadialGradient: makeGrad,
    clearRect: () => bump("clearRect"),
    fillRect: () => bump("fillRect"),
    strokeRect: () => bump("stroke"),
    beginPath: () => bump("beginPath"),
    moveTo: () => bump("moveTo"),
    lineTo: () => bump("lineTo"),
    quadraticCurveTo: () => bump("lineTo"),
    bezierCurveTo: () => bump("lineTo"),
    ellipse: () => bump("arc"),
    arc: () => bump("arc"),
    fill: () => bump("fill"),
    stroke: () => bump("stroke"),
    drawImage: () => bump("drawImage"),
    fillText: (text: string) => {
      bump("fillText");
      stats.texts.push(String(text));
    },
  };

  const canvas = {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    getBoundingClientRect: () => ({ width, height, left: 0, top: 0 }),
    getContext: (type: string) => (type === "2d" ? ctx : null),
  };

  return { canvas, ctx, stats, reset };
}

function loadEngine(opts?: { hidden?: boolean; dpr?: number; imageSpy?: (src: string) => void }) {
  const script = buildLivingWorldsEngineScript();
  const rafQueue = new Map<number, (ts: number) => void>();
  let nextRafId = 1;
  let cancelledRaf = 0;
  const listeners = new Map<string, Set<() => void>>();

  const doc = {
    hidden: Boolean(opts?.hidden),
    createElement: (tag: string) => {
      if (tag === "canvas") return createMockCanvas(320, 180).canvas;
      return {};
    },
    addEventListener: (evt: string, fn: () => void) => {
      if (!listeners.has(evt)) listeners.set(evt, new Set());
      listeners.get(evt)!.add(fn);
    },
    removeEventListener: (evt: string, fn: () => void) => {
      listeners.get(evt)?.delete(fn);
    },
  };

  class MockImage {
    complete = false;
    naturalWidth = 0;
    private _src = "";
    set src(val: string) {
      this._src = val;
      opts?.imageSpy?.(val);
    }
    get src() {
      return this._src;
    }
  }

  const fakeWindow: Record<string, unknown> = {
    devicePixelRatio: opts?.dpr ?? 2,
    document: doc,
    Image: MockImage,
    requestAnimationFrame: (cb: (ts: number) => void) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      if (rafQueue.delete(id)) cancelledRaf += 1;
    },
  };

  const factory = new Function("window", script);
  factory(fakeWindow);

  const api = fakeWindow.AeolusWorlds as {
    create: (canvas: unknown, options: Record<string, unknown>) => any;
    getWorldMeta: (id: string) => any;
    listWorlds: () => any[];
    renderPreview: (canvas: unknown, worldId: string, options?: Record<string, unknown>) => void;
  };

  return {
    script,
    api,
    doc,
    rafQueue,
    listeners,
    getCancelledCount: () => cancelledRaf,
  };
}

describe("Living Worlds Canvas Engine (v0.3.0)", () => {
  it("builds valid ES2020 script with no eval, innerHTML, or external URLs", () => {
    const script = buildLivingWorldsEngineScript();
    expect(script.length).toBeGreaterThan(10_000);
    expect(() => new Function(script)).not.toThrow();
    expect(script).not.toMatch(/\beval\s*\(/);
    expect(script).not.toMatch(/\.innerHTML\b/);
    expect(script).not.toMatch(/https?:\/\//i);
    expect(LIVING_WORLDS_META.map((w) => w.id)).toEqual(ALL_WORLD_IDS);
  });

  it("exposes window.AeolusWorlds metadata for all 8 worlds", () => {
    const { api } = loadEngine();
    expect(api).toBeDefined();
    expect(api.listWorlds().map((w) => w.id)).toEqual(ALL_WORLD_IDS);
    for (const id of ALL_WORLD_IDS) {
      const meta = api.getWorldMeta(id);
      expect(meta.id).toBe(id);
      expect(typeof meta.name).toBe("string");
      expect(["dark", "light", "adaptive"]).toContain(meta.mode);
      expect(typeof meta.subtitle).toBe("string");
      expect(typeof meta.hasSkyScrubber).toBe("boolean");
      expect(typeof meta.hasWeather).toBe("boolean");
    }
    expect(api.getWorldMeta("nonexistent-world").id).toBe("far-watch");
  });

  it("renders every world across dark/paper themes and idle/working/celebrating states", () => {
    const { api, rafQueue } = loadEngine();
    const fixedNow = Date.UTC(2026, 11, 19, 3, 15, 0);
    const themes = ["dark", "paper"] as const;
    const statuses = ["idle", "working", "celebrating"] as const;

    for (const worldId of ALL_WORLD_IDS) {
      const { canvas, stats, reset } = createMockCanvas(1440, 900);
      const engine = api.create(canvas, {
        worldId,
        reducedMotion: true,
        isMobile: false,
      });

      // Reduced motion must never schedule a RAF loop
      expect(rafQueue.size).toBe(0);

      for (const theme of themes) {
        for (const status of statuses) {
          reset();
          engine.setState({
            theme,
            status,
            agents: [
              { id: "ag-1", name: "Scout", state: status, pool: "research" },
              { id: "ag-2", name: "Forge", state: "working", pool: "code" },
            ],
            lat: 39.45,
            lon: -75.72,
            showLabels: true,
            weather: {
              windSpeedKmh: 18,
              windDirectionDeg: 245,
              cloudCover: 0.4,
              precipitationMm: 0,
              isRaining: false,
              isSnowing: false,
              isDay: false,
            },
          });
          engine.renderOnce(fixedNow);

          expect(stats.fillRect).toBeGreaterThanOrEqual(1);
          if (worldId === "field-instrument") {
            expect(stats.stroke).toBeGreaterThanOrEqual(2);
          } else {
            expect(stats.total).toBeGreaterThan(25);
          }
        }
      }

      engine.destroy();
    }
  });

  it("renders crisp gallery thumbnails via renderPreview for all 8 worlds", () => {
    const { api } = loadEngine();
    const fixedNow = Date.UTC(2026, 11, 19, 3, 30, 0);
    for (const worldId of ALL_WORLD_IDS) {
      const { canvas, stats } = createMockCanvas(320, 180);
      api.renderPreview(canvas, worldId, { theme: "dark", nowMs: fixedNow });
      expect(stats.fillRect).toBeGreaterThanOrEqual(1);
      if (worldId !== "field-instrument") {
        expect(stats.total).toBeGreaterThan(20);
      } else {
        expect(stats.stroke).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("reacts to weather (isRaining / isSnowing) on rain-greenhouse and wind-atlas", () => {
    const { api } = loadEngine();
    const fixedNow = Date.UTC(2026, 11, 19, 14, 0, 0);
    const { canvas, stats, reset } = createMockCanvas(1440, 900);
    const engine = api.create(canvas, { worldId: "rain-greenhouse", reducedMotion: true });

    reset();
    engine.setState({
      weather: { windSpeedKmh: 8, windDirectionDeg: 180, cloudCover: 0.1, precipitationMm: 0, isRaining: false, isSnowing: false, isDay: true },
    });
    engine.renderOnce(fixedNow);
    const dryDraws = stats.total;

    reset();
    engine.setState({
      weather: { windSpeedKmh: 28, windDirectionDeg: 220, cloudCover: 0.95, precipitationMm: 6.2, isRaining: true, isSnowing: false, isDay: true },
    });
    engine.renderOnce(fixedNow);
    const rainDraws = stats.total;
    expect(rainDraws).toBeGreaterThan(dryDraws + 80);

    reset();
    engine.setState({
      weather: { windSpeedKmh: 16, windDirectionDeg: 310, cloudCover: 0.9, precipitationMm: 2.0, isRaining: false, isSnowing: true, isDay: false },
    });
    engine.renderOnce(fixedNow);
    expect(stats.arc).toBeGreaterThan(50);

    engine.destroy();
  });

  it("caps DPR on desktop/mobile, stops RAF on field-instrument & document.hidden, and cross-fades cleanly", () => {
    const { api, doc, rafQueue, listeners, getCancelledCount } = loadEngine({ dpr: 3 });
    const events: any[] = [];
    const { canvas, stats, reset } = createMockCanvas(390, 844);

    const engine = api.create(canvas, {
      worldId: "far-watch",
      reducedMotion: false,
      isMobile: true,
      onWorldEvent: (evt: any) => events.push(evt),
    });

    // Mobile DPR capped at 1.5
    expect(canvas.width).toBe(Math.round(390 * 1.5));
    expect(canvas.height).toBe(Math.round(844 * 1.5));
    expect(rafQueue.size).toBe(1);

    // Cross-fade into orrery-1911
    reset();
    engine.setWorld("orrery-1911");
    expect(events.some((e) => e.type === "world-changed" && e.worldId === "orrery-1911")).toBe(true);
    engine.renderOnce(Date.now() + 200);
    expect(stats.total).toBeGreaterThan(20);
    // Complete fade
    engine.renderOnce(Date.now() + 900);

    // Pointer updates & ripple
    engine.setPointer(180, 260, true);
    engine.renderOnce(Date.now() + 950);

    // Hidden tab pauses RAF
    doc.hidden = true;
    listeners.get("visibilitychange")?.forEach((fn) => fn());
    expect(getCancelledCount()).toBeGreaterThanOrEqual(1);
    expect(rafQueue.size).toBe(0);

    // Restoring tab on field-instrument keeps RAF idle (0% CPU)
    doc.hidden = false;
    engine.setWorld("field-instrument");
    engine.renderOnce(Date.now() + 1800);
    expect(rafQueue.size).toBe(0);

    engine.destroy();
    expect(listeners.get("visibilitychange")?.size ?? 0).toBe(0);
  });

  it("produces deterministic far-watch output, accepts server sky snapshots, and sanitizes spritePack URLs", () => {
    const loadedSrcs: string[] = [];
    const { api } = loadEngine({ imageSpy: (src) => loadedSrcs.push(src) });
    const fixedNow = Date.UTC(2026, 11, 19, 3, 0, 0);
    const { canvas, stats, reset } = createMockCanvas(1440, 900);

    const engine = api.create(canvas, { worldId: "far-watch", reducedMotion: true });
    reset();
    engine.renderOnce(fixedNow);
    const run1 = { ...stats, texts: [...stats.texts] };

    reset();
    engine.renderOnce(fixedNow);
    expect(stats.total).toBe(run1.total);
    expect(stats.texts).toEqual(run1.texts);
    expect(run1.texts).toContain("N");
    expect(run1.texts).toContain("S");

    // Server sky payload override with custom constellation & noggles
    reset();
    engine.setState({
      sky: {
        stars: Array.from({ length: 14 }, (_, i) => ({
          id: i,
          name: `TestStar${i}`,
          ra: i * 15,
          dec: 35 + (i % 5) * 4,
          mag: 0.8 + (i % 3) * 0.6,
          bv: 0.1,
        })),
        constellations: [{ id: "aeolus", name: "AEOLUS", lines: [[0, 1], [1, 2], [2, 3]] }],
        moon: { altDeg: 45, azDeg: 180, phaseFraction: 0.25 },
        planets: [{ id: "saturn", eclLonDeg: 350, altDeg: 35, azDeg: 200 }],
        nogglesByAgent: { "ag-1": { frame: "#14B8A6", bg: "#0F172A" } },
      },
      skyOffsetMinutes: 0,
      agents: [{ id: "ag-1", name: "Aeolus", state: "working" }],
    });
    engine.renderOnce(fixedNow);
    expect(stats.total).toBeGreaterThan(40);

    // Scrubber rotates sky safely (daylight offset +720)
    reset();
    engine.setState({ skyOffsetMinutes: 720 });
    engine.renderOnce(fixedNow);
    expect(stats.total).toBeGreaterThan(20);

    // meadow-32 spritePack rejects javascript: and allows data:image / relative path
    engine.setWorld("meadow-32");
    engine.setState({
      spritePack: ["javascript:alert(1)", "/sprites/sprout.png", "data:image/png;base64,AAAA"],
    });
    engine.renderOnce(fixedNow);
    expect(loadedSrcs).toEqual(["/sprites/sprout.png", "data:image/png;base64,AAAA"]);

    engine.destroy();
  });
});
