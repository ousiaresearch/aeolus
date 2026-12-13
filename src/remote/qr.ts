/**
 * Zero-dependency standards-compliant QR Code generator (Byte mode, ECC Level L, Versions 1..8)
 * rendered with crisp Unicode half-blocks (`▀`, `▄`, `█`, ` `) for iPhone camera scanning directly
 * from a macOS terminal!
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: number[], eccCount: number): number[] {
  const gen = rsGeneratorPoly(eccCount);
  const res = new Array(eccCount).fill(0);
  for (const b of data) {
    const factor = b ^ res[0];
    res.shift();
    res.push(0);
    for (let i = 0; i < eccCount; i++) {
      res[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return res;
}

interface VersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  eccPerBlock: number;
  blocks: number;
  align: number[];
}

// Level L specs for Versions 1..8 (covers up to 192 UTF-8 bytes — plenty for Tailscale URL + token)
const VERSION_SPECS: VersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, eccPerBlock: 7, blocks: 1, align: [] },
  { version: 2, size: 25, dataCodewords: 34, eccPerBlock: 10, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, eccPerBlock: 15, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, eccPerBlock: 20, blocks: 1, align: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, eccPerBlock: 26, blocks: 1, align: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, eccPerBlock: 18, blocks: 2, align: [6, 34] },
  { version: 7, size: 45, dataCodewords: 156, eccPerBlock: 20, blocks: 2, align: [6, 22, 38] },
  { version: 8, size: 49, dataCodewords: 194, eccPerBlock: 24, blocks: 2, align: [6, 24, 42] },
];

function computeFormatBits(mask: number): number {
  // ECC Level L = 01
  const data = (0b01 << 3) | (mask & 0b111);
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const poly = 0b1111100100101;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 12);
  }
  return (version << 12) | rem;
}

/**
 * Generate a boolean QR code matrix (`true` = dark module) for UTF-8 text (up to ~190 bytes).
 */
export function generateQrMatrix(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const spec = VERSION_SPECS.find((v) => v.dataCodewords >= bytes.length + 2);
  if (!spec) {
    throw new Error(`QR payload too long (${bytes.length} bytes, max 192 bytes)`);
  }

  // Build bit stream: Byte mode (0100) + 8-bit length + bytes + terminator + pad
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < spec.dataCodewords) {
    codewords.push(padBytes[padIdx++ % 2]);
  }

  // Split into equal blocks (all Level L Versions 1..8 divide evenly!)
  const blockSize = spec.dataCodewords / spec.blocks;
  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = codewords.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, spec.eccPerBlock));
  }

  const interleaved: number[] = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < spec.blocks; b++) interleaved.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.eccPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) interleaved.push(eccBlocks[b][i]);
  }

  const n = spec.size;
  const grid: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));
  const reserved: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));

  const setModule = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = dark;
    reserved[r][c] = true;
  };

  // Finder patterns + separators
  const placeFinder = (row: number, col: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setModule(r, c, inOuter && (onBorder || inCore));
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }

  // Dark module
  setModule(4 * spec.version + 9, 8, true);

  // Alignment patterns
  for (const r of spec.align) {
    for (const c of spec.align) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setModule(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info areas
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = n - 8; i < n; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }

  // Version info for Version >= 7
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((vBits >> i) & 1);
      const a = Math.floor(i / 3);
      const b = n - 11 + (i % 3);
      setModule(a, b, bit);
      setModule(b, a, bit);
    }
  }

  // Place data bits in upward/downward zig-zag columns (using clean Mask 0: (r + c) % 2 === 0)
  const maskId = 0;
  let bitIdx = 0;
  const totalBits = interleaved.length * 8;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (reserved[r][c]) continue;
        let bit = false;
        if (bitIdx < totalBits) {
          bit = Boolean((interleaved[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1);
          bitIdx++;
        }
        const masked = (r + c) % 2 === 0 ? !bit : bit;
        grid[r][c] = masked;
      }
    }
  }

  // Write format info bits
  const fmt = computeFormatBits(maskId);
  for (let i = 0; i <= 5; i++) setModule(8, i, Boolean((fmt >> (14 - i)) & 1));
  setModule(8, 7, Boolean((fmt >> 8) & 1));
  setModule(8, 8, Boolean((fmt >> 7) & 1));
  setModule(7, 8, Boolean((fmt >> 6) & 1));
  for (let i = 0; i <= 5; i++) setModule(5 - i, 8, Boolean((fmt >> (5 - i)) & 1));

  for (let i = 0; i < 8; i++) setModule(8, n - 1 - i, Boolean((fmt >> i) & 1));
  for (let i = 0; i < 7; i++) setModule(n - 7 + i, 8, Boolean((fmt >> (14 - i)) & 1));

  return grid;
}

/**
 * Render QR code into compact Unicode half-block lines (with quiet zone) ready for
 * dark terminals or OpenTUI `<text>` boxes (`invert=true` renders white border + dark modules).
 */
export function renderQrHalfBlocks(text: string, quietZone = 2): string[] {
  const mat = generateQrMatrix(text);
  const n = mat.length;
  const full = n + quietZone * 2;
  const at = (r: number, c: number): boolean => {
    const mr = r - quietZone;
    const mc = c - quietZone;
    if (mr < 0 || mc < 0 || mr >= n || mc >= n) return false;
    return mat[mr][mc];
  };

  // In a dark terminal, bright foreground = quiet/white modules, background = dark QR modules
  // so phone cameras see classic dark squares on a crisp light square!
  const lines: string[] = [];
  for (let r = 0; r < full; r += 2) {
    let row = "";
    for (let c = 0; c < full; c++) {
      const topWhite = !at(r, c);
      const botWhite = r + 1 < full ? !at(r + 1, c) : true;
      if (topWhite && botWhite) row += "█";
      else if (topWhite && !botWhite) row += "▀";
      else if (!topWhite && botWhite) row += "▄";
      else row += " ";
    }
    lines.push(row);
  }
  return lines;
}
