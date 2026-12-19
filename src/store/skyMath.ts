/**
 * Pure astronomical, ephemeris, constellation, and deterministic palette math.
 * Zero Node.js imports — safe for both server and browser bundles.
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const J2000_JD = 2451545.0;

function normalizeDeg(deg: number): number {
  const n = deg % 360;
  return n < 0 ? n + 360 : n;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** UTC Julian Date for a JS Date instance. */
export function julianDate(date: Date): number {
  return date.getTime() / 86_400_000 + 2440587.5;
}

/** Greenwich Mean Sidereal Time in degrees [0, 360). */
export function gmstDeg(jd: number): number {
  const d = jd - J2000_JD;
  const t = d / 36525.0;
  const gmst =
    280.46061837 +
    360.98564736629 * d +
    0.000387933 * t * t -
    (t * t * t) / 38_710_000.0;
  return normalizeDeg(gmst);
}

/** Local Sidereal Time in degrees [0, 360). East longitude positive. */
export function lstDeg(jd: number, lonDeg: number): number {
  return normalizeDeg(gmstDeg(jd) + lonDeg);
}

/**
 * Convert equatorial coordinates (RA/Dec in degrees, J2000) to horizontal
 * altitude/azimuth (0°=N, 90°=E, 180°=S, 270°=W).
 */
export function equatorialToHorizontal(
  raDeg: number,
  decDeg: number,
  latDeg: number,
  lstDegVal: number,
): { altDeg: number; azDeg: number } {
  const haRad = normalizeDeg(lstDegVal - raDeg) * DEG2RAD;
  const decRad = decDeg * DEG2RAD;
  const latRad = latDeg * DEG2RAD;

  const sinDec = Math.sin(decRad);
  const cosDec = Math.cos(decRad);
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const cosHa = Math.cos(haRad);
  const sinHa = Math.sin(haRad);

  const sinAlt = clamp(sinDec * sinLat + cosDec * cosLat * cosHa, -1, 1);
  const altDeg = Math.asin(sinAlt) * RAD2DEG;

  const y = -cosDec * sinHa;
  const x = sinDec * cosLat - cosDec * sinLat * cosHa;
  const azDeg = normalizeDeg(Math.atan2(y, x) * RAD2DEG);

  return { altDeg, azDeg };
}

/** Approximate geocentric equatorial & ecliptic position of the Sun (~0.01°). */
export function sunPosition(date: Date): { raDeg: number; decDeg: number; eclLonDeg: number } {
  const d = julianDate(date) - J2000_JD;
  const gRad = normalizeDeg(357.529 + 0.98560028 * d) * DEG2RAD;
  const q = normalizeDeg(280.459 + 0.98564736 * d);
  const eclLonDeg = normalizeDeg(q + 1.915 * Math.sin(gRad) + 0.02 * Math.sin(2 * gRad));
  const eclLonRad = eclLonDeg * DEG2RAD;
  const epsRad = (23.439 - 0.00000036 * d) * DEG2RAD;

  const raDeg = normalizeDeg(
    Math.atan2(Math.cos(epsRad) * Math.sin(eclLonRad), Math.cos(eclLonRad)) * RAD2DEG,
  );
  const decDeg = Math.asin(clamp(Math.sin(epsRad) * Math.sin(eclLonRad), -1, 1)) * RAD2DEG;
  return { raDeg, decDeg, eclLonDeg };
}

export type SolarPhase = "day" | "civil" | "nautical" | "astronomical" | "night";

/** Sun altitude, azimuth, and twilight phase for an observer location. */
export function sunAltitude(
  date: Date,
  latDeg: number,
  lonDeg: number,
): { altDeg: number; azDeg: number; phase: SolarPhase } {
  const jd = julianDate(date);
  const sun = sunPosition(date);
  const { altDeg, azDeg } = equatorialToHorizontal(sun.raDeg, sun.decDeg, latDeg, lstDeg(jd, lonDeg));

  let phase: SolarPhase;
  if (altDeg >= -0.833) {
    phase = "day";
  } else if (altDeg >= -6) {
    phase = "civil";
  } else if (altDeg >= -12) {
    phase = "nautical";
  } else if (altDeg >= -18) {
    phase = "astronomical";
  } else {
    phase = "night";
  }
  return { altDeg, azDeg, phase };
}

function moonPhaseName(phaseFraction: number): string {
  if (phaseFraction < 0.035 || phaseFraction >= 0.965) return "New Moon";
  if (phaseFraction < 0.215) return "Waxing Crescent";
  if (phaseFraction < 0.285) return "First Quarter";
  if (phaseFraction < 0.465) return "Waxing Gibbous";
  if (phaseFraction < 0.535) return "Full Moon";
  if (phaseFraction < 0.715) return "Waning Gibbous";
  if (phaseFraction < 0.785) return "Last Quarter";
  return "Waning Crescent";
}

/**
 * Moon equatorial & horizontal position plus illumination and phase metadata
 * using Meeus low-precision lunar orbital elements (~1° accuracy).
 */
export function moonPositionAndPhase(
  date: Date,
  latDeg: number,
  lonDeg: number,
): {
  raDeg: number;
  decDeg: number;
  altDeg: number;
  azDeg: number;
  phaseFraction: number;
  illumination: number;
  waxing: boolean;
  name: string;
} {
  const jd = julianDate(date);
  const d = jd - J2000_JD;

  const meanLon = normalizeDeg(218.316 + 13.176396 * d);
  const meanAnom = normalizeDeg(134.963 + 13.064993 * d);
  const argLat = normalizeDeg(93.272 + 13.22935 * d);
  const sunAnom = normalizeDeg(357.529 + 0.98560028 * d);
  const meanElong = normalizeDeg(297.85 + 12.190749 * d);

  const mRad = meanAnom * DEG2RAD;
  const fRad = argLat * DEG2RAD;
  const msRad = sunAnom * DEG2RAD;
  const dRad = meanElong * DEG2RAD;

  const eclLonDeg = normalizeDeg(
    meanLon +
      6.289 * Math.sin(mRad) +
      1.274 * Math.sin(2 * dRad - mRad) +
      0.658 * Math.sin(2 * dRad) +
      0.214 * Math.sin(2 * mRad) -
      0.186 * Math.sin(msRad) -
      0.114 * Math.sin(2 * fRad),
  );
  const eclLatDeg =
    5.128 * Math.sin(fRad) +
    0.28 * Math.sin(mRad + fRad) +
    0.277 * Math.sin(mRad - fRad) +
    0.173 * Math.sin(2 * dRad - fRad);

  const epsRad = (23.439 - 0.00000036 * d) * DEG2RAD;
  const lRad = eclLonDeg * DEG2RAD;
  const bRad = eclLatDeg * DEG2RAD;

  const sinB = Math.sin(bRad);
  const cosB = Math.cos(bRad);
  const sinL = Math.sin(lRad);
  const cosL = Math.cos(lRad);
  const sinE = Math.sin(epsRad);
  const cosE = Math.cos(epsRad);

  const raDeg = normalizeDeg(Math.atan2(cosB * sinL * cosE - sinB * sinE, cosB * cosL) * RAD2DEG);
  const decDeg = Math.asin(clamp(sinB * cosE + cosB * sinE * sinL, -1, 1)) * RAD2DEG;
  const { altDeg, azDeg } = equatorialToHorizontal(raDeg, decDeg, latDeg, lstDeg(jd, lonDeg));

  const sun = sunPosition(date);
  const elongDeg = normalizeDeg(eclLonDeg - sun.eclLonDeg);
  const phaseFraction = elongDeg / 360;
  const illumination = clamp((1 - Math.cos(elongDeg * DEG2RAD)) / 2, 0, 1);
  const waxing = elongDeg < 180;

  return {
    raDeg,
    decDeg,
    altDeg,
    azDeg,
    phaseFraction,
    illumination,
    waxing,
    name: moonPhaseName(phaseFraction),
  };
}

