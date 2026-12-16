import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { BASE_AEOLUS_DIR } from "./profile.js";
import { redactSecrets } from "./redact.js";
import { getToolSecret, type ToolSecretSource } from "./toolVault.js";

/**
 * Voice Presence Engine (`src/store/voice.ts`).
 *
 * Closes the voice-in / voice-out loop for Telegram (`sendVoice` OGG/Opus waveforms)
 * and Mobile Web PWA (`<audio>` playback) while keeping all LLM reasoning 100% on
 * first-party `agy` quota.
 *
 * Supports:
 * - BYO studio-grade cloud voices: ElevenLabs (`ELEVENLABS_API_KEY`) & OpenAI TTS (`OPENAI_API_KEY`)
 *   returning native OGG/Opus directly over HTTP (zero ffmpeg required!).
 * - Zero-key local/free fallbacks: `edge-tts` CLI, `piper`, macOS `say`, and `espeak-ng`.
 */

export const VOICE_CONFIG_FILENAME = "voice.json";
export const VOICE_FLOW_WINDOW_MS = 5 * 60_000;

export type VoiceMode = "off" | "mirror" | "flow" | "always" | "checkins";
export type VoiceProviderPreference = "auto" | "elevenlabs" | "openai" | "edge" | "local";
export type ResolvedVoiceProvider = "elevenlabs" | "openai" | "edge" | "local";

export interface VoicePresenceConfig {
  version: 1;
  mode: VoiceMode;
  provider: VoiceProviderPreference;
  /** Optional provider-specific voice ID or preset name. */
  voiceId?: string;
  /** Optional model override (e.g. `eleven_turbo_v2_5`, `gpt-4o-mini-tts`). */
  modelId?: string;
  /** Playback speed multiplier (0.75..1.5). */
  speed: number;
  /** Maximum spoken character budget after markdown/code stripping. */
  maxChars: number;
  /** Also deliver text alongside voice note so code blocks & links remain readable. */
  alsoSendText: boolean;
  updatedAt: string;
}

export const DEFAULT_VOICE_IDS: Record<ResolvedVoiceProvider, string> = {
  elevenlabs: "EXAVITQu4vr4xnSDxMaL", // Sarah — warm, natural conversational voice
  openai: "nova",
  edge: "en-US-AvaMultilingualNeural",
  local: "default",
};

export const DEFAULT_VOICE_MODELS: Partial<Record<ResolvedVoiceProvider, string>> = {
  elevenlabs: "eleven_turbo_v2_5",
  openai: "gpt-4o-mini-tts",
};

export function createDefaultVoiceConfig(): VoicePresenceConfig {
  return {
    version: 1,
    mode: "off",
    provider: "auto",
    speed: 1.0,
    maxChars: 1200,
    alsoSendText: true,
    updatedAt: new Date(0).toISOString(),
  };
}

export function getVoiceConfigPath(dir = AEOLUS_DIR): string {
  return join(dir, VOICE_CONFIG_FILENAME);
}

const VALID_MODES = new Set<VoiceMode>(["off", "mirror", "flow", "always", "checkins"]);
const VALID_PROVIDERS = new Set<VoiceProviderPreference>([
  "auto",
  "elevenlabs",
  "openai",
  "edge",
  "local",
]);

export function loadVoiceConfig(dir = AEOLUS_DIR): VoicePresenceConfig {
  const path = getVoiceConfigPath(dir);
  const fallback = createDefaultVoiceConfig();
  if (!existsSync(path)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<VoicePresenceConfig>;
    const mode =
      typeof parsed.mode === "string" && VALID_MODES.has(parsed.mode as VoiceMode)
        ? (parsed.mode as VoiceMode)
        : fallback.mode;
    const provider =
      typeof parsed.provider === "string" &&
      VALID_PROVIDERS.has(parsed.provider as VoiceProviderPreference)
        ? (parsed.provider as VoiceProviderPreference)
        : fallback.provider;
    const speed =
      typeof parsed.speed === "number" && Number.isFinite(parsed.speed)
        ? Math.min(1.5, Math.max(0.75, parsed.speed))
        : fallback.speed;
    const maxChars =
      typeof parsed.maxChars === "number" && Number.isFinite(parsed.maxChars)
        ? Math.min(4000, Math.max(200, Math.round(parsed.maxChars)))
        : fallback.maxChars;
    return {
      version: 1,
      mode,
      provider,
      ...(typeof parsed.voiceId === "string" && parsed.voiceId.trim()
        ? { voiceId: parsed.voiceId.trim() }
        : {}),
      ...(typeof parsed.modelId === "string" && parsed.modelId.trim()
        ? { modelId: parsed.modelId.trim() }
        : {}),
      speed,
      maxChars,
      alsoSendText: typeof parsed.alsoSendText === "boolean" ? parsed.alsoSendText : true,
      updatedAt:
        typeof parsed.updatedAt === "string" ? parsed.updatedAt : fallback.updatedAt,
    };
  } catch {
    return fallback;
  }
}

