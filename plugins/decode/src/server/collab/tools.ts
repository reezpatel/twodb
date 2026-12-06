import { ulid } from "ulid";
import type { ToolSpec } from "../runtime/agent-loop.js";
import type { ToodleClient } from "../clients/toodle.js";
import type { PromiseCollabRepo } from "./service.js";
import type { RunPayload } from "./types.js";

/** Mutable state of one collaborator run, shared between the tools and the runner. */
export interface RunState {
  payload: RunPayload;
  sessionId: string;
  replied: boolean;
  replyMessageId: string | null;
  isCompleted: boolean;
  workNote: string | null;
  answeredTriggers: string[];
  edits: number;
}

/** A message that still waits for the user (buttons…): the task cannot be complete. */
export function hasInteractive(components: unknown[] | undefined): boolean {
  return Boolean(
    components?.some((c) => c && typeof c === "object" && /^(actions|input|form|select|button)/.test(String((c as { type?: unknown }).type ?? ""))),
  );
}

const schemaCache = new Map<string, { at: number; body: { version: string; guide: string; schema: unknown } }>();

async function fetchFormat(toodle: ToodleClient, workspaceId: string) {
  const hit = schemaCache.get(workspaceId);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.body;
  const body = await toodle.format();
  schemaCache.set(workspaceId, { at: Date.now(), body });
  return body;
}

function variantsOf(schema: unknown): Array<{ properties?: { type?: { const?: string; enum?: string[] } } }> {
  const s = schema as { oneOf?: unknown[]; anyOf?: unknown[]; items?: { oneOf?: unknown[]; anyOf?: unknown[] } };
  return (s.oneOf ?? s.anyOf ?? s.items?.oneOf ?? s.items?.anyOf ?? []) as never;
}
const pickComponent = (schema: unknown, name: string) =>
  variantsOf(schema).find((v) => v.properties?.type?.const === name || v.properties?.type?.enum?.includes(name)) ?? null;
const componentNames = (schema: unknown) =>
  variantsOf(schema)
    .map((v) => v.properties?.type?.const ?? "")
    .filter(Boolean);

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface CollabToolDeps {
  repo: PromiseCollabRepo;
  toodle: ToodleClient;
}

export function collabTools(state: RunState, deps: CollabToolDeps, isStale: () => Promise<boolean>): ToolSpec[] {
  const p = state.payload;
  const componentsParam = {
    type: "array",
    description: "Optional rich components (buttons, images, fields…) shown after the markdown. Call describe_message_format for what is available.",
    items: { type: "object" },
  };
  const compose = (markdown: string, components: unknown[] | undefined) => ({
    text: markdown,
    blocks: [...(markdown ? [{ type: "markdown", text: markdown }] : []), ...(components ?? [])],
  });

  return [
    {
      name: "send_reply",
      description:
        "Send your reply to the chat and end this run. You MUST finish every run with this tool — nothing you write otherwise reaches the user. " +
        "Set is_completed=true only when the request is fully done and you are not waiting for anything; set it false when you asked the user something " +
        "(post buttons as components — you cannot wait for an answer, their answer starts your next run), or finished one step of a larger job.",
      parameters: {
        type: "object",
        properties: {
          markdown: { type: "string", description: "The message text (markdown). Be concise." },
          components: componentsParam,
          is_completed: { type: "boolean", description: "true = the task is finished; false = it stays open for the user's next message." },
          work_note: { type: "string", description: "Private note to your future self: what you did, files touched, what is left. Not shown to the user." },
        },
        required: ["markdown", "is_completed"],
      },
      async execute(args) {
        if (state.replied) return "error: you already replied in this run. Use edit_reply to change that message; the run ends now.";
        if (await isStale()) return "error: this conversation was rolled back; your reply would not be delivered. Stop now.";
        const markdown = String(args.markdown ?? "").trim();
        const components = Array.isArray(args.components) ? (args.components as unknown[]) : undefined;
        if (!markdown && !components?.length) return "error: the reply is empty — write a message.";
        const isCompleted = args.is_completed === true;
        if (isCompleted && hasInteractive(components)) {
          return "error: you set is_completed=true but the message contains buttons the user still has to answer. Choose: is_completed=false (you are waiting for them), or remove the interactive components.";
        }
        const messageId = ulid();
        try {
          // Idempotent by id: a transient failure can be retried by the model without double-posting.
          await deps.toodle.post({ botId: p.botId, channelId: p.channelId, id: messageId, ...compose(markdown, components) });
        } catch (err) {
          return `error: Toodle rejected the message: ${errorText(err)}. Fix it (describe_message_format shows the shape) and call send_reply again.`;
        }
        const workNote = typeof args.work_note === "string" && args.work_note.trim() ? args.work_note.trim().slice(0, 4000) : markdown.slice(0, 800);
        state.replied = true;
        state.replyMessageId = messageId;
        state.isCompleted = isCompleted;
        state.workNote = workNote;
        await deps.repo.patchRun(p.runId, { replied: 1, reply_message_id: messageId });
        return `Reply delivered (ref ${messageId}). The run is finished${isCompleted ? " and the task is complete" : "; the task stays open"}.`;
      },
    },
    {
      name: "edit_reply",
      description:
        "Edit a message you sent earlier in this conversation (by the ref send_reply returned): update a progress note, or remove buttons that were already answered. " +
        "Only your own replies from this task can be edited.",
      parameters: {
        type: "object",
        properties: { ref: { type: "string", description: "The ref of the message to edit." }, markdown: { type: "string" }, components: componentsParam },
        required: ["ref", "markdown"],
      },
      async execute(args) {
        const ref = String(args.ref ?? "");
        const own = await deps.repo.replyIdsForTask(p.taskId);
        if (!own.includes(ref)) return "error: unknown ref — you can only edit replies you sent in this task.";
        const components = Array.isArray(args.components) ? (args.components as unknown[]) : undefined;
        const markdown = String(args.markdown ?? "").trim();
        if (!markdown && !components?.length) return "error: the edited message would be empty.";
        try {
          await deps.toodle.edit({ botId: p.botId, id: ref, ...compose(markdown, components) });
        } catch (err) {
          return `error: Toodle rejected the message: ${errorText(err)}.`;
        }
        state.edits += 1;
        return "Message edited.";
      },
    },
    {
      name: "describe_message_format",
      description:
        "How to compose chat messages: the guide and exact schema of the rich components available (buttons, images, fields…). " +
        "Without `component` you get the guide and the list of component names; with one you get that component's exact schema.",
      parameters: { type: "object", properties: { component: { type: "string", description: 'e.g. "actions" or "image"' } } },
      async execute(args) {
        let fmt;
        try {
          fmt = await fetchFormat(deps.toodle, p.workspaceId);
        } catch (err) {
          return `could not load the message format (${errorText(err)}); send plain markdown.`;
        }
        const component = typeof args.component === "string" ? args.component.trim() : "";
        if (component) {
          const one = pickComponent(fmt.schema, component);
          if (!one) return `unknown component "${component}". Available: ${componentNames(fmt.schema).join(", ") || "(see the full schema)"}`;
          return JSON.stringify(one);
        }
        return `${fmt.guide}\n\nComponents: ${componentNames(fmt.schema).join(", ") || "(see schema)"}\nCall describe_message_format with a component name for its exact schema.`;
      },
    },
  ];
}
