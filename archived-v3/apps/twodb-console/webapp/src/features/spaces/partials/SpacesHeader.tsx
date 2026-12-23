import { Boxes } from "lucide-react";
import { Badge, Button } from "@twodb/blocks";
import { FeatureHeader } from "../../../components/FeatureStates";

export interface SpacesHeaderProps {
  count: number;
  canManage: boolean;
  onCreate: () => void;
}

/** Dumb/presentational — page title, one-line explanation, and the "New Space" action (admins only). */
export function SpacesHeader({ count, canManage, onCreate }: SpacesHeaderProps) {
  return (
    <FeatureHeader
      icon={Boxes}
      title="Spaces"
      badges={<Badge tone="neutral">{count}</Badge>}
      description="Sub-scopes inside this workspace. API keys and invocations can be narrowed to one or more Spaces so a client only sees what it should."
      actions={
        canManage ? (
          <Button size="sm" variant="secondary" onClick={onCreate}>
            New Space
          </Button>
        ) : undefined
      }
    />
  );
}

