import { startWebsite, startWorker } from "@twodb/app-kit/web";
import { hasUnsaved, Kinetic } from "@twodb/kinetic-ui";
import { kineticHost } from "./host.ts";
import "./styles.css";

startWorker("kinetic");
startWebsite({ id: "kinetic", name: "Kinetic", host: kineticHost, unsaved: hasUnsaved, screen: Kinetic });
