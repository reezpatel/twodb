import { createContext, useContext, type ReactNode } from "react";
import type { Me, Space } from "@twodb/app-kit/lib";
import type { PublishClient } from "../src/api/client.ts";
import type { Host } from "../src/types.ts";
import { Publish } from "../src/Shell.tsx";

interface Value { host: Host; client: PublishClient; me: Me; spaces: Space[]; allSpaces: Space[] }
const FixtureContext = createContext<Value | null>(null);

/** Test-only context module. test/browser.mjs rewrites Publish's context imports here. */
export function PublishProvider({ children }: { children: ReactNode }) {
  const value = useContext(FixtureContext);
  if (!value) throw new Error("Publish browser fixture data is missing.");
  return <>{children}</>;
}
export function usePublish(): Value {
  const value = useContext(FixtureContext);
  if (!value) throw new Error("Publish browser fixture data is missing.");
  return value;
}

export function PublishFixture({ value }: { value: Value }) {
  return <FixtureContext value={value}><Publish host={value.host} me={value.me} spaces={value.spaces} allSpaces={value.allSpaces} above={<div>Publish browser fixture</div>} /></FixtureContext>;
}
