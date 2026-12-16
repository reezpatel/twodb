import type { RunDeps } from "./agent-loop.js";
import type { SessionRow } from "../domain/rows.js";
import type { ChatMessage } from "../clients/tworoute.js";
import { estimateTokens, fitTranscript, outputBudget, summaryOutputBudget } from "./output-budget.js";

/**
 * Compaction: summarize the conversation into the thread's summary row,
 * closing the thread. The next thread opens with the summary as its opening
 * context. Repeated compactions rewrite the summary (summary + kept tail).
 */

const KEEP_RECENT_MESSAGES = 6;

export interface CompactionResult {
  summary: string;
}

export async function runCompaction(deps: RunDeps, session: SessionRow, model: string, messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
  // Serialize the conversation for the summarizer.
  const lines: string[] = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      lines.push(`[tool result] ${m.content?.slice(0, 1500) ?? ""}`);
    } else if (m.tool_calls?.length) {
      lines.push(`[assistant used tools: ${m.tool_calls.map((t) => t.function.name).join(", ")}] ${m.content ?? ""}`);
    } else {
      lines.push(`[${m.role}] ${m.content ?? ""}`);
    }
  }
  const systemPrompt =
    "Summarize this coding-agent conversation so work can continue in a fresh context. " +
    "Keep: the overall goal, decisions made, files touched (paths), commands/technologies, " +
    "current state, open problems, and immediate next steps. Be terse and factual. " +
    "Plain text only, no markdown headers above h2.";

  // The transcript is capped by the summariser model's own context window, not a fixed character count: a large
  // model summarises the whole conversation, a small one summarises as much as it can hold. Trimming drops the
  // OLDEST text so the recent work — what a continuing agent needs — always survives.
  const info = await deps.tworoute.getModel(model).catch(() => undefined);
  const contextWindow = info?.contextWindow ?? null;
  // Reserve a sane slice of the window for the summary itself, so the transcript gets the rest.
  const reservedOutput = summaryOutputBudget({ outputCap: info?.maxOutputTokens ?? null, contextWindow });
  const systemTokens = estimateTokens(systemPrompt.length);
  const fitted = fitTranscript({ transcript: lines.join("\n"), contextWindow, systemTokens, outputTokens: reservedOutput });
  if (fitted.tightWindow)
    console.warn(
      `[decode] compaction for ${session.id}: the model's context window (${contextWindow}) is smaller than the summariser prompt itself — sending the conversation untrimmed.`,
    );
  const maxTokens = outputBudget({ outputCap: info?.maxOutputTokens ?? null, contextWindow, promptTokens: systemTokens + fitted.tokens });

  const prompt: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: fitted.text },
  ];

  let summary = "";
  for await (const chunk of deps.tworoute.streamChat({ model, messages: prompt, signal, maxTokens })) {
    if (chunk.delta?.content) summary += chunk.delta.content;
  }

  // Close the current thread with the summary; open the next with it.
  const thread = await deps.repo.currentThread(session.id);
  if (thread) {
    // The new thread's summary covers only the segment just closed. Earlier segments stay in
    // their own threads' summaries, which buildContext replays in order — merging them here too
    // made every summary appear twice and grow with each compaction.
    await deps.repo.closeThread(thread.id);
    await deps.repo.openThread(session.id, summary);
  }
  return summary;
}