export function saveVoiceConfig(config: VoicePresenceConfig, dir = AEOLUS_DIR): void {
  const path = getVoiceConfigPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  const payload: VoicePresenceConfig = {
    ...config,
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmp, path);
}

export interface VoiceTriggerContext {
  wasVoiceInput?: boolean;
  /** True while inside the 5-minute flowing voice conversation window after a recent voice note. */
  inVoiceFlowWindow?: boolean;
  isProactiveCheckIn?: boolean;
  explicitRequest?: boolean;
}

export function shouldSpeakReply(
  config: VoicePresenceConfig,
  ctx: VoiceTriggerContext,
): boolean {
  if (ctx.explicitRequest) return true;
  switch (config.mode) {
    case "off":
      return false;
    case "always":
      return true;
    case "mirror":
      return Boolean(ctx.wasVoiceInput);
    case "flow":
      return Boolean(ctx.wasVoiceInput || ctx.inVoiceFlowWindow);
    case "checkins":
      return Boolean(ctx.isProactiveCheckIn);
    default:
      return false;
  }
}

/**
 * Clean markdown, XML directives, URLs, and fenced code blocks into natural spoken prose.
 * Prevents TTS from reading out syntax noise or raw links.
 */
export function prepareTextForSpeech(rawText: string, maxChars = 1200): string {
  if (!rawText || !rawText.trim()) return "";

  let text = rawText;

  // Strip Aeolus XML directives & blocks (paired and self-closing) + stray HTML tags
  text = text.replace(/<aeolus-[a-z0-9-]+\b[^>]*>[\s\S]*?<\/aeolus-[a-z0-9-]+>/gi, " ");
  text = text.replace(/<aeolus-[a-z0-9-]+\b[^>]*\/?>/gi, " ");
  text = text.replace(/<\/?aeolus-[a-z0-9-]+>/gi, " ");
  text = text.replace(/<\/?(?:b|i|u|s|em|strong|code|pre|details|summary|blockquote|br|p|span|a)\b[^>]*>/gi, " ");

  // Replace fenced code blocks (closed and unclosed trailing fences) cleanly
  let sawCodeBlock = false;
  text = text.replace(/```[\s\S]*?```/g, () => {
    sawCodeBlock = true;
    return " ";
  });
  text = text.replace(/```[\s\S]*$/g, () => {
    sawCodeBlock = true;
    return " ";
  });

  // Replace markdown images `![alt](url)` before links so no dangling `!` remains
  text = text.replace(/!\[([^\]]*)\]\([^)\s]+(?:\s+"[^"]*")?\)/g, (_m, alt: string) =>
    alt.trim() ? `${alt.trim()} ` : " ",
  );

  // Replace markdown links `[label](url)` (http/https/file/relative, including balanced parens) with `label`
  text = text.replace(/\[([^\]]+)\]\((?:[^()\s]+|\([^()\s]*\))+\)/g, "$1");

  // Strip raw URLs & file:// URIs
  text = text.replace(/\b(?:https?|file):\/\/[^\s)>\]]+/gi, "");

  // Convert markdown tables into clean natural phrases (drop separator rows)
  text = text.replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gm, " ");
  text = text.replace(/^\s*\|(.+)\|\s*$/gm, (_m, inner: string) => {
    const cells = inner
      .split("|")
      .map((c) => c.trim())
      .filter(Boolean);
    return cells.length > 0 ? `${cells.join(", ")}.` : " ";
  });

  // Strip markdown decorations, checkboxes, list prefixes, strikethrough & horizontal rules
  text = text.replace(/^#{1,6}\s+/gm, "");
  text = text.replace(/^\s*[-*•◦▸▪]+\s+\[[ xX]\]\s+/gm, "");
  text = text.replace(/^\s*[-*•◦▸▪]+\s+/gm, "");
  text = text.replace(/^\s*\d+[.)]\s+/gm, "");
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^\s*(?:---+|\*\*\*+|___+)\s*$/gm, " ");
  text = text.replace(/~~([^~]+)~~/g, "$1");
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/__([^_]+)__/g, "$1");
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/(?<!\w)[*_]([^*_]+)[*_](?!\w)/g, "$1");

  // Clean decorative symbols, box-drawing, and pictographic emojis so local TTS stays natural
  text = text.replace(/\s*[·•]\s*/g, ", ");
  text = text.replace(/[\u2500-\u259F\u2600-\u27BF\uFE0E\uFE0F]/g, " ");
  text = text.replace(/\p{Extended_Pictographic}/gu, " ");

  // Scrub any accidental secrets before sending to external TTS provider
  text = redactSecrets(text);

  // Normalize whitespace & newlines into natural pauses without double punctuation
  text = text
    .replace(/\r\n/g, "\n")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/([.!?:])\s*\.\s*/g, "$1 ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/,\s*,+/g, ",")
    .trim();

  if (!text && sawCodeBlock) {
    return "I've shared the code snippet in the text.";
  }
  if (!text) return "";

  const limit = Math.max(120, Math.min(4000, Math.round(maxChars)));
  if (text.length <= limit) return text;

  // Trim gracefully on the last sentence boundary inside the budget
  const slice = text.slice(0, limit);
  const lastSentenceEnd = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("! "),
    slice.lastIndexOf("? "),
  );
  if (lastSentenceEnd >= Math.floor(limit * 0.55)) {
    return slice.slice(0, lastSentenceEnd + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

export interface VoiceProviderStatus {
  provider: ResolvedVoiceProvider;
  label: string;
  ready: boolean;
  zeroKey: boolean;
  detail: string;
  source?: ToolSecretSource;
  binary?: string;
}

export type HasBinaryFn = (bin: string) => boolean;
export type VoiceSpawnFn = (
  cmd: string[],
  opts?: { stdin?: string; timeoutMs?: number },
) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

function defaultHasBinary(bin: string): boolean {
  try {
    return Boolean(Bun.which(bin));
  } catch {
    return false;
  }
}

async function defaultVoiceSpawn(
  cmd: string[],
  opts?: { stdin?: string; timeoutMs?: number },
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const timeoutMs = opts?.timeoutMs ?? 30_000;
  const proc = Bun.spawn(cmd, {
    stdin: opts?.stdin !== undefined ? new TextEncoder().encode(opts.stdin) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // ignore
    }
  }, timeoutMs);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return {
      exitCode: timedOut ? 124 : exitCode,
      stdout,
      stderr: timedOut ? `Timed out after ${timeoutMs}ms` : stderr,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface VoiceInspectOptions {
  dir?: string;
  rootDir?: string;
  fallbackToRoot?: boolean;
  includeEnv?: boolean;
  env?: NodeJS.ProcessEnv;
  hasBinary?: HasBinaryFn;
}

export function inspectVoiceProviders(opts?: VoiceInspectOptions): VoiceProviderStatus[] {
  const hasBin = opts?.hasBinary ?? defaultHasBinary;
  const vaultOpts = {
    dir: opts?.dir,
    rootDir: opts?.rootDir,
    fallbackToRoot: opts?.fallbackToRoot,
    includeEnv: opts?.includeEnv,
    env: opts?.env,
  };

  const eleven = getToolSecret("ELEVENLABS_API_KEY", vaultOpts);
  const openai = getToolSecret("OPENAI_API_KEY", vaultOpts);
  const hasEdge = hasBin("edge-tts");
  const localBin = hasBin("piper")
    ? "piper"
    : hasBin("say")
      ? "say"
      : hasBin("espeak-ng")
        ? "espeak-ng"
        : undefined;

  return [
    {
      provider: "elevenlabs",
      label: "ElevenLabs",
      ready: Boolean(eleven),
      zeroKey: false,
      source: eleven?.source,
      detail: eleven
        ? `ready (${eleven.masked} · ${eleven.source})`
        : "add key via `/tools set elevenlabs <key>`",
    },
    {
      provider: "openai",
      label: "OpenAI TTS",
      ready: Boolean(openai),
      zeroKey: false,
      source: openai?.source,
      detail: openai
        ? `ready (${openai.masked} · ${openai.source})`
        : "add key via `/tools set openai <key>`",
    },
    {
      provider: "edge",
      label: "Edge Neural TTS",
      ready: hasEdge,
      zeroKey: true,
      binary: hasEdge ? "edge-tts" : undefined,
      detail: hasEdge
        ? "ready (`edge-tts` CLI · zero-key)"
        : "optional zero-key (`pipx install edge-tts`)",
    },
    {
      provider: "local",
      label: "Local OS / Piper",
      ready: Boolean(localBin),
      zeroKey: true,
      binary: localBin,
      detail: localBin
        ? `ready (\`${localBin}\` · offline)`
        : "install `piper` or `espeak-ng` (or macOS `say`)",
    },
  ];
}

