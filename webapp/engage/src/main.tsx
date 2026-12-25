import { startWebsite } from "@twodb/app-kit/web";
import { Engage, hasUnsaved } from "@twodb/engage-ui";
import { Connected } from "./Connected.tsx";
import { engageHost } from "./host.ts";
import "./styles.css";
import { startWorker } from "./worker.ts";

startWorker();
startWebsite({ id: "engage", name: "Engage", host: engageHost, unsaved: hasUnsaved, pages: { "/connected": Connected }, screen: ({ allSpaces: _, ...rest }) => <Engage {...rest} /> });
