import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { RunDetails, StepInfo, Which } from "../api/kinetic.ts";
import { useHost, useRead } from "./data.ts";
import { useNews } from "./live.ts";

/** A run, as it is right now. */
export function useRun(id: string | undefined) {
  const client = useQueryClient();
  const params = useMemo(() => ({ id: id as never }), [id]);
  const run = useRead("run", "kinetic.run.get", params, !!id);
  useNews(
    id ?? null,
    useCallback(
      (n) => {
        const key = ["run", "kinetic.run.get", params];
        if (n.kind === "missed") return void client.invalidateQueries({ queryKey: key });
        if (n.kind !== "run" && n.kind !== "step") return;
        if (!client.getQueryData(key)) return void client.invalidateQueries({ queryKey: key });
        client.setQueryData<RunDetails>(key, (old) => {
          if (!old) return old;
          if (n.kind === "run") return n.run.id === id ? { ...old, info: n.run } : old;
          if (n.run !== id) return old;
          const at = old.steps.findIndex((s) => s.id === n.step.id);
          return { ...old, steps: at < 0 ? [...old.steps, n.step] : old.steps.map((s, i) => (i === at ? n.step : s)) };
        });
      },
      [client, id, params],
    ),
    !!id,
  );
  return run;
}
/** What went into a step, or came out of it. It is read again when the step went on. */
export function useValue(step: StepInfo | undefined, which: Which, on = true) {
  const host = useHost();
  return useQuery({
    // `value` is never read again by itself.
    queryKey: ["value", step?.id, which, step?.state, step?.tries, step?.input_size, step?.output_size],
    queryFn: () => host.call("kinetic.run.value", { step: step!.id, which }) as Promise<unknown>,
    enabled: !!step && on,
    placeholderData: (old) => old,
  });
}