export function resolveVoiceProviderOrder(
  preference: VoiceProviderPreference,
  statuses: readonly VoiceProviderStatus[],
): ResolvedVoiceProvider[] {
  const readyMap = new Map(statuses.map((s) => [s.provider, s.ready]));
  if (preference !== "auto") {
    return [preference];
  }
  const order: ResolvedVoiceProvider[] = ["elevenlabs", "openai", "edge", "local"];
  return order.filter((p) => readyMap.get(p));
}

export interface SynthesizeSpeechSuccess {
  ok: true;
  audio: Uint8Array;
  mimeType: string;
  ext: "ogg" | "mp3" | "wav" | "aiff";
  /** True when audio is OGG/Opus — Telegram renders this as a native voice-note waveform! */
  isOggOpus: boolean;
  provider: ResolvedVoiceProvider;
  voiceId: string;
  spokenText: string;
}

export interface SynthesizeSpeechFailure {
  ok: false;
  error: string;
  attempted: string[];
}

export type SynthesizeSpeechResult = SynthesizeSpeechSuccess | SynthesizeSpeechFailure;

export interface SynthesizeSpeechOptions extends VoiceInspectOptions {
  config?: VoicePresenceConfig;
  providerOverride?: VoiceProviderPreference;
  voiceIdOverride?: string;
  skipCleaning?: boolean;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  runSpawn?: VoiceSpawnFn;
}

