import { useTactickHost } from "./host";

/** The console selection is an authorization boundary as well as a UI filter. */
export function useSelectedSpaceIds(): string[] | undefined {
  const { context } = useTactickHost();
  return context.spaceIds.length ? [...context.spaceIds].sort() : undefined;
}
