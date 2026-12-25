import { startWebsite, startWorker, type ScreenProps } from "@twodb/app-kit/web";
import { Decode, hasUnsaved, type DecodeHost } from "@twodb/decode-ui";
import { decodeHost } from "./host.ts";
import "./styles.css";

startWorker("decode");
const Screen = ({ host, me, spaces, above, links }: ScreenProps<DecodeHost>) => <Decode host={host} me={me} spaces={spaces} above={above} links={links} />;
startWebsite({ id: "decode", name: "Decode", host: decodeHost, unsaved: hasUnsaved, screen: Screen });
