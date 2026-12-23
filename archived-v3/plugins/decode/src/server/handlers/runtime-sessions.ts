import { Effect } from "effect";
import { fail, invalid, notFound, conflict, tp, rh, requireSession, shellQuote } from "./runtime-util.js";
import { sessionOut } from "../domain/serializers.js";
import { canvasOwner, canvasesWithContent } from "../domain/canvas.js";
import { resolveSpace } from "../scope.js";
import { CHAT_DIRECTORY, newId } from "../repository.js";
import { MAX_BYTES, UNSUPPORTED_MESSAGE, modelCaps, sniffAttachment } from "../domain/attachments.js";
import type { MessageAttachment } from "../runtime/session-runner.js";
import { runCompaction } from "../runtime/compaction.js";
import { buildCompactionInput } from "../runtime/compact-input.js";
import { toolCatalogue } from "../runtime/agent-loop.js";
import { connectionForModel } from "../clients/tworoute.js";
import type { Handler } from "./util.js";

const MAX_UPLOAD = Math.max(...Object.values(MAX_BYTES));
const cleanName = (raw: unknown) =>
  String(raw ?? "attachment")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .slice(0, 120) || "attachment";
const uploadPrefix = (workspaceId: string, sessionId: string) => `uploads/${workspaceId}/${sessionId}/`;

