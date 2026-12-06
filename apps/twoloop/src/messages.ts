import { z } from "zod";
import { defineAppMessages, defineJob } from "@twodb/core-async/registry";
export const messages = defineAppMessages({
  name: "TwoLoop",
  slug: "twoloop",
  jobs: [
    defineJob({
      type: "twoloop.execution.start",
      direction: "produces+consumes",
      description: "Initialize a durable workflow execution and schedule its ready nodes.",
      payload: z.object({ executionId: z.string() }),
    }),
    defineJob({
      type: "twoloop.node.execute",
      direction: "produces+consumes",
      description: "Resolve a node's input, execute it, persist output and schedule successors.",
      payload: z.object({ nodeExecutionId: z.string() }),
    }),
  ],
  events: [],
});
export default messages;
