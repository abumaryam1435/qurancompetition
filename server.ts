import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { createServer as createViteServer } from "vite";
import type { Browser, Page } from "puppeteer";
import {
  applyCloudSyncOperation,
  createEmptyCloudSyncState,
  type CloudSyncStatePayload,
} from "./utils/cloudMergeCore";

const CLOUD_SYNC_V2_FILE = path.join(process.cwd(), ".quran-cloud-sync-v2.json");
let globalCloudSyncState: CloudSyncStatePayload = createEmptyCloudSyncState();
const cloudSyncSubscribers = new Set<express.Response>();
const VIEWER_LEASE_TTL_MS = 50_000;
const dashboardViewerLeases = new Map<string, Map<string, number>>();

const normalizeMaxViewers = (raw: any): number => {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 1) return 5;
  return Math.min(20, Math.max(1, n));
};

const pruneCompViewerLeases = (compId: string, now: number): Map<string, number> => {
  let map = dashboardViewerLeases.get(compId);
  if (!map) {
    map = new Map<string, number>();
    dashboardViewerLeases.set(compId, map);
  }
  for (const [sid, exp] of map.entries()) {
    if (!exp || exp <= now) {
      map.delete(sid);
    }
  }
  return map;
};

try {
  if (fs.existsSync(CLOUD_SYNC_V2_FILE)) {
    const raw = fs.readFileSync(CLOUD_SYNC_V2_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      globalCloudSyncState = applyCloudSyncOperation(createEmptyCloudSyncState(), {
        competitions: parsed.competitions,
        users: parsed.users,
        globalEvaluators: parsed.globalEvaluators,
        config: parsed.config,
      });
      if (Number(parsed.updatedAt || 0) > 0) {
        globalCloudSyncState.updatedAt = Number(parsed.updatedAt);
      }
    }
  }
} catch (err) {
  console.warn("Could not load existing cloud sync v2 file:", err);
}

let saveCloudSyncV2Timer: ReturnType<typeof setTimeout> | null = null;
function scheduleSaveCloudSyncV2() {
  if (saveCloudSyncV2Timer) clearTimeout(saveCloudSyncV2Timer);
  saveCloudSyncV2Timer = setTimeout(() => {
    try {
      fs.writeFileSync(CLOUD_SYNC_V2_FILE, JSON.stringify(globalCloudSyncState), "utf-8");
    } catch (e) {
      console.warn("Failed to persist cloud sync v2 file:", e);
    }
  }, 250);
}

function broadcastGlobalCloudSync() {
  if (cloudSyncSubscribers.size === 0) return;
  const payload = `data: ${JSON.stringify({
    ok: true,
    provider: "server-relay",
    updatedAt: globalCloudSyncState.updatedAt,
    state: globalCloudSyncState,
  })}\n\n`;
  for (const res of cloudSyncSubscribers) {
    try {
      res.write(payload);
    } catch {
      cloudSyncSubscribers.delete(res);
    }
  }
}

// Persistent multi-supervisor real-time cloud rooms (each supervisor has an isolated roomId)
const CLOUD_ROOMS_FILE = path.join(process.cwd(), ".quran-cloud-rooms.json");
const cloudRooms: Record<string, Record<string, any>> = {};
const roomSubscribers: Record<string, Set<express.Response>> = {};

try {
  if (fs.existsSync(CLOUD_ROOMS_FILE)) {
    const raw = fs.readFileSync(CLOUD_ROOMS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      Object.assign(cloudRooms, parsed);
    }
  }
} catch (err) {
  console.warn("Could not load existing cloud rooms file:", err);
}

let saveRoomsTimeout: ReturnType<typeof setTimeout> | null = null;
function scheduleSaveCloudRooms() {
  if (saveRoomsTimeout) clearTimeout(saveRoomsTimeout);
  saveRoomsTimeout = setTimeout(() => {
    try {
      fs.writeFileSync(CLOUD_ROOMS_FILE, JSON.stringify(cloudRooms), "utf-8");
    } catch (e) {
      console.warn("Failed to persist cloud rooms:", e);
    }
  }, 400);
}

