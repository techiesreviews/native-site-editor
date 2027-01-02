import { agentControls } from "./agent-controls";
import { cleanupObject, inventoryObject } from "./agent-maintenance";
import { tokenId, clearTemporaryData, removeCleanedGrants, TEMPORARY_ROUTE, type AgentHub } from "./agent-context";
import { clearHub, clearTemporary, hubOperation, hubView } from "./agent-store";
import { DurableObject } from "cloudflare:workers";
import { handle, liveAgentAllowed, type Env, type StoredValue } from "./app";
import { admitRegistration, finalizeRegistration, isBudgetKey, pruneRegistration, releaseRegistration, REGISTRATION_ROUTE } from "./oauth-registration";
import { accountPending, PENDING_KEY, PENDING_ROUTE, type PendingAction } from "./oauth-pending";
import { machineGrants, MACHINE_GRANT_ROUTE, type MachineAction } from "./machine-grant";
import type { RepositoryCache } from "./github";
import type { GitHubAppConfig } from "./owner-setup";
import { AgentRelay, LiveRooms, readRelayBody, type LiveAgent } from "./agent-relay";
import { accountMetadata, METADATA_KEY, METADATA_ROUTE, type Ledger, type MetadataAction } from "./agent-metadata";
import { workspaceKey } from "../shared/agent-command";
import { LIVE_ACCESS_ENDED, liveAccess } from "../shared/live-room";
import { PREVIEW_TURNED_OFF } from "../shared/preview-link";
import { AgentLifecycle, AlarmDeadlines } from "./agent-lifecycle";

interface RepositoryCacheChunks { chunks: number }
/** A preview link's instance (slice 35): turned off, until when it would have ended. */
const PREVIEW_OFF_KEY = "preview-off";
const repositoryChunkPrefix = "repositoryCache:";
const repositoryCacheMaxBytes = 262144;
function serializeRepositoryCache(value: RepositoryCache) {
  const encoder = new TextEncoder();
  const full = JSON.stringify(value);
  if (encoder.encode(full).byteLength <= repositoryCacheMaxBytes) return full;
  // Without conditional request pages, the next refresh fetches every page again.
  const listing = JSON.stringify({ ...value, pages: {} });
  return encoder.encode(listing).byteLength <= repositoryCacheMaxBytes ? listing : null;
}

async function clearRepositoryCache(storage: DurableObjectStorage | DurableObjectTransaction) {
  const keys = [...(await storage.list({ prefix: repositoryChunkPrefix })).keys(), "repositoryCache"];
  for (let start = 0; start < keys.length; start += 128) await storage.delete(keys.slice(start, start + 128));
}

async function readRepositoryCache(storage: DurableObjectStorage | DurableObjectTransaction): Promise<RepositoryCache | null> {
  const value = await storage.get<RepositoryCache | RepositoryCacheChunks>("repositoryCache");
  if (!value) return null;
  if (!("chunks" in value)) return value;
  const chunks: string[] = [];
  for (let start = 0; start < value.chunks; start += 128) {
    const keys = Array.from({ length: Math.min(128, value.chunks - start) }, (_, index) => `${repositoryChunkPrefix}${start + index}`);
    const stored = await storage.get<string>(keys);
    for (const key of keys) {
      const chunk = stored.get(key);
      if (chunk === undefined) throw new Error("Repository cache chunk is missing");
      chunks.push(chunk);
    }
  }
  return JSON.parse(chunks.join("")) as RepositoryCache;
}

