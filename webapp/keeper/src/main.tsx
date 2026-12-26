import { startWebsite } from "@twodb/app-kit/web";
import { Keeper } from "@twodb/keeper-ui";
import { keeperHost } from "./host.ts";
import "./styles.css";
startWebsite({ id: "keeper", name: "Keeper", host: keeperHost, screen: Keeper, spaces: false });