function setNestedValue(root: Record<string, any>, rawPath: string, value: any) {
  const segments = rawPath.split("/").map(s => s.trim()).filter(Boolean);
  if (segments.length === 0) {
    if (value === null || value === undefined) {
      for (const k of Object.keys(root)) delete root[k];
    } else if (typeof value === "object") {
      for (const k of Object.keys(root)) delete root[k];
      Object.assign(root, value);
    }
    return;
  }
  let curr: any = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    if (curr[seg] === null || typeof curr[seg] !== "object" || Array.isArray(curr[seg])) {
      curr[seg] = {};
    }
    curr = curr[seg];
  }
  const lastSeg = segments[segments.length - 1];
  if (value === null || value === undefined) {
    delete curr[lastSeg];
  } else {
    curr[lastSeg] = value;
  }
}

function broadcastRoomUpdate(roomId: string, payload: { path: string; value: any; updatedAt: number }) {
  const subs = roomSubscribers[roomId];
  if (!subs || subs.size === 0) return;
  const message = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of subs) {
    try {
      res.write(message);
    } catch {
      subs.delete(res);
    }
  }
}

// Keep a persistent single instance of the browser to avoid expensive spawn on each request
let browserInstance: Browser | null = null;

async function getBrowser() {
  if (browserInstance && browserInstance.connected) {
    return browserInstance;
  }
  
  if (browserInstance) {
    try {
      await browserInstance.close();
    } catch (e) {
      console.warn("Failed to close old browser instance:", e);
    }
  }

  const { default: puppeteer } = await import("puppeteer");
  browserInstance = await puppeteer.launch({
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-zygote',
      '--disable-features=IsolateOrigins,site-per-process',
      '--js-flags="--max-old-space-size=512"'
    ],
    headless: true,
  });
  
  return browserInstance;
}

