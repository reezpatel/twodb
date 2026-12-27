import { startWebsite, startWorker } from "@twodb/app-kit/web";
import { hasUnsaved, Membrain } from "@twodb/membrain-ui";
import { membrainHost } from "./host.ts";
import "./styles.css";

startWorker("membrain");
startWebsite({ id: "membrain", name: "Membrain", host: membrainHost, unsaved: hasUnsaved, screen: Membrain });
