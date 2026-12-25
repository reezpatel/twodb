import { startWebsite } from "@twodb/app-kit/web";
import { Unpack } from "@twodb/unpack-ui";
import { unpackHost } from "./host.ts";
import "./styles.css";

startWebsite({ id: "unpack", name: "Unpack", host: unpackHost, screen: Unpack, spaces: false });
