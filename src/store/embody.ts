import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import {
  isSpriteActivityState,
  listAvailableSpriteStates,
  type SpriteActivityState,
  type SpritePackManifest,
} from "../remote/spriteActivity.js";
import { AEOLUS_DIR } from "./discovery.js";

export interface RgbImage {
  width: number;
  height: number;
  /** Packed RGB24 pixels (length = width * height * 3). */
  rgb: Uint8Array;
}

export type EmbodyAlignMode = "auto" | "grounded" | "jump_arc";

export interface CompileSpriteSheetOptions {
  state: SpriteActivityState;
  keysPath: string;
  inbetweensPath?: string;
  profileDir?: string;
  characterName?: string;
  sigil?: string;
  description?: string;
  mode?: EmbodyAlignMode;
  durationsMs?: number[];
  prefix?: string;
  /** Optional override for ffmpeg executable discovery (mainly for tests). */
  ffmpegPath?: string | null;
}

export interface CompileSpriteSheetResult {
  ok: true;
  state: SpriteActivityState;
  frames: number;
  cycleMs: number;
  tileWidth: number;
  tileHeight: number;
  spritesDir: string;
  gifPath: string;
  mp4Path: string | null;
  sheetPath: string;
  manifestPath: string;
  ffmpegUsed: boolean;
}

export interface EmbodyStatus {
  spritesDir: string;
  manifestPath: string;
  hasManifest: boolean;
  characterName: string | null;
  sigil: string | null;
  installedStates: Array<{
    state: SpriteActivityState;
    filename: string;
    sizeBytes: number;
    frames?: number;
    cycleMs?: number;
    path: string;
  }>;
  missingStates: SpriteActivityState[];
  ffmpegAvailable: boolean;
}

const ALL_EMBODY_STATES: readonly SpriteActivityState[] = [
  "idle",
  "thinking",
  "working",
  "listening",
  "celebrating",
];

// ── CRC32 + Pure-TS PNG Codec (Zero External Dependencies) ──────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const body = Buffer.concat([typeBuf, Buffer.from(data)]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

