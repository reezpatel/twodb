import { z } from "zod";
import { defineAppManifest, defineEndpoint } from "@twodb/core-platform/manifest";

const json = z.unknown();
const definition = z.object({ version: z.number().optional(), nodes: z.array(z.record(z.string(), json)), edges: z.array(z.record(z.string(), json)), viewport: z.record(z.string(), z.number()).optional() });
const workflowInput = z.object({ name: z.string().min(1), description: z.string().optional(), spaceId: z.string().min(1), enabled: z.boolean().optional(), definition, inputSchema: z.record(z.string(), json).optional(), outputSchema: z.record(z.string(), json).optional() });
const workflowOut = z.object({ id: z.string(), spaceId: z.string(), name: z.string(), description: z.string().nullable(), enabled: z.boolean(), draftVersion: z.number(), publishedVersion: z.number().nullable(), definition, inputSchema: json, outputSchema: json, createdAt: z.string(), updatedAt: z.string() });
const executionOut = z.object({ id: z.string(), workflowId: z.string(), workflowName: z.string().optional(), version: z.number(), status: z.string(), trigger: json, input: json, output: json, error: json, parentExecutionId: z.string().nullable(), parentNodeExecutionId: z.string().nullable(), createdAt: z.string(), startedAt: z.string().nullable(), finishedAt: z.string().nullable() });
const nodeOut = z.object({ id: z.string(), executionId: z.string(), nodeId: z.string(), nodeKey: z.string(), name: z.string(), type: z.string(), status: z.string(), input: json, output: json, error: json, logs: json, external: json, attempts: z.number(), createdAt: z.string(), startedAt: z.string().nullable(), finishedAt: z.string().nullable() });

export const manifest = defineAppManifest({
  name: "TwoLoop", slug: "twoloop", version: "0.1.0", shape: "backend+webapp",
  description: "Visual workflow automation with durable executions, scripts, agents, connectors, triggers and subworkflows.",
  capabilities: [], coreDeps: ["core-data", "core-platform", "core-async"], basePath: "/apps/twoloop/api",
  endpoints: [
    defineEndpoint({ name: "listWorkflows", method: "GET", path: "/workflows", auth: "session-or-apiKey", description: "List workflows in the current workspace.", request: z.object({}), response: z.array(workflowOut) }),
    defineEndpoint({ name: "createWorkflow", method: "POST", path: "/workflows", auth: "session-or-apiKey", description: "Create a workflow draft.", request: workflowInput, response: workflowOut }),
    defineEndpoint({ name: "getWorkflow", method: "GET", path: "/workflows/:id", auth: "session-or-apiKey", description: "Get a workflow and its current draft.", request: z.object({ id: z.string() }), response: workflowOut }),
    defineEndpoint({ name: "updateWorkflow", method: "PATCH", path: "/workflows/:id", auth: "session-or-apiKey", description: "Update a workflow draft.", request: workflowInput.partial(), response: workflowOut }),
    defineEndpoint({ name: "deleteWorkflow", method: "DELETE", path: "/workflows/:id", auth: "session-or-apiKey", description: "Delete a workflow and its execution history.", request: z.object({ id: z.string() }), response: z.object({ ok: z.boolean() }) }),
    defineEndpoint({ name: "validateWorkflow", method: "POST", path: "/workflows/:id/validate", auth: "session-or-apiKey", description: "Validate graph, mappings and subworkflow recursion.", request: z.object({ id: z.string() }), response: z.object({ valid: z.boolean(), errors: z.array(z.string()) }) }),
    defineEndpoint({ name: "publishWorkflow", method: "POST", path: "/workflows/:id/publish", auth: "session-or-apiKey", description: "Publish an immutable workflow version and activate triggers.", request: z.object({ id: z.string() }), response: workflowOut }),
    defineEndpoint({ name: "runWorkflow", method: "POST", path: "/workflows/:id/run", auth: "session-or-apiKey", description: "Run a draft or published workflow manually.", request: z.object({ id: z.string(), input: json.optional(), version: z.number().optional() }), response: executionOut }),
    defineEndpoint({ name: "listExecutions", method: "GET", path: "/executions", auth: "session-or-apiKey", description: "List executions, optionally filtered by workflow/status.", request: z.object({ workflowId: z.string().optional(), status: z.string().optional(), limit: z.string().optional() }), response: z.array(executionOut) }),
    defineEndpoint({ name: "getExecution", method: "GET", path: "/executions/:id", auth: "session-or-apiKey", description: "Get execution and all node inputs, outputs, errors and attempts.", request: z.object({ id: z.string() }), response: executionOut.extend({ nodes: z.array(nodeOut), definition }) }),
    defineEndpoint({ name: "cancelExecution", method: "POST", path: "/executions/:id/cancel", auth: "session-or-apiKey", description: "Cancel pending work and active external runs.", request: z.object({ id: z.string() }), response: z.object({ ok: z.boolean() }) }),
    defineEndpoint({ name: "retryExecution", method: "POST", path: "/executions/:id/retry", auth: "session-or-apiKey", description: "Create a new execution from the same immutable definition.", request: z.object({ id: z.string() }), response: executionOut }),
    defineEndpoint({ name: "executionEvents", method: "GET", path: "/executions/:id/events", auth: "session-or-apiKey", description: "SSE stream of execution changes.", request: z.object({ id: z.string() }), response: z.unknown() }),
    defineEndpoint({ name: "webhookTrigger", method: "POST", path: "/public/hooks/:publicId", auth: "public", description: "Trigger a published workflow from a webhook.", request: z.object({ publicId: z.string() }), response: z.object({ executionId: z.string() }) }),
    defineEndpoint({ name: "editorMetadata", method: "GET", path: "/editor-metadata", auth: "session-or-apiKey", description: "List available Toolkit instances/tools and Artisan agents.", request: z.object({}), response: z.object({ instances: json, agents: json }) }),
  ],
});
export default manifest;
