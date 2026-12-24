import { startWebsite } from "@twodb/app-kit/web";
import { hasUnsaved, Tacktick } from "@twodb/tacktick-ui";
import { tacktickHost } from "./host.ts";
import "./styles.css";

startWebsite({ id: "tacktick", name: "Tacktick", host: tacktickHost, unsaved: hasUnsaved, screen: Tacktick });