export function encodePngRgb(img: RgbImage): Buffer {
  const { width, height, rgb } = img;
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // Filter type 0 (None)
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: Truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePngRgb(buf: Buffer): RgbImage {
  if (
    buf.length < 33 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    throw new Error("Invalid PNG signature");
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;
    const data = buf.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      interlace = data[12]!;
    } else if (type === "PLTE") {
      palette = new Uint8Array(data);
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Unsupported PNG format (${width}x${height}, depth=${bitDepth}, interlace=${interlace})`);
  }

  const bpp =
    colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 0 ? 1 : colorType === 4 ? 2 : colorType === 3 ? 1 : 0;
  if (bpp === 0) {
    throw new Error(`Unsupported PNG colorType=${colorType}`);
  }

  const raw = inflateSync(Buffer.concat(idatChunks));
  const rowBytes = width * bpp;
  const recon = new Uint8Array(height * rowBytes);

  for (let y = 0; y < height; y++) {
    const srcOff = y * (rowBytes + 1);
    const filter = raw[srcOff]!;
    const dstOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const val = raw[srcOff + 1 + x]!;
      const a = x >= bpp ? recon[dstOff + x - bpp]! : 0;
      const b = y > 0 ? recon[prevOff + x]! : 0;
      const c = x >= bpp && y > 0 ? recon[prevOff + x - bpp]! : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paethPredictor(a, b, c)) & 0xff;
      recon[dstOff + x] = out;
    }
  }

  const rgb = new Uint8Array(width * height * 3);
  if (colorType === 2) {
    rgb.set(recon);
  } else if (colorType === 6) {
    for (let i = 0, j = 0; i < width * height; i++, j += 4) {
      const a = recon[j + 3]! / 255;
      rgb[i * 3] = Math.round(recon[j]! * a + 14 * (1 - a));
      rgb[i * 3 + 1] = Math.round(recon[j + 1]! * a + 32 * (1 - a));
      rgb[i * 3 + 2] = Math.round(recon[j + 2]! * a + 36 * (1 - a));
    }
  } else if (colorType === 0) {
    for (let i = 0; i < width * height; i++) {
      const g = recon[i]!;
      rgb[i * 3] = g;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = g;
    }
  } else if (colorType === 4) {
    for (let i = 0, j = 0; i < width * height; i++, j += 2) {
      const g = recon[j]!;
      rgb[i * 3] = g;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = g;
    }
  } else if (colorType === 3 && palette) {
    for (let i = 0; i < width * height; i++) {
      const idx = recon[i]! * 3;
      rgb[i * 3] = palette[idx] ?? 0;
      rgb[i * 3 + 1] = palette[idx + 1] ?? 0;
      rgb[i * 3 + 2] = palette[idx + 2] ?? 0;
    }
  }
  return { width, height, rgb };
}

// ── Pure-TS GIF89a Encoder (256-color Palette + LZW + Infinite Loop) ────────

function buildQuantizedPalette(frames: RgbImage[]): Uint8Array {
  // Build a crisp 256-entry palette: reserve first 216 slots for 6x6x6 cube + 40 most frequent exact colors
  // OR frequency-weighted 5-bit RGB histogram (median-style top 256 buckets) for faithful pixel-art colors.
  const counts = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
  for (const fr of frames) {
    const rgb = fr.rgb;
    const step = rgb.length > 512 * 512 * 3 ? 6 : 3;
    for (let i = 0; i < rgb.length; i += step) {
      const r = rgb[i]!;
      const g = rgb[i + 1]!;
      const b = rgb[i + 2]!;
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const entry = counts.get(key);
      if (entry) {
        entry.count += 1;
        entry.rSum += r;
        entry.gSum += g;
        entry.bSum += b;
      } else {
        counts.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
      }
    }
  }
  const sorted = Array.from(counts.values()).sort((a, b) => b.count - a.count);
  const palette = new Uint8Array(256 * 3);
  const take = Math.min(256, sorted.length);
  for (let i = 0; i < take; i++) {
    const e = sorted[i]!;
    palette[i * 3] = Math.round(e.rSum / e.count);
    palette[i * 3 + 1] = Math.round(e.gSum / e.count);
    palette[i * 3 + 2] = Math.round(e.bSum / e.count);
  }
  // Fill any remaining slots with flat dark slate so LUT is valid
  for (let i = take; i < 256; i++) {
    palette[i * 3] = 14;
    palette[i * 3 + 1] = 32;
    palette[i * 3 + 2] = 36;
  }
  return palette;
}

function mapFrameToPalette(frame: RgbImage, palette: Uint8Array): Uint8Array {
  const n = frame.width * frame.height;
  const indices = new Uint8Array(n);
  const cache = new Map<number, number>();
  const rgb = frame.rgb;
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3]!;
    const g = rgb[i * 3 + 1]!;
    const b = rgb[i * 3 + 2]!;
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    let best = cache.get(key);
    if (best === undefined) {
      let bestDist = Infinity;
      best = 0;
      for (let p = 0; p < 256; p++) {
        const dr = r - palette[p * 3]!;
        const dg = g - palette[p * 3 + 1]!;
        const db = b - palette[p * 3 + 2]!;
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) {
          bestDist = d;
          best = p;
          if (d === 0) break;
        }
      }
      cache.set(key, best);
    }
    indices[i] = best;
  }
  return indices;
}

function lzwEncodeGif(indices: Uint8Array, minCodeSize = 8): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const outBytes: number[] = [];

  let bitBuf = 0;
  let bitCount = 0;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let table = new Map<number, number>();

  const emit = (code: number) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      outBytes.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };

  emit(clearCode);
  if (indices.length > 0) {
    let prefix = indices[0]!;
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]!;
      const pairKey = (prefix << 8) | k;
      const found = table.get(pairKey);
      if (found !== undefined) {
        prefix = found;
      } else {
        emit(prefix);
        if (nextCode < 4096) {
          table.set(pairKey, nextCode);
          if (nextCode === 1 << codeSize && codeSize < 12) {
            codeSize += 1;
          }
          nextCode += 1;
        } else {
          emit(clearCode);
          table = new Map<number, number>();
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
        }
        prefix = k;
      }
    }
    emit(prefix);
  }
  emit(eoiCode);
  if (bitCount > 0) {
    outBytes.push(bitBuf & 0xff);
  }

  // Wrap in GIF sub-blocks (max 255 bytes each) + terminator 0x00
  const blocks: number[] = [minCodeSize];
  for (let i = 0; i < outBytes.length; i += 255) {
    const end = Math.min(i + 255, outBytes.length);
    blocks.push(end - i);
    for (let j = i; j < end; j++) {
      blocks.push(outBytes[j]!);
    }
  }
  blocks.push(0);
  return new Uint8Array(blocks);
}

export function encodeGifRgb(frames: RgbImage[], durationsMs: number[]): Buffer {
  if (frames.length === 0) throw new Error("Cannot encode GIF with 0 frames");
  const width = frames[0]!.width;
  const height = frames[0]!.height;
  const palette = buildQuantizedPalette(frames);

  const chunks: Buffer[] = [];
  // Header + Logical Screen Descriptor (Global Color Table Flag=1, size=256 => 0xF7)
  const header = Buffer.alloc(13);
  header.write("GIF89a", 0, "ascii");
  header.writeUInt16LE(width, 6);
  header.writeUInt16LE(height, 8);
  header[10] = 0xf7;
  header[11] = 0;
  header[12] = 0;
  chunks.push(header);
  chunks.push(Buffer.from(palette));

  // NETSCAPE2.0 Infinite Loop Application Extension
  chunks.push(
    Buffer.from([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    ]),
  );

  for (let i = 0; i < frames.length; i++) {
    const fr = frames[i]!;
    const delayCs = Math.max(2, Math.round((durationsMs[i] ?? 200) / 10));
    // Graphic Control Extension (disposal=2 restore background)
    const gce = Buffer.alloc(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    gce[3] = 0x08; // disposal method 2
    gce.writeUInt16LE(delayCs, 4);
    gce[6] = 0;
    gce[7] = 0;
    chunks.push(gce);

    // Image Descriptor
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(0, 1);
    desc.writeUInt16LE(0, 3);
    desc.writeUInt16LE(width, 5);
    desc.writeUInt16LE(height, 7);
    desc[9] = 0x00;
    chunks.push(desc);

    const indexed = mapFrameToPalette(fr, palette);
    chunks.push(Buffer.from(lzwEncodeGif(indexed, 8)));
  }

  chunks.push(Buffer.from([0x3b])); // GIF Trailer
  return Buffer.concat(chunks);
}

// ── Optional ffmpeg Discovery (JPEG Decoding + Crisp H.264 MP4 Export) ──────

export function findFfmpegBinary(): string | null {
  const candidates = [
    "ffmpeg",
    "/opt/homebrew/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "/usr/bin/ffmpeg",
  ];
  const hermesTools = join(homedir(), ".hermes", "tools");
  if (existsSync(hermesTools)) {
    try {
      for (const entry of readdirSync(hermesTools)) {
        if (entry.startsWith("ffmpeg")) {
          candidates.push(join(hermesTools, entry, "bin", "ffmpeg"));
          candidates.push(join(hermesTools, entry, "ffmpeg"));
        }
      }
    } catch {
      // ignore
    }
  }
  for (const bin of candidates) {
    if (bin !== "ffmpeg" && !existsSync(bin)) continue;
    const probe = spawnSync(bin, ["-version"], { encoding: "utf8", timeout: 3000 });
    if (probe.status === 0) return bin;
  }
  return null;
}

function decodeImageWithFfmpeg(filePath: string, ffmpegBin: string): RgbImage {
  // Probe dimensions from ffmpeg stderr info line (works without requiring separate ffprobe)
  const info = spawnSync(ffmpegBin, ["-i", filePath], { encoding: "utf8", timeout: 10_000 });
  const stderr = info.stderr ?? "";
  const dimMatch = stderr.match(/Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})(?:\s|,|\[)/);
  if (!dimMatch) {
    throw new Error(`Could not determine dimensions of ${filePath} via ffmpeg`);
  }
  const width = Number.parseInt(dimMatch[1]!, 10);
  const height = Number.parseInt(dimMatch[2]!, 10);
  const rawRes = spawnSync(
    ffmpegBin,
    ["-v", "error", "-i", filePath, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
    { maxBuffer: width * height * 3 + 1024 * 1024, timeout: 15_000 },
  );
  const expectedBytes = width * height * 3;
  if (rawRes.status !== 0 || !rawRes.stdout || rawRes.stdout.byteLength < expectedBytes) {
    throw new Error(`ffmpeg decode failed or truncated output for ${filePath}`);
  }
  const rgb = new Uint8Array(rawRes.stdout.buffer, rawRes.stdout.byteOffset, expectedBytes);
  return { width, height, rgb: new Uint8Array(rgb) };
}

const MAX_EMBODY_IMAGE_BYTES = 25 * 1024 * 1024;

export function decodeRgbImage(filePath: string, ffmpegBin?: string | null): RgbImage {
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    throw new Error(`Image file not found: ${abs}`);
  }
  const st = statSync(abs);
  if (!st.isFile()) {
    throw new Error(`Image path is not a regular file: ${abs}`);
  }
  if (st.size > MAX_EMBODY_IMAGE_BYTES) {
    throw new Error(`Image file exceeds ${Math.round(MAX_EMBODY_IMAGE_BYTES / (1024 * 1024))}MB safety cap: ${abs}`);
  }
  const buf = readFileSync(abs);
  const ext = extname(abs).toLowerCase();
  const isPng = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (isPng) {
    try {
      return decodePngRgb(buf);
    } catch (pngErr) {
      const bin = ffmpegBin === undefined ? findFfmpegBinary() : ffmpegBin;
      if (bin) return decodeImageWithFfmpeg(abs, bin);
      throw pngErr;
    }
  }
  const bin = ffmpegBin === undefined ? findFfmpegBinary() : ffmpegBin;
  if (!bin) {
    throw new Error(
      `Decoding ${ext || "non-PNG"} requires ffmpeg on PATH (or pass a PNG sprite sheet).`,
    );
  }
  return decodeImageWithFfmpeg(abs, bin);
}

// ── 2x2 Slicing, Background Normalization & Centerline/Baseline Alignment ───

function cropRgb(img: RgbImage, x0: number, y0: number, w: number, h: number): RgbImage {
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const srcRow = ((y0 + y) * img.width + x0) * 3;
    const dstRow = y * w * 3;
    out.set(img.rgb.subarray(srcRow, srcRow + w * 3), dstRow);
  }
  return { width: w, height: h, rgb: out };
}

function estimateCornerBg(img: RgbImage): [number, number, number] {
  const sampleW = Math.min(24, img.width);
  const sampleH = Math.min(24, img.height);
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = 0; y < sampleH; y++) {
    for (let x = 0; x < sampleW; x++) {
      const idx = (y * img.width + x) * 3;
      rs.push(img.rgb[idx]!);
      gs.push(img.rgb[idx + 1]!);
      bs.push(img.rgb[idx + 2]!);
    }
  }
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = Math.floor(rs.length / 2);
  return [rs[mid] ?? 14, gs[mid] ?? 32, bs[mid] ?? 36];
}

function normalizeBackground(
  img: RgbImage,
  srcBg: [number, number, number],
  targetBg: [number, number, number],
): RgbImage {
  const out = new Uint8Array(img.rgb.length);
  const shadowRowCutoff = Math.floor(img.height * 0.81);
  const drBg = targetBg[0] - srcBg[0];
  const dgBg = targetBg[1] - srcBg[1];
  const dbBg = targetBg[2] - srcBg[2];

  for (let y = 0; y < img.height; y++) {
    const inShadowZone = y > shadowRowCutoff;
    for (let x = 0; x < img.width; x++) {
      const idx = (y * img.width + x) * 3;
      const r = img.rgb[idx]!;
      const g = img.rgb[idx + 1]!;
      const b = img.rgb[idx + 2]!;
      const dist = Math.max(Math.abs(r - srcBg[0]), Math.abs(g - srcBg[1]), Math.abs(b - srcBg[2]));
      const isShadow = inShadowZone && g < srcBg[1] - 2;
      if (isShadow) {
        out[idx] = Math.max(0, Math.min(255, r + drBg));
        out[idx + 1] = Math.max(0, Math.min(255, g + dgBg));
        out[idx + 2] = Math.max(0, Math.min(255, b + dbBg));
      } else {
        const alphaBg = Math.max(0, Math.min(1, (14 - dist) / 8));
        out[idx] = Math.round(r * (1 - alphaBg) + targetBg[0] * alphaBg);
        out[idx + 1] = Math.round(g * (1 - alphaBg) + targetBg[1] * alphaBg);
        out[idx + 2] = Math.round(b * (1 - alphaBg) + targetBg[2] * alphaBg);
      }
    }
  }
  return { width: img.width, height: img.height, rgb: out };
}

function measureTileAnchor(img: RgbImage, bg: [number, number, number]): { yBot: number; upperCx: number } {
  let yBot = Math.round(img.height * 0.9);
  let yTop = img.height;
  const upperXs: number[] = [];
  const allXs: number[] = [];

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const idx = (y * img.width + x) * 3;
      const diff = Math.max(
        Math.abs(img.rgb[idx]! - bg[0]),
        Math.abs(img.rgb[idx + 1]! - bg[1]),
        Math.abs(img.rgb[idx + 2]! - bg[2]),
      );
      if (diff > 22) {
        if (y < yTop) yTop = y;
        if (y > yBot || yTop === y) yBot = Math.max(yBot === Math.round(img.height * 0.9) && yTop === y ? 0 : yBot, y);
        allXs.push(x);
      }
    }
  }
  if (allXs.length === 0) {
    return { yBot: Math.round(img.height * 0.9), upperCx: Math.floor(img.width / 2) };
  }
  // Upper-body horizontal median (top 20%..55% of sprite height) avoids outstretched arms/holograms
  const span = Math.max(1, yBot - yTop);
  const bandStart = yTop + Math.floor(span * 0.18);
  const bandEnd = yTop + Math.floor(span * 0.52);
  for (let y = bandStart; y <= bandEnd && y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const idx = (y * img.width + x) * 3;
      const diff = Math.max(
        Math.abs(img.rgb[idx]! - bg[0]),
        Math.abs(img.rgb[idx + 1]! - bg[1]),
        Math.abs(img.rgb[idx + 2]! - bg[2]),
      );
      if (diff > 22) upperXs.push(x);
    }
  }
  const xs = upperXs.length > 10 ? upperXs : allXs;
  xs.sort((a, b) => a - b);
  return { yBot, upperCx: xs[Math.floor(xs.length / 2)] ?? Math.floor(img.width / 2) };
}

function shiftRgbCanvas(img: RgbImage, dx: number, dy: number, bg: [number, number, number]): RgbImage {
  const { width, height } = img;
  const out = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    out[i * 3] = bg[0];
    out[i * 3 + 1] = bg[1];
    out[i * 3 + 2] = bg[2];
  }
  for (let y = 0; y < height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x++) {
      const sx = x - dx;
      if (sx < 0 || sx >= width) continue;
      const sIdx = (sy * width + sx) * 3;
      const dIdx = (y * width + x) * 3;
      out[dIdx] = img.rgb[sIdx]!;
      out[dIdx + 1] = img.rgb[sIdx + 1]!;
      out[dIdx + 2] = img.rgb[sIdx + 2]!;
    }
  }
  return { width, height, rgb: out };
}

function concatHorizontal(frames: RgbImage[]): RgbImage {
  const tileW = frames[0]!.width;
  const tileH = frames[0]!.height;
  const totalW = tileW * frames.length;
  const rgb = new Uint8Array(totalW * tileH * 3);
  for (let f = 0; f < frames.length; f++) {
    const fr = frames[f]!;
    for (let y = 0; y < tileH; y++) {
      const srcOff = y * tileW * 3;
      const dstOff = (y * totalW + f * tileW) * 3;
      rgb.set(fr.rgb.subarray(srcOff, srcOff + tileW * 3), dstOff);
    }
  }
  return { width: totalW, height: tileH, rgb };
}

function defaultDurationsFor(state: SpriteActivityState, frameCount: number): number[] {
  if (frameCount === 8) {
    if (state === "celebrating") return [220, 120, 140, 140, 320, 150, 280, 150];
    if (state === "working") return [240, 140, 260, 140, 300, 150, 250, 140];
    if (state === "listening") return [280, 150, 280, 150, 320, 160, 260, 150];
    return [300, 150, 280, 150, 360, 160, 280, 150];
  }
  if (frameCount === 4) {
    if (state === "celebrating") return [340, 250, 620, 520];
    if (state === "working") return [460, 520, 560, 460];
    return [620, 560, 700, 520];
  }
  return Array.from({ length: frameCount }, () => 240);
}

function encodeMp4WithFfmpeg(
  frames: RgbImage[],
  durationsMs: number[],
  outMp4: string,
  ffmpegBin: string,
): boolean {
  const width = frames[0]!.width;
  const height = frames[0]!.height;
  // Ensure even dimensions for yuv420p
  if (width % 2 !== 0 || height % 2 !== 0) return false;
  const fps = 50; // 20ms ticks
  const tickMs = 1000 / fps;

  // Build exact-timed concatenated raw RGB24 stream (2 cycles for smooth Telegram auto-loop)
  const frameChunks: Buffer[] = [];
  for (let cycle = 0; cycle < 2; cycle++) {
    for (let i = 0; i < frames.length; i++) {
      const buf = Buffer.from(frames[i]!.rgb);
      const reps = Math.max(1, Math.round((durationsMs[i] ?? 200) / tickMs));
      for (let r = 0; r < reps; r++) {
        frameChunks.push(buf);
      }
    }
  }
  const inputBuf = Buffer.concat(frameChunks);
  const res = spawnSync(
    ffmpegBin,
    [
      "-y",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      `${width}x${height}`,
      "-r",
      String(fps),
      "-i",
      "pipe:0",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "16",
      "-preset",
      "medium",
      "-movflags",
      "+faststart",
      "-an",
      outMp4,
    ],
    { input: inputBuf, timeout: 30_000 },
  );
  return res.status === 0 && existsSync(outMp4);
}

/**
 * Slices a 2x2 keypose sheet (plus optional 2x2 in-betweens sheet for silky 8-frame loops),
 * normalizes flat background, centerline/baseline-aligns every frame, exports lossless
 * `_sheet.png`, looping `.gif` (zero external deps), optional H.264 `.mp4` (when `ffmpeg`
 * is present), and updates `<profileDir>/sprites/manifest.json` atomically.
 */
export function compileSpriteSheet(opts: CompileSpriteSheetOptions): CompileSpriteSheetResult {
  if (!isSpriteActivityState(opts.state)) {
    throw new Error(`Invalid sprite state "${opts.state}". Use: ${ALL_EMBODY_STATES.join(", ")}`);
  }

  const profileDir = opts.profileDir ?? AEOLUS_DIR;
  const spritesDir = join(profileDir, "sprites");
  mkdirSync(spritesDir, { recursive: true, mode: 0o700 });

  const ffmpegBin = opts.ffmpegPath === undefined ? findFfmpegBinary() : opts.ffmpegPath;

  const keysImg = decodeRgbImage(opts.keysPath, ffmpegBin);
  const targetBg = estimateCornerBg(keysImg);
  const tileW = Math.floor(keysImg.width / 2);
  const tileH = Math.floor(keysImg.height / 2);
  if (tileW < 16 || tileH < 16) {
    throw new Error(`Sprite sheet too small (${keysImg.width}x${keysImg.height}); expected at least 32x32 2x2 grid.`);
  }

  const slice2x2 = (img: RgbImage, tw: number, th: number): RgbImage[] => {
    const srcBg = estimateCornerBg(img);
    const coords: Array<[number, number]> = [
      [0, 0],
      [tw, 0],
      [0, th],
      [tw, th],
    ];
    return coords.map(([x, y]) => normalizeBackground(cropRgb(img, x, y, tw, th), srcBg, targetBg));
  };

  const keyFrames = slice2x2(keysImg, tileW, tileH);
  let rawFrames: RgbImage[] = keyFrames;

  if (opts.inbetweensPath) {
    const inbImg = decodeRgbImage(opts.inbetweensPath, ffmpegBin);
    if (Math.floor(inbImg.width / 2) !== tileW || Math.floor(inbImg.height / 2) !== tileH) {
      throw new Error(
        `In-betweens sheet dimensions (${inbImg.width}x${inbImg.height}) must match keypose sheet (${keysImg.width}x${keysImg.height}).`,
      );
    }
    const inbFrames = slice2x2(inbImg, tileW, tileH);
    rawFrames = [
      keyFrames[0]!, inbFrames[0]!,
      keyFrames[1]!, inbFrames[1]!,
      keyFrames[2]!, inbFrames[2]!,
      keyFrames[3]!, inbFrames[3]!,
    ];
  }

  const resolvedMode: "grounded" | "jump_arc" =
    opts.mode === "jump_arc" || (opts.mode !== "grounded" && opts.state === "celebrating")
      ? "jump_arc"
      : "grounded";

  const targetCx = Math.floor(tileW / 2);
  const groundedY = Math.round(tileH * 0.902);
  const jumpCurve8 = [0.902, 0.883, 0.867, 0.848, 0.836, 0.863, 0.902, 0.902];
  const jumpCurve4 = [0.902, 0.875, 0.848, 0.902];
  const maxShiftX = Math.max(8, Math.round(tileW * 0.06));
  const maxShiftY = Math.max(8, Math.round(tileH * 0.06));

  const alignedFrames = rawFrames.map((fr, i) => {
    const m = measureTileAnchor(fr, targetBg);
    const targetY =
      resolvedMode === "jump_arc"
        ? Math.round(tileH * ((rawFrames.length === 8 ? jumpCurve8[i] : jumpCurve4[i]) ?? 0.902))
        : groundedY;
    const dx = Math.max(-maxShiftX, Math.min(maxShiftX, targetCx - m.upperCx));
    const dy = Math.max(-maxShiftY, Math.min(maxShiftY, targetY - m.yBot));
    return shiftRgbCanvas(fr, dx, dy, targetBg);
  });

  const durationsMs =
    opts.durationsMs && opts.durationsMs.length === alignedFrames.length
      ? opts.durationsMs
      : defaultDurationsFor(opts.state, alignedFrames.length);

  const safePrefix = (opts.prefix ?? "companion")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 24) || "companion";

  const sheetFilename = `${safePrefix}_${opts.state}_sheet.png`;
  const gifFilename = `${safePrefix}_${opts.state}.gif`;
  const mp4Filename = `${safePrefix}_${opts.state}.mp4`;

  const sheetPath = join(spritesDir, sheetFilename);
  const gifPath = join(spritesDir, gifFilename);
  const mp4CandidatePath = join(spritesDir, mp4Filename);

  const sheetPng = encodePngRgb(concatHorizontal(alignedFrames));
  writeFileSync(sheetPath, sheetPng, { mode: 0o600 });

  const gifBuf = encodeGifRgb(alignedFrames, durationsMs);
  writeFileSync(gifPath, gifBuf, { mode: 0o600 });

  let mp4Path: string | null = null;
  if (ffmpegBin && encodeMp4WithFfmpeg(alignedFrames, durationsMs, mp4CandidatePath, ffmpegBin)) {
    mp4Path = mp4CandidatePath;
  }

  const cycleMs = durationsMs.reduce((sum, d) => sum + d, 0);
  const manifestPath = join(spritesDir, "manifest.json");
  let manifest: SpritePackManifest & Record<string, unknown> = { states: {} };
  if (existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as SpritePackManifest & Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        manifest = { ...parsed, states: { ...(parsed.states ?? {}) } };
      }
    } catch {
      // recreate clean manifest
    }
  }
  if (opts.characterName) manifest.name = opts.characterName;
  if (opts.sigil) manifest.sigil = opts.sigil;
  if (!manifest.states) manifest.states = {};
  (manifest.states as Record<string, unknown>)[opts.state] = {
    ...(mp4Path ? { mp4: mp4Filename } : {}),
    gif: gifFilename,
    sheet: sheetFilename,
    frames: alignedFrames.length,
    cycleMs,
    ...(opts.description ? { description: opts.description } : {}),
  };

  const tmpManifest = `${manifestPath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpManifest, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpManifest, manifestPath);

  return {
    ok: true,
    state: opts.state,
    frames: alignedFrames.length,
    cycleMs,
    tileWidth: tileW,
    tileHeight: tileH,
    spritesDir,
    gifPath,
    mp4Path,
    sheetPath,
    manifestPath,
    ffmpegUsed: Boolean(mp4Path),
  };
}

// ── Pack Status & Guided `/embody` Prompt Builder ───────────────────────────

export function getEmbodyStatus(opts: { profileDir?: string; workspaceDir?: string } = {}): EmbodyStatus {
  const profileDir = opts.profileDir ?? AEOLUS_DIR;
  const spritesDir = join(profileDir, "sprites");
  const manifestPath = join(spritesDir, "manifest.json");
  let characterName: string | null = null;
  let sigil: string | null = null;
  let manifestStates: Record<string, { frames?: number; cycleMs?: number }> = {};
  const hasManifest = existsSync(manifestPath);
  if (hasManifest) {
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        name?: string;
        character?: string;
        sigil?: string;
        states?: Record<string, { frames?: number; cycleMs?: number }>;
      };
      characterName = parsed.name ?? parsed.character ?? null;
      sigil = parsed.sigil ?? null;
      manifestStates = parsed.states ?? {};
    } catch {
      // ignore
    }
  }

  const avail = listAvailableSpriteStates({ profileDir, workspaceDir: opts.workspaceDir });
  const installedStates: EmbodyStatus["installedStates"] = [];
  const missingStates: SpriteActivityState[] = [];

  for (const st of ALL_EMBODY_STATES) {
    const asset = avail[st];
    if (asset) {
      const meta = manifestStates[st];
      installedStates.push({
        state: st,
        filename: asset.filename,
        sizeBytes: asset.sizeBytes,
        frames: meta?.frames,
        cycleMs: meta?.cycleMs,
        path: asset.path,
      });
    } else {
      missingStates.push(st);
    }
  }

  return {
    spritesDir,
    manifestPath,
    hasManifest,
    characterName,
    sigil,
    installedStates,
    missingStates,
    ffmpegAvailable: Boolean(findFfmpegBinary()),
  };
}