export interface PlanetPosition {
  id: string;
  name: string;
  color: string;
  semiMajorAu: number;
  displayRadius: number;
  lonDeg: number;
  radiusAu: number;
  periodDays: number;
}

interface OrbitalElementsJ2000 {
  id: string;
  name: string;
  color: string;
  displayRadius: number;
  periodDays: number;
  a0: number;
  aRate: number;
  e0: number;
  eRate: number;
  i0: number;
  iRate: number;
  l0: number;
  lRate: number;
  wBar0: number;
  wBarRate: number;
  omega0: number;
  omegaRate: number;
}

// JPL Standish approximate Keplerian elements valid 1800–2050 AD (J2000 frame).
const PLANET_ELEMENTS: readonly OrbitalElementsJ2000[] = [
  {
    id: "mercury",
    name: "Mercury",
    color: "#c2b8a8",
    displayRadius: 0.14,
    periodDays: 87.969,
    a0: 0.38709927,
    aRate: 0.00000037,
    e0: 0.20563593,
    eRate: 0.00001906,
    i0: 7.00497902,
    iRate: -0.00594749,
    l0: 252.2503235,
    lRate: 149472.67411175,
    wBar0: 77.45779628,
    wBarRate: 0.16047689,
    omega0: 48.33076593,
    omegaRate: -0.12534081,
  },
  {
    id: "venus",
    name: "Venus",
    color: "#eed6a7",
    displayRadius: 0.22,
    periodDays: 224.701,
    a0: 0.72333566,
    aRate: 0.0000039,
    e0: 0.00677672,
    eRate: -0.00004107,
    i0: 3.39467605,
    iRate: -0.0007889,
    l0: 181.9790995,
    lRate: 58517.81538729,
    wBar0: 131.60246718,
    wBarRate: 0.00268329,
    omega0: 76.67984255,
    omegaRate: -0.27769418,
  },
  {
    id: "earth",
    name: "Earth",
    color: "#7db7e8",
    displayRadius: 0.32,
    periodDays: 365.256,
    a0: 1.00000261,
    aRate: 0.00000562,
    e0: 0.01671123,
    eRate: -0.00004392,
    i0: -0.00001531,
    iRate: -0.01294668,
    l0: 100.46457166,
    lRate: 35999.37244981,
    wBar0: 102.93768193,
    wBarRate: 0.32327364,
    omega0: 0.0,
    omegaRate: 0.0,
  },
  {
    id: "mars",
    name: "Mars",
    color: "#d97a54",
    displayRadius: 0.42,
    periodDays: 686.98,
    a0: 1.52371034,
    aRate: 0.00001847,
    e0: 0.0933941,
    eRate: 0.00007882,
    i0: 1.84969142,
    iRate: -0.00813131,
    l0: -4.55343205,
    lRate: 19140.30268499,
    wBar0: -23.94362959,
    wBarRate: 0.44441088,
    omega0: 49.55953891,
    omegaRate: -0.29257343,
  },
  {
    id: "jupiter",
    name: "Jupiter",
    color: "#d8b48a",
    displayRadius: 0.56,
    periodDays: 4332.589,
    a0: 5.202887,
    aRate: -0.00011607,
    e0: 0.04838624,
    eRate: -0.00013253,
    i0: 1.30439695,
    iRate: -0.00183714,
    l0: 34.39644051,
    lRate: 3034.74612775,
    wBar0: 14.72847983,
    wBarRate: 0.21252668,
    omega0: 100.47390909,
    omegaRate: 0.20469106,
  },
  {
    id: "saturn",
    name: "Saturn",
    color: "#e6d29c",
    displayRadius: 0.71,
    periodDays: 10759.22,
    a0: 9.53667594,
    aRate: -0.0012506,
    e0: 0.05386179,
    eRate: -0.00050991,
    i0: 2.48599187,
    iRate: 0.00193609,
    l0: 49.95424423,
    lRate: 1222.49362201,
    wBar0: 92.59887831,
    wBarRate: -0.41897216,
    omega0: 113.66242448,
    omegaRate: -0.28867794,
  },
  {
    id: "uranus",
    name: "Uranus",
    color: "#9fd6df",
    displayRadius: 0.84,
    periodDays: 30688.5,
    a0: 19.18916464,
    aRate: -0.00196176,
    e0: 0.04725744,
    eRate: -0.00004397,
    i0: 0.77263783,
    iRate: -0.00242939,
    l0: 313.23810451,
    lRate: 428.48202785,
    wBar0: 170.9542763,
    wBarRate: 0.40805281,
    omega0: 74.01692503,
    omegaRate: 0.04240589,
  },
  {
    id: "neptune",
    name: "Neptune",
    color: "#6d8fe8",
    displayRadius: 0.96,
    periodDays: 60195.0,
    a0: 30.06992276,
    aRate: 0.00026291,
    e0: 0.00859048,
    eRate: 0.00005105,
    i0: 1.77004347,
    iRate: 0.00035372,
    l0: -55.12002969,
    lRate: 218.45945325,
    wBar0: 44.96476227,
    wBarRate: -0.32241464,
    omega0: 131.78422574,
    omegaRate: -0.00508664,
  },
];

function solveKeplerRad(meanAnomRad: number, eccentricity: number): number {
  let eAnom = meanAnomRad + eccentricity * Math.sin(meanAnomRad);
  for (let i = 0; i < 6; i++) {
    const f = eAnom - eccentricity * Math.sin(eAnom) - meanAnomRad;
    const fp = 1 - eccentricity * Math.cos(eAnom);
    eAnom -= f / fp;
  }
  return eAnom;
}

