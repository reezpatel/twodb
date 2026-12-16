import { runPlugin } from "@twodb/plugin-sdk/server";
import { handlers } from "./handlers.js";

await runPlugin({
  definition: { id: "membrain", version: "1.0.0", handlers },
});
