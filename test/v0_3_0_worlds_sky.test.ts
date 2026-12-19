import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BRIGHT_STARS,
  CONSTELLATION_LINES,
  computePlanetaryPositions,
  equatorialToHorizontal,
  generateNogglesSpec,
  gmstDeg,
  julianDate,
  lstDeg,
  moonPositionAndPhase,
  spectralColorFromBv,
  sunAltitude,
  sunPosition,
  timezoneFallbackCoords,
} from "../src/store/skyMath.js";
import {
  BUILTIN_WORLDS,
  DEFAULT_WORLD_ID,
  SAFE_WORLD_ID_RE,
  applyWorldCommand,
  clearWorldWeatherCache,
  fetchWorldWeather,
  getWorldsSnapshot,
  getWorldsStatePath,
  installWorldFromGitSpec,
  installWorldFromLocalDir,
  listAvailableWorlds,
  loadWorldsState,
  removeInstalledWorld,
  resolveWorldSpritePack,
  roundWorldCoord,
} from "../src/store/worlds.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "aeolus-worlds-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearWorldWeatherCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("skyMath astronomy & ephemeris engine", () => {
  test("Julian Date and sidereal time match J2000 reference", () => {
    const j2000 = new Date("2000-01-01T12:00:00Z");
    expect(julianDate(j2000)).toBeCloseTo(2451545.0, 6);
    const gmst = gmstDeg(2451545.0);
    expect(gmst).toBeGreaterThanOrEqual(0);
    expect(gmst).toBeLessThan(360);
    expect(gmst).toBeCloseTo(280.4606, 2);
    expect(lstDeg(2451545.0, -75)).toBeCloseTo(205.4606, 2);
  });

  test("Polaris altitude matches observer latitude within 1.5° in NH and sits below horizon in Sydney", () => {
    const polaris = BRIGHT_STARS.find((s) => s.id === "polaris");
    expect(polaris).toBeDefined();
    const date = new Date("2025-06-15T04:00:00Z");
    const jd = julianDate(date);

    const northCities = [
      { name: "Middletown, DE", lat: 39.45, lon: -75.72 },
      { name: "London", lat: 51.51, lon: -0.13 },
      { name: "Reykjavik", lat: 64.15, lon: -21.94 },
    ];
    for (const city of northCities) {
      const { altDeg, azDeg } = equatorialToHorizontal(
        polaris!.raDeg,
        polaris!.decDeg,
        city.lat,
        lstDeg(jd, city.lon),
      );
      expect(Math.abs(altDeg - city.lat)).toBeLessThanOrEqual(1.5);
      // Azimuth near true north (within 5° of 0°/360°).
      const northOffset = Math.min(azDeg, 360 - azDeg);
      expect(northOffset).toBeLessThanOrEqual(5);
    }

    const sydney = equatorialToHorizontal(
      polaris!.raDeg,
      polaris!.decDeg,
      -33.87,
      lstDeg(jd, 151.21),
    );
    expect(sydney.altDeg).toBeLessThan(-32);
  });

  test("BRIGHT_STARS has unique IDs and all 22 CONSTELLATION_LINES resolve with zero dangling refs", () => {
    expect(BRIGHT_STARS.length).toBeGreaterThanOrEqual(100);
    expect(BRIGHT_STARS.length).toBeLessThanOrEqual(140);
    const starIds = new Set<string>();
    for (const s of BRIGHT_STARS) {
      expect(starIds.has(s.id)).toBe(false);
      starIds.add(s.id);
      expect(s.raDeg).toBeGreaterThanOrEqual(0);
      expect(s.raDeg).toBeLessThan(360);
      expect(s.decDeg).toBeGreaterThanOrEqual(-90);
      expect(s.decDeg).toBeLessThanOrEqual(90);
      expect(Number.isFinite(s.mag)).toBe(true);
    }

    expect(CONSTELLATION_LINES.length).toBe(22);
    for (const c of CONSTELLATION_LINES) {
      expect(c.edges.length).toBeGreaterThan(0);
      for (const [a, b] of c.edges) {
        expect(starIds.has(a)).toBe(true);
        expect(starIds.has(b)).toBe(true);
      }
    }
  });

  test("Sun phase reports day at local solar noon and night at local midnight in June & December", () => {
    // At lon = 0°, solar noon is ~12:00Z and solar midnight is ~00:00Z.
    const junNoon = sunAltitude(new Date("2025-06-21T12:00:00Z"), 40, 0);
    const junNight = sunAltitude(new Date("2025-06-21T00:00:00Z"), 40, 0);
    expect(junNoon.phase).toBe("day");
    expect(junNoon.altDeg).toBeGreaterThan(70);
    expect(junNight.phase).toBe("night");
    expect(junNight.altDeg).toBeLessThan(-18);

    const decNoon = sunAltitude(new Date("2025-12-21T12:00:00Z"), 40, 0);
    const decNight = sunAltitude(new Date("2025-12-21T00:00:00Z"), 40, 0);
    expect(decNoon.phase).toBe("day");
    expect(decNoon.altDeg).toBeGreaterThan(20);
    expect(decNight.phase).toBe("night");
    expect(decNight.altDeg).toBeLessThan(-18);

    const pos = sunPosition(new Date("2025-03-20T09:00:00Z"));
    expect(pos.eclLonDeg).toBeLessThan(2);
  });

  test("Moon illumination, phase names, and Full/New Moon reference dates match within 0.08", () => {
    const validNames = new Set([
      "New Moon",
      "Waxing Crescent",
      "First Quarter",
      "Waxing Gibbous",
      "Full Moon",
      "Waning Gibbous",
      "Last Quarter",
      "Waning Crescent",
    ]);

    const fullRef = moonPositionAndPhase(new Date("2025-01-13T22:27:00Z"), 39.45, -75.72);
    expect(fullRef.illumination).toBeGreaterThanOrEqual(0);
    expect(fullRef.illumination).toBeLessThanOrEqual(1);
    expect(validNames.has(fullRef.name)).toBe(true);
    expect(Math.abs(fullRef.phaseFraction - 0.5)).toBeLessThan(0.08);
    expect(fullRef.name).toBe("Full Moon");

    const newRef = moonPositionAndPhase(new Date("2025-01-29T12:36:00Z"), 39.45, -75.72);
    expect(newRef.illumination).toBeGreaterThanOrEqual(0);
    expect(newRef.illumination).toBeLessThanOrEqual(1);
    expect(validNames.has(newRef.name)).toBe(true);
    const distFromNew = Math.min(newRef.phaseFraction, 1 - newRef.phaseFraction);
    expect(distFromNew).toBeLessThan(0.08);
    expect(newRef.name).toBe("New Moon");
  });

  test("computePlanetaryPositions returns all 8 planets advancing correctly over 30 days", () => {
    const d0 = new Date("2025-01-01T00:00:00Z");
    const d30 = new Date("2025-01-31T00:00:00Z");
    const p0 = computePlanetaryPositions(d0);
    const p30 = computePlanetaryPositions(d30);

    expect(p0.map((p) => p.id)).toEqual([
      "mercury",
      "venus",
      "earth",
      "mars",
      "jupiter",
      "saturn",
      "uranus",
      "neptune",
    ]);

    const forwardDelta = (a: number, b: number) => ((b - a) % 360 + 360) % 360;
    for (let i = 0; i < p0.length; i++) {
      expect(Number.isFinite(p0[i]!.lonDeg)).toBe(true);
      expect(p0[i]!.lonDeg).toBeGreaterThanOrEqual(0);
      expect(p0[i]!.lonDeg).toBeLessThan(360);
      expect(p0[i]!.radiusAu).toBeGreaterThan(0);
      const delta = forwardDelta(p0[i]!.lonDeg, p30[i]!.lonDeg);
      expect(delta).toBeGreaterThan(0);
      expect(delta).toBeLessThan(180);
    }

    const mercuryDelta = forwardDelta(p0[0]!.lonDeg, p30[0]!.lonDeg);
    const earthDelta = forwardDelta(p0[2]!.lonDeg, p30[2]!.lonDeg);
    const neptuneDelta = forwardDelta(p0[7]!.lonDeg, p30[7]!.lonDeg);
    expect(mercuryDelta).toBeGreaterThan(earthDelta);
    expect(earthDelta).toBeGreaterThan(neptuneDelta);
  });

  test("spectralColorFromBv and timezoneFallbackCoords behave cleanly", () => {
    expect(spectralColorFromBv(-0.2)).toBe("#bfd7ff");
    expect(spectralColorFromBv(0.1)).toBe("#f7f4eb");
    expect(spectralColorFromBv(undefined)).toBe("#f7f4eb");
    expect(spectralColorFromBv(0.6)).toBe("#ffe7b8");
    expect(spectralColorFromBv(1.1)).toBe("#ffbf82");
    expect(spectralColorFromBv(1.7)).toBe("#ff9c6e");

    const ny = timezoneFallbackCoords("America/New_York");
    expect(ny.approximate).toBe(true);
    expect(ny.lat).toBeCloseTo(40.71, 2);
    expect(ny.lon).toBeCloseTo(-74.01, 2);

    const gmtPlus5 = timezoneFallbackCoords("Etc/GMT+5");
    expect(gmtPlus5.approximate).toBe(true);
    expect(gmtPlus5.lon).toBeCloseTo(-75, 1);

    const tokyo = timezoneFallbackCoords("Asia/Tokyo");
    expect(tokyo.lat).toBeCloseTo(35.68, 2);
    expect(tokyo.lon).toBeCloseTo(139.65, 2);
  });

  test("generateNogglesSpec is deterministic per seed and varied across seeds", () => {
    const a1 = generateNogglesSpec("aeolus-prime");
    const a2 = generateNogglesSpec("aeolus-prime");
    expect(a1).toEqual(a2);

    const specs = new Set(
      ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta"].map((seed) =>
        JSON.stringify(generateNogglesSpec(seed)),
      ),
    );
    expect(specs.size).toBeGreaterThan(5);
  });
});