/** Heliocentric J2000 ecliptic longitude and radius for the 8 major planets. */
export function computePlanetaryPositions(date: Date): PlanetPosition[] {
  const t = (julianDate(date) - J2000_JD) / 36525.0;

  return PLANET_ELEMENTS.map((p) => {
    const a = p.a0 + p.aRate * t;
    const e = clamp(p.e0 + p.eRate * t, 0, 0.9);
    const inc = (p.i0 + p.iRate * t) * DEG2RAD;
    const meanLon = normalizeDeg(p.l0 + p.lRate * t);
    const wBar = p.wBar0 + p.wBarRate * t;
    const omega = p.omega0 + p.omegaRate * t;
    const argPeri = (wBar - omega) * DEG2RAD;
    const omegaRad = omega * DEG2RAD;

    const meanAnomDeg = ((meanLon - wBar + 180) % 360 + 360) % 360 - 180;
    const eAnom = solveKeplerRad(meanAnomDeg * DEG2RAD, e);

    const xPrime = a * (Math.cos(eAnom) - e);
    const yPrime = a * Math.sqrt(1 - e * e) * Math.sin(eAnom);

    const cosW = Math.cos(argPeri);
    const sinW = Math.sin(argPeri);
    const cosO = Math.cos(omegaRad);
    const sinO = Math.sin(omegaRad);
    const cosI = Math.cos(inc);
    const sinI = Math.sin(inc);

    const xEcl =
      (cosW * cosO - sinW * sinO * cosI) * xPrime +
      (-sinW * cosO - cosW * sinO * cosI) * yPrime;
    const yEcl =
      (cosW * sinO + sinW * cosO * cosI) * xPrime +
      (-sinW * sinO + cosW * cosO * cosI) * yPrime;
    const zEcl = sinW * sinI * xPrime + cosW * sinI * yPrime;

    return {
      id: p.id,
      name: p.name,
      color: p.color,
      semiMajorAu: p.a0,
      displayRadius: p.displayRadius,
      lonDeg: normalizeDeg(Math.atan2(yEcl, xEcl) * RAD2DEG),
      radiusAu: Math.hypot(xEcl, yEcl, zEcl),
      periodDays: p.periodDays,
    };
  });
}

export interface BrightStar {
  id: string;
  name?: string;
  constId: string;
  raDeg: number;
  decDeg: number;
  mag: number;
  bv?: number;
}

/**
 * 134 real bright and navigational stars (J2000 coordinates) spanning both
 * hemispheres and covering every endpoint in CONSTELLATION_LINES.
 */