export function formatEmbodyStatus(status: EmbodyStatus): string {
  const title = status.characterName
    ? `${status.sigil ?? "✨"} **Embodiment Pack — ${status.characterName}**`
    : "✨ **Companion Embodiment Pack**";
  const lines = [title];
  if (status.installedStates.length > 0) {
    for (const s of status.installedStates) {
      const kb = Math.max(1, Math.round(s.sizeBytes / 1024));
      const meta = [s.frames ? `${s.frames}f` : null, s.cycleMs ? `${(s.cycleMs / 1000).toFixed(2)}s` : null]
        .filter(Boolean)
        .join(" · ");
      lines.push(`• \`${s.state}\` — \`${s.filename}\` (${kb} KB${meta ? ` · ${meta}` : ""})`);
    }
  } else {
    lines.push("• _No sprite states compiled yet._");
  }
  if (status.missingStates.length > 0) {
    lines.push(`• Missing states: ${status.missingStates.map((s) => `\`${s}\``).join(", ")}`);
  }
  lines.push(`• Pack dir: \`${status.spritesDir}\``);
  lines.push(`• Encoder: pure-TS PNG/GIF89a${status.ffmpegAvailable ? " + ffmpeg H.264 MP4" : " (install ffmpeg for H.264 MP4)"}`);
  lines.push("");
  lines.push("Commands: `/embody [concept]` · `/embody status` · `/embody compile <state> <keys_2x2> [inbetweens_2x2]`");
  return lines.join("\n");
}

