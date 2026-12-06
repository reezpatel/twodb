import { Rpc, RpcGroup } from "@effect/rpc";
import { Schema } from "effect";
import { BootstrapAuth } from "./rpc.js";
import { HostError, PluginInvocation } from "./domain.js";

/** Stable host-mediated entry point available to every plugin. Domain methods are schema-validated in the plugin. */
export class PluginInvokeRequest extends Schema.Class<PluginInvokeRequest>("PluginInvokeRequest")({
  invocation: PluginInvocation,
  method: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(160)),
  payload: Schema.Unknown,
}) {}

export const PluginRpcs = RpcGroup.make(
  Rpc.make("plugin.invoke", {
    payload: PluginInvokeRequest,
    success: Schema.Struct({ value: Schema.Unknown }),
    error: HostError,
  }),
).middleware(BootstrapAuth);