async function synthesizeElevenLabs(
  spokenText: string,
  apiKey: string,
  config: VoicePresenceConfig,
  opts: { voiceId?: string; timeoutMs: number; fetchFn: typeof fetch },
): Promise<SynthesizeSpeechSuccess> {
  const voiceId = opts.voiceId || config.voiceId || DEFAULT_VOICE_IDS.elevenlabs;
  const modelId = config.modelId || DEFAULT_VOICE_MODELS.elevenlabs || "eleven_turbo_v2_5";
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=opus_48000_64`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  try {
    const res = await opts.fetchFn(url, {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/ogg",
      },
      body: JSON.stringify({
        text: spokenText,
        model_id: modelId,
        voice_settings: {
          stability: 0.45,
          similarity_boost: 0.78,
          ...(config.speed !== 1.0 ? { speed: config.speed } : {}),
        },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const errBody = (await res.text().catch(() => "")).slice(0, 200);
      throw new Error(`ElevenLabs HTTP ${res.status}: ${redactSecrets(errBody || res.statusText)}`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength === 0) throw new Error("ElevenLabs returned empty audio");
    const contentType = res.headers.get("content-type") ?? "audio/ogg";
    const isOgg = contentType.includes("ogg") || contentType.includes("opus");
    return {
      ok: true,
      audio: buf,
      mimeType: isOgg ? "audio/ogg" : "audio/mpeg",
      ext: isOgg ? "ogg" : "mp3",
      isOggOpus: isOgg,
      provider: "elevenlabs",
      voiceId,
      spokenText,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeOpenAiTts(
  spokenText: string,
  apiKey: string,
  config: VoicePresenceConfig,
  opts: { voiceId?: string; timeoutMs: number; fetchFn: typeof fetch },
): Promise<SynthesizeSpeechSuccess> {
  const voiceId = opts.voiceId || config.voiceId || DEFAULT_VOICE_IDS.openai;
  const model = config.modelId || DEFAULT_VOICE_MODELS.openai || "gpt-4o-mini-tts";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  try {
    const res = await opts.fetchFn("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        voice: voiceId,
        input: spokenText,
        response_format: "opus",
        speed: config.speed,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const errBody = (await res.text().catch(() => "")).slice(0, 200);
      throw new Error(`OpenAI TTS HTTP ${res.status}: ${redactSecrets(errBody || res.statusText)}`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength === 0) throw new Error("OpenAI TTS returned empty audio");
    return {
      ok: true,
      audio: buf,
      mimeType: "audio/ogg",
      ext: "ogg",
      isOggOpus: true,
      provider: "openai",
      voiceId,
      spokenText,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function tryTranscodeToOggOpus(
  inputPath: string,
  outputPath: string,
  hasBin: HasBinaryFn,
  runSpawn: VoiceSpawnFn,
): Promise<Uint8Array | null> {
  if (!hasBin("ffmpeg")) return null;
  const conv = await runSpawn(
    [
      "ffmpeg",
      "-y",
      "-i",
      inputPath,
      "-c:a",
      "libopus",
      "-b:a",
      "48k",
      "-vbr",
      "on",
      outputPath,
    ],
    { timeoutMs: 25_000 },
  );
  if (conv.exitCode === 0 && existsSync(outputPath)) {
    const bytes = new Uint8Array(readFileSync(outputPath));
    if (bytes.byteLength > 0) return bytes;
  }
  return null;
}

async function synthesizeEdgeTts(
  spokenText: string,
  config: VoicePresenceConfig,
  opts: { voiceId?: string; hasBin: HasBinaryFn; runSpawn: VoiceSpawnFn; timeoutMs: number },
): Promise<SynthesizeSpeechSuccess> {
  if (!opts.hasBin("edge-tts")) {
    throw new Error("`edge-tts` CLI is not installed (`pipx install edge-tts`)");
  }
  const voiceId = opts.voiceId || config.voiceId || DEFAULT_VOICE_IDS.edge;
  const workDir = mkdtempSync(join(tmpdir(), "aeolus-voice-edge-"));
  try {
    const mp3Path = join(workDir, "out.mp3");
    const oggPath = join(workDir, "out.ogg");
    const ratePct = Math.round((config.speed - 1.0) * 100);
    const rateArg = `${ratePct >= 0 ? "+" : ""}${ratePct}%`;
    const res = await opts.runSpawn(
      [
        "edge-tts",
        "--voice",
        voiceId,
        "--rate",
        rateArg,
        "--text",
        spokenText,
        "--write-media",
        mp3Path,
      ],
      { timeoutMs: opts.timeoutMs },
    );
    if (res.exitCode !== 0 || !existsSync(mp3Path)) {
      throw new Error(`edge-tts failed (exit ${res.exitCode}): ${res.stderr.trim().slice(0, 180)}`);
    }
    const ogg = await tryTranscodeToOggOpus(mp3Path, oggPath, opts.hasBin, opts.runSpawn);
    if (ogg) {
      return {
        ok: true,
        audio: ogg,
        mimeType: "audio/ogg",
        ext: "ogg",
        isOggOpus: true,
        provider: "edge",
        voiceId,
        spokenText,
      };
    }
    const mp3 = new Uint8Array(readFileSync(mp3Path));
    if (mp3.byteLength === 0) throw new Error("edge-tts produced empty output");
    return {
      ok: true,
      audio: mp3,
      mimeType: "audio/mpeg",
      ext: "mp3",
      isOggOpus: false,
      provider: "edge",
      voiceId,
      spokenText,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function synthesizeLocalTts(
  spokenText: string,
  config: VoicePresenceConfig,
  opts: { voiceId?: string; hasBin: HasBinaryFn; runSpawn: VoiceSpawnFn; timeoutMs: number },
): Promise<SynthesizeSpeechSuccess> {
  const workDir = mkdtempSync(join(tmpdir(), "aeolus-voice-local-"));
  try {
    const wavPath = join(workDir, "out.wav");
    const aiffPath = join(workDir, "out.aiff");
    const oggPath = join(workDir, "out.ogg");
    let rawPath = "";
    let rawMime = "audio/wav";
    let rawExt: "wav" | "aiff" = "wav";
    let usedVoice = opts.voiceId || config.voiceId || "default";

    if (opts.hasBin("piper") && config.modelId) {
      const res = await opts.runSpawn(
        ["piper", "--model", config.modelId, "--output_file", wavPath],
        { stdin: spokenText, timeoutMs: opts.timeoutMs },
      );
      if (res.exitCode !== 0 || !existsSync(wavPath)) {
        throw new Error(`piper failed (exit ${res.exitCode}): ${res.stderr.trim().slice(0, 160)}`);
      }
      rawPath = wavPath;
      usedVoice = config.modelId;
    } else if (opts.hasBin("say")) {
      const cmd = ["say", "-o", aiffPath];
      if (opts.voiceId || config.voiceId) {
        cmd.push("-v", opts.voiceId || config.voiceId!);
      }
      cmd.push(spokenText);
      const res = await opts.runSpawn(cmd, { timeoutMs: opts.timeoutMs });
      if (res.exitCode !== 0 || !existsSync(aiffPath)) {
        throw new Error(`say failed (exit ${res.exitCode}): ${res.stderr.trim().slice(0, 160)}`);
      }
      rawPath = aiffPath;
      rawMime = "audio/aiff";
      rawExt = "aiff";
    } else if (opts.hasBin("espeak-ng")) {
      const res = await opts.runSpawn(["espeak-ng", "-w", wavPath, spokenText], {
        timeoutMs: opts.timeoutMs,
      });
      if (res.exitCode !== 0 || !existsSync(wavPath)) {
        throw new Error(`espeak-ng failed (exit ${res.exitCode}): ${res.stderr.trim().slice(0, 160)}`);
      }
      rawPath = wavPath;
    } else {
      throw new Error("No local TTS binary found (`piper`, macOS `say`, or `espeak-ng`)");
    }

    const ogg = await tryTranscodeToOggOpus(rawPath, oggPath, opts.hasBin, opts.runSpawn);
    if (ogg) {
      return {
        ok: true,
        audio: ogg,
        mimeType: "audio/ogg",
        ext: "ogg",
        isOggOpus: true,
        provider: "local",
        voiceId: usedVoice,
        spokenText,
      };
    }

    const raw = new Uint8Array(readFileSync(rawPath));
    if (raw.byteLength === 0) throw new Error("Local TTS produced empty audio");
    return {
      ok: true,
      audio: raw,
      mimeType: rawMime,
      ext: rawExt,
      isOggOpus: false,
      provider: "local",
      voiceId: usedVoice,
      spokenText,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export async function synthesizeSpeech(
  rawText: string,
  opts?: SynthesizeSpeechOptions,
): Promise<SynthesizeSpeechResult> {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const config = opts?.config ?? loadVoiceConfig(dir);
  const spokenText = opts?.skipCleaning
    ? rawText.trim()
    : prepareTextForSpeech(rawText, config.maxChars);

  if (!spokenText) {
    return { ok: false, error: "Nothing speakable in reply text.", attempted: [] };
  }

  const hasBin = opts?.hasBinary ?? defaultHasBinary;
  const runSpawn = opts?.runSpawn ?? defaultVoiceSpawn;
  const fetchFn = opts?.fetchFn ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? 25_000;

  const inspectOpts: VoiceInspectOptions = {
    dir,
    rootDir: opts?.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts?.fallbackToRoot,
    includeEnv: opts?.includeEnv,
    env: opts?.env,
    hasBinary: hasBin,
  };
  const statuses = inspectVoiceProviders(inspectOpts);
  const pref = opts?.providerOverride ?? config.provider;
  const candidates = resolveVoiceProviderOrder(pref, statuses);

  if (candidates.length === 0) {
    return {
      ok: false,
      attempted: [],
      error:
        "No voice provider is ready yet. Configure ElevenLabs (`/tools set elevenlabs <key>`), OpenAI (`/tools set openai <key>`), or install zero-key `edge-tts` (`pipx install edge-tts`).",
    };
  }

  const attempted: string[] = [];
  const errors: string[] = [];

  for (const provider of candidates) {
    attempted.push(provider);
    try {
      if (provider === "elevenlabs") {
        const key = getToolSecret("ELEVENLABS_API_KEY", inspectOpts);
        if (!key) throw new Error("ELEVENLABS_API_KEY not configured");
        return await synthesizeElevenLabs(spokenText, key.value, config, {
          voiceId: opts?.voiceIdOverride,
          timeoutMs,
          fetchFn,
        });
      }
      if (provider === "openai") {
        const key = getToolSecret("OPENAI_API_KEY", inspectOpts);
        if (!key) throw new Error("OPENAI_API_KEY not configured");
        return await synthesizeOpenAiTts(spokenText, key.value, config, {
          voiceId: opts?.voiceIdOverride,
          timeoutMs,
          fetchFn,
        });
      }
      if (provider === "edge") {
        return await synthesizeEdgeTts(spokenText, config, {
          voiceId: opts?.voiceIdOverride,
          hasBin,
          runSpawn,
          timeoutMs,
        });
      }
      if (provider === "local") {
        return await synthesizeLocalTts(spokenText, config, {
          voiceId: opts?.voiceIdOverride,
          hasBin,
          runSpawn,
          timeoutMs,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${provider}: ${redactSecrets(msg)}`);
    }
  }

  return {
    ok: false,
    attempted,
    error: errors.join(" | ") || "Voice synthesis failed",
  };
}