export const BRIGHT_STARS: readonly BrightStar[] = [
  // Ursa Minor
  { id: "polaris", name: "Polaris", constId: "umi", raDeg: 37.95, decDeg: 89.26, mag: 1.98, bv: 0.6 },
  { id: "yildun", name: "Yildun", constId: "umi", raDeg: 263.05, decDeg: 86.59, mag: 4.35, bv: 0.02 },
  { id: "eps-umi", constId: "umi", raDeg: 251.49, decDeg: 82.04, mag: 4.21, bv: 0.9 },
  { id: "zeta-umi", constId: "umi", raDeg: 236.01, decDeg: 77.79, mag: 4.29, bv: 0.05 },
  { id: "kochab", name: "Kochab", constId: "umi", raDeg: 222.68, decDeg: 74.16, mag: 2.07, bv: 1.47 },
  { id: "pherkad", name: "Pherkad", constId: "umi", raDeg: 230.18, decDeg: 71.83, mag: 3.0, bv: 0.05 },
  { id: "eta-umi", constId: "umi", raDeg: 244.38, decDeg: 75.76, mag: 4.95, bv: 0.37 },

  // Ursa Major
  { id: "dubhe", name: "Dubhe", constId: "uma", raDeg: 165.93, decDeg: 61.75, mag: 1.79, bv: 1.07 },
  { id: "merak", name: "Merak", constId: "uma", raDeg: 165.46, decDeg: 56.38, mag: 2.37, bv: -0.02 },
  { id: "phecda", name: "Phecda", constId: "uma", raDeg: 178.46, decDeg: 53.69, mag: 2.44, bv: 0.0 },
  { id: "megrez", name: "Megrez", constId: "uma", raDeg: 183.86, decDeg: 57.03, mag: 3.31, bv: 0.08 },
  { id: "alioth", name: "Alioth", constId: "uma", raDeg: 193.51, decDeg: 55.96, mag: 1.77, bv: -0.02 },
  { id: "mizar", name: "Mizar", constId: "uma", raDeg: 200.98, decDeg: 54.93, mag: 2.23, bv: 0.02 },
  { id: "alkaid", name: "Alkaid", constId: "uma", raDeg: 206.89, decDeg: 49.31, mag: 1.86, bv: -0.19 },

  // Cassiopeia
  { id: "caph", name: "Caph", constId: "cas", raDeg: 2.29, decDeg: 59.15, mag: 2.27, bv: 0.34 },
  { id: "schedar", name: "Schedar", constId: "cas", raDeg: 10.13, decDeg: 56.54, mag: 2.23, bv: 1.17 },
  { id: "gamma-cas", name: "Gamma Cas", constId: "cas", raDeg: 14.18, decDeg: 60.72, mag: 2.47, bv: -0.15 },
  { id: "ruchbah", name: "Ruchbah", constId: "cas", raDeg: 21.45, decDeg: 60.24, mag: 2.68, bv: 0.13 },
  { id: "segin", name: "Segin", constId: "cas", raDeg: 28.6, decDeg: 63.67, mag: 3.38, bv: -0.15 },

  // Orion
  { id: "betelgeuse", name: "Betelgeuse", constId: "ori", raDeg: 88.79, decDeg: 7.41, mag: 0.5, bv: 1.85 },
  { id: "bellatrix", name: "Bellatrix", constId: "ori", raDeg: 81.28, decDeg: 6.35, mag: 1.64, bv: -0.22 },
  { id: "mintaka", name: "Mintaka", constId: "ori", raDeg: 83.0, decDeg: -0.3, mag: 2.23, bv: -0.22 },
  { id: "alnilam", name: "Alnilam", constId: "ori", raDeg: 84.05, decDeg: -1.2, mag: 1.69, bv: -0.19 },
  { id: "alnitak", name: "Alnitak", constId: "ori", raDeg: 85.19, decDeg: -1.94, mag: 1.77, bv: -0.21 },
  { id: "saiph", name: "Saiph", constId: "ori", raDeg: 86.94, decDeg: -9.67, mag: 2.09, bv: -0.18 },
  { id: "rigel", name: "Rigel", constId: "ori", raDeg: 78.63, decDeg: -8.2, mag: 0.13, bv: -0.03 },

  // Canis Major
  { id: "sirius", name: "Sirius", constId: "cma", raDeg: 101.29, decDeg: -16.72, mag: -1.46, bv: 0.0 },
  { id: "mirzam", name: "Mirzam", constId: "cma", raDeg: 95.67, decDeg: -17.96, mag: 1.98, bv: -0.23 },
  { id: "adhara", name: "Adhara", constId: "cma", raDeg: 104.66, decDeg: -28.97, mag: 1.5, bv: -0.21 },
  { id: "wezen", name: "Wezen", constId: "cma", raDeg: 107.1, decDeg: -26.39, mag: 1.84, bv: 0.68 },
  { id: "aludra", name: "Aludra", constId: "cma", raDeg: 111.02, decDeg: -29.3, mag: 2.45, bv: -0.08 },
  { id: "furud", constId: "cma", raDeg: 95.08, decDeg: -30.06, mag: 3.02, bv: -0.18 },

  // Canis Minor
  { id: "procyon", name: "Procyon", constId: "cmi", raDeg: 114.83, decDeg: 5.22, mag: 0.34, bv: 0.42 },
  { id: "gomeisa", name: "Gomeisa", constId: "cmi", raDeg: 111.79, decDeg: 8.29, mag: 2.89, bv: -0.09 },

  // Taurus
  { id: "aldebaran", name: "Aldebaran", constId: "tau", raDeg: 68.98, decDeg: 16.51, mag: 0.85, bv: 1.54 },
  { id: "elnath", name: "Elnath", constId: "tau", raDeg: 81.57, decDeg: 28.61, mag: 1.65, bv: -0.13 },
  { id: "zeta-tau", name: "Tianguan", constId: "tau", raDeg: 84.41, decDeg: 21.14, mag: 3.0, bv: -0.19 },
  { id: "ain", name: "Ain", constId: "tau", raDeg: 67.15, decDeg: 19.18, mag: 3.53, bv: 1.01 },
  { id: "hyadum-i", name: "Prima Hyadum", constId: "tau", raDeg: 64.95, decDeg: 15.63, mag: 3.65, bv: 0.99 },
  { id: "alcyone", name: "Alcyone", constId: "tau", raDeg: 56.87, decDeg: 24.11, mag: 2.87, bv: -0.09 },

  // Gemini
  { id: "castor", name: "Castor", constId: "gem", raDeg: 113.65, decDeg: 31.89, mag: 1.58, bv: 0.03 },
  { id: "pollux", name: "Pollux", constId: "gem", raDeg: 116.33, decDeg: 28.03, mag: 1.14, bv: 1.0 },
  { id: "alhena", name: "Alhena", constId: "gem", raDeg: 99.43, decDeg: 16.4, mag: 1.93, bv: 0.0 },
  { id: "wasat", name: "Wasat", constId: "gem", raDeg: 110.03, decDeg: 21.98, mag: 3.53, bv: 0.34 },
  { id: "mebsuta", name: "Mebsuta", constId: "gem", raDeg: 100.98, decDeg: 25.13, mag: 2.98, bv: 1.4 },
  { id: "tejat", name: "Tejat", constId: "gem", raDeg: 95.74, decDeg: 22.51, mag: 2.88, bv: 1.64 },

  // Auriga
  { id: "capella", name: "Capella", constId: "aur", raDeg: 79.17, decDeg: 46.0, mag: 0.08, bv: 0.8 },
  { id: "menkalinan", name: "Menkalinan", constId: "aur", raDeg: 89.88, decDeg: 44.95, mag: 1.9, bv: 0.03 },
  { id: "mahasim", name: "Mahasim", constId: "aur", raDeg: 89.93, decDeg: 37.21, mag: 2.62, bv: -0.08 },
  { id: "hassaleh", name: "Hassaleh", constId: "aur", raDeg: 74.25, decDeg: 33.17, mag: 2.69, bv: 1.53 },

  // Cygnus
  { id: "deneb", name: "Deneb", constId: "cyg", raDeg: 310.36, decDeg: 45.28, mag: 1.25, bv: 0.09 },
  { id: "sadr", name: "Sadr", constId: "cyg", raDeg: 305.56, decDeg: 40.26, mag: 2.23, bv: 0.67 },
  { id: "albireo", name: "Albireo", constId: "cyg", raDeg: 292.68, decDeg: 27.96, mag: 3.08, bv: 1.13 },
  { id: "gienah-cyg", name: "Gienah", constId: "cyg", raDeg: 311.55, decDeg: 33.97, mag: 2.48, bv: 1.03 },
  { id: "delta-cyg", name: "Fawaris", constId: "cyg", raDeg: 296.24, decDeg: 45.13, mag: 2.87, bv: -0.03 },

  // Lyra
  { id: "vega", name: "Vega", constId: "lyr", raDeg: 279.23, decDeg: 38.78, mag: 0.03, bv: 0.0 },
  { id: "eps-lyr", constId: "lyr", raDeg: 281.08, decDeg: 39.67, mag: 4.67, bv: 0.14 },
  { id: "zeta-lyr", constId: "lyr", raDeg: 281.19, decDeg: 37.6, mag: 4.36, bv: 0.19 },
  { id: "sheliak", name: "Sheliak", constId: "lyr", raDeg: 282.52, decDeg: 33.36, mag: 3.52, bv: 0.0 },
  { id: "sulafat", name: "Sulafat", constId: "lyr", raDeg: 284.74, decDeg: 32.69, mag: 3.24, bv: -0.05 },

  // Aquila
  { id: "altair", name: "Altair", constId: "aql", raDeg: 297.7, decDeg: 8.87, mag: 0.77, bv: 0.22 },
  { id: "tarazed", name: "Tarazed", constId: "aql", raDeg: 296.56, decDeg: 10.61, mag: 2.72, bv: 1.52 },
  { id: "alshain", name: "Alshain", constId: "aql", raDeg: 298.83, decDeg: 6.41, mag: 3.71, bv: 0.86 },
  { id: "zeta-aql", name: "Okab", constId: "aql", raDeg: 286.35, decDeg: 13.86, mag: 2.99, bv: 0.01 },
  { id: "delta-aql", constId: "aql", raDeg: 291.37, decDeg: 3.11, mag: 3.36, bv: 0.32 },
  { id: "theta-aql", constId: "aql", raDeg: 302.83, decDeg: -0.82, mag: 3.24, bv: -0.07 },

  // Pegasus
  { id: "markab", name: "Markab", constId: "peg", raDeg: 346.19, decDeg: 15.21, mag: 2.49, bv: -0.04 },
  { id: "scheat", name: "Scheat", constId: "peg", raDeg: 345.94, decDeg: 28.08, mag: 2.42, bv: 1.67 },
  { id: "algenib", name: "Algenib", constId: "peg", raDeg: 3.31, decDeg: 15.18, mag: 2.83, bv: -0.23 },
  { id: "enif", name: "Enif", constId: "peg", raDeg: 326.05, decDeg: 9.88, mag: 2.39, bv: 1.53 },

  // Andromeda
  { id: "alpheratz", name: "Alpheratz", constId: "and", raDeg: 2.1, decDeg: 29.09, mag: 2.06, bv: -0.11 },
  { id: "delta-and", constId: "and", raDeg: 9.83, decDeg: 30.86, mag: 3.27, bv: 1.28 },
  { id: "mirach", name: "Mirach", constId: "and", raDeg: 17.43, decDeg: 35.62, mag: 2.06, bv: 1.58 },
  { id: "almach", name: "Almach", constId: "and", raDeg: 30.97, decDeg: 42.33, mag: 2.1, bv: 1.37 },

  // Perseus
  { id: "mirfak", name: "Mirfak", constId: "per", raDeg: 51.08, decDeg: 49.86, mag: 1.79, bv: 0.48 },
  { id: "algol", name: "Algol", constId: "per", raDeg: 47.04, decDeg: 40.96, mag: 2.12, bv: -0.05 },
  { id: "gamma-per", constId: "per", raDeg: 46.2, decDeg: 53.51, mag: 2.93, bv: 0.7 },
  { id: "delta-per", constId: "per", raDeg: 55.73, decDeg: 47.79, mag: 3.01, bv: -0.13 },
  { id: "eps-per", constId: "per", raDeg: 59.46, decDeg: 40.01, mag: 2.9, bv: -0.18 },
  { id: "zeta-per", constId: "per", raDeg: 58.53, decDeg: 31.88, mag: 2.85, bv: 0.12 },

  // Leo
  { id: "regulus", name: "Regulus", constId: "leo", raDeg: 152.09, decDeg: 11.97, mag: 1.35, bv: -0.11 },
  { id: "eta-leo", constId: "leo", raDeg: 151.83, decDeg: 16.76, mag: 3.48, bv: -0.03 },
  { id: "algieba", name: "Algieba", constId: "leo", raDeg: 154.99, decDeg: 19.84, mag: 2.08, bv: 1.15 },
  { id: "adhafera", name: "Adhafera", constId: "leo", raDeg: 154.17, decDeg: 23.42, mag: 3.44, bv: 0.31 },
  { id: "rasalas", name: "Rasalas", constId: "leo", raDeg: 148.19, decDeg: 26.01, mag: 3.88, bv: 1.22 },
  { id: "zosma", name: "Zosma", constId: "leo", raDeg: 168.53, decDeg: 20.52, mag: 2.56, bv: 0.12 },
  { id: "denebola", name: "Denebola", constId: "leo", raDeg: 177.26, decDeg: 14.57, mag: 2.14, bv: 0.09 },
  { id: "chertan", name: "Chertan", constId: "leo", raDeg: 168.56, decDeg: 15.43, mag: 3.34, bv: 0.07 },

  // Boötes
  { id: "arcturus", name: "Arcturus", constId: "boo", raDeg: 213.92, decDeg: 19.18, mag: -0.05, bv: 1.23 },
  { id: "muphrid", name: "Muphrid", constId: "boo", raDeg: 208.67, decDeg: 18.4, mag: 2.68, bv: 0.58 },
  { id: "izar", name: "Izar", constId: "boo", raDeg: 221.25, decDeg: 27.07, mag: 2.37, bv: 0.97 },
  { id: "seginus", name: "Seginus", constId: "boo", raDeg: 218.02, decDeg: 38.31, mag: 3.03, bv: 0.19 },
  { id: "nekkar", name: "Nekkar", constId: "boo", raDeg: 225.49, decDeg: 40.39, mag: 3.5, bv: 0.97 },
  { id: "rho-boo", constId: "boo", raDeg: 217.96, decDeg: 30.37, mag: 3.58, bv: 1.29 },

  // Virgo
  { id: "spica", name: "Spica", constId: "vir", raDeg: 201.3, decDeg: -11.16, mag: 0.97, bv: -0.23 },
  { id: "porrima", name: "Porrima", constId: "vir", raDeg: 190.42, decDeg: -1.45, mag: 2.74, bv: 0.36 },
  { id: "vindemiatrix", name: "Vindemiatrix", constId: "vir", raDeg: 195.54, decDeg: 10.96, mag: 2.83, bv: 0.94 },
  { id: "zavijava", name: "Zavijava", constId: "vir", raDeg: 177.67, decDeg: 1.76, mag: 3.61, bv: 0.55 },
  { id: "heze", name: "Heze", constId: "vir", raDeg: 203.67, decDeg: -0.6, mag: 3.37, bv: 0.1 },

  // Corvus
  { id: "gienah-crv", name: "Gienah", constId: "crv", raDeg: 183.95, decDeg: -17.54, mag: 2.59, bv: -0.11 },
  { id: "kraz", name: "Kraz", constId: "crv", raDeg: 188.6, decDeg: -23.4, mag: 2.65, bv: 0.89 },
  { id: "algorab", name: "Algorab", constId: "crv", raDeg: 187.47, decDeg: -16.52, mag: 2.95, bv: -0.05 },
  { id: "minkar", name: "Minkar", constId: "crv", raDeg: 182.53, decDeg: -24.73, mag: 3.0, bv: 1.33 },

  // Scorpius
  { id: "graffias", name: "Acrab", constId: "sco", raDeg: 241.36, decDeg: -19.81, mag: 2.62, bv: -0.07 },
  { id: "dschubba", name: "Dschubba", constId: "sco", raDeg: 240.08, decDeg: -22.62, mag: 2.32, bv: -0.12 },
  { id: "antares", name: "Antares", constId: "sco", raDeg: 247.35, decDeg: -26.43, mag: 0.96, bv: 1.83 },
  { id: "tau-sco", constId: "sco", raDeg: 248.97, decDeg: -28.22, mag: 2.82, bv: -0.25 },
  { id: "eps-sco", name: "Larawag", constId: "sco", raDeg: 252.54, decDeg: -34.29, mag: 2.29, bv: 1.15 },
  { id: "zeta-sco", constId: "sco", raDeg: 253.65, decDeg: -42.36, mag: 3.62, bv: 1.37 },
  { id: "sargas", name: "Sargas", constId: "sco", raDeg: 264.33, decDeg: -43.0, mag: 1.87, bv: 0.4 },
  { id: "shaula", name: "Shaula", constId: "sco", raDeg: 263.4, decDeg: -37.1, mag: 1.63, bv: -0.22 },
  { id: "lesath", name: "Lesath", constId: "sco", raDeg: 262.69, decDeg: -37.3, mag: 2.69, bv: -0.22 },

  // Crux
  { id: "acrux", name: "Acrux", constId: "cru", raDeg: 186.65, decDeg: -63.1, mag: 0.76, bv: -0.24 },
  { id: "mimosa", name: "Mimosa", constId: "cru", raDeg: 191.93, decDeg: -59.69, mag: 1.25, bv: -0.23 },
  { id: "gacrux", name: "Gacrux", constId: "cru", raDeg: 187.79, decDeg: -57.11, mag: 1.63, bv: 1.59 },
  { id: "imai", name: "Imai", constId: "cru", raDeg: 183.79, decDeg: -58.75, mag: 2.79, bv: -0.19 },

  // Carina
  { id: "canopus", name: "Canopus", constId: "car", raDeg: 95.99, decDeg: -52.7, mag: -0.74, bv: 0.15 },
  { id: "miaplacidus", name: "Miaplacidus", constId: "car", raDeg: 138.3, decDeg: -69.72, mag: 1.68, bv: 0.0 },
  { id: "avior", name: "Avior", constId: "car", raDeg: 125.63, decDeg: -59.51, mag: 1.86, bv: 1.28 },
  { id: "aspidiske", name: "Aspidiske", constId: "car", raDeg: 139.27, decDeg: -59.28, mag: 2.25, bv: 0.18 },

  // Additional navigational & bright stars
  { id: "fomalhaut", name: "Fomalhaut", constId: "psa", raDeg: 344.41, decDeg: -29.62, mag: 1.16, bv: 0.09 },
  { id: "achernar", name: "Achernar", constId: "eri", raDeg: 24.43, decDeg: -57.24, mag: 0.46, bv: -0.16 },
  { id: "rigil-kent", name: "Alpha Centauri", constId: "cen", raDeg: 219.9, decDeg: -60.84, mag: -0.01, bv: 0.71 },
  { id: "hadar", name: "Hadar", constId: "cen", raDeg: 210.96, decDeg: -60.37, mag: 0.61, bv: -0.23 },
  { id: "alnair", name: "Alnair", constId: "gru", raDeg: 332.06, decDeg: -46.96, mag: 1.74, bv: -0.13 },
  { id: "peacock", name: "Peacock", constId: "pav", raDeg: 306.41, decDeg: -56.74, mag: 1.94, bv: -0.2 },
  { id: "atria", name: "Atria", constId: "tra", raDeg: 252.17, decDeg: -69.03, mag: 1.92, bv: 1.44 },
  { id: "alphecca", name: "Alphecca", constId: "crb", raDeg: 233.67, decDeg: 26.71, mag: 2.22, bv: -0.02 },
  { id: "rasalhague", name: "Rasalhague", constId: "oph", raDeg: 263.73, decDeg: 12.56, mag: 2.08, bv: 0.15 },
  { id: "hamal", name: "Hamal", constId: "ari", raDeg: 31.79, decDeg: 23.46, mag: 2.0, bv: 1.15 },
  { id: "alphard", name: "Alphard", constId: "hya", raDeg: 141.9, decDeg: -8.66, mag: 1.98, bv: 1.44 },
  { id: "diphda", name: "Diphda", constId: "cet", raDeg: 10.9, decDeg: -17.99, mag: 2.04, bv: 1.02 },
  { id: "kaus-australis", name: "Kaus Australis", constId: "sgr", raDeg: 276.04, decDeg: -34.38, mag: 1.85, bv: -0.03 },
  { id: "nunki", name: "Nunki", constId: "sgr", raDeg: 283.82, decDeg: -26.3, mag: 2.02, bv: -0.22 },
];

