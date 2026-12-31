import { createContext, useCallback, useContext, useState } from "react";
import type { ShowToast } from "../parts/toasts";
import {
  initialMachines,
  initialMessages,
  initialNiris,
  initialPreference,
  initialPrompts,
  initialServers,
  initialSkills,
  initialSurfaces,
  initialTemplates,
  root,
} from "./mock";
import type {
  AnswerEntry,
  Beside,
  DraftState,
  Machine,
  McpServer,
  MembrainPreference,
  Niri,
  NiriTemplate,
  NoraMessage,
  SavedPrompt,
  Skill,
  Surface,
  SurfaceId,
} from "./types";

export interface MembrainStore {
  page: string;
  query: URLSearchParams;
  state: string | null;
  dialog: string | null;
  offline: boolean;
  beside?: Beside;
  go: (path: string) => void;
  setQuery: (values: Record<string, string | null>) => void;
  openBeside: (b?: Beside) => void;
  toast: ShowToast;

  messages: NoraMessage[];
  noraStatus: "idle" | "working" | "waiting" | "stopped";
  noraAbout: string;
  draft: DraftState;
  setDraft: (change: Partial<DraftState>) => void;
  sendToNora: (text?: string) => void;
  stopNora: () => void;
  pressMessageButton: (messageId: string, index: number) => void;
  answerNora: (messageId: string, answers: AnswerEntry[]) => void;
  sendWaitingNow: (messageId: string) => void;
  removeMessage: (messageId: string) => void;
  retryMessage: (messageId: string) => void;

  niris: Niri[];
  clarifyNiri: (id: string, text: string) => void;
  answerNiri: (id: string, answers: AnswerEntry[]) => void;
  stopNiri: (id: string) => void;
  sendNiriQueueNow: (id: string) => void;
  removeNiriQueue: (id: string, queueId: string) => void;

  surfaces: Surface[];
  updateSurface: (id: SurfaceId, change: Partial<Pick<Surface, "pinned" | "archived">>) => void;

  preference: MembrainPreference;
  savePreference: (change: Partial<MembrainPreference>) => void;
  machines: Machine[];
  prompts: SavedPrompt[];
  savePrompt: (prompt: SavedPrompt) => void;
  deletePrompt: (id: string) => void;
  skills: Skill[];
  saveSkill: (skill: Skill) => void;
  deleteSkill: (id: string) => void;
  servers: McpServer[];
  saveServer: (server: McpServer) => void;
  deleteServer: (id: string) => void;
  templates: NiriTemplate[];
  saveTemplate: (template: NiriTemplate) => void;
  deleteTemplate: (id: string) => void;
}

export const MembrainContext = createContext<MembrainStore>(null as never);
export const useMembrain = () => useContext(MembrainContext);

let seq = 100;
const nextId = (prefix: string) => `${prefix}-${++seq}`;

