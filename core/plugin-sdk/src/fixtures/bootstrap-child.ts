import { readPluginBootstrap } from "../server.js";

const value = await readPluginBootstrap();
console.log(JSON.stringify({ pluginId: value.pluginId, generation: value.generation }));