describe("worlds store, sandboxing, weather cache, and commands", () => {
  test("has 8 built-in worlds with far-watch default and coarse location rounding", async () => {
    expect(BUILTIN_WORLDS.length).toBe(8);
    expect(DEFAULT_WORLD_ID).toBe("far-watch");
    const field = BUILTIN_WORLDS.find((w) => w.id === "field-instrument");
    expect(field?.reducedMotionDefault).toBe(true);
    expect(field?.capabilities).toEqual([]);

    const profileDir = makeTempDir();
    const initial = getWorldsSnapshot({ dir: profileDir, timeZone: "Europe/London" });
    expect(initial.activeWorldId).toBe("far-watch");
    expect(initial.worlds.length).toBe(8);
    expect(initial.effectiveLocation.approximate).toBe(true);
    expect(initial.effectiveLocation.lat).toBeCloseTo(51.51, 2);

    expect(roundWorldCoord(39.449512)).toBe(39.45);
    expect(roundWorldCoord(-75.7241)).toBe(-75.72);

    const locRes = await applyWorldCommand("location 39.449512,-75.724109 Middletown DE", {
      dir: profileDir,
    });
    expect(locRes.ok).toBe(true);
    expect(locRes.snapshot?.effectiveLocation.approximate).toBe(false);
    expect(locRes.snapshot?.effectiveLocation.lat).toBe(39.45);
    expect(locRes.snapshot?.effectiveLocation.lon).toBe(-75.72);
    expect(locRes.snapshot?.effectiveLocation.label).toBe("Middletown DE");

    const statePath = getWorldsStatePath(profileDir);
    const mode = statSync(statePath).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  test("rejects traversal, uppercase, spaces, and reserved built-in IDs", () => {
    expect(SAFE_WORLD_ID_RE.test("../evil")).toBe(false);
    expect(SAFE_WORLD_ID_RE.test("Upper")).toBe(false);
    expect(SAFE_WORLD_ID_RE.test("bad space")).toBe(false);
    expect(SAFE_WORLD_ID_RE.test("good_pack-1")).toBe(true);

    const profileDir = makeTempDir();
    const srcDir = makeTempDir("aeolus-world-src-");
    writeFileSync(join(srcDir, "world.json"), JSON.stringify({ id: "../escape", name: "Bad" }));
    expect(installWorldFromLocalDir(srcDir, { dir: profileDir }).ok).toBe(false);

    writeFileSync(join(srcDir, "world.json"), JSON.stringify({ id: "far-watch", name: "Shadow" }));
    expect(installWorldFromLocalDir(srcDir, { dir: profileDir }).ok).toBe(false);

    expect(removeInstalledWorld("far-watch", { dir: profileDir }).ok).toBe(false);
    expect(removeInstalledWorld("../escape", { dir: profileDir }).ok).toBe(false);
  });

  test("installs local world + sprite pack, skips disallowed/symlink files, overwrites atomically, and removes cleanly", async () => {
    const profileDir = makeTempDir();
    const srcDir = makeTempDir("aeolus-pack-");
    const outsideFile = join(makeTempDir("aeolus-outside-"), "secret.png");
    writeFileSync(outsideFile, "SECRET");

    mkdirSync(join(srcDir, "sprites"), { recursive: true });
    writeFileSync(
      join(srcDir, "world.json"),
      JSON.stringify({
        id: "moss-garden",
        name: "Moss Garden",
        category: "pixel",
        capabilities: ["timeOfDay", "spritePack"],
        license: "CC0",
      }),
    );
    writeFileSync(join(srcDir, "sprites", "hero.png"), "PNGDATA");
    writeFileSync(join(srcDir, "sprites", "tree.svg"), "<svg></svg>");
    writeFileSync(join(srcDir, "sprites", "malicious.js"), "console.log('nope')");
    symlinkSync(outsideFile, join(srcDir, "sprites", "escape.png"));

    const res1 = installWorldFromLocalDir(srcDir, { dir: profileDir });
    expect(res1.ok).toBe(true);
    expect(res1.world?.sandboxed).toBe(true);
    expect(res1.world?.allowScript).toBe(false);
    expect(res1.world?.hasSprites).toBe(true);

    const sprites = resolveWorldSpritePack("moss-garden", profileDir);
    expect(sprites.map((s) => s.relativePath)).toEqual(["hero.png", "tree.svg"]);
    expect(existsSync(join(res1.installPath!, "sprites", "malicious.js"))).toBe(false);
    expect(existsSync(join(res1.installPath!, "sprites", "escape.png"))).toBe(false);

    // Atomic overwrite updates manifest.
    writeFileSync(
      join(srcDir, "world.json"),
      JSON.stringify({
        id: "moss-garden",
        name: "Moss Garden v2",
        category: "pixel",
        capabilities: ["timeOfDay", "spritePack"],
      }),
    );
    const res2 = installWorldFromLocalDir(srcDir, { dir: profileDir });
    expect(res2.ok).toBe(true);
    const listed = listAvailableWorlds(profileDir);
    expect(listed.length).toBe(9);
    expect(listed.find((w) => w.id === "moss-garden")?.name).toBe("Moss Garden v2");

    // Select it, then remove it -> resets activeWorldId to far-watch.
    expect((await applyWorldCommand("use moss-garden", { dir: profileDir })).ok).toBe(true);
    const rmRes = await applyWorldCommand("rm moss-garden", { dir: profileDir });
    expect(rmRes.ok).toBe(true);
    expect(rmRes.snapshot?.activeWorldId).toBe("far-watch");
    expect(listAvailableWorlds(profileDir).length).toBe(8);
  });

  test("installWorldFromGitSpec enforces SSRF redirect blocking and fetches valid sprite packs", async () => {
    const profileDir = makeTempDir();

    const blockedFetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1:8080/internal.json" },
      })) as unknown as typeof fetch;

    const blocked = await installWorldFromGitSpec("git:ousia/demo-world@main", {
      dir: profileDir,
      fetchImpl: blockedFetch,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/redirect|private|local/i);

    const validFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/world.json")) {
        return new Response(
          JSON.stringify({
            id: "cloud-spire",
            name: "Cloud Spire",
            sprites: ["spire.png"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/sprites/spire.png")) {
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const installed = await installWorldFromGitSpec("git:ousia/cloud-spire@v1", {
      dir: profileDir,
      fetchImpl: validFetch,
    });
    expect(installed.ok).toBe(true);
    expect(installed.world?.id).toBe("cloud-spire");
    expect(installed.world?.sandboxed).toBe(true);
    expect(installed.world?.allowScript).toBe(false);
    expect(resolveWorldSpritePack("cloud-spire", profileDir).map((s) => s.relativePath)).toEqual([
      "spire.png",
    ]);
  });

  test("quarantines corrupt worlds.json and fails safe to far-watch", () => {
    const profileDir = makeTempDir();
    const statePath = getWorldsStatePath(profileDir);
    writeFileSync(statePath, "{not valid json", "utf8");

    const origWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      const state = loadWorldsState(profileDir);
      expect(state.activeWorldId).toBe("far-watch");
    } finally {
      console.warn = origWarn;
    }

    expect(warnings.some((w) => w.includes("quarantined"))).toBe(true);
    const files = readdirSync(profileDir);
    const corruptFile = files.find((f) => f.startsWith("worlds.json.corrupt-"));
    expect(corruptFile).toBeDefined();
    expect(readFileSync(join(profileDir, corruptFile!), "utf8")).toBe("{not valid json");
  });

  test("fetchWorldWeather caches Open-Meteo responses for 15 minutes and falls back on error", async () => {
    let calls = 0;
    const mockFetch = (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          current: {
            temperature_2m: 12.5,
            precipitation: 1.4,
            rain: 1.4,
            snowfall: 0,
            cloud_cover: 82,
            wind_speed_10m: 22,
            wind_direction_10m: 195,
            weather_code: 61,
            is_day: 1,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const t0 = 1_700_000_000_000;
    const w1 = await fetchWorldWeather({ lat: 39.4495, lon: -75.7241 }, { fetchImpl: mockFetch, nowMs: t0 });
    expect(w1.ok).toBe(true);
    expect(w1.cached).toBe(false);
    expect(w1.isRaining).toBe(true);
    expect(w1.isSnowing).toBe(false);
    expect(w1.windSpeedKmh).toBe(22);
    expect(w1.lat).toBe(39.45);
    expect(w1.lon).toBe(-75.72);
    expect(calls).toBe(1);

    // Same rounded coords 5 minutes later -> cache hit.
    const w2 = await fetchWorldWeather(
      { lat: 39.451, lon: -75.721 },
      { fetchImpl: mockFetch, nowMs: t0 + 5 * 60 * 1000 },
    );
    expect(w2.ok).toBe(true);
    expect(w2.cached).toBe(true);
    expect(calls).toBe(1);

    // 16 minutes later -> refreshed.
    const w3 = await fetchWorldWeather(
      { lat: 39.45, lon: -75.72 },
      { fetchImpl: mockFetch, nowMs: t0 + 16 * 60 * 1000 },
    );
    expect(w3.ok).toBe(true);
    expect(w3.cached).toBe(false);
    expect(calls).toBe(2);

    // Error fallback.
    clearWorldWeatherCache();
    const failFetch = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const fallback = await fetchWorldWeather({ lat: 51.51, lon: -0.13 }, { fetchImpl: failFetch, nowMs: t0 });
    expect(fallback).toMatchObject({
      ok: false,
      windSpeedKmh: 8,
      windDirectionDeg: 245,
      cloudCover: 20,
      precipitationMm: 0,
      isRaining: false,
      isSnowing: false,
      weatherCode: 0,
      cached: false,
    });
  });

  test("applyWorldCommand handles list, use, labels, location clear, help, and unknown commands", async () => {
    const profileDir = makeTempDir();

    const list = await applyWorldCommand("list", { dir: profileDir, timeZone: "UTC" });
    expect(list.ok).toBe(true);
    expect(list.message).toContain("far-watch");

    const switched = await applyWorldCommand("use orrery-1911", { dir: profileDir });
    expect(switched.ok).toBe(true);
    expect(switched.snapshot?.activeWorldId).toBe("orrery-1911");

    const badUse = await applyWorldCommand("use nope-world", { dir: profileDir });
    expect(badUse.ok).toBe(false);

    const labelsOn = await applyWorldCommand("labels on", { dir: profileDir });
    expect(labelsOn.ok).toBe(true);
    expect(labelsOn.snapshot?.showConstellationLabels).toBe(true);

    const labelsOff = await applyWorldCommand("labels off", { dir: profileDir });
    expect(labelsOff.ok).toBe(true);
    expect(labelsOff.snapshot?.showConstellationLabels).toBe(false);

    await applyWorldCommand("location 35.68,139.65 Tokyo", { dir: profileDir });
    const cleared = await applyWorldCommand("location clear", {
      dir: profileDir,
      timeZone: "UTC",
    });
    expect(cleared.ok).toBe(true);
    expect(cleared.snapshot?.hasExplicitLocation).toBe(false);
    expect(cleared.snapshot?.effectiveLocation.approximate).toBe(true);

    expect((await applyWorldCommand("help", { dir: profileDir })).ok).toBe(true);
    expect((await applyWorldCommand("bogus", { dir: profileDir })).ok).toBe(false);
  });
});
