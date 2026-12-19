import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import { clearWorldWeatherCache, WORLDS_FILENAME } from "../src/store/worlds.js";

function makeFakeBridge(profileDir: string): RemoteAcpBridge {
  return {
    getOnboardingDir: () => profileDir,
    getSnapshot: () => ({
      cwd: profileDir,
      connected: true,
      sessionId: "sess-test-worlds",
      sessions: [],
      messages: [],
      pendingApproval: null,
      model: "gemini-2.5-pro",
      effort: "medium",
      paused: false,
      running: false,
      activity: "idle",
      agentName: "Aeolus",
    }),
    broadcastSnapshot: () => {},
  } as unknown as RemoteAcpBridge;
}

// Minimal valid 1x1 PNG
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("v0.3.0 Worlds API, Desktop Cockpit & Gallery Sheet", () => {
  const TOKEN = "test-worlds-bearer-token-2026";
  const authHeaders = {
    Authorization: `Bearer ${TOKEN}`,
    "Content-Type": "application/json",
  };

  test("rejects unauthenticated requests with 401 and bad Origin on POST with 403 across all 7 routes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-worlds-auth-"));
    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
      });

      const unauthReqs = [
        new Request("http://127.0.0.1:4199/api/worlds", { method: "GET" }),
        new Request("http://127.0.0.1:4199/api/worlds/sky", { method: "GET" }),
        new Request("http://127.0.0.1:4199/api/worlds/weather", { method: "GET" }),
        new Request("http://127.0.0.1:4199/api/worlds/use", {
          method: "POST",
          body: JSON.stringify({ worldId: "orrery-1911" }),
        }),
        new Request("http://127.0.0.1:4199/api/worlds/location", {
          method: "POST",
          body: JSON.stringify({ lat: 39.45, lon: -75.72 }),
        }),
        new Request("http://127.0.0.1:4199/api/worlds/labels", {
          method: "POST",
          body: JSON.stringify({ show: true }),
        }),
        new Request("http://127.0.0.1:4199/api/worlds/asset/my-pack/hero.png", { method: "GET" }),
      ];

      for (const req of unauthReqs) {
        const res = await handler(req);
        expect(res).toBeDefined();
        expect(res!.status).toBe(401);
        expect(res!.headers.get("cache-control")).toBe("no-store");
      }

      for (const postPath of ["/api/worlds/use", "/api/worlds/location", "/api/worlds/labels"]) {
        const badOrigin = await handler(
          new Request(`http://127.0.0.1:4199${postPath}`, {
            method: "POST",
            headers: { ...authHeaders, Origin: "https://evil.example" },
            body: JSON.stringify({ worldId: "orrery-1911", clear: true, show: true }),
          }),
        );
        expect(badOrigin!.status).toBe(403);
        expect(badOrigin!.headers.get("cache-control")).toBe("no-store");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("GET /api/worlds returns catalog + spritePack URLs for installed sprite pack and meadow-32", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-worlds-list-"));
    try {
      const packDir = join(dir, "worlds", "forest-pack");
      mkdirSync(join(packDir, "sprites"), { recursive: true });
      writeFileSync(
        join(packDir, "world.json"),
        JSON.stringify({
          id: "forest-pack",
          name: "Forest Pack",
          spritePack: true,
          sandboxed: true,
          allowScript: false,
        }),
      );
      writeFileSync(join(packDir, "sprites", "fox.png"), TINY_PNG);

      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
      });

      const res = await handler(
        new Request("http://127.0.0.1:4199/api/worlds", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(res!.status).toBe(200);
      expect(res!.headers.get("cache-control")).toBe("no-store");
      const data = (await res!.json()) as {
        ok: boolean;
        activeWorldId: string;
        worlds: { id: string }[];
        spritePack: string[];
        spritePacksByWorld: Record<string, string[]>;
      };
      expect(data.ok).toBe(true);
      expect(data.activeWorldId).toBe("far-watch");
      expect(data.worlds.length).toBeGreaterThanOrEqual(9);
      expect(data.spritePacksByWorld["forest-pack"]).toEqual([
        "/api/worlds/asset/forest-pack/fox.png",
      ]);

      // Switch to meadow-32 and verify drop-in spritePack URLs surface
      const useRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/use", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ worldId: "meadow-32" }),
        }),
      );
      expect(useRes!.status).toBe(200);
      const res2 = await handler(
        new Request("http://127.0.0.1:4199/api/worlds", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      const data2 = (await res2!.json()) as { activeWorldId: string; spritePack: string[] };
      expect(data2.activeWorldId).toBe("meadow-32");
      expect(data2.spritePack).toEqual(["/api/worlds/asset/forest-pack/fox.png"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("GET /api/worlds/sky returns 134 stars, 22 constellations, sun, moon, 8 planets, and shifts with offsetMinutes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-worlds-sky-"));
    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
      });

      const baseRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/sky?offsetMinutes=0", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(baseRes!.status).toBe(200);
      expect(baseRes!.headers.get("cache-control")).toBe("no-store");
      const base = (await baseRes!.json()) as {
        ok: boolean;
        isoTime: string;
        offsetMinutes: number;
        lstDeg: number;
        coords: { lat: number; lon: number };
        stars: Array<{ id: string; altDeg: number; azDeg: number; raDeg: number; decDeg: number; color: string }>;
        constellations: Array<{ id: string; name: string; edges: [string, string][]; lines: [number, number][] }>;
        sun: { altDeg: number; azDeg: number; phase: string; raDeg: number; decDeg: number };
        moon: { altDeg: number; azDeg: number; phaseFraction: number; illumination: number; name: string };
        planets: Array<{ id: string; lonDeg: number }>;
        nogglesByAgent: Record<string, unknown>;
      };

      expect(base.ok).toBe(true);
      expect(base.stars.length).toBe(134);
      expect(base.constellations.length).toBe(22);
      expect(base.planets.length).toBe(8);
      expect(typeof base.sun.altDeg).toBe("number");
      expect(typeof base.sun.raDeg).toBe("number");
      expect(typeof base.moon.phaseFraction).toBe("number");
      expect(base.nogglesByAgent.aeolus).toBeDefined();
      expect(base.constellations[0]!.edges.length).toBeGreaterThan(0);
      expect(base.constellations[0]!.lines.length).toBe(base.constellations[0]!.edges.length);

      const shiftedRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/sky?offsetMinutes=360", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      const shifted = (await shiftedRes!.json()) as typeof base;
      expect(shifted.offsetMinutes).toBe(360);
      const dtMin = (Date.parse(shifted.isoTime) - Date.parse(base.isoTime)) / 60_000;
      expect(Math.abs(dtMin - 360)).toBeLessThan(1);
      expect(Math.abs(shifted.lstDeg - base.lstDeg)).toBeGreaterThan(10);
      expect(shifted.stars[10]!.altDeg).not.toBeCloseTo(base.stars[10]!.altDeg, 1);

      // Clamps extreme offsets to [-720, 720]
      const clampedRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/sky?offsetMinutes=9999", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      const clamped = (await clampedRes!.json()) as typeof base;
      expect(clamped.offsetMinutes).toBe(720);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("GET /api/worlds/weather uses injected worldWeatherFetchImpl and caches results", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-worlds-wx-"));
    clearWorldWeatherCache();
    let calls = 0;
    const mockFetch: typeof fetch = (async () => {
      calls++;
      return Response.json({
        current: {
          temperature_2m: 14.5,
          precipitation: 0.4,
          rain: 0.4,
          snowfall: 0,
          cloud_cover: 82,
          wind_speed_10m: 22.3,
          wind_direction_10m: 215,
          weather_code: 61,
          is_day: 0,
        },
      });
    }) as unknown as typeof fetch;

    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
        worldWeatherFetchImpl: mockFetch,
      });

      // Set unique coords so global cache doesn't collide with other tests
      await handler(
        new Request("http://127.0.0.1:4199/api/worlds/location", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ lat: 41.23, lon: -71.45, label: "Test Cape" }),
        }),
      );

      const r1 = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/weather", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(r1!.status).toBe(200);
      expect(r1!.headers.get("cache-control")).toBe("no-store");
      const j1 = (await r1!.json()) as { ok: boolean; cached: boolean; isRaining: boolean; windSpeedKmh: number };
      expect(j1.ok).toBe(true);
      expect(j1.cached).toBe(false);
      expect(j1.isRaining).toBe(true);
      expect(j1.windSpeedKmh).toBeCloseTo(22.3, 1);

      const r2 = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/weather", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      const j2 = (await r2!.json()) as { ok: boolean; cached: boolean };
      expect(j2.ok).toBe(true);
      expect(j2.cached).toBe(true);
      expect(calls).toBe(1);
    } finally {
      clearWorldWeatherCache();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("POST /api/worlds/use, /location (coarse rounding + clear), /labels, and /api/action world_command", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-worlds-post-"));
    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
      });

      // Unknown world -> 400
      const badUse = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/use", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ worldId: "nonexistent-world" }),
        }),
      );
      expect(badUse!.status).toBe(400);

      // Valid world -> 200
      const okUse = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/use", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ worldId: "orrery-1911" }),
        }),
      );
      expect(okUse!.status).toBe(200);
      expect(((await okUse!.json()) as { snapshot: { activeWorldId: string } }).snapshot.activeWorldId).toBe(
        "orrery-1911",
      );

      // Coarse coordinate rounding
      const locRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/location", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ lat: 39.456789, lon: -75.723456, label: "Newark DE" }),
        }),
      );
      expect(locRes!.status).toBe(200);
      const locJson = (await locRes!.json()) as {
        snapshot: { hasExplicitLocation: boolean; effectiveLocation: { lat: number; lon: number; label: string } };
      };
      expect(locJson.snapshot.hasExplicitLocation).toBe(true);
      expect(locJson.snapshot.effectiveLocation.lat).toBe(39.46);
      expect(locJson.snapshot.effectiveLocation.lon).toBe(-75.72);
      expect(locJson.snapshot.effectiveLocation.label).toBe("Newark DE");

      // Confirm persisted rounded values on disk
      const stored = JSON.parse(readFileSync(join(dir, WORLDS_FILENAME), "utf8")) as {
        location: { lat: number; lon: number };
      };
      expect(stored.location.lat).toBe(39.46);
      expect(stored.location.lon).toBe(-75.72);

      // Clear location
      const clrRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/location", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ clear: true }),
        }),
      );
      expect(clrRes!.status).toBe(200);
      expect(((await clrRes!.json()) as { snapshot: { hasExplicitLocation: boolean } }).snapshot.hasExplicitLocation).toBe(
        false,
      );

      // Out-of-range coords -> 400
      const badLoc = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/location", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ lat: 120, lon: 0 }),
        }),
      );
      expect(badLoc!.status).toBe(400);

      // Labels toggle
      const badLbl = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/labels", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ show: "yes" }),
        }),
      );
      expect(badLbl!.status).toBe(400);

      const okLbl = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/labels", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ show: true }),
        }),
      );
      expect(okLbl!.status).toBe(200);
      expect(((await okLbl!.json()) as { snapshot: { showConstellationLabels: boolean } }).snapshot.showConstellationLabels).toBe(
        true,
      );

      // /api/action world_command
      const actRes = await handler(
        new Request("http://127.0.0.1:4199/api/action", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ type: "world_command", args: "use scriptorium" }),
        }),
      );
      expect(actRes!.status).toBe(200);
      const actJson = (await actRes!.json()) as { ok: boolean; message: string };
      expect(actJson.ok).toBe(true);
      expect(actJson.message).toContain("scriptorium");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("GET /api/worlds/asset/:id/* enforces strict path containment, extension allowlist, nosniff, and SVG sandbox CSP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-worlds-asset-"));
    const outsideDir = mkdtempSync(join(tmpdir(), "aeolus-worlds-outside-"));
    try {
      const spritesDir = join(dir, "worlds", "my-pack", "sprites");
      mkdirSync(spritesDir, { recursive: true });
      writeFileSync(join(spritesDir, "hero.png"), TINY_PNG);
      writeFileSync(join(spritesDir, "badge.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>`);
      writeFileSync(join(spritesDir, "evil.js"), "alert(1)");
      writeFileSync(join(outsideDir, "secret.png"), TINY_PNG);
      symlinkSync(join(outsideDir, "secret.png"), join(spritesDir, "escape.png"));

      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
      });

      // Traversal & bad extensions blocked
      for (const badPath of [
        "/api/worlds/asset/my-pack/../manifest.json",
        "/api/worlds/asset/my-pack/%2e%2e/secret.png",
        "/api/worlds/asset/my-pack/sub%2fhero.png",
        "/api/worlds/asset/my-pack/evil.js",
        "/api/worlds/asset/my-pack/index.html",
        "/api/worlds/asset/BAD!ID/hero.png",
      ]) {
        const r = await handler(
          new Request(`http://127.0.0.1:4199${badPath}`, {
            headers: { Authorization: `Bearer ${TOKEN}` },
          }),
        );
        expect([400, 404]).toContain(r!.status);
      }

      // Symlink escape rejected
      const symRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/asset/my-pack/escape.png", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(symRes!.status).toBe(404);

      // Real PNG served cleanly with nosniff + private cache
      const pngRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/asset/my-pack/hero.png", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(pngRes!.status).toBe(200);
      expect(pngRes!.headers.get("content-type")).toBe("image/png");
      expect(pngRes!.headers.get("x-content-type-options")).toBe("nosniff");
      expect(pngRes!.headers.get("cache-control")).toBe("private, max-age=300");
      expect(Buffer.from(await pngRes!.arrayBuffer()).equals(TINY_PNG)).toBe(true);

      // SVG served with sandbox CSP
      const svgRes = await handler(
        new Request("http://127.0.0.1:4199/api/worlds/asset/my-pack/badge.svg", {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(svgRes!.status).toBe(200);
      expect(svgRes!.headers.get("content-type")).toBe("image/svg+xml");
      expect(svgRes!.headers.get("content-security-policy")).toBe("sandbox");
      expect(svgRes!.headers.get("x-content-type-options")).toBe("nosniff");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  test("buildMobileAppHtml() embeds valid engine + app scripts, Desktop Cockpit, #worldCanvas, and Worlds Gallery", () => {
    const html = buildMobileAppHtml();

    expect(html).toContain('id="worldCanvas"');
    expect(html).toContain("@media (min-width: 900px)");
    expect(html).toContain('data-sheet="worlds"');
    expect(html).toContain('kind === "worlds"');
    expect(html).toContain("loadWorldsSheet");
    expect(html).toContain('"/api/worlds"');
    expect(html).toContain('"/api/worlds/sky?offsetMinutes="');
    expect(html).toContain('"/api/worlds/weather"');
    expect(html).toContain('"/api/worlds/use"');
    expect(html).toContain('"/api/worlds/location"');
    expect(html).toContain('"/api/worlds/labels"');
    expect(html).toContain("window.AeolusWorlds");
    expect(html).toContain("AeolusWorlds.renderPreview");

    const scriptMatches = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
    expect(scriptMatches.length).toBeGreaterThanOrEqual(3);
    for (const match of scriptMatches) {
      const js = match[1]?.trim() ?? "";
      if (!js) continue;
      expect(() => new Function(js)).not.toThrow();
    }
  });
});