export interface ConstellationLines {
  id: string;
  name: string;
  edges: ReadonlyArray<readonly [string, string]>;
}

/** 22 recognizable constellations referencing verified BRIGHT_STARS IDs. */
export const CONSTELLATION_LINES: readonly ConstellationLines[] = [
  {
    id: "ori",
    name: "Orion",
    edges: [
      ["betelgeuse", "bellatrix"],
      ["betelgeuse", "alnitak"],
      ["bellatrix", "mintaka"],
      ["mintaka", "alnilam"],
      ["alnilam", "alnitak"],
      ["mintaka", "rigel"],
      ["alnitak", "saiph"],
      ["rigel", "saiph"],
    ],
  },
  {
    id: "uma",
    name: "Ursa Major",
    edges: [
      ["dubhe", "merak"],
      ["merak", "phecda"],
      ["phecda", "megrez"],
      ["megrez", "dubhe"],
      ["megrez", "alioth"],
      ["alioth", "mizar"],
      ["mizar", "alkaid"],
    ],
  },
  {
    id: "umi",
    name: "Ursa Minor",
    edges: [
      ["polaris", "yildun"],
      ["yildun", "eps-umi"],
      ["eps-umi", "zeta-umi"],
      ["zeta-umi", "kochab"],
      ["kochab", "pherkad"],
      ["pherkad", "eta-umi"],
      ["eta-umi", "zeta-umi"],
    ],
  },
  {
    id: "cas",
    name: "Cassiopeia",
    edges: [
      ["caph", "schedar"],
      ["schedar", "gamma-cas"],
      ["gamma-cas", "ruchbah"],
      ["ruchbah", "segin"],
    ],
  },
  {
    id: "cyg",
    name: "Cygnus",
    edges: [
      ["deneb", "sadr"],
      ["sadr", "albireo"],
      ["delta-cyg", "sadr"],
      ["sadr", "gienah-cyg"],
    ],
  },
  {
    id: "sco",
    name: "Scorpius",
    edges: [
      ["graffias", "dschubba"],
      ["dschubba", "antares"],
      ["antares", "tau-sco"],
      ["tau-sco", "eps-sco"],
      ["eps-sco", "zeta-sco"],
      ["zeta-sco", "sargas"],
      ["sargas", "shaula"],
      ["shaula", "lesath"],
    ],
  },
  {
    id: "leo",
    name: "Leo",
    edges: [
      ["regulus", "eta-leo"],
      ["eta-leo", "algieba"],
      ["algieba", "adhafera"],
      ["adhafera", "rasalas"],
      ["algieba", "zosma"],
      ["zosma", "denebola"],
      ["denebola", "chertan"],
      ["chertan", "regulus"],
      ["zosma", "chertan"],
    ],
  },
  {
    id: "cru",
    name: "Crux",
    edges: [
      ["acrux", "gacrux"],
      ["mimosa", "imai"],
    ],
  },
  {
    id: "peg",
    name: "Pegasus",
    edges: [
      ["markab", "scheat"],
      ["scheat", "alpheratz"],
      ["alpheratz", "algenib"],
      ["algenib", "markab"],
      ["markab", "enif"],
    ],
  },
  {
    id: "lyr",
    name: "Lyra",
    edges: [
      ["vega", "eps-lyr"],
      ["vega", "zeta-lyr"],
      ["zeta-lyr", "sheliak"],
      ["sheliak", "sulafat"],
      ["sulafat", "zeta-lyr"],
    ],
  },
  {
    id: "aql",
    name: "Aquila",
    edges: [
      ["tarazed", "altair"],
      ["altair", "alshain"],
      ["altair", "delta-aql"],
      ["delta-aql", "zeta-aql"],
      ["delta-aql", "theta-aql"],
    ],
  },
  {
    id: "tau",
    name: "Taurus",
    edges: [
      ["alcyone", "hyadum-i"],
      ["hyadum-i", "aldebaran"],
      ["hyadum-i", "ain"],
      ["ain", "elnath"],
      ["aldebaran", "zeta-tau"],
    ],
  },
  {
    id: "gem",
    name: "Gemini",
    edges: [
      ["castor", "pollux"],
      ["castor", "mebsuta"],
      ["mebsuta", "tejat"],
      ["pollux", "wasat"],
      ["wasat", "alhena"],
    ],
  },
  {
    id: "aur",
    name: "Auriga",
    edges: [
      ["capella", "menkalinan"],
      ["menkalinan", "mahasim"],
      ["mahasim", "elnath"],
      ["elnath", "hassaleh"],
      ["hassaleh", "capella"],
    ],
  },
  {
    id: "boo",
    name: "Boötes",
    edges: [
      ["arcturus", "muphrid"],
      ["arcturus", "izar"],
      ["izar", "rho-boo"],
      ["rho-boo", "seginus"],
      ["seginus", "nekkar"],
      ["nekkar", "izar"],
    ],
  },
  {
    id: "and",
    name: "Andromeda",
    edges: [
      ["alpheratz", "delta-and"],
      ["delta-and", "mirach"],
      ["mirach", "almach"],
    ],
  },
  {
    id: "per",
    name: "Perseus",
    edges: [
      ["gamma-per", "mirfak"],
      ["mirfak", "delta-per"],
      ["delta-per", "eps-per"],
      ["eps-per", "zeta-per"],
      ["mirfak", "algol"],
    ],
  },
  {
    id: "crv",
    name: "Corvus",
    edges: [
      ["gienah-crv", "algorab"],
      ["algorab", "kraz"],
      ["kraz", "minkar"],
      ["minkar", "gienah-crv"],
    ],
  },
  {
    id: "cma",
    name: "Canis Major",
    edges: [
      ["mirzam", "sirius"],
      ["sirius", "wezen"],
      ["wezen", "adhara"],
      ["wezen", "aludra"],
      ["adhara", "furud"],
    ],
  },
  {
    id: "cmi",
    name: "Canis Minor",
    edges: [["procyon", "gomeisa"]],
  },
  {
    id: "vir",
    name: "Virgo",
    edges: [
      ["zavijava", "porrima"],
      ["porrima", "vindemiatrix"],
      ["porrima", "heze"],
      ["heze", "spica"],
    ],
  },
  {
    id: "car",
    name: "Carina",
    edges: [
      ["canopus", "avior"],
      ["avior", "aspidiske"],
      ["aspidiske", "miaplacidus"],
    ],
  },
];