export function formatVoiceStatus(opts?: VoiceInspectOptions): string {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const cfg = loadVoiceConfig(dir);
  const statuses = inspectVoiceProviders(opts);
  const resolved = resolveVoiceProviderOrder(cfg.provider, statuses);
  const activeEngine: ResolvedVoiceProvider | null = resolved[0] ?? null;

  const modeDescriptions: Record<VoiceMode, string> = {
    off: "OFF (text only)",
    mirror: "MIRROR (voice reply when you send a voice note)",
    flow: "FLOW (keeps a warm 5m spoken voice conversation window after any voice note)",
    always: "ALWAYS (voice + text on every reply)",
    checkins: "CHECKINS (proactive presence check-ins speak aloud)",
  };

  const lines: string[] = [
    `🎙 **Voice Presence** — ${modeDescriptions[cfg.mode]}`,
    `• Provider: \`${cfg.provider}\` → active: \`${activeEngine ?? "none"}\``,
    `• Voice: \`${cfg.voiceId ?? (activeEngine ? DEFAULT_VOICE_IDS[activeEngine] : "default")}\` · speed \`${cfg.speed}x\` · max \`${cfg.maxChars}\` chars · text companion: \`${cfg.alsoSendText ? "on" : "off"}\``,
    "",
    "**Engines**",
    ...statuses.map((s) => `• ${s.ready ? "🟢" : "○"} **${s.label}** (\`${s.provider}\`) — ${s.detail}`),
    "",
    "Commands: `/voice mirror|flow|always|checkins|off` · `/voice provider auto|elevenlabs|openai|edge|local` · `/voice voice <id>` · `/voice test`",
  ];
  return lines.join("\n");
}

