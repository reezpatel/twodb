
/** Thought signatures live upstream-side only; OpenAI history has no slot for them, so remember them per tool-call id. */
export const signatures = new Map<string, string>();
export function rememberSignature(callId: string, signature: string): void {
  signatures.set(callId, signature);
  if (signatures.size > 2000) signatures.delete(signatures.keys().next().value as string);
}

/**
 * Translates Cloud Code Assist SSE (`data: {"response":{"candidates":[…],"usageMetadata":{…}}}`) into OpenAI
 * chat.completion.chunk SSE:
 *  - part.text            → delta.content        (part.thought=true → delta.reasoning_content)
 *  - part.functionCall    → delta.tool_calls[i]  (Gemini sends complete args, so one chunk per call)
 *  - part.thoughtSignature on a call is remembered by call id so the next turn can echo it back
 *  - finishReason         → finish_reason (STOP→stop, tool calls present→tool_calls, MAX_TOKENS→length)
 *  - usageMetadata        → final usage chunk (thought tokens count as completion tokens)
 */
export function createGeminiTranslator(model: string) {
  let started = false;
  let nextTool = 0;
  let finish: string | null = null;
  let usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number; prompt_tokens_details?: { cached_tokens: number } } | null = null;
  let done = false;

  const chunk = (delta: Record<string, unknown>, finishReason: string | null = null, extra: Record<string, unknown> = {}) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-tworoute",
      object: "chat.completion.chunk",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
      ...extra,
    })}\n\n`;

  function translate(data: string): string {
    if (!data || data === "[DONE]") return "";
    let evt: any;
    try {
      evt = JSON.parse(data);
    } catch {
      return "";
    }
    const body = evt.response ?? evt;
    let out = "";
    if (!started) {
      started = true;
      out += chunk({ role: "assistant" });
    }
    const candidate = body.candidates?.[0];
    for (const part of candidate?.content?.parts ?? []) {
      if (part.functionCall) {
        const id = String(part.functionCall.id ?? `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`);
        if (typeof part.thoughtSignature === "string") rememberSignature(id, part.thoughtSignature);
        out += chunk({
          tool_calls: [{ index: nextTool++, id, type: "function", function: { name: String(part.functionCall.name ?? ""), arguments: JSON.stringify(part.functionCall.args ?? {}) } }],
        });
      } else if (typeof part.text === "string" && part.text) {
        out += chunk(part.thought ? { reasoning_content: part.text } : { content: part.text });
      }
    }
    if (candidate?.finishReason) finish = candidate.finishReason;
    const u = body.usageMetadata;
    if (u) {
      const prompt = Number(u.promptTokenCount ?? 0);
      const completion = Number(u.candidatesTokenCount ?? 0) + Number(u.thoughtsTokenCount ?? 0);
      usage = {
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: prompt + completion,
        ...(u.cachedContentTokenCount ? { prompt_tokens_details: { cached_tokens: Number(u.cachedContentTokenCount) } } : {}),
      };
    }
    return out;
  }

  function finalize(): string {
    if (done) return "";
    done = true;
    const reason = nextTool > 0 ? "tool_calls" : finish === "MAX_TOKENS" ? "length" : "stop";
    return (started ? "" : chunk({ role: "assistant" })) + chunk({}, reason, usage ? { usage } : {});
  }

  return { translate, finalize };
}