/** Map B-V color index to a subtle authentic star tint hex color. */
export function spectralColorFromBv(bv?: number): string {
  if (bv === undefined || !Number.isFinite(bv)) return "#f7f4eb";
  if (bv < 0.0) return "#bfd7ff";
  if (bv < 0.4) return "#f7f4eb";
  if (bv < 0.85) return "#ffe7b8";
  if (bv < 1.35) return "#ffbf82";
  return "#ff9c6e";
}

const TIMEZONE_CITY_COORDS: Record<string, { lat: number; lon: number; label: string }> = {
  "America/New_York": { lat: 40.71, lon: -74.01, label: "US Eastern (approx.)" },
  "America/Detroit": { lat: 42.33, lon: -83.05, label: "US Eastern (approx.)" },
  "America/Toronto": { lat: 43.65, lon: -79.38, label: "Toronto (approx.)" },
  "America/Chicago": { lat: 41.88, lon: -87.63, label: "US Central (approx.)" },
  "America/Denver": { lat: 39.74, lon: -104.99, label: "US Mountain (approx.)" },
  "America/Phoenix": { lat: 33.45, lon: -112.07, label: "Phoenix (approx.)" },
  "America/Los_Angeles": { lat: 34.05, lon: -118.24, label: "US Pacific (approx.)" },
  "America/Vancouver": { lat: 49.28, lon: -123.12, label: "Vancouver (approx.)" },
  "America/Anchorage": { lat: 61.22, lon: -149.9, label: "Anchorage (approx.)" },
  "America/Mexico_City": { lat: 19.43, lon: -99.13, label: "Mexico City (approx.)" },
  "America/Sao_Paulo": { lat: -23.55, lon: -46.63, label: "São Paulo (approx.)" },
  "America/Argentina/Buenos_Aires": { lat: -34.6, lon: -58.38, label: "Buenos Aires (approx.)" },
  "Europe/London": { lat: 51.51, lon: -0.13, label: "London (approx.)" },
  "Europe/Dublin": { lat: 53.35, lon: -6.26, label: "Dublin (approx.)" },
  "Europe/Lisbon": { lat: 38.72, lon: -9.14, label: "Lisbon (approx.)" },
  "Europe/Paris": { lat: 48.86, lon: 2.35, label: "Paris (approx.)" },
  "Europe/Berlin": { lat: 52.52, lon: 13.4, label: "Berlin (approx.)" },
  "Europe/Amsterdam": { lat: 52.37, lon: 4.9, label: "Amsterdam (approx.)" },
  "Europe/Madrid": { lat: 40.42, lon: -3.7, label: "Madrid (approx.)" },
  "Europe/Rome": { lat: 41.9, lon: 12.5, label: "Rome (approx.)" },
  "Europe/Zurich": { lat: 47.37, lon: 8.54, label: "Zurich (approx.)" },
  "Europe/Stockholm": { lat: 59.33, lon: 18.07, label: "Stockholm (approx.)" },
  "Europe/Warsaw": { lat: 52.23, lon: 21.01, label: "Warsaw (approx.)" },
  "Europe/Athens": { lat: 37.98, lon: 23.73, label: "Athens (approx.)" },
  "Europe/Helsinki": { lat: 60.17, lon: 24.94, label: "Helsinki (approx.)" },
  "Europe/Moscow": { lat: 55.76, lon: 37.62, label: "Moscow (approx.)" },
  "Atlantic/Reykjavik": { lat: 64.15, lon: -21.94, label: "Reykjavik (approx.)" },
  "Africa/Cairo": { lat: 30.04, lon: 31.24, label: "Cairo (approx.)" },
  "Africa/Johannesburg": { lat: -26.2, lon: 28.05, label: "Johannesburg (approx.)" },
  "Africa/Lagos": { lat: 6.52, lon: 3.38, label: "Lagos (approx.)" },
  "Africa/Nairobi": { lat: -1.29, lon: 36.82, label: "Nairobi (approx.)" },
  "Asia/Dubai": { lat: 25.2, lon: 55.27, label: "Dubai (approx.)" },
  "Asia/Karachi": { lat: 24.86, lon: 67.0, label: "Karachi (approx.)" },
  "Asia/Kolkata": { lat: 22.57, lon: 88.36, label: "India (approx.)" },
  "Asia/Bangkok": { lat: 13.76, lon: 100.5, label: "Bangkok (approx.)" },
  "Asia/Singapore": { lat: 1.35, lon: 103.82, label: "Singapore (approx.)" },
  "Asia/Shanghai": { lat: 31.23, lon: 121.47, label: "Shanghai (approx.)" },
  "Asia/Hong_Kong": { lat: 22.32, lon: 114.17, label: "Hong Kong (approx.)" },
  "Asia/Taipei": { lat: 25.03, lon: 121.57, label: "Taipei (approx.)" },
  "Asia/Seoul": { lat: 37.57, lon: 126.98, label: "Seoul (approx.)" },
  "Asia/Tokyo": { lat: 35.68, lon: 139.65, label: "Tokyo (approx.)" },
  "Asia/Manila": { lat: 14.6, lon: 120.98, label: "Manila (approx.)" },
  "Asia/Jakarta": { lat: -6.21, lon: 106.85, label: "Jakarta (approx.)" },
  "Australia/Sydney": { lat: -33.87, lon: 151.21, label: "Sydney (approx.)" },
  "Australia/Melbourne": { lat: -37.81, lon: 144.96, label: "Melbourne (approx.)" },
  "Australia/Perth": { lat: -31.95, lon: 115.86, label: "Perth (approx.)" },
  "Pacific/Auckland": { lat: -36.85, lon: 174.76, label: "Auckland (approx.)" },
  "Pacific/Honolulu": { lat: 21.31, lon: -157.86, label: "Honolulu (approx.)" },
  UTC: { lat: 51.48, lon: 0.0, label: "UTC meridian (approx.)" },
  "Etc/UTC": { lat: 51.48, lon: 0.0, label: "UTC meridian (approx.)" },
  "Etc/GMT": { lat: 51.48, lon: 0.0, label: "GMT meridian (approx.)" },
};

