import { startWebsite } from "@twodb/app-kit/web";
import { Folio, hasUnsaved, save, type Host } from "@twodb/folio-ui";
import { folioHost } from "./host.ts";
import "./styles.css";

startWebsite<Host>({ id: "folio", name: "Folio", spaces: "one", host: folioHost, unsaved: hasUnsaved, save, screen: ({ spaces, ...rest }) => <Folio space={spaces[0]!} {...rest} /> });
