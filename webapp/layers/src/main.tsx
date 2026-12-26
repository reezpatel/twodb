import { startWebsite } from "@twodb/app-kit/web";
import { hasUnsaved, Layers } from "@twodb/layers-ui";
import { layersHost } from "./host.ts";
import "./styles.css";

startWebsite({ id: "layers", name: "Layers", host: layersHost, unsaved: hasUnsaved, screen: Layers });
