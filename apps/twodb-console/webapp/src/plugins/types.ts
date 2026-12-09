export type PluginRpcMethod = {
  method: string;
  description: string;
  example?: unknown;
};

export type PluginSummary = {
  id: string;
  name: string;
  version: string;
  status: string;
  assetVersion: string;
  trust?: string;
  description?: string;
  ui?: { route: string; entry: string; styles?: string; icon?: string } | null;
};

export type PluginDetails = PluginSummary & {
  description: string;
  trust: string;
  rpc: PluginRpcMethod[];
};

export type RpcInvocationContext = {
  workspaceId: string;
  userId: string;
  spaceIds: string[];
  allSpaces: boolean;
};

export type RpcInvoker = (pluginId: string, method: string, payload: unknown, context: RpcInvocationContext) => Promise<unknown>;