function offsetHoursForTimeZone(tz: string): number {
  const gmtMatch = tz.match(/^Etc\/GMT([+-]\d{1,2})$/i);
  if (gmtMatch) {
    // POSIX Etc/GMT sign convention is inverted (Etc/GMT+5 === UTC-5).
    return -Number.parseInt(gmtMatch[1]!, 10);
  }
  const utcOffsetMatch = tz.match(/^(?:UTC|GMT)([+-]\d{1,2})(?::?(\d{2}))?$/i);
  if (utcOffsetMatch) {
    const hours = Number.parseInt(utcOffsetMatch[1]!, 10);
    const mins = utcOffsetMatch[2] ? Number.parseInt(utcOffsetMatch[2], 10) : 0;
    return hours + Math.sign(hours || 1) * (mins / 60);
  }
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    const raw = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
    const m = raw.match(/GMT([+-]\d{1,2})(?::(\d{2}))?/i);
    if (m) {
      const hours = Number.parseInt(m[1]!, 10);
      const mins = m[2] ? Number.parseInt(m[2], 10) : 0;
      return hours + Math.sign(hours || 1) * (mins / 60);
    }
  } catch {
    // fall through to host offset
  }
  return -new Date().getTimezoneOffset() / 60;
}

/**
 * Clean meridian coordinate estimate from an IANA timezone or UTC offset when
 * the user has not configured an explicit location.
 */
