import { hooksFor } from "@twodb/app-kit";
import type { Area, HubMethods } from "../host.ts";

export const { useRead, useAction, useQuickAction } = hooksFor<HubMethods, Area>();
