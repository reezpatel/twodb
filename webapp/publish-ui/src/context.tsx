import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Me, Space } from "@twodb/app-kit/lib";
import { createPublishClient, type PublishClient } from "./api/client.ts";
import type { Host } from "./types.ts";

interface PublishContextValue {
  host: Host;
  client: PublishClient;
  me: Me;
  spaces: Space[];
  allSpaces: Space[];
}

const Context = createContext<PublishContextValue | null>(null);

export function PublishProvider({ host, me, spaces, allSpaces, children }: Omit<PublishContextValue, "client"> & { children: ReactNode }) {
  const client = useMemo(() => createPublishClient(host, spaces), [host, spaces]);
  return <Context value={{ host, client, me, spaces, allSpaces }}>{children}</Context>;
}

export function usePublish(): PublishContextValue {
  const value = useContext(Context);
  if (!value) throw new Error("PublishProvider is missing.");
  return value;
}