function resolvePortAndHost(): { port: number; host: string } {
  const args = process.argv.slice(2);
  let port = Number(process.env.PORT) || 3000;
  let host = process.env.HOST || "0.0.0.0";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--port" && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) port = parsed;
      i++;
    } else if (arg.startsWith("--port=")) {
      const parsed = Number(arg.slice("--port=".length));
      if (Number.isFinite(parsed) && parsed > 0) port = parsed;
    } else if (arg === "--host" && args[i + 1]) {
      host = args[i + 1];
      i++;
    } else if (arg.startsWith("--host=")) {
      host = arg.slice("--host=".length) || host;
    }
  }
  return { port, host };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const { port: PORT, host: HOST } = resolvePortAndHost();

  // Middleware for parsing large HTML payloads and sendBeacon text/plain JSON payloads
  app.use(express.json({ limit: '50mb', type: ['application/json', 'text/plain'] }));

  // Health check routes
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/healthz", (_req, res) => {
    res.send("ok");
  });

  // ==================== Unified Zero-Loss Cloud Sync Relay (AI Studio Fallback) ====================
  app.get("/api/cloud-sync", (req, res) => {
    const since = Number(req.query.since || 0);
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    if (since > 0 && globalCloudSyncState.updatedAt > 0 && globalCloudSyncState.updatedAt <= since) {
      res.json({
        ok: true,
        provider: "server-relay",
        unchanged: true,
        updatedAt: globalCloudSyncState.updatedAt,
      });
      return;
    }
    res.json({
      ok: true,
      provider: "server-relay",
      updatedAt: globalCloudSyncState.updatedAt,
      state: globalCloudSyncState,
    });
  });

  app.get("/api/cloud-sync/stream", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    cloudSyncSubscribers.add(res);
    res.write(
      `data: ${JSON.stringify({
        ok: true,
        provider: "server-relay",
        updatedAt: globalCloudSyncState.updatedAt,
        state: globalCloudSyncState,
      })}\n\n`
    );

    const keepAliveTimer = setInterval(() => {
      try {
        res.write(`: keepalive ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepAliveTimer);
      }
    }, 20000);

    req.on("close", () => {
      clearInterval(keepAliveTimer);
      cloudSyncSubscribers.delete(res);
    });
  });

  app.post("/api/cloud-sync", (req, res) => {
    try {
      const body =
        typeof req.body === "string"
          ? JSON.parse(req.body || "{}")
          : req.body || {};

      if (body?.type === "acquire_dashboard_slot") {
        const compId = String(body.compId || "").trim();
        const sessionId = String(body.sessionId || "").trim();
        const maxViewers = normalizeMaxViewers(body.maxViewers);
        res.setHeader("Cache-Control", "no-store");
        if (!compId || !sessionId) {
          res.json({
            ok: true,
            provider: "server-relay",
            allowed: false,
            activeCount: 0,
            maxViewers,
          });
          return;
        }
        const now = Date.now();
        const compMap = pruneCompViewerLeases(compId, now);
        const alreadyActive = compMap.has(sessionId);
        const allowed = alreadyActive || compMap.size < maxViewers;
        if (allowed) {
          compMap.set(sessionId, now + VIEWER_LEASE_TTL_MS);
        }
        res.json({
          ok: true,
          provider: "server-relay",
          allowed,
          activeCount: compMap.size,
          maxViewers,
        });
        return;
      }

      if (body?.type === "release_dashboard_slot") {
        const compId = String(body.compId || "").trim();
        const sessionId = String(body.sessionId || "").trim();
        res.setHeader("Cache-Control", "no-store");
        if (compId && sessionId) {
          const compMap = dashboardViewerLeases.get(compId);
          if (compMap) {
            compMap.delete(sessionId);
            if (compMap.size === 0) {
              dashboardViewerLeases.delete(compId);
            }
          }
        }
        res.json({ ok: true, provider: "server-relay", released: true });
        return;
      }

      globalCloudSyncState = applyCloudSyncOperation(globalCloudSyncState, body);
      scheduleSaveCloudSyncV2();
      broadcastGlobalCloudSync();
      res.setHeader("Cache-Control", "no-store");
      res.json({
        ok: true,
        provider: "server-relay",
        updatedAt: globalCloudSyncState.updatedAt,
        state: globalCloudSyncState,
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || err) });
    }
  });

  // ==================== Multi-Supervisor Instant Cloud Realtime Sync API ====================
  // Each supervisor gets a completely isolated roomId based on their account
  app.get("/api/realtime-sync/:roomId", (req, res) => {
    const roomId = String(req.params.roomId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!roomId) {
      res.status(400).json({ error: "Invalid roomId" });
      return;
    }
    if (!cloudRooms[roomId]) {
      cloudRooms[roomId] = {};
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ roomId, state: cloudRooms[roomId], updatedAt: Date.now() });
  });

  app.get("/api/realtime-sync/:roomId/stream", (req, res) => {
    const roomId = String(req.params.roomId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!roomId) {
      res.status(400).end();
      return;
    }
    if (!cloudRooms[roomId]) {
      cloudRooms[roomId] = {};
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    if (!roomSubscribers[roomId]) {
      roomSubscribers[roomId] = new Set();
    }
    roomSubscribers[roomId].add(res);

    // Send initial full state snapshot immediately
    res.write(
      `data: ${JSON.stringify({ path: "", value: cloudRooms[roomId], updatedAt: Date.now() })}\n\n`
    );

    const keepAliveTimer = setInterval(() => {
      try {
        res.write(`: keepalive ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepAliveTimer);
      }
    }, 20000);

    req.on("close", () => {
      clearInterval(keepAliveTimer);
      roomSubscribers[roomId]?.delete(res);
    });
  });

  app.post("/api/realtime-sync/:roomId/set", (req, res) => {
    const roomId = String(req.params.roomId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!roomId) {
      res.status(400).json({ error: "Invalid roomId" });
      return;
    }
    const { path: targetPath = "", value = null } = req.body || {};
    if (!cloudRooms[roomId]) {
      cloudRooms[roomId] = {};
    }

    setNestedValue(cloudRooms[roomId], String(targetPath), value);
    scheduleSaveCloudRooms();

    const updatedAt = Date.now();
    broadcastRoomUpdate(roomId, {
      path: String(targetPath),
      value,
      updatedAt,
    });

    res.json({ ok: true, updatedAt });
  });

  // Server-side proxy for Quran page text (bypasses browser CORS & network restrictions)
  const quranServerCache = new Map<number, any>();
  app.get("/api/quran-page-text/:page", async (req, res) => {
    const pageNum = parseInt(req.params.page, 10);
    if (isNaN(pageNum) || pageNum < 1 || pageNum > 604) {
      res.status(400).json({ error: "Invalid page number" });
      return;
    }

    if (quranServerCache.has(pageNum)) {
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.json(quranServerCache.get(pageNum));
      return;
    }

    try {
      const upstreamUrl = `https://api.quran.com/api/v4/verses/by_page/${pageNum}?words=true&per_page=50&word_fields=text_uthmani,line_number,position`;
      const response = await fetch(upstreamUrl, {
        headers: { "Accept": "application/json" }
      });

      if (!response.ok) {
        throw new Error(`Upstream returned ${response.status}`);
      }

      const data = await response.json();
      quranServerCache.set(pageNum, data);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.json(data);
    } catch (err: any) {
      console.error(`Failed to fetch page ${pageNum} from upstream:`, err?.message || err);
      res.status(502).json({ error: "Failed to fetch page text from upstream", details: err?.message });
    }
  });

  // API constraints
  app.post("/api/pdf", async (req, res) => {
    let page: Page | null = null;
    try {
      const { html, orientation = "landscape" } = req.body;
      
      if (!html) {
        res.status(400).send("محتوى HTML مفقود");
        return;
      }

      const browser = await getBrowser();
      page = await browser.newPage();

      const targetWidthPx = orientation === "landscape" ? 1090 : 760;

      await page.setViewport({
        width: targetWidthPx,
        height: orientation === "landscape" ? 794 : 1123,
        deviceScaleFactor: 2,
      });

      // Fast DOM load since styles & images are already inlined by the client
      await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 8000 });

      // Wait briefly (max 500ms) for fonts if any are still decoding, and auto-fit wide tables so no columns are cut off
      try {
        await page.evaluate(async (printableWidth: number) => {
          if (document.fonts) {
            await Promise.race([
              document.fonts.ready,
              new Promise(resolve => setTimeout(resolve, 500))
            ]);
          }

          // Remove any horizontal clipping on wrappers
          document.querySelectorAll('*').forEach(el => {
            const h = el as HTMLElement;
            const cs = window.getComputedStyle(h);
            if (
              cs.overflowX === 'auto' ||
              cs.overflowX === 'scroll' ||
              cs.overflowX === 'hidden' ||
              cs.overflow === 'hidden'
            ) {
              h.style.overflow = 'visible';
              h.style.overflowX = 'visible';
            }
          });

          // Measure widest table or container and auto-zoom if wider than A4 printable width
          const tables = Array.from(document.querySelectorAll('table'));
          let maxW = document.documentElement.scrollWidth || printableWidth;
          for (const t of tables) {
            if (t.scrollWidth > maxW) {
              maxW = t.scrollWidth;
            }
          }

          if (maxW > printableWidth) {
            const zoomFactor = Math.max(0.42, (printableWidth - 12) / maxW);
            (document.body.style as any).zoom = String(zoomFactor);
          }
        }, targetWidthPx);
      } catch {
        // ignore font/zoom evaluation error
      }

      await page.emulateMediaType('print');
      const pdfBuffer = await page.pdf({
        format: "A4",
        landscape: orientation === "landscape",
        printBackground: true,
        preferCSSPageSize: true,
        margin: {
          top: "5mm",
          right: "5mm",
          bottom: "5mm",
          left: "5mm",
        },
        timeout: 45000
      });

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'attachment; filename="report.pdf"');
      res.status(200).send(Buffer.from(pdfBuffer));
      
    } catch (error: any) {
      console.error("Error creating PDF:", error);
      res.status(500).send("Internal Server Error: " + error.message);
    } finally {
      if (page) {
        try {
          await page.close();
        } catch (e) {
          console.error("Failed to close page:", e);
        }
      }
    }
  });

  // Vite middleware for development (initialize asynchronously so port binds immediately)
  if (process.env.NODE_ENV !== "production") {
    let viteMiddleware: express.RequestHandler | null = null;
    const disableHmr = process.env.DISABLE_HMR === "true";
    const viteReadyPromise = createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: disableHmr ? false : { server: httpServer },
      },
      appType: "spa",
    })
      .then((vite) => {
        viteMiddleware = vite.middlewares;
        console.log("Vite dev middleware ready");
        return vite;
      })
      .catch((err) => {
        console.error("Failed to initialize Vite dev server:", err);
        throw err;
      });

    app.use(async (req, res, next) => {
      try {
        if (!viteMiddleware) {
          await viteReadyPromise;
        }
        if (viteMiddleware) {
          return viteMiddleware(req, res, next);
        }
        next();
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.use((req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });
}

startServer();
