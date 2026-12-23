import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ChatRepo } from "../db/repository.js";
import { userActor } from "../db/repository.js";
import type { ForwardedContext } from "../gateway-context.js";
import type { Notifier } from "@twodb/core-notify";
import type { ChatHub } from "../ws/hub.js";
import { CallCoordinator } from "./service.js";

const callParams = z.object({ id: z.string().min(1).max(200) });
const inviteBody = z.object({ video: z.boolean().default(true) });
const joinBody = z.object({ video: z.boolean().default(true), callId: z.string().min(1).max(100).optional() });

export function registerCallRoutes(app: FastifyInstance, repo: ChatRepo, calls: CallCoordinator, hub: ChatHub, notifier?: Notifier, livekitUrl = "") {
  async function access(req: FastifyRequest, reply: FastifyReply) {
    if (req.headers["x-gateway-verified"] !== "true") {
      await reply.code(401).send({ error: "gateway_authentication_required" });
      return null;
    }
    const userId = req.headers["x-twodb-user-id"];
    const workspaceId = req.headers["x-twodb-workspace-id"];
    if (req.headers["x-twodb-auth-kind"] !== "session" || typeof userId !== "string" || typeof workspaceId !== "string") {
      await reply.code(403).send({ error: "user_session_required" });
      return null;
    }
    const { id } = callParams.parse(req.params);
    const channel = await repo.getChannel(workspaceId, id);
    if (!channel || channel.is_read_only || channel.archived_at || channel.kind !== "dm") {
      await reply.code(400).send({ error: "calls_require_writable_dm" });
      return null;
    }
    if (!(await repo.isMember(workspaceId, id, userActor(userId)))) {
      await reply.code(404).send({ error: "conversation_not_found" });
      return null;
    }
    const members = await repo.memberPayloads(workspaceId, id);
    return {
      ctx: { userId, workspaceId } as ForwardedContext,
      channel,
      members,
      callerName: members.find((m) => m.type === "user" && m.userId === userId)?.name || "Someone",
    };
  }
  app.put("/channels/:id/call", async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    const { video } = inviteBody.parse(req.body ?? {});
    const userId = a.ctx.userId!;
    const recipients = a.members.flatMap((m) => (m.type === "user" && m.userId && m.userId !== userId ? [m.userId] : []));
    if (!recipients.length) return reply.code(400).send({ error: "no_human_recipient" });
    const invite = await calls.invite(a.ctx.workspaceId, a.channel.id, { userId, name: a.callerName, video }, recipients);
    const payload = { callId: invite.callId, channelId: a.channel.id, callerId: userId, callerName: a.callerName, video, expiresAt: invite.expiresAt };
    hub.publishToUsers(a.ctx.workspaceId, recipients, { type: "call_invite", ...payload });
    if (notifier)
      await Promise.allSettled(
        recipients.map((recipient) =>
          notifier.send({
            userId: recipient,
            kind: "incoming-call",
            title: `${video ? "Video" : "Audio"} call from ${a.callerName}`,
            body: "Tap to answer",
            deepLink: `/chat?channel=${encodeURIComponent(a.channel.id)}&call=${encodeURIComponent(invite.callId)}`,
            data: { type: "incoming_call", ...payload },
          }),
        ),
      );
    return reply.code(201).send({ ...invite, livekitUrl });
  });
  app.get("/channels/:id/call", async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    return { call: calls.status(a.ctx.workspaceId, a.channel.id, a.ctx.userId!) };
  });
  app.post("/channels/:id/call/join", async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    const { video, callId } = joinBody.parse(req.body ?? {});
    const status = calls.status(a.ctx.workspaceId, a.channel.id, a.ctx.userId!);
    if (!status || (callId && callId !== status.callId)) return reply.code(410).send({ error: "call_expired" });
    const session = await calls.join(a.ctx.workspaceId, a.channel.id, { userId: a.ctx.userId!, name: a.callerName, video });
    if (!session) return reply.code(410).send({ error: "call_expired" });
    const recipients = a.members.flatMap((m) => (m.type === "user" && m.userId && m.userId !== a.ctx.userId ? [m.userId] : []));
    hub.publishToUsers(a.ctx.workspaceId, recipients, { type: "call_accepted", callId: session.callId, channelId: a.channel.id, userId: a.ctx.userId! });
    return { ...session, livekitUrl };
  });
  app.delete("/channels/:id/call", async (req, reply) => {
    const a = await access(req, reply);
    if (!a) return;
    const status = calls.status(a.ctx.workspaceId, a.channel.id, a.ctx.userId!);
    if (!status) return { ok: true };
    try {
      const result = await calls.leave(a.ctx.workspaceId, a.channel.id, a.ctx.userId!);
      if (!result) return { ok: true };
      const recipients = a.members.flatMap((m) => (m.type === "user" && m.userId ? [m.userId] : []));
      hub.publishToUsers(a.ctx.workspaceId, recipients, { type: "call_ended", callId: result.callId, channelId: a.channel.id, userId: a.ctx.userId! });
      if (notifier)
        await Promise.allSettled(
          result.recipients.map((recipient) =>
            notifier.send({
              userId: recipient,
              kind: "call-ended",
              title: "Call ended",
              body: "",
              data: { type: "call_cancelled", callId: result.callId, channelId: a.channel.id },
            }),
          ),
        );
      return { ok: true };
    } catch {
      return reply.code(403).send({ error: "not_call_participant" });
    }
  });
}