export function buildEmbodyPrompt(
  rawConcept: string,
  opts: { profileDir?: string; workspaceDir?: string } = {},
): string {
  const status = getEmbodyStatus(opts);
  const concept = rawConcept.trim();
  const identityHint = concept
    ? `User's visual direction: "${concept}"`
    : "Derive the companion's physical form directly from IDENTITY.md and SOUL.md (or propose a memorable native 32-bit pixel-art form that fits their persona).";

  const existingNote =
    status.installedStates.length > 0
      ? `Already installed states in ${status.spritesDir}: ${status.installedStates.map((s) => s.state).join(", ")}. Missing states: ${status.missingStates.join(", ") || "none"}.`
      : `No sprites installed yet in ${status.spritesDir}.`;

  return [
    "[AEOLUS EMBODIMENT WORKFLOW]",
    identityHint,
    existingNote,
    "",
    "Follow the bundled `embody` skill procedure step-by-step on first-party agy quota (zero external API keys required):",
    "1. **Master Pixel Form**: Use the native `image-generator` subagent to design a locked full-body 32-bit RPG pixel-art master character on a flat dark background (`#0E2024`). Preview it via `<aeolus-send-file path=\"...\" />` and confirm form if none exists yet.",
    "2. **2×2 Acted Keypose Sheets (stagger 1 subagent at a time!)**: For each needed state (`thinking`, `working`, `listening`, `celebrating`, `idle`), generate a 1024×1024 2×2 sprite sheet with 4 dramatically distinct poses anchored to the locked master sprite.",
    "3. **Optional 2×2 In-Between Sheets**: For silky 8-frame loops, generate a matching 2×2 breakdown sheet bridging K1→K2→K3→K4→K1.",
    "4. **Compile & Install**: Call the `aeolus_embody_compile` MCP tool (or `aeolus embody compile <state> <keysPath> [inbetweensPath]`) to slice, normalize background, centerline/baseline-align, export `.gif`/`.mp4`/`_sheet.png`, and update `manifest.json` automatically.",
    "5. **Preview Live**: Emit `<aeolus-send-file path=\"...\" />` for each compiled `.gif` so the user can watch the animations loop inline right away!",
  ].join("\n");
}
