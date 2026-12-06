import { Boxes } from "lucide-react";
import { FeatureEmpty } from "../../../components/FeatureStates";

/** Dumb/presentational — the workspace has no Spaces at all (only a broken or legacy workspace). */
export function EmptySpaces() {
  return (
    <FeatureEmpty icon={Boxes} title="No Spaces">
      This workspace has no Spaces yet. Create one to start scoping API keys and invocations.
    </FeatureEmpty>
  );
}

