import type { ServerWebSocket } from "bun";
import type { BridgeEvent, RemoteAcpBridge } from "./acpBridge.js";
import {
  buildMobileAppHtml,
  MOBILE_ICON_SVG,
  MOBILE_MANIFEST_JSON,
} from "./mobileAppHtml.js";
import { constantTimeTokenEqual, detectNetworkEndpoints } from "./remoteConfig.js";

export interface MobileWebServerOptions {
  bridge: RemoteAcpBridge;
  token: string;
  hostname?: string;
  port?: number;
}

export interface MobileWebServerHandle {
  port: number;
  hostname: string;
  localUrl: string;
  tailscaleUrl: string | null;
  lanUrl: string | null;
  preferredUrl: string;
  stop: () => void;
}

interface WsData {
  authorized: boolean;
}

export const AUTH_COOKIE_NAME = "aeolus_token";

function extractCookieValue(cookieHeader: string, name: string): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return "";
}

function buildAuthCookieHeader(token: string, req: Request, url: URL): string {
  const isSecure =
    url.protocol === "https:" ||
    (req.headers.get("x-forwarded-proto") ?? "").toLowerCase().split(",")[0]?.trim() === "https";
  return `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/${isSecure ? "; Secure" : ""}`;
}

function buildClearCookieHeader(req: Request, url: URL): string {
  const isSecure =
    url.protocol === "https:" ||
    (req.headers.get("x-forwarded-proto") ?? "").toLowerCase().split(",")[0]?.trim() === "https";
  return `${AUTH_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${isSecure ? "; Secure" : ""}`;
}

function extractRequestToken(req: Request, url: URL): string {
  const auth = req.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const cookieToken = extractCookieValue(req.headers.get("cookie") ?? "", AUTH_COOKIE_NAME);
  if (cookieToken) {
    return cookieToken;
  }
  return url.searchParams.get("token")?.trim() ?? "";
}

async function dispatchRemoteAction(
  bridge: RemoteAcpBridge,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; message?: string }> {
  const type = String(payload.type ?? "");
  switch (type) {
    case "prompt": {
      const res = await bridge.sendPrompt(String(payload.text ?? ""));
      return { ok: res.ok, message: res.error };
    }
    case "cancel":
      bridge.cancelTurn();
      return { ok: true, message: "Cancelled active turn" };
    case "permission":
      return bridge.respondPermission(
        String(payload.approvalId ?? ""),
        payload.optionId ? String(payload.optionId) : null,
      );
    case "model":
      return bridge.setModel(String(payload.modelId ?? ""));
    case "mode":
      return bridge.setMode(String(payload.modeId ?? ""));
    case "pivot":
      return bridge.pivotModel(payload.hint ? String(payload.hint) : undefined);
    case "new":
      return bridge.newSession();
    case "resume":
      return bridge.resumeSession(String(payload.sessionId ?? ""));
    case "pause": {
      const next = bridge.setPaused(Boolean(payload.paused), "Toggled from Mobile Web PWA");
      return { ok: true, message: next ? "ESTOP PAUSED" : "Resumed" };
    }
    default:
      return { ok: false, message: `Unknown action '${type}'` };
  }
}

/**
 * Pure Request -> Response handler shared by Bun.serve and hermetic unit tests.
 */
