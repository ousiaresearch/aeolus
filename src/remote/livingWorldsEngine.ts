export type WorldId =
  | "far-watch"
  | "nouns-square"
  | "orrery-1911"
  | "wind-atlas"
  | "scriptorium"
  | "rain-greenhouse"
  | "meadow-32"
  | "field-instrument";

export interface WorldMeta {
  id: WorldId;
  name: string;
  mode: "dark" | "light" | "adaptive";
  subtitle: string;
  hasSkyScrubber: boolean;
  hasWeather: boolean;
}

export const LIVING_WORLDS_META: readonly WorldMeta[] = [
  {
    id: "far-watch",
    name: "Far Watch",
    mode: "adaptive",
    subtitle: "Live real-sky observatory with constellations, moon phase, and brass orbital reticle.",
    hasSkyScrubber: true,
    hasWeather: true,
  },
  {
    id: "nouns-square",
    name: "Nouns Square",
    mode: "adaptive",
    subtitle: "CC0 pixel town plaza where active agents stroll wearing deterministic Noggles.",
    hasSkyScrubber: true,
    hasWeather: true,
  },
  {
    id: "orrery-1911",
    name: "Orrery 1911",
    mode: "adaptive",
    subtitle: "Engraved mechanical brass solar system driven by real Keplerian longitudes.",
    hasSkyScrubber: true,
    hasWeather: false,
  },
  {
    id: "wind-atlas",
    name: "Wind Atlas",
    mode: "adaptive",
    subtitle: "Barometric isobar chart with live wind-biased airflow ribbon streamlines.",
    hasSkyScrubber: false,
    hasWeather: true,
  },
  {
    id: "scriptorium",
    name: "Scriptorium",
    mode: "dark",
    subtitle: "Candlelit observatory library with volumetric clerestory beams and chalk astrolabes.",
    hasSkyScrubber: false,
    hasWeather: false,
  },
  {
    id: "rain-greenhouse",
    name: "Rain Greenhouse",
    mode: "adaptive",
    subtitle: "Victorian iron-and-glass conservatory with swaying ferns and weather-matched glass.",
    hasSkyScrubber: false,
    hasWeather: true,
  },
  {
    id: "meadow-32",
    name: "Meadow 32",
    mode: "adaptive",
    subtitle: "Open 32-bit day-cycle habitat with starter creatures and optional sprite packs.",
    hasSkyScrubber: true,
    hasWeather: true,
  },
  {
    id: "field-instrument",
    name: "Field Instrument",
    mode: "adaptive",
    subtitle: "Flat architectural focus canvas with hairline crosshairs and zero animation cost.",
    hasSkyScrubber: false,
    hasWeather: false,
  },
] as const;