export class SessionStore extends DurableObject {
  private deadlines = new AlarmDeadlines(this.ctx.storage);
  private lifecycle = new AgentLifecycle(this.ctx.storage, this.deadlines);
  private relayCore?: AgentRelay;
  private liveCore?: LiveRooms;
  private eligible(workspace?: string) {
    const sockets = this.ctx.getWebSockets("editor");
    if (this.relayCore) return this.relayCore.eligibleEditors(sockets, workspace);
    return sockets.filter(socket => {
      const value = socket.deserializeAttachment() as { role?: string; everHandshaken?: boolean; handshaken?: boolean } | null;
      const scope = AgentRelay.readScope(value);
      return socket.readyState === 1 && value?.role === "editor" && (value.everHandshaken ?? value.handshaken) === true && scope &&
        (workspace === undefined || workspaceKey(scope.workspace) === workspace);
    }).length;
  }
  /** A workspace without live agent grants has nothing to clean: closing its last tab writes nothing. */
  private async lastEditorLost(detectedAt: number) {
    if (this.eligible()) return;
    const ledger = await this.ctx.storage.get<Ledger>(METADATA_KEY);
    if (!ledger?.entries.some(entry => entry.state !== "cleaned" && entry.expiresAt > detectedAt)) return;
    await this.lifecycle.presence(0, false, detectedAt);
  }
  private fenceLoaded?: Promise<void>;
  private loadFence() {
    return this.fenceLoaded ??= this.lifecycle.load().then(record => {
      this.relay().refuse(Object.keys(record.cleaned).filter(id => record.cleaned[id] > Date.now()));
    });
  }
  private registrationStorage() {
    const storage = this.ctx.storage;
    return {
      get: storage.get.bind(storage), put: storage.put.bind(storage), delete: storage.delete.bind(storage),
      list: storage.list.bind(storage), transaction: storage.transaction.bind(storage),
      getAlarm: async () => (await this.deadlines.read()).registration ?? null,
      deleteAlarm: () => this.deadlines.set("registration"),
    };
  }
  private relay() {
    if (!this.relayCore) {
      // Exact application heartbeat strings for ticket 14; no JS timer/wake.
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
      this.relayCore = new AgentRelay(this.ctx.getWebSockets("editor"));
    }
    return this.relayCore;
  }
  /** Live rooms (ADR 0003): a site and branch's instance, apart from the per-account agent relay. */
  private live() {
    if (!this.liveCore) {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
      this.liveCore = new LiveRooms(this.ctx.getWebSockets("live"), () => Date.now(),
        socket => this.ctx.getWebSocketAutoResponseTimestamp(socket as WebSocket)?.getTime() ?? null);
    }
    return this.liveCore;
  }
  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (LiveRooms.owns(socket)) {
      const live = this.live();
      live.message(socket, message);
      // Agents stay only while their connection does: one hub read per agent socket a minute, on the room's frames.
      for (const due of live.agentsDue(Date.now()))
        if (await liveAgentAllowed(this.env as Env, due.agent) === false) live.end(due.socket, LIVE_ACCESS_ENDED, "This agent connection ended.");
      return;
    }
    const relay = this.relay();
    // Only a socket's first successful handshake can end a grace; results stay memory-only
    // (and are not parsed twice: a handshaken socket is already presence).
    const before = relay.isHandshaken(socket);
    if (!relay.message(socket, message) || before || !relay.isHandshaken(socket)) return;
    await this.ctx.blockConcurrencyWhile(() => this.lifecycle.presence(this.eligible(), true));
  }
  async webSocketClose(socket: WebSocket, code: number, _reason: string, _wasClean: boolean) {
    if (LiveRooms.owns(socket)) {
      this.live().leave(socket, code);
      try { socket.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* Already closed. */ }
      return;
    }
    const detectedAt = Date.now();
    this.relay().disconnect(socket);
    try { socket.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* Already closed. */ }
    await this.ctx.blockConcurrencyWhile(() => this.lastEditorLost(detectedAt));
  }
  async webSocketError(socket: WebSocket, _error: unknown) {
    if (LiveRooms.owns(socket)) {
      this.live().leave(socket);
      try { socket.close(1011, "Live room socket failed."); } catch { /* Already closed. */ }
      return;
    }
    const detectedAt = Date.now();
    this.relay().disconnect(socket);
    try { socket.close(1011, "Relay socket failed."); } catch { /* Already closed. */ }
    await this.ctx.blockConcurrencyWhile(() => this.lastEditorLost(detectedAt));
  }
  async fetch(request: Request): Promise<Response> {
    const storage = this.ctx.storage;
    const url = new URL(request.url);
    if (url.pathname === "/maintenance/cleanup") return this.ctx.blockConcurrencyWhile(() => cleanupObject(request, storage, { sockets: this.ctx.getWebSockets().length }));
    if (url.pathname === "/maintenance/inventory") return inventoryObject(request, storage);
    if (url.pathname === "/live/join" || url.pathname === "/live/end-agent" || url.pathname === "/live/admits" || url.pathname === "/live/preview-off" || url.pathname === "/live/pushed") {
      // Worker-internal only: app.ts checks room access and names the room, or (for /live/pushed) github-webhook.ts checks
      // the delivery's signature and names the room of its repository and branch. This stores nothing but a preview
      // link's "turned off" mark, kept until the link would have ended anyway.
      let identity: {
        room?: unknown; access?: unknown; rejoin?: unknown; routed?: unknown; agent?: Partial<LiveAgent>; preview?: unknown; ends?: unknown; commit?: unknown;
      } | null = null;
      try { identity = JSON.parse(request.headers.get(LiveRooms.identityHeader) ?? "null"); } catch { /* Refuse malformed trusted metadata. */ }
      const live = this.live();
      // Turning a preview link off (slice 35): every socket in it closes, and it refuses from now until it would end.
      if (url.pathname === "/live/preview-off") {
        const ends = identity?.ends;
        if (request.method !== "POST" || typeof ends !== "number" || !Number.isSafeInteger(ends)) return new Response(null, { status: 400 });
        await this.ctx.blockConcurrencyWhile(async () => {
          await storage.put(PREVIEW_OFF_KEY, ends);
          await this.deadlines.set("session", ends);
        });
        live.endAll(PREVIEW_TURNED_OFF, "This preview link is turned off.");
        return new Response(null, { status: 204 });
      }
      if (identity?.preview === true && await storage.get(PREVIEW_OFF_KEY) !== undefined) return new Response(null, { status: 410 });
      // A signed GitHub push to this instance's branch (worker/github-webhook.ts, ticket am-32): its open tabs hear the new commit.
      if (url.pathname === "/live/pushed") {
        if (request.method !== "POST" || typeof identity?.commit !== "string" || !/^[a-f\d]{40}$/.test(identity.commit)) return new Response(null, { status: 400 });
        return Response.json({ told: live.pushed(identity.commit) });
      }
      // A revoked connection's agents leave every room here at once (worker/app.ts, /api/agent/revoke).
      if (url.pathname === "/live/end-agent") {
        if (request.method !== "POST" || typeof identity?.agent?.id !== "string") return new Response(null, { status: 400 });
        for (const socket of live.agentSockets(identity.agent.id)) live.end(socket, LIVE_ACCESS_ENDED, "This agent connection ended.");
        return new Response(null, { status: 204 });
      }
      const room = identity?.room, access = identity?.access, rejoin = identity?.rejoin, routed = identity?.routed, agent = identity?.agent;
      // Whether a synced session's room is still open to its guests (slice 30), asked without a socket.
      if (url.pathname === "/live/admits")
        return new Response(null, { status: typeof room === "string" && /^[a-f\d]{64}$/.test(room) && liveAccess(access) && live.admits(room, access) ? 204 : 409 });
      if (request.method !== "GET" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
        typeof room !== "string" || !/^[a-f\d]{64}$/.test(room) || !liveAccess(access) ||
        (rejoin !== undefined && (typeof rejoin !== "string" || !/^[a-f\d]{32}$/.test(rejoin))) ||
        (routed !== undefined && (routed !== true || access !== "guest")) ||
        (access === "agent") !== (agent !== undefined) ||
        (agent && (typeof agent.id !== "string" || typeof agent.sessionId !== "string" || !Number.isSafeInteger(agent.generation) ||
          !Number.isSafeInteger(agent.repoId) || typeof agent.branch !== "string"))) return new Response(null, { status: 400 });
      // Refused before a socket exists: an agent waits for a tab to open the room.
      if (!live.admits(room, access)) return new Response(null, { status: 409 });
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server, ["live"]);
      live.join(server, room, access, {
        ...(rejoin === undefined ? {} : { rejoin }), ...(routed === true ? { routed: true } : {}), ...(agent ? { agent: agent as LiveAgent } : {}),
      });
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname.startsWith("/relay/")) {
      let identity: unknown;
      try { identity = JSON.parse(request.headers.get(AgentRelay.identityHeader) ?? "null"); } catch { /* Refuse malformed trusted metadata. */ }
      const scope = AgentRelay.readScope(identity);
      if (url.pathname === "/relay/connect" && scope && request.method === "GET" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
        const relay = this.relay();
        const { 0: client, 1: server } = new WebSocketPair();
        this.ctx.acceptWebSocket(server, ["editor"]);
        if (!relay.connect(server, scope)) {
          server.close(1008, "Wrong relay workspace.");
          return new Response(null, { status: 409 });
        }
        return new Response(null, { status: 101, webSocket: client });
      }
      // Worker-internal only: the public router never forwards this path. Browser
      // work is awaited outside blockConcurrencyWhile and never touches storage.
      const target = AgentRelay.readTarget(identity);
      const key = identity as { requestId?: unknown; grantId?: unknown; job?: unknown } | null;
      const cancelKey = key && (typeof key.requestId === "string" || typeof key.requestId === "number" && Number.isFinite(key.requestId)) &&
        typeof key.grantId === "string" && key.grantId ? { requestId: key.requestId, grantId: key.grantId, ...(key.job === true ? { job: true as const } : {}) } : undefined;
      if (url.pathname === "/relay/cancel" && request.method === "POST" && target && cancelKey) {
        this.relay().cancel(cancelKey);
        return new Response(null, { status: 202 });
      }
      if (url.pathname === "/relay/dispatch" && request.method === "POST" && target) {
        // One total deadline from ingress; capacity is reserved before the body is read.
        const started = Date.now();
        const length = Number(request.headers.get("Content-Length"));
        if (!request.headers.has("Content-Length") || !Number.isSafeInteger(length) || length < 0)
          return new Response(null, { status: 411 });
        await this.loadFence();
        const relay = this.relay();
        const reservation = relay.reserve(length, cancelKey);
        if ("ok" in reservation) return Response.json(reservation, { status: !reservation.ok && reservation.code === "too-large" ? 413 : 200 });
        let body;
        try { body = await readRelayBody(request.body, length, started + 10_000, AbortSignal.any([request.signal, reservation.signal])); }
        // Idempotent; on success dispatch() re-admits in this same synchronous turn.
        finally { reservation.release(); }
        if (reservation.cancelled) return Response.json({ ok: false, code: "cancelled", outcome: "not-sent" });
        if (!body.ok && body.code === "invalid") return new Response(null, { status: 400 });
        if (!body.ok) return Response.json({ ok: false, code: body.code, outcome: "not-sent" }, { status: body.code === "too-large" ? 413 : 200 });
        const command = body.value;
        return Response.json(await relay.dispatch(target, command, request.signal, { started, reservation }, cancelKey));
      }
      return new Response(null, { status: 400 });
    }
    if (url.pathname === METADATA_ROUTE) {
      // Internal only: app.ts constructs workspace identity after authorization.
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
      const action = await request.json() as MetadataAction;
      return this.ctx.blockConcurrencyWhile(async () => {
        const reservedAt = Date.now();
        if (action && action.action !== "release" && await this.lifecycle.denied(action.id))
          return Response.json({ allowed: false, reason: "cleaned", entries: [] });
        // Cleanup tombstones are workspace agent metadata too (decision 05: 64 KiB in total).
        const lifecycleBytes = action?.action === "reserve" ? await this.lifecycle.admissionBytes() : 0;
        const result = await storage.transaction(transaction => accountMetadata(transaction, action, reservedAt,
          { connections: 5, bytes: 64 * 1024 - lifecycleBytes }));
        if (result.allowed && action.action === "reserve") await this.lifecycle.presence(this.eligible(action.workspace), false, reservedAt);
        return Response.json(result, { status: result.reason === "invalid" ? 400 : 200 });
      });
    }
    if (url.pathname === PENDING_ROUTE) {
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
      const action = await request.json() as PendingAction;
      return this.ctx.blockConcurrencyWhile(() => storage.transaction(async (transaction) => {
        const result = await accountPending(transaction, action, Date.now());
        return Response.json(result, { status: result.reason === "invalid" ? 400 : 200 });
      }));
    }
    // Internal only: the machine grants, on one fixed-name instance (worker/machine-grant.ts).
    if (url.pathname === MACHINE_GRANT_ROUTE) {
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
      const action = await request.json() as MachineAction;
      return this.ctx.blockConcurrencyWhile(() => storage.transaction(async (transaction) => {
        const result = await machineGrants(transaction, action);
        return Response.json(result, { status: result.reason === "invalid" ? 400 : 200 });
      }));
    }
    // Internal only: the disconnect grace removes a hub's temporary agent data, never its grants.
    if (url.pathname === TEMPORARY_ROUTE) {
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
      return this.ctx.blockConcurrencyWhile(async () => { await clearTemporary(storage); return new Response(null, { status: 204 }); });
    }
    // Grant metadata operations only; obsolete content routes have no handler.
    if (url.pathname === "/agent-operation") {
      const action = await request.json();
      return this.ctx.blockConcurrencyWhile(() =>
        hubOperation(storage, action, (at) => this.deadlines.set("session", at)),
      );
    }
    // Anonymous OAuth client registration budgets, on a fixed-name instance
    // (worker/oauth-registration.ts). One transaction keeps counts exact.
    if (url.pathname === REGISTRATION_ROUTE) {
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
      const { action, ipHash, clientId, expiresAt } = (await request.json()) as {
        action?: unknown; ipHash?: unknown; clientId?: unknown; expiresAt?: unknown;
      };
      if (typeof clientId !== "string" || !/^mcp_[a-f0-9]{32}$/.test(clientId)) return new Response(null, { status: 400 });
      return this.ctx.blockConcurrencyWhile(async () => {
        if (action === "finalize" || action === "release") {
          await (action === "finalize" ? finalizeRegistration : releaseRegistration)(storage, clientId);
          return new Response(null, { status: 204 });
        }
        if (action !== undefined || !isBudgetKey(ipHash) || typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now())
          return new Response(null, { status: 400 });
        return Response.json(await admitRegistration(this.registrationStorage(), ipHash, Date.now(), (at) => this.deadlines.set("registration", at), { clientId, expiresAt }));
      });
    }
    if (url.pathname === "/repository-cache") {
      if (!["GET", "PUT", "DELETE"].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: "GET, PUT, DELETE" } });
      return this.ctx.blockConcurrencyWhile(async () => {
        if (request.method === "GET") {
          return storage.transaction(async (transaction) => {
            const session = await transaction.get<StoredValue>("session");
            if (!session || session.kind !== "user" || session.expiresAt <= Date.now()) return new Response(null, { status: 404 });
            const generation = await transaction.get<number>("repositoryCacheGeneration") ?? 0;
            const value = await readRepositoryCache(transaction);
            return session.expiresAt <= Date.now() ? new Response(null, { status: 404 }) : Response.json({ generation, value });
          });
        }
        if (request.method === "DELETE") {
          const session = await storage.get<StoredValue>("session");
          if (!session || session.kind !== "user" || session.expiresAt <= Date.now()) return new Response(null, { status: 204 });
          await clearRepositoryCache(storage);
          await storage.put("repositoryCacheGeneration", (await storage.get<number>("repositoryCacheGeneration") ?? 0) + 1);
          return new Response(null, { status: 204 });
        }
        const { token, generation, value } = await request.json() as { token: string; generation: number; value: RepositoryCache | null };
        const session = await storage.get<StoredValue>("session");
        if (!session || session.kind !== "user" || session.token !== token || session.expiresAt <= Date.now())
          return new Response(null, { status: 401 });
        if (generation !== (await storage.get<number>("repositoryCacheGeneration") ?? 0))
          return new Response(null, { status: 204 });
        await storage.transaction(async (transaction) => {
          await clearRepositoryCache(transaction);
          const serialized = value && serializeRepositoryCache(value);
          if (serialized) {
            const chunks = Math.ceil(serialized.length / 16000);
            for (let start = 0; start < chunks; start += 128) {
              const entries: Record<string, string> = {};
              for (let index = start; index < Math.min(chunks, start + 128); index++)
                entries[`${repositoryChunkPrefix}${index}`] = serialized.slice(index * 16000, (index + 1) * 16000);
              await transaction.put(entries);
            }
            await transaction.put("repositoryCache", { chunks });
          }
        });
        // A refused generation still succeeds, but cannot populate isolate memory.
        return new Response(null, { status: 204, headers: { "X-Repository-Cache-Generation": String(generation) } });
      });
    }
    if (!["/", "/config", "/consume"].includes(url.pathname)) return new Response(null, { status: 404 });
    if (request.method === "PUT") {
      if (url.pathname === "/config") {
        return this.ctx.blockConcurrencyWhile(async () => {
          const existing = await storage.get<GitHubAppConfig>("config");
          if (existing) return new Response(null, { status: 409 });
          await storage.put("config", await request.json());
          return new Response(null, { status: 204 });
        });
      }
      const value = (await request.json()) as StoredValue;
      return this.ctx.blockConcurrencyWhile(async () => {
        if (value.kind === "agent" && (await storage.get<number>("agent-cleaned-until") ?? 0) > Date.now())
          return new Response(null, { status: 409 });
        const deadline = request.headers.get("X-Agent-Deadline");
        if (deadline && Date.now() >= Number(deadline)) return new Response(null, { status: 409 });
        const previous = request.headers.get("X-Agent-Previous");
        const current = previous ? await storage.get<StoredValue>("session") : undefined;
        if (previous && (!current || await tokenId(JSON.stringify(current)) !== previous))
          return new Response(null, { status: 409 });
        await clearRepositoryCache(storage);
        await storage.put("repositoryCacheGeneration", (await storage.get<number>("repositoryCacheGeneration") ?? 0) + 1);
        // A creation/rebind delayed past reconciliation's grace cannot publish
        // a record after its reservation may have been reclaimed.
        if (deadline && Date.now() >= Number(deadline)) return new Response(null, { status: 409 });
        await storage.put("session", value);
        await this.deadlines.set("session", value.expiresAt);
        return new Response(null, { status: 204 });
      });
    }
    if (request.method === "DELETE") {
      return this.ctx.blockConcurrencyWhile(async () => {
        const expected = request.headers.get("X-Agent-Delete");
        if (expected) {
          const current = await storage.get<StoredValue>("session");
          if (current && await tokenId(JSON.stringify(current)) !== expected) return new Response(null, { status: 409 });
        }
        await clearRepositoryCache(storage);
        await storage.delete("repositoryCacheGeneration");
        await clearHub(storage);
        await storage.delete(PENDING_KEY);
        const fenceExpiry = await storage.get<number>("agent-cleaned-until");
        await this.deadlines.set("session", fenceExpiry && fenceExpiry > Date.now() ? fenceExpiry : undefined);
        return new Response(null, { status: 204 });
      });
    }
    const read = async () => storage.transaction(async (storage) => {
      if (url.pathname === "/config") {
        const value = await storage.get<GitHubAppConfig>("config");
        return value ? Response.json(value) : new Response(null, { status: 404 });
      }
      const snapshot = await storage.get<StoredValue | number>(["session", "repositoryCacheGeneration"]);
      const value = snapshot.get("session") as StoredValue | undefined;
      if (!value || value.expiresAt <= Date.now())
        return new Response(null, { status: 404 });
      if (url.pathname === "/consume") await storage.delete("session");
      if (value.kind === "agent-hub")
        return Response.json(hubView(value as AgentHub));
      return Response.json(value.kind === "user" ? { ...value, repositoryCache: undefined, repositoryCacheGeneration: snapshot.get("repositoryCacheGeneration") ?? 0 } : value);
    });
    return url.pathname === "/consume" ? this.ctx.blockConcurrencyWhile(read) : read();
  }
  async alarm() {
    // Everything inside this gate is local storage/socket metadata only.
    const work = await this.ctx.blockConcurrencyWhile(async () => {
      const storage = this.ctx.storage;
      const table = await this.deadlines.read();
      const now = Date.now();
      if (table.session !== undefined && table.session <= now) {
        const session = await storage.get<StoredValue>("session");
        if (session && session.expiresAt > now) await this.deadlines.set("session", session.expiresAt);
        else {
          await clearRepositoryCache(storage);
          await storage.delete("repositoryCacheGeneration");
          await clearHub(storage);
          await storage.delete(PENDING_KEY);
          await storage.delete("agent-cleaned-until");
          await storage.delete(PREVIEW_OFF_KEY);
          await this.deadlines.set("session");
        }
      }
      if (table.registration !== undefined && table.registration <= now) {
        // Keep the due purpose until pruning succeeds; a failed local write retries it.
        let next: number | undefined;
        await pruneRegistration({ ...this.registrationStorage(), deleteAlarm: async () => { next = undefined; } },
          now, async at => { next = at; });
        await this.deadlines.set("registration", next);
      }
      if (table["agent-cleanup"] === undefined || table["agent-cleanup"] > now) {
        await this.deadlines.schedule(await this.deadlines.read());
        return undefined;
      }
      if (!agentControls(this.env as Env).lifecycleCleanup) {
        // Keep the purpose resumable, without repeatedly waking on its old deadline.
        await this.deadlines.set("agent-cleanup", now + 6 * 60 * 60 * 1000);
        return undefined;
      }
      const record = await this.lifecycle.load();
      const ledger = await storage.get<Ledger>(METADATA_KEY);
      // Permissions outlive the grace (8 hours, ticket 98): only temporary agent data goes.
      await this.lifecycle.begin(record.generation, this.eligible());
      // Entries an earlier version fenced for deletion finish their removal here (ticket 98).
      const legacy = ledger?.entries.filter(entry => entry.state === "cleaned") ?? [];
      const pending = (await this.lifecycle.load()).cleanupPending;
      const sessions = pending ? ledger?.entries.filter(entry => entry.state !== "cleaned" && entry.expiresAt > now).map(entry => entry.sessionId) ?? [] : [];
      if (!sessions.length && !legacy.length) {
        await this.lifecycle.complete(record.generation);
        return undefined;
      }
      // Explicit retry survives exhaustion of the platform's automatic retries.
      await this.deadlines.set("agent-cleanup", Math.min(now + 30_000, (await this.lifecycle.load()).disconnectDeadline ?? Infinity));
      return { sessions, legacy, workspace: ledger!.workspace, generation: record.generation };
    });
    if (!work) return;
    // No browser or namespace fetch may run while the concurrency gate is held.
    const removed = work.legacy.length ? await removeCleanedGrants(this.env as Env, work.workspace, work.legacy) : [];
    // Per session hub, not per workspace: no writer stores these fields now, so clearing them for
    // the session's other workspaces loses nothing.
    const cleared = await clearTemporaryData(this.env as Env, work.sessions);
    await this.ctx.blockConcurrencyWhile(async () => {
      for (const entry of removed)
        await accountMetadata(this.ctx.storage, { workspace: work.workspace, action: "release", id: entry.id,
          generation: entry.generation, expected: entry }, Date.now());
      if (cleared && removed.length === work.legacy.length) await this.lifecycle.complete(work.generation);
    });
    if (!cleared || removed.length !== work.legacy.length) throw new Error("Agent cleanup incomplete; retry scheduled");
  }
}

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => handle(request, env, fetch, ctx),
};
