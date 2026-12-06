import { HardDrive } from "lucide-react";
import { FeatureEmpty } from "../../../components/FeatureStates";

export interface StorageUnavailableProps {
  message: string;
}

/** Dumb/presentational — the info call failed: explains instead of showing an empty table. */
export function StorageUnavailable({ message }: StorageUnavailableProps) {
  return (
    <FeatureEmpty icon={HardDrive} title="Storage is unavailable">
      {message}
    </FeatureEmpty>
  );
}