const ENGINE_JS = String.raw`(function (root) {
  "use strict";
  if (!root) return;

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const TAU = Math.PI * 2;
  const DEFAULT_LAT = 39.45;
  const DEFAULT_LON = -75.72;
  const DEFAULT_WORLD = "far-watch";
  const CROSSFADE_MS = 480;

  const WORLD_LIST = [
    {
      id: "far-watch",
      name: "Far Watch",
      mode: "adaptive",
      subtitle: "Live real-sky observatory with constellations, moon phase, and brass orbital reticle.",
      hasSkyScrubber: true,
      hasWeather: true
    },
    {
      id: "nouns-square",
      name: "Nouns Square",
      mode: "adaptive",
      subtitle: "CC0 pixel town plaza where active agents stroll wearing deterministic Noggles.",
      hasSkyScrubber: true,
      hasWeather: true
    },
    {
      id: "orrery-1911",
      name: "Orrery 1911",
      mode: "adaptive",
      subtitle: "Engraved mechanical brass solar system driven by real Keplerian longitudes.",
      hasSkyScrubber: true,
      hasWeather: false
    },
    {
      id: "wind-atlas",
      name: "Wind Atlas",
      mode: "adaptive",
      subtitle: "Barometric isobar chart with live wind-biased airflow ribbon streamlines.",
      hasSkyScrubber: false,
      hasWeather: true
    },
    {
      id: "scriptorium",
      name: "Scriptorium",
      mode: "dark",
      subtitle: "Candlelit observatory library with volumetric clerestory beams and chalk astrolabes.",
      hasSkyScrubber: false,
      hasWeather: false
    },
    {
      id: "rain-greenhouse",
      name: "Rain Greenhouse",
      mode: "adaptive",
      subtitle: "Victorian iron-and-glass conservatory with swaying ferns and weather-matched glass.",
      hasSkyScrubber: false,
      hasWeather: true
    },
    {
      id: "meadow-32",
      name: "Meadow 32",
      mode: "adaptive",
      subtitle: "Open 32-bit day-cycle habitat with starter creatures and optional sprite packs.",
      hasSkyScrubber: true,
      hasWeather: true
    },
    {
      id: "field-instrument",
      name: "Field Instrument",
      mode: "adaptive",
      subtitle: "Flat architectural focus canvas with hairline crosshairs and zero animation cost.",
      hasSkyScrubber: false,
      hasWeather: false
    }
  ];

  const WORLD_MAP = Object.create(null);
  for (let i = 0; i < WORLD_LIST.length; i++) {
    WORLD_MAP[WORLD_LIST[i].id] = WORLD_LIST[i];
  }

  function getWorldMeta(id) {
    const key = typeof id === "string" && WORLD_MAP[id] ? id : DEFAULT_WORLD;
    const m = WORLD_MAP[key];
    return {
      id: m.id,
      name: m.name,
      mode: m.mode,
      subtitle: m.subtitle,
      hasSkyScrubber: m.hasSkyScrubber,
      hasWeather: m.hasWeather
    };
  }

  function listWorlds() {
    return WORLD_LIST.map(function (m) {
      return getWorldMeta(m.id);
    });
  }

  /* ── Math & Color Utilities ────────────────────────────────────────────── */
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function normDeg(d) {
    let r = d % 360;
    if (r < 0) r += 360;
    return r;
  }

  function normDeg180(d) {
    let r = (d + 180) % 360;
    if (r < 0) r += 360;
    return r - 180;
  }

  function hashStr(str) {
    const s = String(str || "aeolus");
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function cleanText(raw, maxLen) {
    if (raw == null) return "";
    return String(raw).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maxLen || 32);
  }

  function hexToRgb(hex) {
    const s = String(hex || "#8899aa").replace("#", "");
    const v = s.length === 3
      ? s[0] + s[0] + s[1] + s[1] + s[2] + s[2]
      : s.slice(0, 6);
    const n = parseInt(v, 16);
    if (!isFinite(n)) return [136, 153, 170];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgba(hex, alpha) {
    const c = hexToRgb(hex);
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + clamp(alpha, 0, 1).toFixed(3) + ")";
  }

  function mixHex(a, b, t) {
    const k = clamp(t, 0, 1);
    const c1 = hexToRgb(a);
    const c2 = hexToRgb(b);
    const r = Math.round(lerp(c1[0], c2[0], k));
    const g = Math.round(lerp(c1[1], c2[1], k));
    const bl = Math.round(lerp(c1[2], c2[2], k));
    return (
      "#" +
      r.toString(16).padStart(2, "0") +
      g.toString(16).padStart(2, "0") +
      bl.toString(16).padStart(2, "0")
    );
  }

  function bvToColor(bv) {
    if (typeof bv !== "number" || !isFinite(bv)) return "#E8EEF4";
    if (bv < -0.1) return "#BBD4FF";
    if (bv < 0.15) return "#DCEBFF";
    if (bv < 0.45) return "#F4F6FA";
    if (bv < 0.8) return "#FFF1D0";
    if (bv < 1.25) return "#FFD3A3";
    return "#FFB085";
  }

  function safeDash(ctx, arr) {
    if (typeof ctx.setLineDash === "function") {
      ctx.setLineDash(arr);
    }
  }

  function safeLinearGrad(ctx, x0, y0, x1, y1, stops, fallback) {
    if (typeof ctx.createLinearGradient !== "function") return fallback || stops[0][1];
    try {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      for (let i = 0; i < stops.length; i++) {
        g.addColorStop(clamp(stops[i][0], 0, 1), stops[i][1]);
      }
      return g;
    } catch (_e) {
      return fallback || stops[0][1];
    }
  }

  function safeRadialGrad(ctx, x0, y0, r0, x1, y1, r1, stops, fallback) {
    if (typeof ctx.createRadialGradient !== "function" || r1 <= 0) {
      return fallback || stops[stops.length - 1][1];
    }
    try {
      const g = ctx.createRadialGradient(x0, y0, Math.max(0, r0), x1, y1, Math.max(0.1, r1));
      for (let i = 0; i < stops.length; i++) {
        g.addColorStop(clamp(stops[i][0], 0, 1), stops[i][1]);
      }
      return g;
    } catch (_e) {
      return fallback || stops[stops.length - 1][1];
    }
  }

  function safeEllipse(ctx, x, y, rx, ry, rot, a0, a1) {
    if (typeof ctx.ellipse === "function") {
      ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, a0, a1);
      return;
    }
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    ctx.scale(Math.max(0.1, rx), Math.max(0.1, ry));
    ctx.arc(0, 0, 1, a0, a1);
    ctx.restore();
  }

  function safeQuad(ctx, cx, cy, x, y) {
    if (typeof ctx.quadraticCurveTo === "function") {
      ctx.quadraticCurveTo(cx, cy, x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }

  function safeBezier(ctx, c1x, c1y, c2x, c2y, x, y) {
    if (typeof ctx.bezierCurveTo === "function") {
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }

  function safeRoundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    if (typeof ctx.roundRect === "function") {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, rr);
      return;
    }
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    safeQuad(ctx, x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    safeQuad(ctx, x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    safeQuad(ctx, x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    safeQuad(ctx, x, y, x + rr, y);
    ctx.closePath();
  }

  function safeSpriteUrl(url) {
    if (typeof url !== "string") return "";
    const s = url.trim();
    if (!s || s.length > 2048) return "";
    if (/^(javascript|vbscript|data:text)/i.test(s)) return "";
    if (/^(data:image\/|blob:|\/|\.\/|\.\.\/|https?:\/\/)/i.test(s)) return s;
    return "";
  }

  /* ── Compact Offline J2000 Astronomical Engine ─────────────────────────── */
  // Format: [name, raHours, decDeg, mag, bv]
  const STARS_CATALOG = [
    // 0-6: ORION
    ["Betelgeuse", 5.9195, 7.407, 0.50, 1.85],
    ["Rigel", 5.2423, -8.202, 0.13, -0.03],
    ["Bellatrix", 5.4189, 6.350, 1.64, -0.22],
    ["Mintaka", 5.5334, -0.299, 2.23, -0.22],
    ["Alnilam", 5.6036, -1.202, 1.69, -0.19],
    ["Alnitak", 5.6793, -1.943, 1.77, -0.21],
    ["Saiph", 5.7959, -9.670, 2.09, -0.17],
    // 7-13: URSA MAJOR
    ["Dubhe", 11.0621, 61.751, 1.79, 1.07],
    ["Merak", 11.0307, 56.382, 2.37, -0.02],
    ["Phecda", 11.8972, 53.695, 2.44, 0.00],
    ["Megrez", 12.2570, 57.033, 3.31, 0.08],
    ["Alioth", 12.9005, 55.960, 1.77, -0.02],
    ["Mizar", 13.3988, 54.925, 2.23, 0.02],
    ["Alkaid", 13.7923, 49.313, 1.86, -0.19],
    // 14-20: URSA MINOR
    ["Polaris", 2.5303, 89.264, 1.98, 0.60],
    ["Kochab", 14.8451, 74.156, 2.08, 1.47],
    ["Pherkad", 15.3455, 71.834, 3.05, 0.05],
    ["Yildun", 17.5369, 86.586, 4.35, -0.04],
    ["Urodelus", 16.7662, 82.037, 4.21, 0.89],
    ["Ahfa", 15.7344, 77.794, 4.29, 0.12],
    ["Anwar", 16.2918, 75.755, 4.95, 0.25],
    // 21-25: CASSIOPEIA
    ["Caph", 0.1529, 59.150, 2.28, 0.34],
    ["Schedar", 0.6751, 56.537, 2.23, 1.17],
    ["Gamma Cas", 0.9451, 60.717, 2.47, -0.15],
    ["Ruchbah", 1.4303, 60.235, 2.68, 0.13],
    ["Segin", 1.9066, 63.670, 3.37, -0.15],
    // 26-30: CYGNUS
    ["Deneb", 20.6905, 45.280, 1.25, 0.09],
    ["Sadr", 20.3705, 40.257, 2.23, 0.67],
    ["Gienah", 20.7702, 33.970, 2.48, 1.03],
    ["Albireo", 19.5120, 27.960, 3.08, 1.13],
    ["Fawaris", 19.7496, 45.131, 2.87, -0.03],
    // 31-35: LYRA
    ["Vega", 18.6156, 38.784, 0.03, 0.00],
    ["Sheliak", 18.8347, 33.363, 3.52, -0.05],
    ["Sulafat", 18.9821, 32.690, 3.25, -0.05],
    ["Zeta Lyr", 18.7460, 37.605, 4.34, 0.18],
    ["Delta Lyr", 18.9084, 36.899, 4.30, 1.65],
    // 36-45: SCORPIUS
    ["Antares", 16.4901, -26.432, 0.96, 1.83],
    ["Graffias", 16.0906, -19.805, 2.62, -0.07],
    ["Dschubba", 16.0055, -22.622, 2.32, -0.12],
    ["Epsilon Sco", 16.8361, -34.293, 2.29, 1.15],
    ["Zeta Sco", 16.9096, -42.362, 3.62, 1.38],
    ["Eta Sco", 17.2026, -43.239, 3.33, 0.41],
    ["Sargas", 17.6220, -42.998, 1.87, 0.40],
    ["Shaula", 17.5601, -37.104, 1.62, -0.22],
    ["Larawag", 16.8648, -38.047, 2.29, 1.12],
    ["Pi Sco", 15.9809, -26.114, 2.89, -0.19],
    // 46-53: LEO
    ["Regulus", 10.1395, 11.967, 1.35, -0.11],
    ["Eta Leo", 10.1223, 16.763, 3.48, -0.03],
    ["Algieba", 10.3329, 19.842, 2.01, 1.15],
    ["Adhafera", 10.2782, 23.417, 3.44, 0.31],
    ["Rasalas", 9.8794, 26.007, 3.88, 1.22],
    ["Zosma", 11.2351, 20.524, 2.56, 0.12],
    ["Chertan", 11.2373, 15.430, 3.34, 0.08],
    ["Denebola", 11.8177, 14.572, 2.14, 0.09],
    // 54-60: TAURUS
    ["Aldebaran", 4.5987, 16.509, 0.86, 1.54],
    ["Elnath", 5.4382, 28.607, 1.65, -0.13],
    ["Zeta Tau", 5.6274, 21.143, 3.00, -0.19],
    ["Ain", 4.4769, 19.180, 3.53, 1.01],
    ["Hyadum I", 4.3299, 15.628, 3.65, 0.99],
    ["Alcyone", 3.7914, 24.105, 2.87, -0.09],
    ["Lambda Tau", 4.0114, 12.490, 3.47, -0.12],
    // 61-64: CRUX
    ["Acrux", 12.4433, -63.099, 0.76, -0.24],
    ["Mimosa", 12.7953, -59.689, 1.25, -0.23],
    ["Gacrux", 12.5194, -57.113, 1.63, 1.59],
    ["Imai", 12.2524, -58.749, 2.80, -0.23],
    // 65-69: PEGASUS
    ["Markab", 23.0793, 15.205, 2.49, -0.04],
    ["Scheat", 23.0629, 28.083, 2.42, 1.67],
    ["Algenib", 0.2206, 15.184, 2.83, -0.23],
    ["Alpheratz", 0.1398, 29.091, 2.06, -0.11],
    ["Enif", 21.7364, 9.875, 2.39, 1.53],
    // 70-72: AQUILA
    ["Altair", 19.8464, 8.868, 0.77, 0.22],
    ["Tarazed", 19.7710, 10.613, 2.72, 1.52],
    ["Alshain", 19.9219, 6.407, 3.71, 0.86],
    // 73-78: GEMINI
    ["Castor", 7.5767, 31.888, 1.58, 0.03],
    ["Pollux", 7.7553, 28.026, 1.14, 1.00],
    ["Alhena", 6.6285, 16.399, 1.93, 0.00],
    ["Wasat", 7.3355, 21.982, 3.53, 0.34],
    ["Mebsuta", 6.7322, 25.131, 3.06, 1.40],
    ["Tejat", 6.3827, 22.514, 2.88, 1.60],
    // 79-83: CANIS MAJOR
    ["Sirius", 6.7525, -16.716, -1.46, 0.00],
    ["Adhara", 6.9771, -28.972, 1.50, -0.21],
    ["Wezen", 7.1399, -26.393, 1.84, 0.67],
    ["Mirzam", 6.3783, -17.956, 1.98, -0.23],
    ["Aludra", 7.4016, -29.303, 2.45, -0.08],
    // 84-103: Bright field / navigation stars
    ["Arcturus", 14.2610, 19.182, -0.05, 1.23],
    ["Capella", 5.2782, 45.998, 0.08, 0.80],
    ["Procyon", 7.6550, 5.225, 0.34, 0.42],
    ["Spica", 13.4199, -11.161, 0.97, -0.23],
    ["Fomalhaut", 22.9608, -29.622, 1.16, 0.09],
    ["Canopus", 6.3992, -52.696, -0.74, 0.15],
    ["Achernar", 1.6286, -57.237, 0.46, -0.16],
    ["Rigil Kent", 14.6601, -60.834, -0.01, 0.71],
    ["Hadar", 14.0637, -60.373, 0.61, -0.23],
    ["Peacock", 20.4275, -56.735, 1.94, -0.20],
    ["Mira", 2.3224, -2.978, 3.04, 1.42],
    ["Algol", 3.1361, 40.956, 2.12, -0.05],
    ["Hamal", 2.1196, 23.462, 2.00, 1.15],
    ["Rasalhague", 17.5822, 12.560, 2.08, 0.15],
    ["Kaus Aus", 18.4029, -34.385, 1.85, -0.03],
    ["Alnair", 22.1372, -46.961, 1.74, -0.13],
    ["Menkent", 14.1114, -36.370, 2.06, 1.01],
    ["Atria", 16.8111, -69.028, 1.92, 1.44],
    ["Miaplacidus", 9.2200, -69.717, 1.68, 0.00],
    ["Alphard", 9.4598, -8.659, 1.98, 1.44],
    // 104-119: Faint Milky Way & sky filler stars
    ["Mirfak", 3.4054, 49.861, 1.80, 0.48],
    ["Almach", 2.0650, 42.330, 2.10, 1.37],
    ["Mirach", 1.1622, 35.621, 2.06, 1.58],
    ["Eltanin", 17.9434, 51.489, 2.23, 1.52],
    ["Rastaban", 17.5072, 52.301, 2.79, 0.98],
    ["Alphecca", 15.5781, 26.715, 2.22, -0.02],
    ["Izar", 14.7498, 27.074, 2.35, 0.97],
    ["Sabik", 17.1729, -15.725, 2.43, 0.06],
    ["Unukalhai", 15.7378, 6.426, 2.63, 1.17],
    ["Suhail", 9.1333, -43.433, 2.21, 1.66],
    ["Avior", 8.3752, -59.510, 1.86, 1.28],
    ["Diphda", 0.7265, -17.987, 2.04, 1.02],
    ["Nunki", 18.9211, -26.297, 2.05, -0.22],
    ["Menkar", 3.0380, 4.090, 2.53, 1.64],
    ["Sheratan", 1.9107, 20.808, 2.64, 0.13],
    ["Cor Caroli", 12.9338, 38.318, 2.89, -0.12]
  ];

  const CONSTELLATIONS_CATALOG = [
    { id: "orion", name: "ORION", lines: [[0, 2], [2, 3], [3, 4], [4, 5], [5, 0], [3, 1], [1, 6], [6, 5]] },
    { id: "ursa-major", name: "URSA MAJOR", lines: [[7, 8], [8, 9], [9, 10], [10, 7], [10, 11], [11, 12], [12, 13]] },
    { id: "ursa-minor", name: "URSA MINOR", lines: [[14, 17], [17, 18], [18, 19], [19, 16], [16, 15], [15, 20], [20, 19]] },
    { id: "cassiopeia", name: "CASSIOPEIA", lines: [[21, 22], [22, 23], [23, 24], [24, 25]] },
    { id: "cygnus", name: "CYGNUS", lines: [[26, 27], [27, 29], [30, 27], [27, 28]] },
    { id: "lyra", name: "LYRA", lines: [[31, 34], [34, 35], [35, 33], [33, 32], [32, 34]] },
    { id: "scorpius", name: "SCORPIUS", lines: [[37, 38], [38, 45], [38, 36], [36, 39], [39, 44], [44, 40], [40, 41], [41, 42], [42, 43]] },
    { id: "leo", name: "LEO", lines: [[50, 49], [49, 48], [48, 47], [47, 46], [48, 51], [51, 53], [53, 52], [52, 46]] },
    { id: "taurus", name: "TAURUS", lines: [[55, 57], [57, 54], [54, 58], [58, 60], [54, 56], [58, 59]] },
    { id: "crux", name: "CRUX", lines: [[61, 63], [62, 64]] },
    { id: "pegasus", name: "PEGASUS", lines: [[65, 66], [66, 68], [68, 67], [67, 65], [65, 69]] },
    { id: "aquila", name: "AQUILA", lines: [[71, 70], [70, 72]] },
    { id: "gemini", name: "GEMINI", lines: [[73, 74], [73, 77], [77, 78], [74, 76], [76, 75]] },
    { id: "canis-major", name: "CANIS MAJOR", lines: [[79, 82], [79, 81], [81, 80], [81, 83]] }
  ];

  // J2000 simplified Keplerian elements: [id, name, roman, aAU, e, L0deg, dLdegPerDay, wBarDeg, color, radiusScale]
  const PLANET_ELEMENTS = [
    ["mercury", "MERC", "I", 0.387, 0.2056, 252.251, 4.09233445, 77.456, "#C4B9A8", 0.65],
    ["venus", "VEN", "II", 0.723, 0.0068, 181.979, 1.60213034, 131.564, "#F0D8AA", 0.92],
    ["earth", "TER", "III", 1.000, 0.0167, 100.466, 0.98564736, 102.937, "#64A8C7", 0.98],
    ["mars", "MAR", "IV", 1.524, 0.0934, 355.433, 0.52403295, 336.060, "#D97F5A", 0.76],
    ["jupiter", "JUP", "V", 5.203, 0.0489, 34.351, 0.08309121, 14.331, "#DFC29B", 1.55],
    ["saturn", "SAT", "VI", 9.537, 0.0565, 50.077, 0.03345965, 93.057, "#E6D2A2", 1.32],
    ["uranus", "URA", "VII", 19.191, 0.0472, 314.055, 0.01173129, 173.005, "#8FD3D9", 1.05],
    ["neptune", "NEP", "VIII", 30.069, 0.0086, 304.349, 0.00598103, 48.124, "#6889D9", 1.02]
  ];

  // Deterministic faint dust/field stars
  const FIELD_STARS = (function () {
    const rng = mulberry32(19110307);
    const out = [];
    for (let i = 0; i < 64; i++) {
      const ra = rng() * 24;
      const u = rng() * 2 - 1;
      const dec = Math.asin(clamp(u, -0.96, 0.96)) * RAD2DEG;
      const mag = 3.2 + rng() * 1.9;
      const bv = -0.15 + rng() * 1.45;
      out.push([ra, dec, mag, bv]);
    }
    return out;
  })();

  function toJD(ms) {
    return ms / 86400000 + 2440587.5;
  }

  function gmstDeg(jd) {
    const d = jd - 2451545.0;
    return normDeg(280.46061837 + 360.98564736629 * d);
  }

  function eclipticToEq(lonDeg, latDeg, epsDeg) {
    const l = lonDeg * DEG2RAD;
    const b = latDeg * DEG2RAD;
    const e = epsDeg * DEG2RAD;
    const sinDec = Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l);
    const dec = Math.asin(clamp(sinDec, -1, 1)) * RAD2DEG;
    const y = Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e);
    const x = Math.cos(l);
    const ra = normDeg(Math.atan2(y, x) * RAD2DEG);
    return { raDeg: ra, decDeg: dec };
  }

  function eqToAltAz(raDeg, decDeg, lstDeg, latDeg) {
    const ha = normDeg180(lstDeg - raDeg) * DEG2RAD;
    const dec = decDeg * DEG2RAD;
    const lat = latDeg * DEG2RAD;
    const sinAlt = Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha);
    const alt = Math.asin(clamp(sinAlt, -1, 1)) * RAD2DEG;
    const cosLat = Math.max(1e-6, Math.cos(lat));
    const cosAlt = Math.max(1e-6, Math.cos(alt * DEG2RAD));
    const cosAz = clamp((Math.sin(dec) - Math.sin(alt * DEG2RAD) * Math.sin(lat)) / (cosAlt * cosLat), -1, 1);
    let az = Math.acos(cosAz) * RAD2DEG;
    if (Math.sin(ha) > 0) az = 360 - az;
    return { altDeg: alt, azDeg: normDeg(az) };
  }

  function computeSunPos(d, lstDeg, latDeg) {
    const g = normDeg(357.529 + 0.98560028 * d) * DEG2RAD;
    const q = normDeg(280.459 + 0.98564736 * d);
    const lon = normDeg(q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g));
    const eps = 23.439 - 0.00000036 * d;
    const eq = eclipticToEq(lon, 0, eps);
    const aa = eqToAltAz(eq.raDeg, eq.decDeg, lstDeg, latDeg);
    return { lonDeg: lon, raDeg: eq.raDeg, decDeg: eq.decDeg, altDeg: aa.altDeg, azDeg: aa.azDeg, epsDeg: eps };
  }

  function computeMoonPos(d, sunLonDeg, lstDeg, latDeg, epsDeg) {
    const Lp = normDeg(218.316 + 13.176396 * d);
    const M = normDeg(357.529 + 0.98560028 * d) * DEG2RAD;
    const Mp = normDeg(134.963 + 13.064993 * d) * DEG2RAD;
    const D = normDeg(297.850 + 12.190749 * d) * DEG2RAD;
    const F = normDeg(93.272 + 13.229350 * d) * DEG2RAD;
    const lon = normDeg(
      Lp +
      6.289 * Math.sin(Mp) +
      1.274 * Math.sin(2 * D - Mp) +
      0.658 * Math.sin(2 * D) -
      0.186 * Math.sin(M)
    );
    const lat = 5.128 * Math.sin(F) + 0.280 * Math.sin(Mp + F);
    const eq = eclipticToEq(lon, lat, epsDeg);
    const aa = eqToAltAz(eq.raDeg, eq.decDeg, lstDeg, latDeg);
    const phaseAngle = normDeg(lon - sunLonDeg);
    const phaseFraction = phaseAngle / 360;
    const illumination = (1 - Math.cos(phaseAngle * DEG2RAD)) * 0.5;
    return {
      raDeg: eq.raDeg,
      decDeg: eq.decDeg,
      altDeg: aa.altDeg,
      azDeg: aa.azDeg,
      phaseFraction: phaseFraction,
      illumination: illumination,
      waxing: phaseAngle < 180
    };
  }

  function computePlanets(d, lstDeg, latDeg, epsDeg) {
    let earthX = 0;
    let earthY = 0;
    const helio = [];
    for (let i = 0; i < PLANET_ELEMENTS.length; i++) {
      const p = PLANET_ELEMENTS[i];
      const a = p[3];
      const e = p[4];
      const L = normDeg(p[5] + p[6] * d);
      const M = normDeg(L - p[7]) * DEG2RAD;
      const E = M + e * Math.sin(M) + 0.5 * e * e * Math.sin(2 * M);
      const nu = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(E), Math.cos(E) - e);
      const r = a * (1 - e * Math.cos(E));
      const lonDeg = normDeg(nu * RAD2DEG + p[7]);
      const x = r * Math.cos(lonDeg * DEG2RAD);
      const y = r * Math.sin(lonDeg * DEG2RAD);
      if (p[0] === "earth") {
        earthX = x;
        earthY = y;
      }
      helio.push({
        id: p[0],
        name: p[1],
        roman: p[2],
        aAU: a,
        e: e,
        rAU: r,
        lonDeg: lonDeg,
        x: x,
        y: y,
        color: p[8],
        scale: p[9]
      });
    }
    for (let j = 0; j < helio.length; j++) {
      const q = helio[j];
      if (q.id === "earth") {
        q.visible = false;
        q.altDeg = -90;
        q.azDeg = 0;
        continue;
      }
      const dx = q.x - earthX;
      const dy = q.y - earthY;
      const geoLon = normDeg(Math.atan2(dy, dx) * RAD2DEG);
      const eq = eclipticToEq(geoLon, 0, epsDeg);
      const aa = eqToAltAz(eq.raDeg, eq.decDeg, lstDeg, latDeg);
      q.raDeg = eq.raDeg;
      q.decDeg = eq.decDeg;
      q.altDeg = aa.altDeg;
      q.azDeg = aa.azDeg;
      q.visible = aa.altDeg > -4;
    }
    return helio;
  }

  function computeGalacticBand(lstDeg, latDeg) {
    // Galactic plane: normal (NGP) RA 192.8595 deg, Dec 27.1283 deg
    const ngpRa = 192.8595 * DEG2RAD;
    const ngpDec = 27.1283 * DEG2RAD;
    const nx = Math.cos(ngpDec) * Math.cos(ngpRa);
    const ny = Math.cos(ngpDec) * Math.sin(ngpRa);
    const nz = Math.sin(ngpDec);
    // Two orthonormal basis vectors in the galactic plane
    const uLen = Math.hypot(ny, -nx);
    const ux = -ny / uLen;
    const uy = nx / uLen;
    const uz = 0;
    const vx = ny * uz - nz * uy;
    const vy = nz * ux - nx * uz;
    const vz = nx * uy - ny * ux;
    const pts = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const ang = (i / steps) * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const px = ux * ca + vx * sa;
      const py = uy * ca + vy * sa;
      const pz = uz * ca + vz * sa;
      const decDeg = Math.asin(clamp(pz, -1, 1)) * RAD2DEG;
      const raDeg = normDeg(Math.atan2(py, px) * RAD2DEG);
      const aa = eqToAltAz(raDeg, decDeg, lstDeg, latDeg);
      pts.push({ altDeg: aa.altDeg, azDeg: aa.azDeg });
    }
    return pts;
  }

  function localHourFromDate(nowMs, lonDeg, offsetMinutes) {
    const d = new Date(nowMs + (offsetMinutes || 0) * 60000);
    const utcH = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
    return ((utcH + lonDeg / 15) % 24 + 24) % 24;
  }

  function numPick() {
    for (let i = 0; i < arguments.length; i++) {
      const v = arguments[i];
      if (typeof v === "number" && isFinite(v)) return v;
    }
    return null;
  }

  function computeSkyModel(state, nowMs) {
    const lat = numPick(state.lat, DEFAULT_LAT);
    const lon = numPick(state.lon, DEFAULT_LON);
    const offsetMin = numPick(state.skyOffsetMinutes, 0);
    const effMs = nowMs + offsetMin * 60000;
    const jd = toJD(effMs);
    const d = jd - 2451545.0;
    const lstDeg = normDeg(gmstDeg(jd) + lon);
    const ext = state.sky && typeof state.sky === "object" ? state.sky : null;

    let sun = computeSunPos(d, lstDeg, lat);
    let moon = computeMoonPos(d, sun.lonDeg, lstDeg, lat, sun.epsDeg);
    let planets = computePlanets(d, lstDeg, lat, sun.epsDeg);

    // Optional server-computed sky upgrade (gracefully handles offsetMinutes)
    if (ext && ext.sun && typeof ext.sun === "object") {
      const sRa = numPick(ext.sun.raDeg, ext.sun.ra);
      const sDec = numPick(ext.sun.decDeg, ext.sun.dec);
      const sAlt = numPick(ext.sun.altDeg, ext.sun.alt);
      const sAz = numPick(ext.sun.azDeg, ext.sun.az);
      if (offsetMin === 0 && sAlt !== null && sAz !== null) {
        sun = Object.assign({}, sun, { altDeg: sAlt, azDeg: sAz });
      } else if (sRa !== null && sDec !== null) {
        const raD = sRa <= 24.5 && ext.sun.raDeg == null ? sRa * 15 : sRa;
        const aa = eqToAltAz(raD, sDec, lstDeg, lat);
        sun = Object.assign({}, sun, { raDeg: raD, decDeg: sDec, altDeg: aa.altDeg, azDeg: aa.azDeg });
      }
    }

    if (ext && ext.moon && typeof ext.moon === "object") {
      const mPhase = numPick(ext.moon.phaseFraction, ext.moon.phase);
      const mIllum = numPick(ext.moon.illumination);
      const mAlt = numPick(ext.moon.altDeg, ext.moon.alt);
      const mAz = numPick(ext.moon.azDeg, ext.moon.az);
      if (mPhase !== null) moon.phaseFraction = clamp(mPhase, 0, 1);
      if (mIllum !== null) moon.illumination = clamp(mIllum, 0, 1);
      if (offsetMin === 0 && mAlt !== null && mAz !== null) {
        moon.altDeg = mAlt;
        moon.azDeg = mAz;
      }
    }

    if (ext && Array.isArray(ext.planets) && ext.planets.length > 0) {
      const byId = Object.create(null);
      for (let i = 0; i < planets.length; i++) byId[planets[i].id] = planets[i];
      for (let j = 0; j < ext.planets.length; j++) {
        const ep = ext.planets[j];
        if (!ep || typeof ep !== "object") continue;
        const pid = String(ep.id || ep.name || "").toLowerCase();
        const target = byId[pid];
        if (!target) continue;
        const eLon = numPick(ep.eclLonDeg, ep.lonDeg, ep.lon, ep.heliocentricLonDeg);
        if (eLon !== null) target.lonDeg = normDeg(eLon);
        if (offsetMin === 0) {
          const pAlt = numPick(ep.altDeg, ep.alt);
          const pAz = numPick(ep.azDeg, ep.az);
          if (pAlt !== null && pAz !== null) {
            target.altDeg = pAlt;
            target.azDeg = pAz;
            target.visible = pAlt > -4;
          }
        }
      }
    }

    // Build star array with Alt/Az (supports server stars if present)
    const stars = [];
    const useExtStars =
      ext &&
      Array.isArray(ext.stars) &&
      ext.stars.length >= 12 &&
      !(offsetMin !== 0 && ext.stars[0] && ext.stars[0].ra == null && ext.stars[0].raDeg == null && ext.stars[0].raHours == null);

    if (useExtStars) {
      let maxExtRa = 0;
      for (let i = 0; i < ext.stars.length; i++) {
        const sr = ext.stars[i] && numPick(ext.stars[i].ra);
        if (sr !== null && sr > maxExtRa) maxExtRa = sr;
      }
      const raIsHours = maxExtRa > 0 && maxExtRa <= 24.5;
      for (let i = 0; i < ext.stars.length; i++) {
        const s = ext.stars[i];
        if (!s || typeof s !== "object") continue;
        let altDeg = numPick(s.altDeg, s.alt);
        let azDeg = numPick(s.azDeg, s.az);
        const sRaH = numPick(s.raHours);
        const sRaD = numPick(s.raDeg, s.ra);
        const sDec = numPick(s.decDeg, s.dec);
        if ((offsetMin !== 0 || altDeg === null || azDeg === null) && sDec !== null && (sRaH !== null || sRaD !== null)) {
          const raDeg = sRaH !== null ? sRaH * 15 : s.raDeg == null && raIsHours ? sRaD * 15 : sRaD;
          const aa = eqToAltAz(raDeg, sDec, lstDeg, lat);
          altDeg = aa.altDeg;
          azDeg = aa.azDeg;
        }
        if (altDeg === null || azDeg === null) continue;
        stars.push({
          id: s.id != null ? s.id : i,
          name: s.name ? cleanText(s.name, 22) : "",
          altDeg: altDeg,
          azDeg: azDeg,
          mag: numPick(s.mag, 3.2),
          color: typeof s.color === "string" && s.color[0] === "#" ? s.color : bvToColor(numPick(s.bv, 0.25))
        });
      }
    } else {
      for (let i = 0; i < STARS_CATALOG.length; i++) {
        const row = STARS_CATALOG[i];
        const aa = eqToAltAz(row[1] * 15, row[2], lstDeg, lat);
        stars.push({
          id: i,
          name: row[0],
          altDeg: aa.altDeg,
          azDeg: aa.azDeg,
          mag: row[3],
          color: bvToColor(row[4])
        });
      }
      for (let j = 0; j < FIELD_STARS.length; j++) {
        const f = FIELD_STARS[j];
        const aa = eqToAltAz(f[0] * 15, f[1], lstDeg, lat);
        stars.push({
          id: "f" + j,
          name: "",
          altDeg: aa.altDeg,
          azDeg: aa.azDeg,
          mag: f[2],
          color: bvToColor(f[3])
        });
      }
    }

    const constellations = [];
    const extCons = useExtStars && ext && Array.isArray(ext.constellations) && ext.constellations.length > 0
      ? ext.constellations
      : null;
    if (extCons) {
      for (let c = 0; c < extCons.length; c++) {
        const ec = extCons[c];
        if (!ec || !Array.isArray(ec.lines)) continue;
        const pairs = [];
        for (let l = 0; l < ec.lines.length; l++) {
          const seg = ec.lines[l];
          if (Array.isArray(seg) && seg.length === 2 && typeof seg[0] === "number" && typeof seg[1] === "number") {
            if (stars[seg[0]] && stars[seg[1]]) pairs.push([stars[seg[0]], stars[seg[1]]]);
          } else if (seg && typeof seg === "object" && !Array.isArray(seg) && typeof seg.from === "number" && typeof seg.to === "number") {
            if (stars[seg.from] && stars[seg.to]) pairs.push([stars[seg.from], stars[seg.to]]);
          } else if (Array.isArray(seg) && seg.length === 2 && typeof seg[0] === "object" && typeof seg[1] === "object") {
            const p0 = seg[0];
            const p1 = seg[1];
            const a0 = numPick(p0.altDeg, p0.alt);
            const z0 = numPick(p0.azDeg, p0.az);
            const a1 = numPick(p1.altDeg, p1.alt);
            const z1 = numPick(p1.azDeg, p1.az);
            if (a0 !== null && z0 !== null && a1 !== null && z1 !== null) {
              pairs.push([{ altDeg: a0, azDeg: z0 }, { altDeg: a1, azDeg: z1 }]);
            }
          }
        }
        if (pairs.length) {
          constellations.push({
            id: cleanText(ec.id || ec.name || ("c" + c), 24).toLowerCase(),
            name: cleanText(ec.name || ec.id || "", 24).toUpperCase(),
            pairs: pairs
          });
        }
      }
    } else {
      for (let c = 0; c < CONSTELLATIONS_CATALOG.length; c++) {
        const cat = CONSTELLATIONS_CATALOG[c];
        const pairs = [];
        for (let l = 0; l < cat.lines.length; l++) {
          const pair = cat.lines[l];
          const s0 = stars[pair[0]];
          const s1 = stars[pair[1]];
          if (s0 && s1) pairs.push([s0, s1]);
        }
        constellations.push({ id: cat.id, name: cat.name, pairs: pairs });
      }
    }

    const milkyWay = computeGalacticBand(lstDeg, lat);
    const localHour = localHourFromDate(nowMs, lon, offsetMin);
    const daylight = smoothstep(-8, 12, sun.altDeg);
    const twilight = clamp(1 - Math.abs(sun.altDeg + 2.5) / 11, 0, 1);

    return {
      lat: lat,
      lon: lon,
      lstDeg: lstDeg,
      localHour: localHour,
      sun: sun,
      moon: moon,
      planets: planets,
      stars: stars,
      constellations: constellations,
      milkyWay: milkyWay,
      daylight: daylight,
      twilight: twilight,
      weather: normalizeWeather(state.weather || (ext && ext.weather) || null, sun.altDeg > -0.8)
    };
  }

  function normalizeWeather(w, fallbackIsDay) {
    const src = w && typeof w === "object" ? w : {};
    const precip = numPick(src.precipitationMm, 0);
    return {
      windSpeedKmh: clamp(numPick(src.windSpeedKmh, 11), 0, 140),
      windDirectionDeg: normDeg(numPick(src.windDirectionDeg, 245)),
      cloudCover: clamp(numPick(src.cloudCover, 0.25), 0, 1),
      precipitationMm: Math.max(0, precip),
      isRaining: Boolean(src.isRaining || precip > 0.25),
      isSnowing: Boolean(src.isSnowing),
      isDay: typeof src.isDay === "boolean" ? src.isDay : Boolean(fallbackIsDay)
    };
  }

  function normalizeAgents(state) {
    const list = Array.isArray(state.agents) ? state.agents : [];
    const extMap = state.sky && state.sky.nogglesByAgent && typeof state.sky.nogglesByAgent === "object"
      ? state.sky.nogglesByAgent
      : null;
    const out = [];
    for (let i = 0; i < Math.min(list.length, 10); i++) {
      const a = list[i];
      if (!a || typeof a !== "object") continue;
      const id = cleanText(a.id || a.name || ("agent-" + i), 32);
      const noggles = a.noggles || (extMap && extMap[id]) || null;
      out.push({
        id: id,
        name: cleanText(a.name || id, 18),
        state: cleanText(a.state || state.status || "idle", 16).toLowerCase(),
        pool: cleanText(a.pool || "default", 16),
        noggles: noggles
      });
    }
    return out;
  }

  /* ── Shared Noggles & Pixel Sprite Helpers ─────────────────────────────── */
  const NOGGLE_FRAMES = ["#E11D48", "#FACC15", "#14B8A6", "#2563EB", "#F97316", "#A855F7", "#EC4899"];

  function pickNoggles(agent, index) {
    const h = hashStr(agent && agent.id ? agent.id : ("ag" + index));
    const n = agent && agent.noggles && typeof agent.noggles === "object" ? agent.noggles : null;
    const frame = (n && (n.frame || n.primary || n.color)) || NOGGLE_FRAMES[h % NOGGLE_FRAMES.length];
    const body = (n && (n.body || n.bg || n.secondary)) || ["#1E293B", "#0F766E", "#4338CA", "#7C2D12", "#365314", "#581C87"][(h >>> 4) % 6];
    const head = ["#F8D2B4", "#E5B48C", "#B97D56", "#D9C3A3", "#84CC16", "#38BDF8", "#F472B6"][(h >>> 8) % 7];
    return { frame: frame, body: body, head: head };
  }

  // Draws crisp iconic CC0 Noggles glasses snapped to pixel unit p
  function drawNoggles(ctx, x, y, p, frameColor, darkBg) {
    const u = Math.max(1, Math.round(p));
    const ox = Math.round(x);
    const oy = Math.round(y);
    // Bridge & left temple
    ctx.fillStyle = frameColor;
    ctx.fillRect(ox, oy + u * 2, u * 2, u);
    ctx.fillRect(ox, oy + u * 2, u, u * 2);
    // Left lens frame (5x5)
    ctx.fillRect(ox + u * 2, oy, u * 5, u * 5);
    // Connector
    ctx.fillRect(ox + u * 7, oy + u * 2, u * 2, u);
    // Right lens frame (5x5)
    ctx.fillRect(ox + u * 9, oy, u * 5, u * 5);
    // Inner dark & white glare lenses
    const pupil = darkBg || "#0E1318";
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(ox + u * 3, oy + u, u * 1, u * 3);
    ctx.fillRect(ox + u * 10, oy + u, u * 1, u * 3);
    ctx.fillStyle = pupil;
    ctx.fillRect(ox + u * 4, oy + u, u * 2, u * 3);
    ctx.fillRect(ox + u * 11, oy + u, u * 2, u * 3);
    // Top specular glint
    ctx.fillStyle = "rgba(255,255,255,0.65)";
    ctx.fillRect(ox + u * 4, oy + u, u, u);
    ctx.fillRect(ox + u * 11, oy + u, u, u);
  }

  /* ── Sky Dome Projection (Upper-Right Friendly Polar Projection) ───────── */
  function projectSky(altDeg, azDeg, cx, cy, R) {
    // North up, East left (looking up at the sky)
    const zenithDist = (90 - clamp(altDeg, -18, 90)) / 90;
    const r = R * zenithDist;
    const theta = (-azDeg - 90) * DEG2RAD;
    return {
      x: cx + Math.cos(theta) * r,
      y: cy + Math.sin(theta) * r,
      above: altDeg >= -2
    };
  }

  /* ── WORLD 1: far-watch (Signature Real-Sky Observatory) ───────────────── */
  function renderFarWatch(ctx, w, h, rt) {
    const sky = rt.sky;
    const isPaper = rt.state.theme === "paper";
    const status = rt.state.status;
    const active = status === "thinking" || status === "working" || status === "listening";
    const celebrating = status === "celebrating";
    const t = rt.timeSec;
    const px = rt.ptrSmoothX * (rt.isMobile ? 4 : 10);
    const py = rt.ptrSmoothY * (rt.isMobile ? 3 : 8);

    // 1. Real Sun-altitude sky dome gradient
    let topC, midC, horC;
    if (isPaper) {
      // Vintage archival star-atlas / blueprint cyanotype-vellum tone
      topC = mixHex("#DFD7C4", "#D0DCE0", sky.daylight);
      midC = mixHex("#E8E1D1", "#DFE6E3", sky.daylight);
      horC = mixHex("#D5C7AE", "#C9D6D2", sky.daylight);
    } else {
      const nightTop = "#070E11";
      const nightMid = "#0D1B1E";
      const nightHor = "#152824";
      const twiTop = "#101E28";
      const twiMid = "#1E3138";
      const twiHor = "#684B37";
      const dayTop = "#223842";
      const dayMid = "#3E5960";
      const dayHor = "#5C7778";
      topC = mixHex(mixHex(nightTop, twiTop, sky.twilight * 0.85), dayTop, sky.daylight);
      midC = mixHex(mixHex(nightMid, twiMid, sky.twilight * 0.85), dayMid, sky.daylight);
      horC = mixHex(mixHex(nightHor, twiHor, sky.twilight * 0.9), dayHor, sky.daylight);
    }

    ctx.fillStyle = safeLinearGrad(ctx, 0, 0, 0, h, [
      [0, topC],
      [0.58, midC],
      [1, horC]
    ], midC);
    ctx.fillRect(0, 0, w, h);

    // Reticle geometry: gracefully offset right on desktop, centered-upper on mobile
    const domeCx = (rt.isMobile ? w * 0.50 : w * 0.62) + px * 0.4;
    const domeCy = (rt.isMobile ? h * 0.36 : h * 0.41) + py * 0.4;
    const domeR = rt.isMobile ? Math.min(w * 0.56, h * 0.34) : Math.min(w * 0.42, h * 0.56);

    const starVis = isPaper ? lerp(0.85, 0.36, sky.daylight) : lerp(1.0, 0.14, sky.daylight);
    const inkBrass = isPaper ? "#7A5B2A" : "#C9A563";
    const inkTeal = isPaper ? "#1D5E59" : "#4DB8AC";
    const inkLine = isPaper ? "#234047" : "#6FB3AC";

    // Subtle twilight horizon warmth arc
    if (!isPaper && sky.twilight > 0.08) {
      const sunP = projectSky(Math.max(sky.sun.altDeg, -8), sky.sun.azDeg, domeCx, domeCy, domeR * 1.15);
      const glow = safeRadialGrad(ctx, sunP.x, h * 0.88, 4, sunP.x, h * 0.88, Math.max(w, h) * 0.55, [
        [0, rgba("#D4854E", 0.28 * sky.twilight)],
        [0.45, rgba("#8F4F3E", 0.10 * sky.twilight)],
        [1, rgba("#0D1B1E", 0)]
      ], "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
    }

    // 2. Real Milky Way dusty band (soft layered nebula puffs + faint micro-star dust)
    if (starVis > 0.18 && sky.milkyWay.length > 4) {
      ctx.save();
      const mwAlpha = (isPaper ? 0.032 : 0.068) * starVis;
      const mwColor = isPaper ? "#4B6970" : "#8CC4CA";
      const mwWarm = isPaper ? "#806E4B" : "#C9B996";
      const mwRng = mulberry32(4217);
      for (let i = 0; i < sky.milkyWay.length; i++) {
        const mp = sky.milkyWay[i];
        if (mp.altDeg < -8) continue;
        const pr = projectSky(mp.altDeg, mp.azDeg, domeCx, domeCy, domeR);
        // Outer soft galactic glow puff
        const puffR = domeR * (0.14 + mwRng() * 0.11);
        const ox = (mwRng() - 0.5) * domeR * 0.04;
        const oy = (mwRng() - 0.5) * domeR * 0.04;
        const puff = safeRadialGrad(
          ctx,
          pr.x + ox,
          pr.y + oy,
          0,
          pr.x + ox,
          pr.y + oy,
          puffR,
          [
            [0, rgba(i % 3 === 0 ? mwWarm : mwColor, mwAlpha * (0.62 + mwRng() * 0.35))],
            [0.55, rgba(mwColor, mwAlpha * 0.24)],
            [1, "rgba(0,0,0,0)"],
          ],
          "rgba(0,0,0,0)",
        );
        ctx.fillStyle = puff;
        ctx.beginPath();
        ctx.arc(pr.x + ox, pr.y + oy, puffR, 0, TAU);
        ctx.fill();
        // Subtle scattered star-dust micro-specks along the plane
        const specks = rt.isMobile ? 2 : 3;
        for (let s = 0; s < specks; s++) {
          const sx = pr.x + (mwRng() - 0.5) * domeR * 0.18;
          const sy = pr.y + (mwRng() - 0.5) * domeR * 0.18;
          const sa = (0.12 + mwRng() * 0.28) * starVis;
          ctx.fillStyle = rgba(isPaper ? "#2A4548" : "#D6E8EA", sa);
          ctx.fillRect(sx, sy, 1.1, 1.1);
        }
      }
      ctx.restore();
    }

    // 3. Soft center dome glow / atmospheric vignette
    const domeGlow = safeRadialGrad(
      ctx,
      domeCx,
      domeCy,
      domeR * 0.08,
      domeCx,
      domeCy,
      domeR * 1.18,
      isPaper
        ? [
            [0, rgba("#FFFFFF", 0.18)],
            [0.7, rgba("#B5C4BF", 0.05)],
            [1, rgba("#7B6F57", 0.16)]
          ]
        : [
            [0, rgba("#214145", active ? 0.24 : 0.14)],
            [0.68, rgba("#0D1B1E", 0.04)],
            [1, rgba("#03080A", 0.42)]
          ],
      "rgba(0,0,0,0)"
    );
    ctx.fillStyle = domeGlow;
    ctx.fillRect(0, 0, w, h);

    // 4. Constellations (delicate 0.7px brass/teal lines + hover highlight)
    let hoveredCon = null;
    const labelTargets = [];
    const showLabels = rt.state.showLabels !== false;
    const hoverX = rt.ptrActive ? rt.ptrX : -9999;
    const hoverY = rt.ptrActive ? rt.ptrY : -9999;

    for (let c = 0; c < sky.constellations.length; c++) {
      const con = sky.constellations[c];
      let sumX = 0;
      let sumY = 0;
      let cnt = 0;
      const segs = [];
      for (let l = 0; l < con.pairs.length; l++) {
        const a = con.pairs[l][0];
        const b = con.pairs[l][1];
        if (a.altDeg < -4 && b.altDeg < -4) continue;
        const pa = projectSky(a.altDeg, a.azDeg, domeCx, domeCy, domeR);
        const pb = projectSky(b.altDeg, b.azDeg, domeCx, domeCy, domeR);
        segs.push([pa.x, pa.y, pb.x, pb.y]);
        sumX += pa.x + pb.x;
        sumY += pa.y + pb.y;
        cnt += 2;
      }
      if (!cnt) continue;
      const cxCon = sumX / cnt;
      const cyCon = sumY / cnt;
      const dist = Math.hypot(hoverX - cxCon, hoverY - cyCon);
      const isHover = rt.ptrActive && dist < (rt.isMobile ? 54 : 74);
      if (isHover && (!hoveredCon || dist < hoveredCon.dist)) {
        hoveredCon = { id: con.id, name: con.name, dist: dist, x: cxCon, y: cyCon };
      }

      ctx.save();
      ctx.beginPath();
      for (let s = 0; s < segs.length; s++) {
        ctx.moveTo(segs[s][0], segs[s][1]);
        ctx.lineTo(segs[s][2], segs[s][3]);
      }
      ctx.lineWidth = isHover ? 1.15 : 0.7;
      ctx.strokeStyle = rgba(isHover ? inkBrass : inkLine, starVis * (isHover ? 0.78 : isPaper ? 0.34 : 0.28));
      ctx.stroke();
      ctx.restore();

      if ((showLabels && !rt.isMobile) || isHover || (showLabels && c < 4)) {
        labelTargets.push({ name: con.name, x: cxCon, y: cyCon, hover: isHover });
      }
    }

    rt.emitHoverConstellation(hoveredCon);

    // 5. ~120 spectral-tinted stars with optical halo & scintillation
    for (let i = 0; i < sky.stars.length; i++) {
      const st = sky.stars[i];
      if (st.altDeg < -2) continue;
      const sp = projectSky(st.altDeg, st.azDeg, domeCx, domeCy, domeR);
      if (sp.x < -12 || sp.x > w + 12 || sp.y < -12 || sp.y > h + 12) continue;
      const tw = rt.reducedMotion ? 1 : 0.88 + 0.12 * Math.sin(t * (1.2 + (i % 7) * 0.31) + i * 2.13);
      const size = clamp((3.6 - st.mag) * 0.58, 0.65, 2.75);
      const alpha = clamp((1.05 - st.mag * 0.14) * starVis * tw, 0.08, 0.98);
      const coreColor = isPaper ? (st.mag < 1.8 ? "#1B3B44" : "#3E5B62") : st.color;

      if (st.mag < 2.2) {
        const haloR = size * (st.mag < 0.8 ? 5.6 : 4.0);
        ctx.fillStyle = safeRadialGrad(ctx, sp.x, sp.y, 0.1, sp.x, sp.y, haloR, [
          [0, rgba(coreColor, alpha * (isPaper ? 0.22 : 0.42))],
          [1, rgba(coreColor, 0)]
        ], "rgba(0,0,0,0)");
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, haloR, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = rgba(coreColor, alpha);
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, size, 0, TAU);
      ctx.fill();

      // Subtle diffraction spike on brightest beacons
      if (!isPaper && st.mag < 0.9 && starVis > 0.4) {
        ctx.strokeStyle = rgba(st.color, alpha * 0.34);
        ctx.lineWidth = 0.7;
        const sr = size * 4.5;
        ctx.beginPath();
        ctx.moveTo(sp.x - sr, sp.y);
        ctx.lineTo(sp.x + sr, sp.y);
        ctx.moveTo(sp.x, sp.y - sr);
        ctx.lineTo(sp.x, sp.y + sr);
        ctx.stroke();
      }

      // Polaris beacon marker
      if (st.name === "Polaris" && showLabels) {
        ctx.strokeStyle = rgba(inkBrass, 0.48 * starVis);
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 7.5, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = rgba(inkBrass, 0.72 * starVis);
        ctx.font = "500 9px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText("POLARIS", sp.x + 11, sp.y + 3);
      }
    }

    // 6. Real Sun glow (when above or near horizon)
    if (sky.sun.altDeg > -6) {
      const sp = projectSky(Math.max(sky.sun.altDeg, -4), sky.sun.azDeg, domeCx, domeCy, domeR);
      const sr = rt.isMobile ? 16 : 22;
      ctx.fillStyle = safeRadialGrad(ctx, sp.x, sp.y, sr * 0.2, sp.x, sp.y, sr * 4.8, [
        [0, rgba(isPaper ? "#C98C3E" : "#FFF3CE", isPaper ? 0.42 : 0.65)],
        [0.35, rgba(isPaper ? "#C98C3E" : "#E5AD5A", isPaper ? 0.16 : 0.22)],
        [1, rgba("#E5AD5A", 0)]
      ], "rgba(0,0,0,0)");
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sr * 4.8, 0, TAU);
      ctx.fill();

      ctx.fillStyle = isPaper ? "#C88A32" : "#FFF4D2";
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sr * 0.48, 0, TAU);
      ctx.fill();
    }

    // 7. Real Moon disk with shaded phase terminator
    if (sky.moon.altDeg > -4) {
      const mp = projectSky(sky.moon.altDeg, sky.moon.azDeg, domeCx, domeCy, domeR);
      const mr = rt.isMobile ? 9 : 13;
      const mAlpha = isPaper ? 0.85 : lerp(0.95, 0.55, sky.daylight);

      // Subtle lunar halo
      ctx.fillStyle = safeRadialGrad(ctx, mp.x, mp.y, mr * 0.6, mp.x, mp.y, mr * 3.8, [
        [0, rgba(isPaper ? "#9D8B68" : "#D6E5E6", mAlpha * 0.26)],
        [1, rgba("#D6E5E6", 0)]
      ], "rgba(0,0,0,0)");
      ctx.beginPath();
      ctx.arc(mp.x, mp.y, mr * 3.8, 0, TAU);
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      ctx.arc(mp.x, mp.y, mr, 0, TAU);
      ctx.fillStyle = rgba(isPaper ? "#5A6261" : "#112228", mAlpha);
      ctx.fill();
      if (typeof ctx.clip === "function") {
        ctx.clip();
        const phase = clamp(sky.moon.phaseFraction, 0, 1);
        const lit = isPaper ? "#F7F1E2" : "#E8EFEA";
        const wax = phase <= 0.5;
        ctx.fillStyle = rgba(lit, mAlpha);
        ctx.beginPath();
        ctx.arc(mp.x, mp.y, mr + 0.5, wax ? -Math.PI / 2 : Math.PI / 2, wax ? Math.PI / 2 : (3 * Math.PI) / 2);
        ctx.fill();
        const termW = Math.cos(phase * TAU) * mr;
        ctx.fillStyle = termW > 0 ? rgba(isPaper ? "#5A6261" : "#112228", mAlpha) : rgba(lit, mAlpha);
        ctx.beginPath();
        safeEllipse(ctx, mp.x, mp.y, Math.max(0.5, Math.abs(termW)), mr + 0.5, 0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      ctx.strokeStyle = rgba(inkBrass, 0.35 * mAlpha);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.arc(mp.x, mp.y, mr, 0, TAU);
      ctx.stroke();
    }

    // 8. Visible naked-eye planets
    for (let i = 0; i < sky.planets.length; i++) {
      const pl = sky.planets[i];
      if (!pl.visible || pl.id === "uranus" || pl.id === "neptune") continue;
      const pp = projectSky(pl.altDeg, pl.azDeg, domeCx, domeCy, domeR);
      const pr = pl.id === "jupiter" || pl.id === "venus" ? 2.8 : 2.1;
      ctx.fillStyle = rgba(isPaper ? "#8F5A20" : pl.color, starVis * 0.92);
      ctx.beginPath();
      ctx.arc(pp.x, pp.y, pr, 0, TAU);
      ctx.fill();
      if (showLabels && starVis > 0.32 && !rt.isMobile) {
        ctx.fillStyle = rgba(inkBrass, starVis * 0.62);
        ctx.font = "500 8px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(pl.name, pp.x + 5, pp.y + 3);
      }
    }

    // 9. Constellation labels (monospaced, subtle, crisp)
    if (labelTargets.length > 0 && starVis > 0.25) {
      ctx.font = "500 8.5px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      for (let i = 0; i < labelTargets.length; i++) {
        const lt = labelTargets[i];
        if (lt.x < 36 || lt.x > w - 36 || lt.y < 24 || lt.y > h - 68) continue;
        ctx.fillStyle = rgba(lt.hover ? inkBrass : inkLine, starVis * (lt.hover ? 0.92 : 0.44));
        ctx.fillText(lt.name, lt.x, lt.y);
      }
      ctx.textAlign = "left";
    }

    // 10. Signature Ousia Brass Orbital Reticle
    ctx.save();
    const rings = [domeR * 0.35, domeR * 0.68, domeR];
    for (let r = 0; r < rings.length; r++) {
      ctx.beginPath();
      ctx.arc(domeCx, domeCy, rings[r], 0, TAU);
      ctx.lineWidth = r === 2 ? 1.15 : 0.7;
      ctx.strokeStyle = rgba(inkBrass, r === 2 ? 0.36 : 0.16);
      if (r === 1) safeDash(ctx, [3, 6]);
      else safeDash(ctx, []);
      ctx.stroke();
    }
    safeDash(ctx, []);

    // Degree tick marks on outer bezel
    ctx.strokeStyle = rgba(inkBrass, 0.30);
    for (let deg = 0; deg < 360; deg += 15) {
      const a = deg * DEG2RAD;
      const major = deg % 45 === 0;
      const len = major ? 7 : 3.5;
      ctx.lineWidth = major ? 0.9 : 0.55;
      ctx.beginPath();
      ctx.moveTo(domeCx + Math.cos(a) * (domeR - len), domeCy + Math.sin(a) * (domeR - len));
      ctx.lineTo(domeCx + Math.cos(a) * domeR, domeCy + Math.sin(a) * domeR);
      ctx.stroke();
    }

    // Slow-turning vernier arc matching Ousia orbital seal
    const vAngle = rt.reducedMotion ? 0.7 : t * (active ? 0.18 : 0.04);
    ctx.strokeStyle = rgba(active ? inkTeal : inkBrass, active ? 0.62 : 0.38);
    ctx.lineWidth = active ? 1.8 : 1.2;
    ctx.beginPath();
    ctx.arc(domeCx, domeCy, domeR + 5, vAngle, vAngle + (celebrating ? 1.9 : 0.95));
    ctx.stroke();

    // Subtle cardinal engraved marks
    ctx.font = "600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = rgba(inkBrass, 0.64);
    ctx.fillText("N", domeCx, domeCy - domeR - 14);
    ctx.fillText("S", domeCx, domeCy + domeR + 14);
    ctx.fillText("E", domeCx - domeR - 15, domeCy);
    ctx.fillText("W", domeCx + domeR + 15, domeCy);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.restore();

    // 11. Working-agent orbital beacons & delicate golden/teal arcs
    const agents = rt.agents.length > 0 ? rt.agents : [{ id: "aeolus", name: "Aeolus", state: status, pool: "main" }];
    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      const agActive = ag.state === "working" || ag.state === "thinking" || ag.state === "listening" || active;
      const agCeleb = ag.state === "celebrating" || celebrating;
      const orbitR = domeR * (i % 2 === 0 ? 1.0 : 0.68);
      const speed = agActive ? 0.22 + i * 0.05 : 0.045 + i * 0.015;
      const baseA = (i / Math.max(1, agents.length)) * TAU + (rt.reducedMotion ? 0.4 : t * speed);
      const bx = domeCx + Math.cos(baseA) * orbitR;
      const by = domeCy + Math.sin(baseA) * orbitR;
      const bCol = agCeleb ? "#F4C563" : agActive ? inkTeal : inkBrass;

      if (agActive || agCeleb) {
        ctx.strokeStyle = rgba(bCol, agCeleb ? 0.68 : 0.42);
        ctx.lineWidth = agCeleb ? 2.1 : 1.3;
        ctx.beginPath();
        ctx.arc(domeCx, domeCy, orbitR, baseA - (agCeleb ? 0.9 : 0.48), baseA);
        ctx.stroke();
      }
      ctx.fillStyle = safeRadialGrad(ctx, bx, by, 0.5, bx, by, agCeleb ? 18 : agActive ? 13 : 8, [
        [0, rgba(bCol, agActive || agCeleb ? 0.65 : 0.35)],
        [1, rgba(bCol, 0)]
      ], "rgba(0,0,0,0)");
      ctx.beginPath();
      ctx.arc(bx, by, agCeleb ? 18 : agActive ? 13 : 8, 0, TAU);
      ctx.fill();

      ctx.fillStyle = isPaper ? bCol : "#F7F1E2";
      ctx.beginPath();
      ctx.arc(bx, by, agActive || agCeleb ? 2.8 : 2.1, 0, TAU);
      ctx.fill();
    }

    // 12. Subtle rare meteor / shooting star when night & animated
    if (!isPaper && !rt.reducedMotion && sky.daylight < 0.25) {
      const cycle = t % 13.5;
      if (cycle < 0.95) {
        const p = cycle / 0.95;
        const sx = lerp(w * 0.18, w * 0.52, p);
        const sy = lerp(h * 0.10, h * 0.28, p);
        ctx.strokeStyle = safeLinearGrad(ctx, sx - 65, sy - 35, sx, sy, [
          [0, "rgba(255,245,220,0)"],
          [1, rgba("#FFF5DC", Math.sin(p * Math.PI) * 0.65)]
        ], "rgba(255,245,220,0.4)");
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(sx - 65, sy - 35);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      }
    }

    // 13. Pointer ripple
    if (rt.ripple.alpha > 0.01) {
      ctx.strokeStyle = rgba(inkBrass, rt.ripple.alpha * 0.36);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(rt.ripple.x, rt.ripple.y, rt.ripple.radius, 0, TAU);
      ctx.stroke();
    }

    // 14. Soft left/center readability scrim behind frosted chat
    if (!isPaper) {
      ctx.fillStyle = safeLinearGrad(ctx, 0, 0, w * 0.55, 0, [
        [0, rgba("#060C0E", 0.42)],
        [1, rgba("#060C0E", 0)]
      ], "rgba(0,0,0,0)");
      ctx.fillRect(0, 0, w * 0.55, h);
    }

    // 15. Foreground dark coastal-pine / observatory ridge silhouette
    const ridgeBase = h * 0.91;
    const ridgeColor = isPaper ? "#B7B5A5" : "#070D0F";
    const farRidgeColor = isPaper ? "#C9C5B5" : "#0C1819";
    ctx.fillStyle = farRidgeColor;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 24) {
      const nx = x / Math.max(1, w);
      const y = ridgeBase - 14 - Math.sin(nx * 5.2 + 0.6) * 14 - Math.sin(nx * 11.4) * 5;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Main near ridge + subtle observatory dome silhouette on far right
    ctx.fillStyle = ridgeColor;
    ctx.beginPath();
    ctx.moveTo(0, h);
    const rng = mulberry32(4207);
    const steps = Math.max(20, Math.floor(w / 14));
    for (let i = 0; i <= steps; i++) {
      const nx = i / steps;
      const x = nx * w;
      const pine = (i % 3 === 0 ? 1 : 0.45) * (6 + rng() * 14) * (nx < 0.25 || nx > 0.72 ? 1.15 : 0.35);
      const hill = Math.sin(nx * 3.6 + 2.1) * 10 + Math.cos(nx * 7.8) * 4;
      ctx.lineTo(x, ridgeBase + 8 + hill - pine);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Tiny observatory dome silhouette anchored on the right shoulder
    const obsX = w * 0.84;
    const obsY = ridgeBase - 1;
    const obsR = rt.isMobile ? 12 : 17;
    ctx.fillStyle = ridgeColor;
    ctx.fillRect(obsX - obsR, obsY - 4, obsR * 2, 24);
    ctx.beginPath();
    ctx.arc(obsX, obsY - 4, obsR, Math.PI, 0);
    ctx.fill();
    // Slit & warm pinpoint window
    ctx.strokeStyle = rgba(inkBrass, isPaper ? 0.55 : 0.36);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(obsX, obsY - 4, obsR - 2, -Math.PI * 0.42, -Math.PI * 0.22);
    ctx.stroke();
    ctx.fillStyle = rgba("#F2BC6B", active ? 0.88 : 0.52);
    ctx.fillRect(obsX - 2, obsY + 4, 4, 5);
  }

  /* ── WORLD 2: nouns-square (CC0 Nouns Town Square) ─────────────────────── */
  function renderNounsSquare(ctx, w, h, rt) {
    const isPaper = rt.state.theme === "paper";
    const hr = rt.sky.localHour;
    const dayAmt = smoothstep(5.5, 8.2, hr) * (1 - smoothstep(17.5, 20.4, hr));
    const duskAmt = clamp(1 - Math.abs(hr - 18.8) / 2.2, 0, 1) + clamp(1 - Math.abs(hr - 6.6) / 1.8, 0, 1);
    const t = rt.timeSec;
    const active = rt.state.status === "working" || rt.state.status === "thinking";
    const celeb = rt.state.status === "celebrating";

    const prevSmooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    const px = rt.isMobile ? 3 : 4;

    // Sky gradient (crisp CC0 daytime blue / coral dusk / cobalt lantern night)
    const nightTop = "#16213E";
    const nightBot = "#273A63";
    const dayTop = isPaper ? "#BFD6E2" : "#74B9E6";
    const dayBot = isPaper ? "#F0E9D8" : "#D6EEFA";
    let topC = mixHex(nightTop, dayTop, dayAmt);
    let botC = mixHex(nightBot, dayBot, dayAmt);
    if (duskAmt > 0.05) {
      botC = mixHex(botC, "#F6A672", Math.min(0.6, duskAmt * 0.55));
    }

    // Stepped pixel sky bands
    const bands = 6;
    const skyH = Math.ceil(h * 0.72);
    for (let i = 0; i < bands; i++) {
      const k = i / (bands - 1);
      ctx.fillStyle = mixHex(topC, botC, k);
      ctx.fillRect(0, Math.floor((skyH * i) / bands), w, Math.ceil(skyH / bands) + 1);
    }

    // Twinkling pixel stars at night
    if (dayAmt < 0.65) {
      const sAlpha = (1 - dayAmt) * 0.85;
      const rng = mulberry32(8088);
      for (let i = 0; i < 36; i++) {
        const sx = Math.floor((rng() * w) / px) * px;
        const sy = Math.floor((rng() * h * 0.44) / px) * px;
        const tw = rt.reducedMotion ? 1 : 0.45 + 0.55 * Math.sin(t * 2.4 + i * 1.9);
        ctx.fillStyle = rgba(i % 4 === 0 ? "#FDE047" : "#FFFFFF", sAlpha * tw);
        ctx.fillRect(sx, sy, px, px);
      }
    }

    // Pixel sun / moon badge
    const orbX = Math.floor((w * 0.16) / px) * px;
    const orbY = Math.floor((h * 0.14) / px) * px;
    const orbColor = dayAmt > 0.4 ? "#FACC15" : "#E2E8F0";
    ctx.fillStyle = orbColor;
    ctx.fillRect(orbX, orbY, px * 6, px * 6);
    ctx.fillRect(orbX - px, orbY + px, px * 8, px * 4);
    ctx.fillRect(orbX + px, orbY - px, px * 4, px * 8);

    // Floating CC0 Noggles monument watermark in upper sky (subtle crisp branding)
    const skyNogP = rt.isMobile ? 4 : 6;
    const skyNogX = w * 0.72 + Math.sin(t * 0.6) * (rt.reducedMotion ? 0 : 4);
    const skyNogY = h * 0.16 + Math.cos(t * 0.9) * (rt.reducedMotion ? 0 : 3);
    ctx.save();
    ctx.globalAlpha = dayAmt > 0.45 ? 0.92 : 0.82;
    drawNoggles(ctx, skyNogX, skyNogY, skyNogP, "#E11D48", "#101820");
    ctx.restore();

    // Drifting pixel clouds
    const cloudCol = dayAmt > 0.4 ? (isPaper ? "#F7F3E7" : "#FFFFFF") : "#3B4F78";
    const cloudDrift = rt.reducedMotion ? 0 : t * 7;
    for (let c = 0; c < 4; c++) {
      const cw = px * (10 + (c % 2) * 5);
      const cx = ((((c * w * 0.28 + cloudDrift * (0.6 + c * 0.15)) % (w + cw * 2)) + (w + cw * 2)) % (w + cw * 2)) - cw;
      const cy = Math.floor((h * (0.12 + (c % 3) * 0.08)) / px) * px;
      ctx.fillStyle = rgba(cloudCol, dayAmt > 0.4 ? 0.86 : 0.45);
      ctx.fillRect(Math.floor(cx / px) * px, cy, cw, px * 2);
      ctx.fillRect(Math.floor((cx + px * 2) / px) * px, cy - px * 2, cw - px * 4, px * 2);
    }

    // Modular Nouns Town buildings across horizon
    const plazaY = Math.floor((h * 0.74) / px) * px;
    const palette = dayAmt > 0.4
      ? ["#D97757", "#EAB308", "#3B82F6", "#14B8A6", "#F4F1E8", "#8B5CF6"]
      : ["#334155", "#475569", "#1E3A5F", "#134E4A", "#3F3F46", "#3B2E58"];
    const bCount = rt.isMobile ? 5 : 9;
    const bw = Math.ceil(w / bCount);
    const brng = mulberry32(1337);
    for (let b = 0; b < bCount; b++) {
      const bh = Math.floor((h * (0.14 + brng() * 0.22)) / px) * px;
      const bx = b * bw;
      const by = plazaY - bh;
      ctx.fillStyle = palette[b % palette.length];
      ctx.fillRect(bx + px, by, bw - px * 2, bh);
      // Roof trim
      ctx.fillStyle = rgba("#111827", 0.25);
      ctx.fillRect(bx, by - px, bw, px * 2);
      // Arched pixel windows
      const cols = Math.max(1, Math.floor((bw - px * 4) / (px * 4)));
      const rows = Math.max(1, Math.floor((bh - px * 4) / (px * 5)));
      for (let r = 0; r < Math.min(rows, 4); r++) {
        for (let col = 0; col < cols; col++) {
          const wx = bx + px * 3 + col * px * 4;
          const wy = by + px * 3 + r * px * 5;
          const lit = dayAmt < 0.55 && (r + col + b) % 2 === 0;
          ctx.fillStyle = lit ? "#FDE68A" : dayAmt > 0.4 ? "#1E293B" : "#0F172A";
          ctx.fillRect(wx, wy, px * 2, px * 3);
        }
      }
      // Warm street awning on bottom edge
      ctx.fillStyle = b % 2 === 0 ? "#E11D48" : "#F59E0B";
      ctx.fillRect(bx + px, plazaY - px * 4, bw - px * 2, px);
    }

    // Checkered plaza floor
    const tileW = px * 4;
    const tileH = px * 3;
    const c1 = dayAmt > 0.4 ? (isPaper ? "#EAE3D2" : "#F4EFE2") : "#1E293B";
    const c2 = dayAmt > 0.4 ? (isPaper ? "#D5CCB8" : "#DDD5C1") : "#283548";
    for (let y = plazaY; y < h; y += tileH) {
      for (let x = 0; x < w; x += tileW) {
        const odd = (Math.floor(x / tileW) + Math.floor((y - plazaY) / tileH)) % 2 === 0;
        ctx.fillStyle = odd ? c1 : c2;
        ctx.fillRect(x, y, tileW, tileH);
      }
    }

    // Street lantern glow at dusk/night
    const lampXs = rt.isMobile ? [w * 0.14, w * 0.86] : [w * 0.1, w * 0.5, w * 0.9];
    for (let i = 0; i < lampXs.length; i++) {
      const lx = Math.floor(lampXs[i] / px) * px;
      ctx.fillStyle = "#111827";
      ctx.fillRect(lx, plazaY - px * 9, px, px * 10);
      ctx.fillStyle = dayAmt < 0.65 ? "#FDE047" : "#CBD5E1";
      ctx.fillRect(lx - px, plazaY - px * 10, px * 3, px * 2);
      if (dayAmt < 0.65) {
        ctx.fillStyle = safeRadialGrad(ctx, lx + px * 0.5, plazaY - px * 9, px, lx + px * 0.5, plazaY - px * 9, px * 14, [
          [0, "rgba(253,224,71,0.35)"],
          [1, "rgba(253,224,71,0)"]
        ], "rgba(0,0,0,0)");
        ctx.beginPath();
        ctx.arc(lx + px * 0.5, plazaY - px * 9, px * 14, 0, TAU);
        ctx.fill();
      }
    }

    // Animated square-headed pixel citizens wearing deterministic Noggles!
    const agents = rt.agents.length > 0 ? rt.agents : [
      { id: "aeolus", name: "Aeolus", state: rt.state.status },
      { id: "scout", name: "Scout", state: "idle" },
      { id: "forge", name: "Forge", state: rt.state.status }
    ];
    const cp = rt.isMobile ? 2 : 3;
    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      const ng = pickNoggles(ag, i);
      const speed = ag.state === "working" || active ? 28 : 13;
      const laneW = Math.max(80, w - 40);
      const basePos = ((i + 0.5) / agents.length) * laneW + (rt.reducedMotion ? 0 : t * speed * (i % 2 === 0 ? 1 : -1));
      const x = 20 + (((basePos % laneW) + laneW) % laneW);
      const hop = rt.reducedMotion ? 0 : (celeb || ag.state === "celebrating" ? Math.abs(Math.sin(t * 7.5 + i)) * 12 : Math.abs(Math.sin(t * 3.8 + i * 1.7)) * 3);
      const footY = Math.floor((plazaY + px * 4 + (i % 2) * px * 3 - hop) / cp) * cp;
      const cx = Math.floor(x / cp) * cp;

      // Ground shadow
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(cx - cp * 2, plazaY + px * 4 + (i % 2) * px * 3, cp * 8, cp);
      // Legs
      ctx.fillStyle = "#1E293B";
      const step = rt.reducedMotion ? 0 : Math.sin(t * 6 + i * 2) > 0 ? cp : 0;
      ctx.fillRect(cx, footY - cp * 2, cp * 2, cp * 2);
      ctx.fillRect(cx + cp * 3, footY - cp * 2 - Math.round(step * 0.5), cp * 2, cp * 2);
      // Torso
      ctx.fillStyle = ng.body;
      ctx.fillRect(cx - cp, footY - cp * 7, cp * 7, cp * 5);
      // Square head
      ctx.fillStyle = ng.head;
      ctx.fillRect(cx - cp, footY - cp * 13, cp * 7, cp * 6);
      // Crisp CC0 Noggles on citizen!
      drawNoggles(ctx, cx - cp * 2, footY - cp * 11, Math.max(1, Math.round(cp * 0.68)), ng.frame, "#0F172A");

      // Speech sparkles when working/celebrating
      if (ag.state === "working" || ag.state === "thinking" || celeb || ag.state === "celebrating") {
        ctx.fillStyle = "#FACC15";
        const sy = footY - cp * 17 - (rt.reducedMotion ? 0 : Math.sin(t * 5 + i) * 3);
        ctx.fillRect(cx + cp, sy, cp, cp);
        ctx.fillRect(cx + cp * 3, sy - cp, cp, cp);
        ctx.fillRect(cx + cp * 5, sy, cp, cp);
      }
    }

    // Soft top vignette so centered frosted chat stays calm & crisp
    ctx.fillStyle = safeLinearGrad(ctx, 0, 0, 0, h * 0.66, [
      [0, rgba(isPaper ? "#F5EFE1" : dayAmt > 0.4 ? "#FFFFFF" : "#0D1528", dayAmt > 0.4 ? 0.34 : 0.24)],
      [1, "rgba(0,0,0,0)"]
    ], "rgba(0,0,0,0)");
    ctx.fillRect(0, 0, w, h * 0.66);

    ctx.imageSmoothingEnabled = prevSmooth;
  }

  /* ── WORLD 3: orrery-1911 (Mechanical Brass Orrery) ────────────────────── */
  function renderOrrery1911(ctx, w, h, rt) {
    const isPaper = rt.state.theme === "paper";
    const t = rt.timeSec;
    const active = rt.state.status === "working" || rt.state.status === "thinking" || rt.state.status === "celebrating";
    const bg0 = isPaper ? "#ECE5D3" : "#0B141A";
    const bg1 = isPaper ? "#DDD3BC" : "#11212B";
    const ink = isPaper ? "#2C3531" : "#D9C9A3";
    const grid = isPaper ? "#5A6258" : "#6BA2B0";
    const brass = isPaper ? "#8C6322" : "#CFA963";

    ctx.fillStyle = safeRadialGrad(ctx, w * 0.5, h * 0.5, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.72, [
      [0, bg1],
      [1, bg0]
    ], bg0);
    ctx.fillRect(0, 0, w, h);

    // Delicate blueprint graph crosshairs
    ctx.strokeStyle = rgba(grid, isPaper ? 0.08 : 0.075);
    ctx.lineWidth = 0.6;
    const step = rt.isMobile ? 36 : 48;
    ctx.beginPath();
    for (let x = (w * 0.5) % step; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = (h * 0.5) % step; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    const cx = w * 0.5 + rt.ptrSmoothX * 8;
    const cy = h * 0.48 + rt.ptrSmoothY * 6;
    const maxR = Math.min(w * 0.44, h * 0.43);

    // Crosshairs
    ctx.strokeStyle = rgba(brass, 0.2);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(cx - maxR * 1.12, cy);
    ctx.lineTo(cx + maxR * 1.12, cy);
    ctx.moveTo(cx, cy - maxR * 1.12);
    ctx.lineTo(cx, cy + maxR * 1.12);
    ctx.stroke();

    // Vintage degree protractor bezel
    const bezelR = maxR * 1.04;
    ctx.strokeStyle = rgba(brass, 0.48);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(cx, cy, bezelR, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, bezelR + 6, 0, TAU);
    ctx.lineWidth = 0.6;
    ctx.stroke();
    for (let d = 0; d < 360; d += 5) {
      const a = d * DEG2RAD;
      const major = d % 30 === 0;
      const mid = d % 10 === 0;
      const inner = bezelR - (major ? 9 : mid ? 5 : 2.5);
      ctx.beginPath();
      ctx.strokeStyle = rgba(brass, major ? 0.55 : 0.28);
      ctx.lineWidth = major ? 0.9 : 0.55;
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * bezelR, cy + Math.sin(a) * bezelR);
      ctx.stroke();
    }

    // Glowing brass Sun at center
    const sunR = rt.isMobile ? 9 : 13;
    ctx.fillStyle = safeRadialGrad(ctx, cx, cy, 1, cx, cy, sunR * 4.2, [
      [0, rgba(isPaper ? "#C88A28" : "#FFE8A8", isPaper ? 0.45 : 0.72)],
      [0.45, rgba(brass, 0.24)],
      [1, rgba(brass, 0)]
    ], "rgba(0,0,0,0)");
    ctx.beginPath();
    ctx.arc(cx, cy, sunR * 4.2, 0, TAU);
    ctx.fill();
    ctx.fillStyle = isPaper ? "#C58927" : "#F6D487";
    ctx.beginPath();
    ctx.arc(cx, cy, sunR, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = rgba(brass, 0.85);
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // 8 Keplerian orbital tracks + shaded planets + Saturn ring + Earth Moon
    const coords = [];
    const planets = rt.sky.planets;
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      const frac = (i + 1) / planets.length;
      const rx = maxR * (0.14 + frac * 0.83);
      const ry = rx * 0.86;
      const lon = (p.lonDeg + (rt.reducedMotion ? 0 : t * (0.08 / (i + 0.6)))) * DEG2RAD;
      const px = cx + Math.cos(lon) * rx;
      const py = cy - Math.sin(lon) * ry;
      coords.push({ x: px, y: py, p: p });

      // Engraved orbital ellipse
      ctx.beginPath();
      safeEllipse(ctx, cx, cy, rx, ry, 0, 0, TAU);
      ctx.strokeStyle = rgba(i % 2 === 0 ? ink : brass, isPaper ? 0.24 : 0.22);
      ctx.lineWidth = 0.75;
      safeDash(ctx, i >= 4 ? [3, 4] : []);
      ctx.stroke();
      safeDash(ctx, []);

      // Planet disc
      const pr = clamp((rt.isMobile ? 2.5 : 3.4) * p.scale, 2.2, 6.2);
      ctx.fillStyle = isPaper ? mixHex(p.color, "#342F25", 0.35) : p.color;
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, TAU);
      ctx.fill();

      // Saturn's tilted ring
      if (p.id === "saturn") {
        ctx.save();
        ctx.strokeStyle = rgba(brass, 0.8);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        safeEllipse(ctx, px, py, pr * 2.15, pr * 0.68, -0.38, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
      // Earth's orbiting moon dot
      if (p.id === "earth") {
        const ma = (rt.sky.moon.phaseFraction * TAU) + lon;
        const mx = px + Math.cos(ma) * (pr + 5.5);
        const my = py - Math.sin(ma) * (pr + 5.5);
        ctx.fillStyle = isPaper ? "#4A514C" : "#E5ECEC";
        ctx.beginPath();
        ctx.arc(mx, my, 1.4, 0, TAU);
        ctx.fill();
      }

      // Roman-numeral monospaced label
      if (rt.state.showLabels !== false) {
        ctx.fillStyle = rgba(ink, 0.68);
        ctx.font = "500 " + (rt.isMobile ? "7.5" : "8.5") + "px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(p.roman + " " + p.name, px + pr + 4.5, py + 3);
      }
    }

    // Golden vernier harmonic chords when active
    if (active && coords.length >= 6) {
      ctx.save();
      ctx.strokeStyle = rgba(brass, rt.state.status === "celebrating" ? 0.56 : 0.34);
      ctx.lineWidth = 0.85;
      safeDash(ctx, [4, 5]);
      ctx.beginPath();
      for (let i = 0; i < coords.length - 1; i += 2) {
        ctx.moveTo(coords[i].x, coords[i].y);
        ctx.lineTo(coords[(i + 3) % coords.length].x, coords[(i + 3) % coords.length].y);
      }
      ctx.stroke();
      safeDash(ctx, []);
      ctx.restore();
    }

    // Corner plate title
    if (rt.state.showLabels !== false && !rt.isMobile) {
      ctx.fillStyle = rgba(brass, 0.58);
      ctx.font = "500 9px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText("FIG. III — HELIOCENTRIC ORRERY · EPOCH J2000", 24, h - 22);
    }
  }

  /* ── WORLD 4: wind-atlas (Barometric Streamline Chart) ─────────────────── */
  function createWindParticles(count, seed) {
    const rng = mulberry32(seed);
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push({
        x: rng(),
        y: rng(),
        px: 0,
        py: 0,
        age: rng() * 120,
        life: 65 + rng() * 90
      });
    }
    return out;
  }

  function windVector(nx, ny, wDirDeg, wSpd, t, activeBoost) {
    // Wind direction is meteorological (coming FROM); flow blows toward dir+180
    const flowRad = (wDirDeg + 180) * DEG2RAD;
    const baseX = Math.sin(flowRad);
    const baseY = -Math.cos(flowRad);
    // Smooth dipole curl pressure field
    const dx1 = nx - 0.32;
    const dy1 = ny - 0.36;
    const d1 = dx1 * dx1 + dy1 * dy1 + 0.04;
    const dx2 = nx - 0.72;
    const dy2 = ny - 0.62;
    const d2 = dx2 * dx2 + dy2 * dy2 + 0.04;
    const swirlX = (-dy1 / d1) * 0.032 + (dy2 / d2) * 0.028 + Math.sin(ny * 7.5 + t * 0.25) * 0.14;
    const swirlY = (dx1 / d1) * 0.032 - (dx2 / d2) * 0.028 + Math.cos(nx * 6.5 - t * 0.22) * 0.14;
    const speedFactor = (0.28 + clamp(wSpd / 40, 0.15, 2.2)) * activeBoost;
    return {
      vx: (baseX * 0.78 + swirlX) * speedFactor,
      vy: (baseY * 0.78 + swirlY) * speedFactor
    };
  }

  function renderWindAtlas(ctx, w, h, rt) {
    const isPaper = rt.state.theme === "paper";
    const wx = rt.sky.weather;
    const active = rt.state.status === "working" || rt.state.status === "thinking" || rt.state.status === "celebrating";
    const bg = isPaper ? "#E8E1D2" : "#0E1B1A";
    const lineCol = isPaper ? "#3D544F" : "#76ADA2";
    const brass = isPaper ? "#8C6322" : "#CFA963";
    const streamCol = active ? (isPaper ? "#0F766E" : "#56D1C2") : (isPaper ? "#294B49" : "#D6E8E2");

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Lat/lon graticule
    ctx.strokeStyle = rgba(lineCol, isPaper ? 0.11 : 0.09);
    ctx.lineWidth = 0.6;
    const cols = rt.isMobile ? 5 : 9;
    const rows = rt.isMobile ? 6 : 6;
    ctx.beginPath();
    for (let c = 1; c < cols; c++) {
      const gx = (w * c) / cols;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    }
    for (let r = 1; r < rows; r++) {
      const gy = (h * r) / rows;
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
    }
    ctx.stroke();

    // Engraved topographic isobar contour rings
    const centers = [
      { x: w * 0.30, y: h * 0.34, rx: w * 0.16, ry: h * 0.14, rot: -0.25, label: "1024 H" },
      { x: w * 0.72, y: h * 0.62, rx: w * 0.18, ry: h * 0.15, rot: 0.32, label: "996 L" }
    ];
    for (let ci = 0; ci < centers.length; ci++) {
      const ct = centers[ci];
      for (let k = 1; k <= 5; k++) {
        ctx.beginPath();
        safeEllipse(ctx, ct.x, ct.y, ct.rx * (k * 0.42), ct.ry * (k * 0.42), ct.rot, 0, TAU);
        ctx.strokeStyle = rgba(lineCol, (isPaper ? 0.22 : 0.18) - k * 0.02);
        ctx.lineWidth = k === 1 ? 1.0 : 0.65;
        ctx.stroke();
      }
      if (rt.state.showLabels !== false) {
        ctx.fillStyle = rgba(brass, 0.62);
        ctx.font = "500 8.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(ct.label, ct.x - 16, ct.y + 3);
      }
    }

    // 750 desktop / 360 mobile silky airflow ribbon particles
    if (!rt.windParticles) {
      rt.windParticles = createWindParticles(rt.isMobile ? 360 : 750, 9143);
    }
    const pts = rt.windParticles;
    const activeBoost = active ? 1.65 : 1.0;
    const dt = rt.reducedMotion ? 0 : 0.0045;
    const ribbonSteps = rt.reducedMotion ? 7 : 6;

    ctx.lineCap = "round";
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!rt.reducedMotion) {
        p.age += 1;
        if (p.age > p.life || p.x < -0.02 || p.x > 1.02 || p.y < -0.02 || p.y > 1.02) {
          p.x = ((i * 0.6180339 + rt.timeSec * 0.07) % 1 + 1) % 1;
          p.y = ((i * 0.381966 + Math.sin(i * 1.7 + rt.timeSec) * 0.25) % 1 + 1) % 1;
          p.age = 0;
        }
      }
      let sx = p.x;
      let sy = p.y;
      const alpha = Math.sin(clamp(p.age / p.life, 0.08, 0.92) * Math.PI) * (active ? 0.72 : 0.48);
      ctx.beginPath();
      ctx.moveTo(sx * w, sy * h);
      for (let s = 0; s < ribbonSteps; s++) {
        const v = windVector(sx, sy, wx.windDirectionDeg, wx.windSpeedKmh, rt.timeSec, activeBoost);
        sx += v.vx * 0.011;
        sy += v.vy * 0.011;
        ctx.lineTo(sx * w, sy * h);
      }
      ctx.strokeStyle = rgba(i % 8 === 0 ? brass : streamCol, alpha);
      ctx.lineWidth = i % 8 === 0 ? 1.4 : 0.95;
      ctx.stroke();

      if (!rt.reducedMotion && dt > 0) {
        const v0 = windVector(p.x, p.y, wx.windDirectionDeg, wx.windSpeedKmh, rt.timeSec, activeBoost);
        p.x += v0.vx * dt;
        p.y += v0.vy * dt;
      }
    }

    // Small wind-rose compass in top-right / bottom-right corner
    const rx = w - (rt.isMobile ? 42 : 58);
    const ry = h - (rt.isMobile ? 42 : 56);
    const rr = rt.isMobile ? 18 : 24;
    ctx.strokeStyle = rgba(brass, 0.48);
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(rx, ry, rr, 0, TAU);
    ctx.stroke();
    const arrowA = (wx.windDirectionDeg + 180) * DEG2RAD;
    ctx.strokeStyle = rgba(streamCol, 0.82);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(rx - Math.sin(arrowA) * (rr * 0.55), ry + Math.cos(arrowA) * (rr * 0.55));
    ctx.lineTo(rx + Math.sin(arrowA) * (rr * 0.78), ry - Math.cos(arrowA) * (rr * 0.78));
    ctx.stroke();
    if (rt.state.showLabels !== false) {
      ctx.fillStyle = rgba(brass, 0.75);
      ctx.font = "500 8px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.fillText(Math.round(wx.windSpeedKmh) + " KM/H", rx, ry + rr + 12);
      ctx.textAlign = "left";
    }
  }

  /* ── WORLD 5: scriptorium (Candlelit Observatory Library) ──────────────── */
  function renderScriptorium(ctx, w, h, rt) {
    const isPaper = rt.state.theme === "paper";
    const t = rt.timeSec;
    const active = rt.state.status === "working" || rt.state.status === "thinking";
    const celeb = rt.state.status === "celebrating";
    const breath = rt.reducedMotion ? 1 : 0.92 + 0.08 * Math.sin(t * 2.1);

    ctx.fillStyle = safeLinearGrad(ctx, 0, 0, 0, h, isPaper
      ? [[0, "#EAE0CC"], [0.55, "#DED0B5"], [1, "#C9B796"]]
      : [[0, "#120F0C"], [0.58, "#1B1510"], [1, "#221A13"]], isPaper ? "#DED0B5" : "#18120E");
    ctx.fillRect(0, 0, w, h);

    // Subtle arched clerestory windows silhouette
    const winCount = rt.isMobile ? 2 : 4;
    const gap = w / (winCount + 1);
    const winW = Math.min(w * 0.14, 96);
    const winH = h * 0.42;
    const winTop = h * 0.07;

    for (let i = 0; i < winCount; i++) {
      const wx = gap * (i + 1) - winW * 0.5;
      ctx.fillStyle = isPaper ? rgba("#9E8D6F", 0.24) : rgba("#2B3D47", 0.34);
      ctx.beginPath();
      ctx.moveTo(wx, winTop + winH);
      ctx.lineTo(wx, winTop + winW * 0.5);
      ctx.arc(wx + winW * 0.5, winTop + winW * 0.5, winW * 0.5, Math.PI, 0);
      ctx.lineTo(wx + winW, winTop + winH);
      ctx.closePath();
      ctx.fill();

      // Diagonal volumetric light shaft
      ctx.fillStyle = safeLinearGrad(ctx, wx + winW * 0.3, winTop, wx + winW * 2.4, h, [
        [0, rgba(isPaper ? "#FFF8E7" : "#D6AE6F", (isPaper ? 0.14 : 0.065) * breath)],
        [1, "rgba(214,174,111,0)"]
      ], "rgba(0,0,0,0)");
      ctx.beginPath();
      ctx.moveTo(wx, winTop + winW * 0.4);
      ctx.lineTo(wx + winW, winTop + winW * 0.4);
      ctx.lineTo(wx + winW * 2.8, h);
      ctx.lineTo(wx + winW * 0.9, h);
      ctx.closePath();
      ctx.fill();

      // Window mullions
      ctx.strokeStyle = rgba(isPaper ? "#6E5D46" : "#0F0C09", 0.45);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(wx + winW * 0.5, winTop);
      ctx.lineTo(wx + winW * 0.5, winTop + winH);
      ctx.moveTo(wx, winTop + winH * 0.52);
      ctx.lineTo(wx + winW, winTop + winH * 0.52);
      ctx.stroke();
    }

    // Faint brass astrolabe chalk sketches in left & right margins
    const chalkCol = isPaper ? "#7A5B2A" : "#C9A563";
    const astroR = rt.isMobile ? 42 : 76;
    const positions = rt.isMobile ? [[w * 0.85, h * 0.64]] : [[w * 0.12, h * 0.52], [w * 0.88, h * 0.48]];
    for (let p = 0; p < positions.length; p++) {
      const ax = positions[p][0];
      const ay = positions[p][1];
      ctx.strokeStyle = rgba(chalkCol, isPaper ? 0.17 : 0.13);
      ctx.lineWidth = 0.8;
      for (let r = 0; r < 3; r++) {
        ctx.beginPath();
        ctx.arc(ax, ay, astroR * (0.42 + r * 0.28), 0, TAU);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(ax - astroR * 1.1, ay);
      ctx.lineTo(ax + astroR * 1.1, ay);
      ctx.moveTo(ax, ay - astroR * 1.1);
      ctx.lineTo(ax, ay + astroR * 1.1);
      ctx.stroke();
    }

    // Gentle breathing tallow candle halo rising subtly near bottom desk edge
    const cPower = (celeb ? 1.35 : active ? 1.18 : 0.92) * breath;
    const candleX = w * 0.5 + rt.ptrSmoothX * 14;
    const candleY = h * 0.98;
    const candleR = Math.max(w * 0.46, h * 0.48) * cPower;
    ctx.fillStyle = safeRadialGrad(ctx, candleX, candleY, 10, candleX, candleY, candleR, [
      [0, rgba("#F4A94B", isPaper ? 0.18 * cPower : 0.28 * cPower)],
      [0.4, rgba("#B86E2D", isPaper ? 0.08 * cPower : 0.12 * cPower)],
      [1, "rgba(0,0,0,0)"]
    ], "rgba(0,0,0,0)");
    ctx.fillRect(0, 0, w, h);

    // Slowly drifting golden dust motes
    const moteCount = rt.isMobile ? 28 : 54;
    const rng = mulberry32(1599);
    for (let i = 0; i < moteCount; i++) {
      const bx = rng();
      const by = rng();
      const mx = ((bx + (rt.reducedMotion ? 0 : Math.sin(t * 0.18 + i) * 0.03)) % 1 + 1) % 1 * w;
      const my = ((by - (rt.reducedMotion ? 0 : t * (0.008 + (i % 5) * 0.002))) % 1 + 1) % 1 * h;
      const a = (0.14 + 0.28 * (0.5 + 0.5 * Math.sin(t * 1.1 + i * 2.3))) * (active ? 1.2 : 1.0);
      ctx.fillStyle = rgba(isPaper ? "#8C6322" : "#F3D392", a);
      ctx.beginPath();
      ctx.arc(mx, my, 0.9 + (i % 3) * 0.55, 0, TAU);
      ctx.fill();
    }
  }

  /* ── WORLD 6: rain-greenhouse (Victorian Botanical Glasshouse) ─────────── */
  function drawFernFrond(ctx, x, y, len, angle, color, sway) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle + sway);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    safeQuad(ctx, len * 0.45, -len * 0.18, len, -len * 0.04);
    ctx.stroke();
    ctx.fillStyle = color;
    const leaves = 10;
    for (let i = 1; i <= leaves; i++) {
      const u = i / (leaves + 1);
      const lx = len * u;
      const ly = -len * 0.14 * Math.sin(u * Math.PI);
      const lSize = (1 - Math.abs(u - 0.35)) * (len * 0.19);
      ctx.beginPath();
      safeEllipse(ctx, lx, ly - lSize * 0.55, lSize * 0.38, lSize * 0.95, -0.5, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      safeEllipse(ctx, lx, ly + lSize * 0.55, lSize * 0.38, lSize * 0.95, 0.5, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function renderRainGreenhouse(ctx, w, h, rt) {
    const isPaper = rt.state.theme === "paper";
    const wx = rt.sky.weather;
    const t = rt.timeSec;
    const raining = wx.isRaining;
    const snowing = wx.isSnowing;
    const cloudy = wx.cloudCover > 0.55;

    ctx.fillStyle = safeLinearGrad(ctx, 0, 0, 0, h, isPaper
      ? [[0, "#D5DFD8"], [0.6, "#C5D4CA"], [1, "#B0C2B6"]]
      : [[0, "#0E1A17"], [0.55, "#14241F"], [1, "#182923"]], isPaper ? "#C5D4CA" : "#14241F");
    ctx.fillRect(0, 0, w, h);

    // Subtle atmospheric glass bloom (golden mist when clear, soft fog when overcast)
    const mistCol = raining ? (isPaper ? "#9EB4AF" : "#2D4742") : cloudy ? (isPaper ? "#E3E9E5" : "#405852") : "#D9BF7D";
    const mistAlpha = raining ? 0.24 : cloudy ? 0.26 : 0.16;
    ctx.fillStyle = safeRadialGrad(ctx, w * 0.5, h * 0.24, 16, w * 0.5, h * 0.24, Math.max(w, h) * 0.65, [
      [0, rgba(mistCol, mistAlpha)],
      [1, "rgba(0,0,0,0)"]
    ], "rgba(0,0,0,0)");
    ctx.fillRect(0, 0, w, h);

    // Arched Victorian iron mullion frame grid
    const mullion = isPaper ? "#42584D" : "#0A1411";
    ctx.strokeStyle = rgba(mullion, isPaper ? 0.36 : 0.65);
    const cols = rt.isMobile ? 4 : 7;
    const archY = h * 0.22;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let c = 1; c < cols; c++) {
      const mx = (w * c) / cols;
      ctx.moveTo(mx, 0);
      ctx.lineTo(mx, h);
    }
    ctx.moveTo(0, archY);
    ctx.lineTo(w, archY);
    ctx.moveTo(0, h * 0.62);
    ctx.lineTo(w, h * 0.62);
    ctx.stroke();
    // Overhead conservatory arches
    ctx.lineWidth = 2.4;
    const span = w / Math.max(2, Math.floor(cols / 2));
    for (let a = 0; a <= Math.floor(cols / 2); a++) {
      const ax = a * span;
      ctx.beginPath();
      ctx.arc(ax + span * 0.5, archY, span * 0.5, Math.PI, 0);
      ctx.stroke();
    }

    // Layered swaying fern & monstera silhouettes in bottom corners & upper eaves
    const sway = rt.reducedMotion ? 0 : Math.sin(t * 0.8) * 0.035;
    const leafDark = isPaper ? "#4B6959" : "#091511";
    const leafMid = isPaper ? "#668773" : "#112820";
    const fLen = rt.isMobile ? 110 : 185;
    drawFernFrond(ctx, -10, h - 20, fLen, -0.55, leafDark, sway);
    drawFernFrond(ctx, 18, h + 10, fLen * 0.88, -0.92, leafMid, -sway * 0.8);
    drawFernFrond(ctx, w + 10, h - 22, fLen, Math.PI + 0.52, leafDark, -sway);
    drawFernFrond(ctx, w - 22, h + 8, fLen * 0.86, Math.PI + 0.88, leafMid, sway * 0.9);
    // Upper eaves hanging ferns
    drawFernFrond(ctx, w * 0.12, -8, fLen * 0.62, 1.38, leafMid, sway * 1.1);
    drawFernFrond(ctx, w * 0.88, -8, fLen * 0.65, 1.78, leafDark, -sway * 1.1);

    // Weather-matched raindrops / drizzle / snow / pollen
    if (snowing) {
      const count = rt.isMobile ? 40 : 72;
      const rng = mulberry32(2025);
      for (let i = 0; i < count; i++) {
        const x = ((rng() + (rt.reducedMotion ? 0 : Math.sin(t * 0.6 + i) * 0.02)) % 1 + 1) % 1 * w;
        const y = ((rng() + (rt.reducedMotion ? 0 : t * (0.04 + (i % 4) * 0.01))) % 1 + 1) % 1 * h;
        ctx.fillStyle = rgba(isPaper ? "#FFFFFF" : "#E8F2F0", 0.52);
        ctx.beginPath();
        ctx.arc(x, y, 1.4 + (i % 3) * 0.6, 0, TAU);
        ctx.fill();
      }
    } else {
      // Intensify dramatically when truly raining; gentle conservatory ambient drizzle otherwise
      const dropCount = raining ? (rt.isMobile ? 48 : 88) : (rt.isMobile ? 16 : 28);
      const speedMult = raining ? 1.0 : 0.42;
      const rng = mulberry32(7731);
      for (let i = 0; i < dropCount; i++) {
        const laneX = rng() * w;
        const fallSpeed = (0.04 + rng() * 0.08) * speedMult;
        const rawY = ((rng() + (rt.reducedMotion ? 0 : t * fallSpeed)) % 1);
        const y = rawY * h;
        const curve = Math.sin(y * 0.02 + i * 1.7) * 5;
        const x = laneX + curve;
        const trailLen = (raining ? 34 : 18) + (i % 4) * 9;

        // Faint vertical wet track on curved glass
        ctx.strokeStyle = safeLinearGrad(ctx, x, y - trailLen, x, y, [
          [0, "rgba(210,235,228,0)"],
          [1, rgba(isPaper ? "#3D5E55" : "#C9E4DF", raining ? 0.34 : 0.16)]
        ], "rgba(200,230,224,0.18)");
        ctx.lineWidth = raining ? 1.3 : 0.9;
        ctx.beginPath();
        ctx.moveTo(x - curve * 0.25, y - trailLen);
        ctx.lineTo(x, y);
        ctx.stroke();

        // Refractive raindrop bead
        ctx.fillStyle = rgba(isPaper ? "#3B5E54" : "#E1F2EE", raining ? 0.62 : 0.34);
        ctx.beginPath();
        ctx.arc(x, y, raining ? 1.9 : 1.3, 0, TAU);
        ctx.fill();
      }
      // Subtle clear-day pollen motes when dry
      if (!raining) {
        const pRng = mulberry32(551);
        for (let i = 0; i < 20; i++) {
          const px = ((pRng() + (rt.reducedMotion ? 0 : Math.sin(t * 0.25 + i) * 0.03)) % 1 + 1) % 1 * w;
          const py = ((pRng() + (rt.reducedMotion ? 0 : Math.cos(t * 0.2 + i) * 0.03)) % 1 + 1) % 1 * h;
          ctx.fillStyle = rgba("#F4D483", 0.3);
          ctx.beginPath();
          ctx.arc(px, py, 1.3, 0, TAU);
          ctx.fill();
        }
      }
    }
  }

  /* ── WORLD 7: meadow-32 (Open 32-Bit Day-Cycle Habitat) ────────────────── */
  function drawStarterCreature(ctx, kind, cx, footY, p, phase, hopping) {
    const hop = Math.round(hopping ? Math.abs(Math.sin(phase * 3)) * p * 4 : Math.sin(phase) > 0.7 ? p : 0);
    const y = footY - hop;
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(cx - p * 2, footY, p * 6, p);

    if (kind === 0) {
      // Plump teal sprout-wisp
      ctx.fillStyle = "#0F766E";
      ctx.fillRect(cx - p * 2, y - p * 4, p * 6, p * 4);
      ctx.fillStyle = "#2DD4BF";
      ctx.fillRect(cx - p, y - p * 5, p * 4, p * 4);
      // Leaf sprout
      ctx.fillStyle = "#84CC16";
      ctx.fillRect(cx + p, y - p * 7, p * 2, p * 2);
      ctx.fillRect(cx, y - p * 6, p, p);
      // Eyes
      ctx.fillStyle = "#0F172A";
      ctx.fillRect(cx, y - p * 3, p, p);
      ctx.fillRect(cx + p * 2, y - p * 3, p, p);
    } else if (kind === 1) {
      // Warm amber solar-fox
      ctx.fillStyle = "#C2410C";
      ctx.fillRect(cx - p * 3, y - p * 3, p * 7, p * 3);
      ctx.fillStyle = "#F59E0B";
      ctx.fillRect(cx - p, y - p * 5, p * 5, p * 4);
      // Ears
      ctx.fillRect(cx - p, y - p * 7, p, p * 2);
      ctx.fillRect(cx + p * 3, y - p * 7, p, p * 2);
      // White tail tip
      ctx.fillStyle = "#FEF3C7";
      ctx.fillRect(cx - p * 4, y - p * 4, p * 2, p * 2);
      ctx.fillStyle = "#1E293B";
      ctx.fillRect(cx + p, y - p * 3, p, p);
      ctx.fillRect(cx + p * 3, y - p * 3, p, p);
    } else {
      // Sleepy slate pebble-owl
      ctx.fillStyle = "#475569";
      ctx.fillRect(cx - p * 2, y - p * 5, p * 6, p * 5);
      ctx.fillStyle = "#94A3B8";
      ctx.fillRect(cx - p, y - p * 3, p * 4, p * 3);
      // Tuft ears & amber eyes
      ctx.fillStyle = "#334155";
      ctx.fillRect(cx - p * 2, y - p * 6, p, p);
      ctx.fillRect(cx + p * 3, y - p * 6, p, p);
      ctx.fillStyle = "#FACC15";
      ctx.fillRect(cx - p, y - p * 4, p, p);
      ctx.fillRect(cx + p * 2, y - p * 4, p, p);
    }
  }

  function renderMeadow32(ctx, w, h, rt) {
    const hr = rt.sky.localHour;
    const isPaper = rt.state.theme === "paper";
    const t = rt.timeSec;
    const celeb = rt.state.status === "celebrating";
    const p = rt.isMobile ? 3 : 4;
    const prevSmooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;

    // 5-stage day cycle: Dawn -> Morning -> Day -> Dusk -> Night
    let topC, botC, hillFar, hillMid, hillNear, nightAmt;
    if (hr < 5 || hr >= 21) {
      topC = "#0F172A"; botC = "#1E293B"; hillFar = "#172536"; hillMid = "#14302E"; hillNear = "#0F2922"; nightAmt = 1;
    } else if (hr < 7.5) {
      const k = (hr - 5) / 2.5;
      topC = mixHex("#1E293B", "#7C93B8", k); botC = mixHex("#F4A287", "#FCE4B5", k);
      hillFar = mixHex("#2C354D", "#647B8C", k); hillMid = mixHex("#254A3E", "#3F7D58", k); hillNear = mixHex("#1A382E", "#2D6B43", k);
      nightAmt = 1 - k;
    } else if (hr < 10.5) {
      const k = (hr - 7.5) / 3;
      topC = mixHex("#7C93B8", "#3B9AE1", k); botC = mixHex("#FCE4B5", "#B5E4F7", k);
      hillFar = mixHex("#647B8C", "#5E9DB8", k); hillMid = mixHex("#3F7D58", "#439A5A", k); hillNear = mixHex("#2D6B43", "#2D7D3E", k);
      nightAmt = 0;
    } else if (hr < 17) {
      topC = "#3B9AE1"; botC = "#B5E4F7"; hillFar = "#5E9DB8"; hillMid = "#439A5A"; hillNear = "#2D7D3E"; nightAmt = 0;
    } else if (hr < 21) {
      const k = (hr - 17) / 4;
      topC = mixHex("#3B9AE1", "#182040", k); botC = mixHex("#F99B7D", "#2E2546", k);
      hillFar = mixHex("#6D658A", "#1C2438", k); hillMid = mixHex("#4A6352", "#172E2A", k); hillNear = mixHex("#2F5438", "#0F2922", k);
      nightAmt = smoothstep(0.35, 1, k);
    }

    if (isPaper) {
      topC = mixHex(topC, "#ECE5D3", 0.34);
      botC = mixHex(botC, "#F2ECDE", 0.36);
    }

    // Stepped sky bands
    const bands = 7;
    const skyH = Math.floor(h * 0.72);
    for (let i = 0; i < bands; i++) {
      ctx.fillStyle = mixHex(topC, botC, i / (bands - 1));
      ctx.fillRect(0, Math.floor((skyH * i) / bands), w, Math.ceil(skyH / bands) + 1);
    }

    // Stars at night
    if (nightAmt > 0.15) {
      const rng = mulberry32(3232);
      for (let i = 0; i < 42; i++) {
        const sx = Math.floor((rng() * w) / p) * p;
        const sy = Math.floor((rng() * h * 0.45) / p) * p;
        const tw = rt.reducedMotion ? 1 : 0.4 + 0.6 * Math.sin(t * 2.2 + i);
        ctx.fillStyle = rgba("#FEF9C3", nightAmt * tw * 0.85);
        ctx.fillRect(sx, sy, p, p);
      }
    }

    // Flat-shaded drifting pixel clouds
    const cCol = nightAmt > 0.6 ? "#334155" : "#F8FAFC";
    const drift = rt.reducedMotion ? 0 : t * 6;
    for (let c = 0; c < 4; c++) {
      const cw = p * (10 + (c % 2) * 4);
      const cx = ((((c * w * 0.27 + drift * (0.5 + c * 0.12)) % (w + cw * 2)) + w + cw * 2) % (w + cw * 2)) - cw;
      const cy = Math.floor((h * (0.14 + (c % 3) * 0.08)) / p) * p;
      ctx.fillStyle = rgba(cCol, nightAmt > 0.6 ? 0.4 : 0.82);
      ctx.fillRect(Math.floor(cx / p) * p, cy, cw, p * 2);
      ctx.fillRect(Math.floor((cx + p * 2) / p) * p, cy - p * 2, cw - p * 4, p * 2);
    }

    // Distant mountain silhouettes (pixel stepped)
    const horizonY = Math.floor((h * 0.66) / p) * p;
    ctx.fillStyle = hillFar;
    for (let x = 0; x < w; x += p * 2) {
      const nx = x / Math.max(1, w);
      const mh = Math.floor((Math.abs(Math.sin(nx * 5.2 + 0.4)) * h * 0.14 + Math.sin(nx * 13) * h * 0.025) / p) * p;
      ctx.fillRect(x, horizonY - mh, p * 2, mh + h * 0.1);
    }

    // Rolling mid hill
    const midY = Math.floor((h * 0.72) / p) * p;
    ctx.fillStyle = hillMid;
    for (let x = 0; x < w; x += p * 2) {
      const nx = x / Math.max(1, w);
      const hh = Math.floor((Math.sin(nx * 4.4 + 1.2) * h * 0.04 + h * 0.03) / p) * p;
      ctx.fillRect(x, midY - hh, p * 2, h - midY + hh);
    }

    // Foreground meadow ridge
    const groundY = Math.floor((h * 0.80) / p) * p;
    ctx.fillStyle = hillNear;
    ctx.fillRect(0, groundY, w, h - groundY);

    // Shimmering pond with specular sparkles
    const pondX = Math.floor((w * 0.64) / p) * p;
    const pondY = groundY + p * 4;
    const pondW = Math.floor((rt.isMobile ? w * 0.28 : w * 0.22) / p) * p;
    const pondH = p * 5;
    ctx.fillStyle = nightAmt > 0.6 ? "#1E3A5F" : "#38BDF8";
    ctx.fillRect(pondX, pondY, pondW, pondH);
    ctx.fillRect(pondX + p * 2, pondY - p, pondW - p * 4, p);
    for (let s = 0; s < 5; s++) {
      const spx = pondX + p * 2 + Math.floor(((s * 0.21 + (rt.reducedMotion ? 0 : t * 0.08)) % 0.8) * pondW / p) * p;
      ctx.fillStyle = rgba("#FFFFFF", nightAmt > 0.6 ? 0.45 : 0.7);
      ctx.fillRect(spx, pondY + (s % 3) * p, p * 2, p);
    }

    // Lantern post
    const lampX = Math.floor((w * 0.22) / p) * p;
    ctx.fillStyle = "#334155";
    ctx.fillRect(lampX, groundY - p * 8, p, p * 9);
    ctx.fillRect(lampX - p, groundY - p * 9, p * 3, p);
    ctx.fillStyle = nightAmt > 0.3 ? "#FDE047" : "#E2E8F0";
    ctx.fillRect(lampX, groundY - p * 8, p, p);
    if (nightAmt > 0.3) {
      ctx.fillStyle = safeRadialGrad(ctx, lampX + p * 0.5, groundY - p * 8, p, lampX + p * 0.5, groundY - p * 8, p * 16, [
        [0, rgba("#FDE047", nightAmt * 0.42)],
        [1, "rgba(253,224,71,0)"]
      ], "rgba(0,0,0,0)");
      ctx.beginPath();
      ctx.arc(lampX + p * 0.5, groundY - p * 8, p * 16, 0, TAU);
      ctx.fill();
    }

    // Swaying pixel wildflowers
    const fRng = mulberry32(444);
    const fCols = ["#FDE047", "#F472B6", "#FB923C", "#FFFFFF"];
    for (let f = 0; f < (rt.isMobile ? 10 : 20); f++) {
      const fx = Math.floor((fRng() * w) / p) * p;
      const fy = groundY + p * (1 + Math.floor(fRng() * 5));
      if (fx > pondX - p && fx < pondX + pondW + p && fy >= pondY - p) continue;
      const sway = rt.reducedMotion ? 0 : Math.sin(t * 2.2 + f) > 0.4 ? p * 0.5 : 0;
      ctx.fillStyle = "#166534";
      ctx.fillRect(fx, fy, p, p);
      ctx.fillStyle = fCols[f % fCols.length];
      ctx.fillRect(Math.floor((fx + sway) / p) * p, fy - p, p, p);
    }

    // 3 original starter pixel creatures (or user-provided spritePack images!)
    const packImgs = rt.spritePackImages;
    const lanes = [0.28, 0.46, 0.58];
    for (let i = 0; i < 3; i++) {
      const span = w * 0.34;
      const move = rt.reducedMotion ? 0 : Math.sin(t * (0.28 + i * 0.08) + i * 2.1) * span * 0.16;
      const cx = Math.floor((w * lanes[i] + move) / p) * p;
      const fy = groundY + p * (2 + (i % 2) * 3);
      const img = packImgs && packImgs[i];
      if (img && img.complete && img.naturalWidth > 0) {
        const size = p * 10;
        const hop = rt.reducedMotion ? 0 : (celeb ? Math.abs(Math.sin(t * 7 + i)) * p * 4 : Math.abs(Math.sin(t * 2.4 + i)) * p);
        try {
          ctx.drawImage(img, cx - size * 0.5, fy - size - hop, size, size);
        } catch (_e) {
          drawStarterCreature(ctx, i, cx, fy, p, t * 2 + i * 2.2, celeb);
        }
      } else {
        drawStarterCreature(ctx, i, cx, fy, p, t * 2 + i * 2.2, celeb);
      }
    }

    // Fireflies at dusk / night
    if (nightAmt > 0.35) {
      for (let i = 0; i < 14; i++) {
        const fx = ((i * 0.19 + (rt.reducedMotion ? 0 : Math.sin(t * 0.6 + i) * 0.04)) % 1 + 1) % 1 * w;
        const fy = groundY - p * 3 + Math.sin(t * 0.9 + i * 2.3) * p * 6;
        const glow = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 3 + i * 1.4));
        ctx.fillStyle = rgba("#FEF08A", nightAmt * glow * 0.85);
        ctx.fillRect(Math.floor(fx / p) * p, Math.floor(fy / p) * p, p, p);
      }
    }

    ctx.imageSmoothingEnabled = prevSmooth;
  }

  /* ── WORLD 8: field-instrument (Zero-Motion Focus) ─────────────────────── */
  function renderFieldInstrument(ctx, w, h, rt) {
    const isPaper = rt.state.theme === "paper";
    const bg = isPaper ? "#EEE7D9" : "#101A16";
    const ink = isPaper ? "#18241F" : "#E6EEE9";
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Architectural crosshair hairlines <= 4% opacity
    ctx.strokeStyle = rgba(ink, 0.036);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 0);
    ctx.lineTo(w * 0.5, h);
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.stroke();

    // Barely perceptible corner registration ticks
    const m = rt.isMobile ? 14 : 24;
    const len = 10;
    ctx.strokeStyle = rgba(ink, 0.04);
    ctx.beginPath();
    ctx.moveTo(m, m + len); ctx.lineTo(m, m); ctx.lineTo(m + len, m);
    ctx.moveTo(w - m - len, m); ctx.lineTo(w - m, m); ctx.lineTo(w - m, m + len);
    ctx.moveTo(m, h - m - len); ctx.lineTo(m, h - m); ctx.lineTo(m + len, h - m);
    ctx.moveTo(w - m - len, h - m); ctx.lineTo(w - m, h - m); ctx.lineTo(w - m, h - m - len);
    ctx.stroke();
  }

  const RENDERERS = {
    "far-watch": renderFarWatch,
    "nouns-square": renderNounsSquare,
    "orrery-1911": renderOrrery1911,
    "wind-atlas": renderWindAtlas,
    "scriptorium": renderScriptorium,
    "rain-greenhouse": renderRainGreenhouse,
    "meadow-32": renderMeadow32,
    "field-instrument": renderFieldInstrument
  };

  function resolveWorldId(id) {
    return typeof id === "string" && RENDERERS[id] ? id : DEFAULT_WORLD;
  }

  function renderWorldToCtx(ctx, worldId, w, h, rt) {
    const fn = RENDERERS[resolveWorldId(worldId)];
    if (!ctx || !fn || w <= 0 || h <= 0) return;
    ctx.save();
    fn(ctx, w, h, rt);
    ctx.restore();
  }

  /* ── Shared Preview Renderer (Gallery Thumbnails) ──────────────────────── */
  function renderPreview(miniCanvas, worldId, opts) {
    if (!miniCanvas || typeof miniCanvas.getContext !== "function") return;
    const o = opts && typeof opts === "object" ? opts : {};
    const w = Math.max(1, Number(o.width) || Number(miniCanvas.width) || 320);
    const h = Math.max(1, Number(o.height) || Number(miniCanvas.height) || 180);
    if (miniCanvas.width !== w) miniCanvas.width = w;
    if (miniCanvas.height !== h) miniCanvas.height = h;
    const ctx = miniCanvas.getContext("2d");
    if (!ctx) return;

    const nowMs = numPick(o.nowMs, Date.now());
    const state = {
      theme: o.theme === "paper" ? "paper" : "dark",
      status: cleanText(o.status || "idle", 16).toLowerCase(),
      agents: Array.isArray(o.agents) ? o.agents : [],
      skyOffsetMinutes: numPick(o.skyOffsetMinutes, worldId === "nouns-square" || worldId === "meadow-32" ? 0 : 0),
      showLabels: Boolean(o.showLabels),
      lat: numPick(o.lat, DEFAULT_LAT),
      lon: numPick(o.lon, DEFAULT_LON),
      weather: o.weather || { windSpeedKmh: 16, windDirectionDeg: 245, cloudCover: 0.3, isRaining: worldId === "rain-greenhouse" },
      sky: o.sky || null
    };
    const rt = {
      state: state,
      sky: computeSkyModel(state, nowMs),
      agents: normalizeAgents(state),
      timeSec: (nowMs % 600000) / 1000,
      isMobile: w < 220,
      reducedMotion: true,
      ptrX: 0,
      ptrY: 0,
      ptrActive: false,
      ptrSmoothX: 0,
      ptrSmoothY: 0,
      ripple: { x: 0, y: 0, radius: 0, alpha: 0 },
      windParticles: worldId === "wind-atlas" ? createWindParticles(190, 9143) : null,
      spritePackImages: null,
      emitHoverConstellation: function () {}
    };
    // Warm wind atlas ribbons so single-frame thumbnail shows flowing strokes
    if (rt.windParticles) {
      const wx = rt.sky.weather;
      for (let s = 0; s < 16; s++) {
        for (let i = 0; i < rt.windParticles.length; i++) {
          const p = rt.windParticles[i];
          const v = windVector(p.x, p.y, wx.windDirectionDeg, wx.windSpeedKmh, rt.timeSec, 1.0);
          p.x = (p.x + v.vx * 0.0045 + 1) % 1;
          p.y = (p.y + v.vy * 0.0045 + 1) % 1;
          p.age = (p.age + 1) % p.life;
        }
      }
    }
    ctx.clearRect(0, 0, w, h);
    renderWorldToCtx(ctx, worldId, w, h, rt);
  }

  /* ── Main Engine Factory ───────────────────────────────────────────────── */
  function create(canvas, opts) {
    if (!canvas || typeof canvas.getContext !== "function") {
      throw new Error("AeolusWorlds.create requires a valid canvas element");
    }
    const ctx = canvas.getContext("2d");
    const init = opts && typeof opts === "object" ? opts : {};
    const onWorldEvent = typeof init.onWorldEvent === "function" ? init.onWorldEvent : function () {};

    let destroyed = false;
    let rafId = null;
    let lastFrameMs = 0;
    let lastNowMs = 0;
    let cssW = 0;
    let cssH = 0;
    let currentWorld = resolveWorldId(init.worldId);
    let prevWorld = null;
    let fadeStartMs = 0;
    let lastHoverId = null;
    let fadeCanvas = null;

    const rt = {
      state: {
        theme: "dark",
        status: "idle",
        agents: [],
        skyOffsetMinutes: 0,
        showLabels: true,
        lat: DEFAULT_LAT,
        lon: DEFAULT_LON,
        weather: null,
        sky: null,
        companionState: "idle",
        spritePack: null
      },
      sky: null,
      agents: [],
      timeSec: 0,
      isMobile: Boolean(init.isMobile),
      reducedMotion: Boolean(init.reducedMotion),
      ptrX: 0,
      ptrY: 0,
      ptrActive: false,
      ptrSmoothX: 0,
      ptrSmoothY: 0,
      ripple: { x: 0, y: 0, radius: 0, alpha: 0 },
      windParticles: null,
      spritePackImages: null,
      emitHoverConstellation: function (info) {
        const nextId = info ? info.id : null;
        if (nextId !== lastHoverId) {
          lastHoverId = nextId;
          if (info) {
            onWorldEvent({ type: "hover-constellation", id: info.id, name: info.name });
          } else {
            onWorldEvent({ type: "hover-constellation", id: null, name: null });
          }
        }
      }
    };

    function loadSpritePack(pack) {
      if (!pack || typeof root.Image !== "function") {
        rt.spritePackImages = null;
        return;
      }
      const urls = Array.isArray(pack)
        ? pack
        : typeof pack === "object" && Array.isArray(pack.urls)
        ? pack.urls
        : typeof pack === "object"
        ? Object.keys(pack).map(function (k) { return pack[k]; })
        : [];
      const imgs = [];
      for (let i = 0; i < Math.min(urls.length, 3); i++) {
        const safe = safeSpriteUrl(urls[i]);
        if (!safe) continue;
        const img = new root.Image();
        img.src = safe;
        imgs.push(img);
      }
      rt.spritePackImages = imgs.length ? imgs : null;
    }

    function syncSize() {
      const rect = typeof canvas.getBoundingClientRect === "function" ? canvas.getBoundingClientRect() : null;
      const w = Math.max(1, Math.round((rect && rect.width) || canvas.clientWidth || canvas.width || 320));
      const h = Math.max(1, Math.round((rect && rect.height) || canvas.clientHeight || canvas.height || 180));
      const rawDpr = Number(root.devicePixelRatio) || 1;
      const dpr = clamp(rawDpr, 1, rt.isMobile ? 1.5 : 2);
      if (w !== cssW || h !== cssH || canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        cssW = w;
        cssH = h;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        if (typeof ctx.setTransform === "function") {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      }
      return { w: cssW, h: cssH };
    }

    function shouldAnimate() {
      if (destroyed || rt.reducedMotion) return false;
      if (root.document && root.document.hidden) return false;
      const isFading = prevWorld !== null;
      if (currentWorld === "field-instrument" && !isFading) return false;
      return true;
    }

    function stopLoop() {
      if (rafId !== null && typeof root.cancelAnimationFrame === "function") {
        root.cancelAnimationFrame(rafId);
      }
      rafId = null;
    }

    function tick(nowMs) {
      if (destroyed || !shouldAnimate()) {
        rafId = null;
        return;
      }
      const minInterval = rt.isMobile ? 32 : 14;
      if (lastFrameMs && nowMs - lastFrameMs < minInterval) {
        rafId = root.requestAnimationFrame(tick);
        return;
      }
      lastFrameMs = nowMs;
      renderOnce(Date.now(), nowMs);
      if (shouldAnimate()) {
        rafId = root.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    }

    function ensureLoop() {
      if (!shouldAnimate()) {
        stopLoop();
        return;
      }
      if (rafId === null && typeof root.requestAnimationFrame === "function") {
        rafId = root.requestAnimationFrame(tick);
      }
    }

    function drawFadeLayer(worldId, w, h, alpha) {
      if (root.document && typeof root.document.createElement === "function") {
        if (!fadeCanvas) fadeCanvas = root.document.createElement("canvas");
        if (fadeCanvas && typeof fadeCanvas.getContext === "function") {
          if (fadeCanvas.width !== w) fadeCanvas.width = w;
          if (fadeCanvas.height !== h) fadeCanvas.height = h;
          const fctx = fadeCanvas.getContext("2d");
          if (fctx) {
            fctx.clearRect(0, 0, w, h);
            renderWorldToCtx(fctx, worldId, w, h, rt);
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.drawImage(fadeCanvas, 0, 0, w, h);
            ctx.restore();
            return;
          }
        }
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      renderWorldToCtx(ctx, worldId, w, h, rt);
      ctx.restore();
    }

    function renderOnce(nowMs, animMs) {
      if (destroyed || !ctx) return;
      const ms = numPick(nowMs, Date.now());
      const aMs = numPick(animMs, ms);
      const dt = lastNowMs ? clamp((ms - lastNowMs) / 1000, 0, 0.25) : 0.016;
      lastNowMs = ms;
      rt.timeSec = rt.reducedMotion ? 0 : (ms % 86400000) / 1000;

      // Smooth pointer parallax
      const nx = cssW > 0 ? clamp((rt.ptrX / cssW) * 2 - 1, -1, 1) : 0;
      const ny = cssH > 0 ? clamp((rt.ptrY / cssH) * 2 - 1, -1, 1) : 0;
      rt.ptrSmoothX = lerp(rt.ptrSmoothX, rt.ptrActive ? nx : 0, rt.reducedMotion ? 1 : 0.1);
      rt.ptrSmoothY = lerp(rt.ptrSmoothY, rt.ptrActive ? ny : 0, rt.reducedMotion ? 1 : 0.1);

      if (rt.ripple.alpha > 0.005) {
        rt.ripple.radius += dt * 95;
        rt.ripple.alpha = Math.max(0, rt.ripple.alpha - dt * 1.15);
      }

      const size = syncSize();
      rt.sky = computeSkyModel(rt.state, ms);
      rt.agents = normalizeAgents(rt.state);

      ctx.clearRect(0, 0, size.w, size.h);

      if (prevWorld !== null && !rt.reducedMotion) {
        if (!fadeStartMs) fadeStartMs = aMs;
        const p = clamp((aMs - fadeStartMs) / CROSSFADE_MS, 0, 1);
        const eased = smoothstep(0, 1, p);
        renderWorldToCtx(ctx, prevWorld, size.w, size.h, rt);
        drawFadeLayer(currentWorld, size.w, size.h, eased);
        if (p >= 1) {
          prevWorld = null;
          fadeStartMs = 0;
          if (!shouldAnimate()) stopLoop();
        }
      } else {
        prevWorld = null;
        fadeStartMs = 0;
        renderWorldToCtx(ctx, currentWorld, size.w, size.h, rt);
      }
    }

    function setWorld(worldId) {
      const next = resolveWorldId(worldId);
      if (next === currentWorld) return;
      if (rt.reducedMotion || !lastNowMs) {
        prevWorld = null;
        fadeStartMs = 0;
      } else {
        prevWorld = currentWorld;
        fadeStartMs = 0;
      }
      currentWorld = next;
      lastHoverId = null;
      onWorldEvent({ type: "world-changed", worldId: currentWorld });
      renderOnce(Date.now());
      ensureLoop();
    }

    function setState(patch) {
      if (!patch || typeof patch !== "object") return;
      const prevPack = rt.state.spritePack;
      Object.assign(rt.state, patch);
      if (patch.theme === "paper" || patch.theme === "dark") rt.state.theme = patch.theme;
      if (patch.reducedMotion != null) rt.reducedMotion = Boolean(patch.reducedMotion);
      if (patch.isMobile != null) rt.isMobile = Boolean(patch.isMobile);
      if ("spritePack" in patch && patch.spritePack !== prevPack) {
        loadSpritePack(patch.spritePack);
      }
      if (!shouldAnimate()) {
        renderOnce(Date.now());
        stopLoop();
      } else {
        ensureLoop();
      }
    }

    function setPointer(x, y, active) {
      const wasActive = rt.ptrActive;
      if (typeof x === "number" && isFinite(x)) rt.ptrX = x;
      if (typeof y === "number" && isFinite(y)) rt.ptrY = y;
      rt.ptrActive = Boolean(active);
      if (rt.ptrActive && !wasActive) {
        rt.ripple = { x: rt.ptrX, y: rt.ptrY, radius: 4, alpha: 0.9 };
      }
      if (rt.reducedMotion && currentWorld !== "field-instrument") {
        renderOnce(Date.now());
      }
    }

    function onVisChange() {
      if (destroyed) return;
      if (root.document && root.document.hidden) {
        stopLoop();
      } else {
        renderOnce(Date.now());
        ensureLoop();
      }
    }

    if (root.document && typeof root.document.addEventListener === "function") {
      root.document.addEventListener("visibilitychange", onVisChange);
    }

    renderOnce(Date.now());
    ensureLoop();

    return {
      setWorld: setWorld,
      setState: setState,
      setPointer: setPointer,
      getWorldMeta: getWorldMeta,
      renderPreview: renderPreview,
      renderOnce: function (nowMs) {
        renderOnce(nowMs, nowMs);
      },
      destroy: function () {
        destroyed = true;
        stopLoop();
        if (root.document && typeof root.document.removeEventListener === "function") {
          root.document.removeEventListener("visibilitychange", onVisChange);
        }
        fadeCanvas = null;
        rt.windParticles = null;
        rt.spritePackImages = null;
      }
    };
  }

  root.AeolusWorlds = {
    create: create,
    getWorldMeta: getWorldMeta,
    listWorlds: listWorlds,
    renderPreview: renderPreview
  };
})(typeof window !== "undefined" ? window : globalThis);
`;

export function buildLivingWorldsEngineScript(): string {
  return ENGINE_JS;
}