export function createMobileWebFetchHandler(opts: {
  bridge: RemoteAcpBridge;
  token: string;
  html?: string;
}): (req: Request, srv?: { upgrade: (req: Request, opts: { data: WsData }) => boolean }) => Response | Promise<Response> | undefined {
  const html = opts.html ?? buildMobileAppHtml();

  return (req, srv) => {
    const url = new URL(req.url);

    if (url.pathname === "/" || url.pathname === "/index.html") {
      // One-time `?token=` exchange: mint HttpOnly cookie and 302-strip token from browser URL/history
      const queryToken = url.searchParams.get("token")?.trim() ?? "";
      if (queryToken && constantTimeTokenEqual(queryToken, opts.token)) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: url.pathname,
            "Set-Cookie": buildAuthCookieHeader(opts.token, req, url),
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
          },
        });
      }
      return new Response(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      });
    }

    if (url.pathname === "/api/auth" && req.method === "POST") {
      return req
        .json()
        .then((body) => {
          const candidate =
            body && typeof body === "object" && typeof (body as Record<string, unknown>).token === "string"
              ? String((body as Record<string, unknown>).token).trim()
              : "";
          if (!constantTimeTokenEqual(candidate, opts.token)) {
            return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
          }
          return Response.json(
            { ok: true },
            {
              headers: {
                "Set-Cookie": buildAuthCookieHeader(opts.token, req, url),
                "Cache-Control": "no-store",
              },
            },
          );
        })
        .catch(() => Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 }));
    }

    if (url.pathname === "/api/logout" && req.method === "POST") {
      return Response.json(
        { ok: true },
        {
          headers: {
            "Set-Cookie": buildClearCookieHeader(req, url),
            "Cache-Control": "no-store",
          },
        },
      );
    }

    if (url.pathname === "/manifest.webmanifest") {
      return new Response(MOBILE_MANIFEST_JSON, {
        headers: { "Content-Type": "application/manifest+json; charset=utf-8" },
      });
    }

    if (url.pathname === "/icon.svg") {
      return new Response(MOBILE_ICON_SVG, {
        headers: { "Content-Type": "image/svg+xml; charset=utf-8" },
      });
    }

    if (url.pathname === "/health") {
      const snap = opts.bridge.getSnapshot();
      const healthy = snap.activity !== "error";
      return Response.json(
        {
          ok: healthy,
          service: "aeolus-remote",
          activity: snap.activity,
          sessionId: snap.sessionId,
        },
        { status: healthy ? 200 : 503 },
      );
    }

    // Authenticated WebSocket upgrade
    if (url.pathname === "/ws") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return new Response("Unauthorized", { status: 401 });
      }
      if (srv?.upgrade(req, { data: { authorized: true } })) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    // Authenticated REST endpoints
    if (url.pathname === "/api/state" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      return Response.json({ ok: true, snapshot: opts.bridge.getSnapshot() });
    }

    if (url.pathname === "/api/action" && req.method === "POST") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      return req
        .json()
        .then(async (body) => {
          const res = await dispatchRemoteAction(
            opts.bridge,
            (body && typeof body === "object" ? body : {}) as Record<string, unknown>,
          );
          return Response.json({ ...res, snapshot: opts.bridge.getSnapshot() });
        })
        .catch(() => Response.json({ ok: false, message: "Invalid JSON body" }, { status: 400 }));
    }

    return new Response("Not Found", { status: 404 });
  };
}

/**
 * Starts the zero-dependency Bun HTTP + WebSocket server for the iPhone Mobile Web Companion PWA.
 * Every API/WS call is gated with constant-time bearer token verification.
 */
export function startMobileWebServer(opts: MobileWebServerOptions): MobileWebServerHandle {
  const hostname = opts.hostname ?? "0.0.0.0";
  const requestedPort = opts.port ?? 8787;
  const fetchHandler = createMobileWebFetchHandler({
    bridge: opts.bridge,
    token: opts.token,
  });
  const sockets = new Set<ServerWebSocket<WsData>>();

  const unsubscribe = opts.bridge.subscribe((event: BridgeEvent) => {
    const serialized = JSON.stringify(event);
    for (const ws of sockets) {
      try {
        ws.send(serialized);
      } catch {
        sockets.delete(ws);
      }
    }
  });

  const server = Bun.serve<WsData>({
    hostname,
    port: requestedPort,
    fetch(req, srv) {
      return fetchHandler(req, srv);
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
        ws.send(JSON.stringify({ type: "snapshot", snapshot: opts.bridge.getSnapshot() }));
      },
      async message(ws, raw) {
        try {
          const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
          const parsed = JSON.parse(text) as Record<string, unknown>;
          const res = await dispatchRemoteAction(opts.bridge, parsed);
          if (res.message) {
            ws.send(
              JSON.stringify({
                type: "notice",
                level: res.ok ? "info" : "warning",
                message: res.message,
              }),
            );
          }
        } catch {
          ws.send(JSON.stringify({ type: "notice", level: "error", message: "Invalid message" }));
        }
      },
      close(ws) {
        sockets.delete(ws);
      },
    },
  });

  const actualPort = server.port ?? requestedPort;
  const endpoints = detectNetworkEndpoints();
  const qp = `/?token=${encodeURIComponent(opts.token)}`;
  const localUrl = `http://127.0.0.1:${actualPort}${qp}`;
  const tailscaleUrl = endpoints.tailscaleIp
    ? `http://${endpoints.tailscaleIp}:${actualPort}${qp}`
    : null;
  const lanUrl = endpoints.lanIp ? `http://${endpoints.lanIp}:${actualPort}${qp}` : null;
  const preferredUrl =
    hostname !== "0.0.0.0" && hostname !== "127.0.0.1"
      ? `http://${hostname}:${actualPort}${qp}`
      : tailscaleUrl ?? lanUrl ?? localUrl;

  return {
    port: actualPort,
    hostname,
    localUrl,
    tailscaleUrl,
    lanUrl,
    preferredUrl,
    stop: () => {
      unsubscribe();
      for (const ws of sockets) {
        try {
          ws.close(1000, "Server shutting down");
        } catch {
          // ignore
        }
      }
      sockets.clear();
      server.stop(true);
    },
  };
}
