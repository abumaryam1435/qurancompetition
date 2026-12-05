import { getStore } from '@netlify/blobs';
import {
  applyCloudSyncOperation,
  createEmptyCloudSyncState,
  type CloudSyncStatePayload,
} from '../../utils/cloudMergeCore';

const STORE_NAME = 'quran-competition-cloud';
const STATE_KEY = 'main-state-v1';
const VIEWERS_KEY = 'dashboard-viewers-v1';
const VIEWER_LEASE_TTL_MS = 50_000;

type ViewerLeasesPayload = Record<string, Record<string, number>>;

const normalizeMaxViewers = (raw: any): number => {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 1) return 5;
  return Math.min(20, Math.max(1, n));
};

const pruneViewerLeases = (raw: any, now: number): ViewerLeasesPayload => {
  const next: ViewerLeasesPayload = {};
  if (!raw || typeof raw !== 'object') return next;
  for (const [compId, sessions] of Object.entries(raw)) {
    if (!compId || !sessions || typeof sessions !== 'object') continue;
    const validSessions: Record<string, number> = {};
    for (const [sid, exp] of Object.entries(sessions as Record<string, any>)) {
      const expNum = Number(exp || 0);
      if (sid && Number.isFinite(expNum) && expNum > now) {
        validSessions[sid] = expNum;
      }
    }
    if (Object.keys(validSessions).length > 0) {
      next[compId] = validSessions;
    }
  }
  return next;
};

const jsonHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

export default async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...jsonHeaders,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  try {
    const store = getStore({ name: STORE_NAME, consistency: 'strong' });

    if (req.method === 'GET') {
      const url = new URL(req.url);
      const since = Number(url.searchParams.get('since') || 0);
      const current = (await store.get(STATE_KEY, { type: 'json' })) as CloudSyncStatePayload | null;
      const state = current || createEmptyCloudSyncState();

      if (since > 0 && state.updatedAt > 0 && state.updatedAt <= since) {
        return new Response(
          JSON.stringify({
            ok: true,
            provider: 'netlify-blobs',
            unchanged: true,
            updatedAt: state.updatedAt,
          }),
          { status: 200, headers: jsonHeaders }
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          provider: 'netlify-blobs',
          updatedAt: state.updatedAt,
          state,
        }),
        { status: 200, headers: jsonHeaders }
      );
    }

    if (req.method === 'POST') {
      const rawBody = await req.text();
      const op = rawBody ? JSON.parse(rawBody) : {};

      // إدارة مقاعد مشاهدي الداشبورد المتزامنين بشكل معزول دون المساس بـ STATE_KEY
      if (op?.type === 'acquire_dashboard_slot') {
        const compId = String(op.compId || '').trim();
        const sessionId = String(op.sessionId || '').trim();
        const maxViewers = normalizeMaxViewers(op.maxViewers);
        if (!compId || !sessionId) {
          return new Response(
            JSON.stringify({
              ok: true,
              provider: 'netlify-blobs',
              allowed: false,
              activeCount: 0,
              maxViewers,
            }),
            { status: 200, headers: jsonHeaders }
          );
        }

        const now = Date.now();
        let allowed = false;
        let activeCount = 0;
        const maxAttempts = 3;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          const entry = await store.getWithMetadata(VIEWERS_KEY, { type: 'json' });
          const leases = pruneViewerLeases(entry?.data, now);
          const compMap = leases[compId] ? { ...leases[compId] } : {};
          const alreadyActive = typeof compMap[sessionId] === 'number' && compMap[sessionId] > now;
          const currentCount = Object.keys(compMap).length;
          allowed = alreadyActive || currentCount < maxViewers;

          if (allowed) {
            compMap[sessionId] = now + VIEWER_LEASE_TTL_MS;
            leases[compId] = compMap;
          }
          activeCount = Object.keys(compMap).length;

          if (!allowed && entry?.data) {
            break;
          }

          const writeOpts = entry?.etag ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
          try {
            const writeRes = await store.setJSON(VIEWERS_KEY, leases, writeOpts as any);
            if (!writeRes || writeRes.modified !== false) {
              break;
            }
          } catch {
            if (attempt === maxAttempts - 1) {
              await store.setJSON(VIEWERS_KEY, leases);
              break;
            }
          }
        }

        return new Response(
          JSON.stringify({
            ok: true,
            provider: 'netlify-blobs',
            allowed,
            activeCount,
            maxViewers,
          }),
          { status: 200, headers: jsonHeaders }
        );
      }

      if (op?.type === 'release_dashboard_slot') {
        const compId = String(op.compId || '').trim();
        const sessionId = String(op.sessionId || '').trim();
        if (compId && sessionId) {
          const now = Date.now();
          for (let attempt = 0; attempt < 2; attempt++) {
            const entry = await store.getWithMetadata(VIEWERS_KEY, { type: 'json' });
            const leases = pruneViewerLeases(entry?.data, now);
            if (!leases[compId] || !(sessionId in leases[compId])) {
              break;
            }
            delete leases[compId][sessionId];
            if (Object.keys(leases[compId]).length === 0) {
              delete leases[compId];
            }
            const writeOpts = entry?.etag ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
            try {
              const writeRes = await store.setJSON(VIEWERS_KEY, leases, writeOpts as any);
              if (!writeRes || writeRes.modified !== false) {
                break;
              }
            } catch {
              if (attempt === 1) {
                await store.setJSON(VIEWERS_KEY, leases);
                break;
              }
            }
          }
        }
        return new Response(
          JSON.stringify({
            ok: true,
            provider: 'netlify-blobs',
            released: true,
          }),
          { status: 200, headers: jsonHeaders }
        );
      }

      let finalState: CloudSyncStatePayload = createEmptyCloudSyncState();
      const maxAttempts = 4;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const entry = await store.getWithMetadata(STATE_KEY, { type: 'json' });
        const existing = (entry?.data as CloudSyncStatePayload | null) || createEmptyCloudSyncState();
        finalState = applyCloudSyncOperation(existing, op);

        const writeOpts = entry?.etag ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
        try {
          const writeRes = await store.setJSON(STATE_KEY, finalState, writeOpts as any);
          if (!writeRes || writeRes.modified !== false) {
            break;
          }
        } catch {
          if (attempt === maxAttempts - 1) {
            await store.setJSON(STATE_KEY, finalState);
            break;
          }
        }
      }

      return new Response(
        JSON.stringify({
          ok: true,
          provider: 'netlify-blobs',
          updatedAt: finalState.updatedAt,
          state: finalState,
        }),
        { status: 200, headers: jsonHeaders }
      );
    }

    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: jsonHeaders,
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        ok: false,
        provider: 'netlify-blobs',
        error: String(err?.message || err || 'Cloud relay unavailable'),
      }),
      { status: 503, headers: jsonHeaders }
    );
  }
};