export function timezoneFallbackCoords(tz?: string): {
  lat: number;
  lon: number;
  label: string;
  approximate: true;
} {
  let resolvedTz = tz?.trim();
  if (!resolvedTz) {
    try {
      resolvedTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      resolvedTz = "UTC";
    }
  }
  const direct = TIMEZONE_CITY_COORDS[resolvedTz];
  if (direct) {
    return { lat: direct.lat, lon: direct.lon, label: direct.label, approximate: true };
  }

  const offsetHours = offsetHoursForTimeZone(resolvedTz);
  const lon = Math.round(clamp(offsetHours * 15, -180, 180) * 100) / 100;
  const lat = resolvedTz.startsWith("Australia/") || resolvedTz.startsWith("Antarctica/") ? -30 : 35;
  const sign = offsetHours >= 0 ? "+" : "";
  return {
    lat,
    lon: Object.is(lon, -0) ? 0 : lon,
    label: `UTC${sign}${offsetHours} meridian (approx.)`,
    approximate: true,
  };
}

export interface NogglesSpec {
  frameColor: string;
  lensBg: string;
  pupilSide: "left" | "right" | "center";
  accentColor: string;
  shirtColor: string;
  headColor: string;
}

const NOUNS_FRAMES = [
  "#d63c5e",
  "#f3322c",
  "#257ced",
  "#00a556",
  "#ff638d",
  "#807f7e",
  "#fe500c",
  "#5648ed",
  "#f8d689",
  "#1f1d29",
] as const;

const NOUNS_LENS = ["#f4f4f4", "#fff9e6", "#eaf5ff", "#eef9f0"] as const;
const NOUNS_ACCENTS = ["#ffc110", "#34ac80", "#ff638d", "#4bea69", "#76858b", "#fa6fe2"] as const;
const NOUNS_SHIRTS = [
  "#2b83f6",
  "#34ac80",
  "#cc0595",
  "#e11833",
  "#425f57",
  "#6b5b95",
  "#d97706",
  "#4b5563",
] as const;
const NOUNS_HEADS = [
  "#f4d06f",
  "#a6d49f",
  "#8ecae6",
  "#f28482",
  "#c8b6ff",
  "#ffb703",
  "#d6ccc2",
  "#90e0ef",
] as const;
const PUPIL_SIDES: readonly ("left" | "right" | "center")[] = ["left", "right", "center"];

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Deterministic CC0 Nouns-inspired noggles and palette spec keyed by seed. */
export function generateNogglesSpec(seed: string): NogglesSpec {
  const s = seed || "aeolus";
  const h1 = fnv1a32(s);
  const h2 = fnv1a32(`${s}::lens`);
  const h3 = fnv1a32(`${s}::accent`);
  const h4 = fnv1a32(`${s}::body`);
  return {
    frameColor: NOUNS_FRAMES[h1 % NOUNS_FRAMES.length]!,
    lensBg: NOUNS_LENS[h2 % NOUNS_LENS.length]!,
    pupilSide: PUPIL_SIDES[(h2 >>> 4) % PUPIL_SIDES.length]!,
    accentColor: NOUNS_ACCENTS[h3 % NOUNS_ACCENTS.length]!,
    shirtColor: NOUNS_SHIRTS[h4 % NOUNS_SHIRTS.length]!,
    headColor: NOUNS_HEADS[(h4 >>> 6) % NOUNS_HEADS.length]!,
  };
}