export function useMembrainData(toast: ShowToast) {
  const [messages, setMessages] = useState<NoraMessage[]>(initialMessages);
  const [noraStatus, setNoraStatus] = useState<"idle" | "working" | "waiting" | "stopped">("idle");
  const [noraAbout, setNoraAbout] = useState("Checking open tickets and recent releases");
  const [draft, setDraftState] = useState<DraftState>({ text: "", images: [] });

  const [niris, setNiris] = useState<Niri[]>(initialNiris);
  const [surfaces, setSurfaces] = useState<Surface[]>(initialSurfaces);
  const [preference, setPreference] = useState<MembrainPreference>(initialPreference);
  const [machines] = useState<Machine[]>(initialMachines);
  const [prompts, setPrompts] = useState<SavedPrompt[]>(initialPrompts);
  const [skills, setSkills] = useState<Skill[]>(initialSkills);
  const [servers, setServers] = useState<McpServer[]>(initialServers);
  const [templates, setTemplates] = useState<NiriTemplate[]>(initialTemplates);

  const setDraft = useCallback((change: Partial<DraftState>) => {
    setDraftState((now) => ({ ...now, ...change }));
  }, []);

  const sendToNora = useCallback(
    (override?: string) => {
      const content = (override ?? draft.text).trim();
      const images = override ? [] : draft.images.filter((i) => !i.error);
      if (!content && !images.length) return;
      if (draft.editingId && !override) {
        setMessages((all) => all.map((m) => (m.id === draft.editingId ? { ...m, text: content } : m)));
        setDraftState({ text: "", images: [] });
        toast("Waiting message updated");
        return;
      }
      const userId = nextId("m");
      const userMsg: NoraMessage = {
        id: userId,
        number: ++seq,
        nora: false,
        day: "Today",
        time: "09:26",
        fullTime: "Today, 09:26",
        text: content,
        quote: override ? undefined : draft.quote,
        images: images.length ? images : undefined,
        state: noraStatus === "working" ? "waiting" : "taken",
      };
      setMessages((all) => [...all, userMsg]);
      if (!override) setDraftState({ text: "", images: [] });
      if (noraStatus === "working") {
        toast("Queued until Nora finishes her current turn", "info");
        return;
      }
      setNoraStatus("working");
      setNoraAbout("Reading your workspace context");
      window.setTimeout(() => {
        setMessages((all) => [
          ...all,
          {
            id: nextId("m"),
            number: ++seq,
            nora: true,
            day: "Today",
            time: "09:26",
            fullTime: "Today, 09:26",
            text: `Got it — I noted “${content.slice(0, 90)}${content.length > 90 ? "…" : ""}”. This is a mock preview, so no workspace data was changed.`,
            state: "taken",
            steps: "t-m7",
          },
        ]);
        setNoraStatus("idle");
      }, 650);
    },
    [draft, noraStatus, toast],
  );

  const stopNora = useCallback(() => {
    setNoraStatus("stopped");
    toast("Nora stopped", "info");
  }, [toast]);

  const pressMessageButton = useCallback(
    (messageId: string, index: number) => {
      setMessages((all) =>
        all.map((m) => {
          if (m.id !== messageId || !m.buttons) return m;
          return {
            ...m,
            buttons: m.buttons.map((b, i) => (i === index ? { ...b, state: "working" as const } : b)),
          };
        }),
      );
      window.setTimeout(() => {
        setMessages((all) =>
          all.map((m) => {
            if (m.id !== messageId || !m.buttons) return m;
            return {
              ...m,
              buttons: m.buttons.map((b, i) => (i === index ? { ...b, state: "done" as const } : b)),
            };
          }),
        );
        toast("Action completed in mock preview");
      }, 500);
    },
    [toast],
  );

  const answerNora = useCallback(
    (messageId: string, answers: AnswerEntry[]) => {
      setMessages((all) => all.map((m) => (m.id === messageId ? { ...m, answers } : m)));
      setNoraStatus("idle");
      toast(answers.length ? "Answer sent to Nora" : "Let Nora decide");
    },
    [toast],
  );

  const sendWaitingNow = useCallback(
    (messageId: string) => {
      setMessages((all) => all.map((m) => (m.id === messageId ? { ...m, state: "taken" } : m)));
      toast("Sent to Nora now");
    },
    [toast],
  );

  const removeMessage = useCallback(
    (messageId: string) => {
      setMessages((all) => all.filter((m) => m.id !== messageId));
      toast("Message removed", "info");
    },
    [toast],
  );

  const retryMessage = useCallback(
    (messageId: string) => {
      setMessages((all) => all.map((m) => (m.id === messageId ? { ...m, state: "taken", why: undefined } : m)));
      toast("Retried message");
    },
    [toast],
  );

  const clarifyNiri = useCallback(
    (id: string, text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setNiris((all) =>
        all.map((n) => {
          if (n.id !== id) return n;
          if (n.status === "working") {
            return { ...n, queue: [...(n.queue ?? []), { id: nextId("q"), text: clean }] };
          }
          return {
            ...n,
            archived: false,
            status: "working",
            about: "Working on your follow-up",
            used: "Just now",
            log: [...n.log, { type: "user", from: "You", text: clean }],
          };
        }),
      );
      toast("Sent to Niri");
    },
    [toast],
  );

  const answerNiri = useCallback(
    (id: string, answers: AnswerEntry[]) => {
      const summary = answers
        .map((a) => [...a.chosen, a.own].filter(Boolean).join(", "))
        .filter(Boolean)
        .join(" · ");
      setNiris((all) =>
        all.map((n) =>
          n.id === id
            ? {
                ...n,
                status: "working",
                unread: false,
                about: "Continuing with your decision",
                question: undefined,
                log: [...n.log, { type: "note", text: summary ? `Answered: ${summary}` : "Skipped — Niri will decide" }],
              }
            : n,
        ),
      );
      toast("Answer sent to Niri");
    },
    [toast],
  );

  const stopNiri = useCallback(
    (id: string) => {
      setNiris((all) =>
        all.map((n) =>
          n.id === id
            ? {
                ...n,
                status: "stopped",
                about: undefined,
                question: undefined,
                log: [...n.log, { type: "note", tone: "warning", text: "Stopped by you. Send a message below to resume." }],
              }
            : n,
        ),
      );
      toast("Niri stopped", "info");
    },
    [toast],
  );

  const sendNiriQueueNow = useCallback(
    (id: string) => {
      setNiris((all) =>
        all.map((n) =>
          n.id === id && n.queue?.length
            ? {
                ...n,
                log: [...n.log, ...n.queue.map((q) => ({ type: "user" as const, from: "You", text: q.text }))],
                queue: [],
              }
            : n,
        ),
      );
      toast("Queued message sent now");
    },
    [toast],
  );

  const removeNiriQueue = useCallback(
    (id: string, queueId: string) => {
      setNiris((all) => all.map((n) => (n.id === id ? { ...n, queue: (n.queue ?? []).filter((q) => q.id !== queueId) } : n)));
    },
    [],
  );

  const updateSurface = useCallback(
    (id: SurfaceId, change: Partial<Pick<Surface, "pinned" | "archived">>) => {
      setSurfaces((all) => all.map((s) => (s.id === id ? { ...s, ...change } : s)));
      if (change.pinned !== undefined) toast(change.pinned ? "Pinned to sidebar" : "Unpinned");
      if (change.archived !== undefined) toast(change.archived ? "Archived surface" : "Restored surface");
    },
    [toast],
  );

  const savePreference = useCallback(
    (change: Partial<MembrainPreference>) => {
      setPreference((p) => ({ ...p, ...change }));
      toast("Saved");
    },
    [toast],
  );

  const savePrompt = useCallback(
    (prompt: SavedPrompt) => {
      setPrompts((all) => (all.some((x) => x.id === prompt.id) ? all.map((x) => (x.id === prompt.id ? prompt : x)) : [...all, { ...prompt, id: prompt.id || nextId("pr") }]));
      toast("Prompt saved");
    },
    [toast],
  );
  const deletePrompt = useCallback(
    (id: string) => {
      setPrompts((all) => all.filter((x) => x.id !== id));
      toast("Prompt deleted", "info");
    },
    [toast],
  );

  const saveSkill = useCallback(
    (skill: Skill) => {
      setSkills((all) => (all.some((x) => x.id === skill.id) ? all.map((x) => (x.id === skill.id ? skill : x)) : [...all, { ...skill, id: skill.id || nextId("sk") }]));
      toast("Skill saved");
    },
    [toast],
  );
  const deleteSkill = useCallback(
    (id: string) => {
      setSkills((all) => all.filter((x) => x.id !== id));
      toast("Skill deleted", "info");
    },
    [toast],
  );

  const saveServer = useCallback(
    (server: McpServer) => {
      setServers((all) => (all.some((x) => x.id === server.id) ? all.map((x) => (x.id === server.id ? server : x)) : [...all, { ...server, id: server.id || nextId("srv") }]));
      toast("MCP server saved");
    },
    [toast],
  );
  const deleteServer = useCallback(
    (id: string) => {
      setServers((all) => all.filter((x) => x.id !== id));
      toast("MCP server deleted", "info");
    },
    [toast],
  );

  const saveTemplate = useCallback(
    (template: NiriTemplate) => {
      setTemplates((all) => (all.some((x) => x.id === template.id) ? all.map((x) => (x.id === template.id ? template : x)) : [...all, { ...template, id: template.id || nextId("tpl") }]));
      toast("Template saved");
    },
    [toast],
  );
  const deleteTemplate = useCallback(
    (id: string) => {
      setTemplates((all) => all.filter((x) => x.id !== id));
      toast("Template deleted", "info");
    },
    [toast],
  );

  return {
    messages,
    noraStatus,
    noraAbout,
    draft,
    setDraft,
    sendToNora,
    stopNora,
    pressMessageButton,
    answerNora,
    sendWaitingNow,
    removeMessage,
    retryMessage,
    niris,
    clarifyNiri,
    answerNiri,
    stopNiri,
    sendNiriQueueNow,
    removeNiriQueue,
    surfaces,
    updateSurface,
    preference,
    savePreference,
    machines,
    prompts,
    savePrompt,
    deletePrompt,
    skills,
    saveSkill,
    deleteSkill,
    servers,
    saveServer,
    deleteServer,
    templates,
    saveTemplate,
    deleteTemplate,
  };
}

export function niriPath(id: string) {
  return `${root}/niris/${id}`;
}
export function surfacePath(id: string) {
  return `${root}/glance/${id}`;
}