/** Session lifecycle + messaging + attachments + queue handlers (legacy server.ts routes of the same names). */
export const runtimeSessionHandlers: Record<string, Handler> = {
  /** Canvas documents of the session's agent scope: decode keeps the references, markdown comes from Layer (down → ''). */
  "sessions.canvases.list": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const agent = yield* ctx.repo.agentForSession(session);
      if (!agent) return yield* Effect.fail(notFound("agent not found"));
      const rows = yield* ctx.repo.listCanvases(ctx.workspaceId, canvasOwner(session, agent));
      return yield* Effect.promise(() => canvasesWithContent(ctx.c.layer, rows));
    }),
  ),

  "sessions.create": rh((ctx) =>
    Effect.gen(function* () {
      const b = ctx.body as {
        spaceId?: string;
        type?: string;
        title?: string;
        runner?: string;
        directory?: string;
        directoryId?: string;
        model?: string;
        interactive?: boolean;
        agentId?: string | null;
        message?: string;
      };
      const isChat = b.type === "llm_chat";
      // llm_chat: no registered directory — the chat agent (Settings → Chat) decides runner, working directory and default model.
      const chatAgent = isChat ? yield* ctx.repo.getOrCreateChatAgent(ctx.workspaceId) : undefined;
      const runner = isChat ? chatAgent?.runner : b.runner;
      const directory = isChat ? (chatAgent?.directory || CHAT_DIRECTORY) : b.directory;
      if (!runner || !directory)
        return yield* Effect.fail(invalid(isChat ? "no runner configured for chats — pick one in Settings → Chat" : "runner and directory required"));
      // Owning directory first (explicit id or auto-register) so its space is the default.
      let directoryId = isChat ? null : (b.directoryId ?? null);
      if (!directoryId && !isChat) directoryId = (yield* ctx.repo.getDirectoryByPath(ctx.workspaceId, runner, directory))?.id ?? null;
      const dirRow = directoryId ? yield* ctx.repo.getDirectory(ctx.workspaceId, directoryId) : undefined;
      const agentRow = b.agentId ? yield* ctx.repo.getAgent(ctx.workspaceId, b.agentId) : undefined;
      const agentSpace = agentRow && agentRow.space_id !== "*" ? agentRow.space_id : undefined;
      const requested = b.spaceId ?? dirRow?.space_id ?? agentSpace;
      const spaceId = resolveSpace(ctx.scope, requested);
      const model = b.model ?? chatAgent?.model ?? dirRow?.default_model ?? process.env.DECODE_DEFAULT_MODEL ?? "";
      if (!model) return yield* Effect.fail(invalid("model required (no default configured)"));
      yield* tp(() => ctx.c.dispatch.exec(runner, `mkdir -p ${shellQuote(directory)} && echo ok`, "/", 15_000)).pipe(
        Effect.mapError((e) => fail("runner_unreachable", `runner "${runner}" unreachable: ${e.message}`, true)),
      );
      if (!directoryId && !isChat)
        directoryId = (yield* ctx.repo.createDirectory({ workspaceId: ctx.workspaceId, spaceId, runner, path: directory, defaultModel: model })).id;
      const session = yield* ctx.repo.createSession({
        workspaceId: ctx.workspaceId,
        spaceId,
        type: b.type ?? "directory",
        title: b.title ?? `session-${newId().slice(-4)}`,
        runner,
        directory,
        directoryId,
        model,
        interactive: b.interactive ?? true,
        agentId: b.agentId ?? null,
      });
      const agentForRun = yield* ctx.repo.agentForSession(session);
      // Optional opening message goes through the session runner — same queue/run tracking as every later message.
      if (b.message && agentForRun) void ctx.rt.runner.enqueue(ctx.workspaceId, session.id, b.message);
      return sessionOut(session);
    }),
  ),

  "sessions.messages.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const message = ctx.body.message;
      const atts = Array.isArray(ctx.body.attachments) ? (ctx.body.attachments as MessageAttachment[]) : [];
      if (typeof message !== "string" || (!message.trim() && atts.length === 0)) return yield* Effect.fail(invalid("message is required"));
      // Only keys under this session's own upload prefix are accepted.
      const prefix = uploadPrefix(ctx.workspaceId, session.id);
      const clean: MessageAttachment[] = [];
      for (const a of atts) {
        if (typeof a?.key !== "string" || !a.key.startsWith(prefix) || a.key.includes("..")) return yield* Effect.fail(invalid("invalid attachment key"));
        clean.push({
          key: a.key,
          name: String(a.name ?? "file").slice(0, 200),
          mediaType: String(a.mediaType ?? "application/octet-stream"),
          size: typeof a.size === "number" ? a.size : undefined,
        });
      }
      const { queued } = yield* tp(() => ctx.rt.runner.enqueue(ctx.workspaceId, session.id, message, clean));
      return { ok: true, queued };
    }),
  ),

  "sessions.messages.delete": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const messageId = typeof ctx.body.messageId === "string" ? ctx.body.messageId : "";
      if (!messageId) return yield* Effect.fail(invalid("messageId required"));
      if (!ctx.rt.runner.isIdle(session.id)) return yield* Effect.fail(conflict("session running"));
      const removed = yield* ctx.repo.deleteMessagesFrom(session.id, messageId);
      if (removed === 0) return yield* Effect.fail(notFound());
      ctx.rt.hub.broadcast(ctx.workspaceId, session.id, { type: "new_thread" });
      return { ok: true, removed };
    }),
  ),

  // ---- attachments (plugin object storage; browser PUTs straight to the presigned URL) --------------------------------
  "attachments.uploadUrl": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx, "sessionId");
      const size = Number(ctx.body.size);
      if (!Number.isFinite(size) || size <= 0) return yield* Effect.fail(invalid("size required"));
      if (size > MAX_UPLOAD) return yield* Effect.fail(fail("too_large", `files are limited to ${Math.round(MAX_UPLOAD / 1024 / 1024)} MB`));
      const name = cleanName(ctx.body.name);
      const key = `${uploadPrefix(ctx.workspaceId, session.id)}${newId()}-${name}`;
      const client = ctx.rt.client;
      const op = yield* client.storage.presignPut(key, size, typeof ctx.body.contentType === "string" ? ctx.body.contentType : undefined);
      return { key, name, method: op.method, url: op.url, headers: op.headers, expiresAt: op.expiresAt };
    }),
  ),

  "attachments.finalize": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx, "sessionId");
      const key = typeof ctx.body.key === "string" ? ctx.body.key : "";
      if (!key.startsWith(uploadPrefix(ctx.workspaceId, session.id)) || key.includes("..")) return yield* Effect.fail(invalid("invalid key"));
      const name = cleanName(ctx.body.name);
      const data = yield* tp(() => ctx.c.storage.get(key)).pipe(Effect.mapError(() => notFound("upload not found — PUT the file to the presigned URL first")));
      const drop = tp(() => ctx.c.storage.delete(key)).pipe(Effect.ignore);
      if (data.length === 0) {
        yield* drop;
        return yield* Effect.fail(invalid("empty body"));
      }
      const sniffed = sniffAttachment(data, name);
      if (!sniffed) {
        yield* drop;
        return yield* Effect.fail(fail("unsupported_type", UNSUPPORTED_MESSAGE));
      }
      if (data.length > MAX_BYTES[sniffed.kind]) {
        yield* drop;
        return yield* Effect.fail(
          fail("too_large", `${sniffed.kind} files are limited to ${Math.round((MAX_BYTES[sniffed.kind] / 1024 / 1024) * 10) / 10} MB`),
        );
      }
      if (sniffed.kind === "image" || sniffed.kind === "audio" || sniffed.kind === "video") {
        const caps = modelCaps(yield* tp(() => ctx.c.tworoute.getModel(session.model)).pipe(Effect.orElseSucceed(() => undefined)));
        const ok = sniffed.kind === "image" ? caps.vision : sniffed.kind === "audio" ? caps.audio : caps.video;
        if (!ok) {
          yield* drop;
          return yield* Effect.fail(fail("model_unsupported", `${session.model} does not support ${sniffed.kind === "image" ? "images" : sniffed.kind}`));
        }
      }
      if (sniffed.kind === "office") {
        const instances = yield* tp(() => ctx.c.toolkit.findInstances(ctx.workspaceId, "doc-converter")).pipe(Effect.orElseSucceed(() => []));
        const converter = instances.find((i) => i.enabled && i.healthStatus !== "error");
        if (!converter) {
          yield* drop;
          return yield* Effect.fail(
            fail("no_converter", "Office documents need a Document converter connector. Add one in Toolkit → Connectors, or attach a PDF instead."),
          );
        }
        const pdfKey = `${key.slice(0, key.length - name.length)}${name.replace(/\.[^.]*$/, "")}.pdf`;
        // Toolkit has its own storage keyspace, so decode hands the converter presigned URLs for ITS objects (see README-B).
        const client = ctx.rt.client;
        const get = yield* client.storage.presignGet(key);
        const put = yield* client.storage.presignPut(pdfKey, MAX_BYTES.pdf, "application/pdf");
        yield* tp(() =>
          ctx.c.toolkit.invokeInstanceCommand(ctx.workspaceId, converter.id, "convert", { key, outputKey: pdfKey, inUrl: get.url, outUrl: put.url }),
        ).pipe(
          Effect.tapError(() => drop),
          Effect.mapError((e) => fail("conversion_failed", `Could not convert ${name} to PDF: ${e.message}`.slice(0, 400), true)),
        );
        const size = yield* tp(() => ctx.c.storage.get(pdfKey)).pipe(
          Effect.map((b) => b.length),
          Effect.orElseSucceed(() => 0),
        );
        if (!size) return yield* Effect.fail(fail("conversion_failed", `The converter produced no output for ${name}`, true));
        return { key: pdfKey, name: `${name} (as PDF)`, mediaType: "application/pdf", size };
      }
      return { key, name, mediaType: sniffed.mediaType, size: data.length };
    }),
  ),

  /** Small files only: raw bytes as base64 (bigger ones use attachments.uploadUrl + finalize). Same result as finalize. */
  "sessions.attachments.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const raw = typeof ctx.body.dataBase64 === "string" ? ctx.body.dataBase64 : "";
      if (!raw) return yield* Effect.fail(invalid("empty body"));
      const data = Buffer.from(raw, "base64");
      const name = cleanName(ctx.body.name);
      const sniffed = sniffAttachment(data, name);
      if (!sniffed) return yield* Effect.fail(fail("unsupported_type", UNSUPPORTED_MESSAGE));
      const key = `${uploadPrefix(ctx.workspaceId, session.id)}${newId()}-${name}`;
      yield* tp(() => ctx.c.storage.put(key, data, sniffed.mediaType));
      return yield* runtimeSessionHandlers["attachments.finalize"]!({ sessionId: session.id, key, name }) as Effect.Effect<unknown, never, never>;
    }),
  ),

  "sessions.attachment.get": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      const key = typeof ctx.body.key === "string" ? ctx.body.key : "";
      if (!key || !key.startsWith(uploadPrefix(ctx.workspaceId, session.id)) || key.includes("..")) return yield* Effect.fail(invalid("invalid key"));
      const buf = yield* tp(() => ctx.c.storage.get(key)).pipe(Effect.mapError(() => notFound()));
      const name = key.split("/").pop() ?? "file";
      const sniffed = sniffAttachment(buf, name);
      // Never let the browser guess: only sniffed document/media types are shown inline, text as plain text.
      const mediaType = sniffed
        ? sniffed.kind === "text"
          ? "text/plain; charset=utf-8"
          : sniffed.kind === "office"
            ? "application/octet-stream"
            : sniffed.mediaType
        : "application/octet-stream";
      const client = ctx.rt.client;
      const op = yield* client.storage.presignGet(key);
      return {
        key,
        name: name.replace(/[^A-Za-z0-9._ -]/g, "_"),
        mediaType,
        inline: !mediaType.startsWith("application/octet"),
        size: buf.length,
        url: op.url,
        // Thumbnails ≤ 1 MB inline so <img src="data:…"> works without a cross-origin fetch.
        ...(buf.length <= 1024 * 1024 ? { dataBase64: buf.toString("base64") } : {}),
      };
    }),
  ),

  // ---- queue -----------------------------------------------------------------------------------------------------------
  "sessions.queue.list": rh((ctx) => Effect.map(requireSession(ctx), (s) => ({ queue: ctx.rt.runner.listQueue(s.id) }))),
  "sessions.queue.delete": rh((ctx) =>
    Effect.gen(function* () {
      const s = yield* requireSession(ctx);
      return { ok: ctx.rt.runner.removeQueued(s.id, String(ctx.body.itemId ?? "")) };
    }),
  ),
  "sessions.queue.send.create": rh((ctx) =>
    Effect.gen(function* () {
      const s = yield* requireSession(ctx);
      yield* tp(() => ctx.rt.runner.sendNow(ctx.workspaceId, s.id));
      return { ok: true };
    }),
  ),

  "sessions.abort": rh((ctx) =>
    Effect.gen(function* () {
      const s = yield* requireSession(ctx);
      return { ok: ctx.rt.runner.abort(ctx.workspaceId, s.id) };
    }),
  ),

  "sessions.new.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      if (!ctx.rt.runner.isIdle(session.id)) return yield* Effect.fail(conflict("session running"));
      const thread = yield* ctx.repo.currentThread(session.id);
      if (thread) yield* ctx.repo.closeThread(thread.id);
      const fresh = yield* ctx.repo.openThread(session.id);
      yield* ctx.repo.setSessionPlan(session.id, null);
      yield* ctx.repo.addMessage({
        threadId: fresh.id,
        sessionId: session.id,
        role: "system",
        content: "New thread started — earlier messages are kept below for reference but are no longer part of the context.",
        meta: { trigger: "new_thread" },
      });
      ctx.rt.hub.broadcast(ctx.workspaceId, session.id, { type: "new_thread" });
      return { ok: true };
    }),
  ),

  "sessions.compact.create": rh((ctx) =>
    Effect.gen(function* () {
      const session = yield* requireSession(ctx);
      if (!ctx.rt.runner.isIdle(session.id)) return yield* Effect.fail(conflict("session running"));
      // The compaction flag lives on the runner, not in the requesting client: every viewer (and a client that
      // switches session and comes back) sees it, and messages typed meanwhile are queued instead of starting a run.
      ctx.rt.runner.setCompacting(ctx.workspaceId, session.id, true);
      const summary = yield* Effect.gen(function* () {
        const msgs = yield* ctx.repo.listSessionMessages(session.id);
        const input = buildCompactionInput([...msgs]);
        const out = yield* tp(() => runCompaction(ctx.rt.depsFor(ctx.workspaceId, session.space_id), session, session.model, input));
        const markerThread = yield* ctx.repo.currentThread(session.id);
        if (markerThread)
          yield* ctx.repo.addMessage({ threadId: markerThread.id, sessionId: session.id, role: "compaction", content: out, meta: { trigger: "manual" } });
        return out;
      }).pipe(Effect.ensuring(Effect.sync(() => ctx.rt.runner.setCompacting(ctx.workspaceId, session.id, false))));
      ctx.rt.hub.broadcast(ctx.workspaceId, session.id, { type: "compaction_done", summary });
      return { ok: true, summary };
    }),
  ),

  // ---- catalogues ------------------------------------------------------------------------------------------------------
  "quotas.list": rh((ctx) =>
    Effect.gen(function* () {
      const data = yield* tp(() => ctx.c.tworoute.quotas()).pipe(Effect.mapError((e) => fail("upstream_failed", e.message, true)));
      const model = typeof ctx.body.model === "string" ? ctx.body.model : "";
      // ?model=<session model> → only that provider's connection.
      if (model) {
        const connId = connectionForModel(model, data.connections);
        if (!connId) return { connections: [], quotas: [] };
        return { connections: data.connections.filter((c) => c.id === connId), quotas: data.quotas.filter((q) => q.connectionId === connId) };
      }
      return data;
    }),
  ),
  "tools.list": rh(() => Effect.succeed(toolCatalogue())),
  "models.list": rh((ctx) => tp(() => ctx.c.tworoute.listModels())),
};