export interface VoiceCommandOutcome {
  ok: boolean;
  message: string;
  config: VoicePresenceConfig;
  mutated?: boolean;
  triggerTestText?: string;
}

export function applyVoiceCommand(
  rawArgs: string,
  opts?: VoiceInspectOptions,
): VoiceCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const cfg = loadVoiceConfig(dir);
  const trimmed = rawArgs.trim();
  const tokens = trimmed ? trimmed.split(/\s+/) : [];
  const sub = (tokens[0] ?? "status").toLowerCase();

  if (sub === "status" || sub === "") {
    return { ok: true, config: cfg, message: formatVoiceStatus(opts) };
  }

  if (sub === "on") {
    const next: VoicePresenceConfig = { ...cfg, mode: "mirror" };
    saveVoiceConfig(next, dir);
    const statuses = inspectVoiceProviders(opts);
    const readyCount = statuses.filter((s) => s.ready).length;
    const hint =
      readyCount === 0
        ? "\n⚠ No TTS engine ready yet — add `/tools set elevenlabs <key>`, `/tools set openai <key>`, or `pipx install edge-tts`."
        : "";
    return {
      ok: true,
      mutated: true,
      config: next,
      message: `🎙 Voice Presence enabled in **mirror** mode (replies with voice whenever you send a voice note).${hint}`,
    };
  }

  if (VALID_MODES.has(sub as VoiceMode)) {
    const next: VoicePresenceConfig = { ...cfg, mode: sub as VoiceMode };
    saveVoiceConfig(next, dir);
    const statuses = inspectVoiceProviders(opts);
    const readyCount = statuses.filter((s) => s.ready).length;
    const hint =
      sub !== "off" && readyCount === 0
        ? "\n⚠ No TTS engine ready yet — add `/tools set elevenlabs <key>`, `/tools set openai <key>`, or `pipx install edge-tts`."
        : "";
    return {
      ok: true,
      mutated: true,
      config: next,
      message: `🎙 Voice Presence mode set to **${sub}**.${hint}`,
    };
  }

  if (sub === "provider" || sub === "engine") {
    const p = (tokens[1] ?? "").toLowerCase();
    if (!VALID_PROVIDERS.has(p as VoiceProviderPreference)) {
      return {
        ok: false,
        config: cfg,
        message: "Usage: `/voice provider <auto|elevenlabs|openai|edge|local>`",
      };
    }
    const next: VoicePresenceConfig = { ...cfg, provider: p as VoiceProviderPreference };
    saveVoiceConfig(next, dir);
    return {
      ok: true,
      mutated: true,
      config: next,
      message: `🎙 Voice provider set to \`${p}\`.`,
    };
  }

  if (sub === "voice" || sub === "id") {
    const vid = tokens.slice(1).join(" ").trim();
    if (!vid) {
      return {
        ok: false,
        config: cfg,
        message:
          "Usage: `/voice voice <voiceIdOrName>` (e.g. `nova`, `shimmer`, `EXAVITQu4vr4xnSDxMaL`, `en-US-AvaMultilingualNeural`, or `default` to reset)",
      };
    }
    const next: VoicePresenceConfig = {
      ...cfg,
      voiceId: vid.toLowerCase() === "default" ? undefined : vid,
    };
    saveVoiceConfig(next, dir);
    return {
      ok: true,
      mutated: true,
      config: next,
      message:
        vid.toLowerCase() === "default"
          ? "🎙 Reset voice ID to provider default."
          : `🎙 Voice ID set to \`${vid}\`.`,
    };
  }

  if (sub === "model") {
    const mid = tokens[1]?.trim() ?? "";
    if (!mid) {
      return {
        ok: false,
        config: cfg,
        message: "Usage: `/voice model <modelId|default>` (e.g. `eleven_turbo_v2_5`, `gpt-4o-mini-tts`)",
      };
    }
    const next: VoicePresenceConfig = {
      ...cfg,
      modelId: mid.toLowerCase() === "default" ? undefined : mid,
    };
    saveVoiceConfig(next, dir);
    return {
      ok: true,
      mutated: true,
      config: next,
      message:
        mid.toLowerCase() === "default"
          ? "🎙 Reset voice model to provider default."
          : `🎙 Voice model set to \`${mid}\`.`,
    };
  }

  if (sub === "speed") {
    const val = Number.parseFloat(tokens[1] ?? "");
    if (!Number.isFinite(val) || val < 0.75 || val > 1.5) {
      return {
        ok: false,
        config: cfg,
        message: "Usage: `/voice speed <0.75..1.5>` (e.g. `1.0` or `1.1`)",
      };
    }
    const next: VoicePresenceConfig = { ...cfg, speed: Math.round(val * 100) / 100 };
    saveVoiceConfig(next, dir);
    return {
      ok: true,
      mutated: true,
      config: next,
      message: `🎙 Voice speed set to \`${next.speed}x\`.`,
    };
  }

  if (sub === "text") {
    const flag = (tokens[1] ?? "").toLowerCase();
    if (flag !== "on" && flag !== "off") {
      return { ok: false, config: cfg, message: "Usage: `/voice text on|off`" };
    }
    const next: VoicePresenceConfig = { ...cfg, alsoSendText: flag === "on" };
    saveVoiceConfig(next, dir);
    return {
      ok: true,
      mutated: true,
      config: next,
      message: `🎙 Companion text alongside voice notes set to **${flag}**.`,
    };
  }

  if (sub === "test" || sub === "speak" || sub === "say") {
    const sample =
      tokens.slice(1).join(" ").trim() ||
      "Hey — voice presence is live. I'm right here whenever you want to talk.";
    return {
      ok: true,
      config: cfg,
      triggerTestText: sample,
      message: `🎙 Synthesizing voice preview…`,
    };
  }

  return {
    ok: false,
    config: cfg,
    message: `Unknown \`/voice\` subcommand "${sub}". Try \`/voice\`, \`/voice mirror|always|checkins|off\`, \`/voice provider <name>\`, \`/voice voice <id>\`, or \`/voice test\`.`,
  };
}
