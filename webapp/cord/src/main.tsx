import { startWebsite } from "@twodb/app-kit/web";
import { Cord, hasUnsaved } from "@twodb/cord-ui";
import { cordHost } from "./host.ts";
import { startWorker } from "./worker.ts";
import "./styles.css";

startWorker();
startWebsite({ id: "cord", name: "Cord", host: cordHost, unsaved: hasUnsaved, screen: Cord, spaces: false });
