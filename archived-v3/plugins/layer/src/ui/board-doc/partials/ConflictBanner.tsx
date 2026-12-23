import { Alert, Button } from "@twodb/blocks";

export function ConflictBanner(props: { onTheirs(): void; onMine(): void }) {
  return (
    <Alert tone="warning" layout="banner" role="alert">
      <span className="flex-1">Someone else (or an agent) changed this document while you were editing.</span>
      <Button size="sm" variant="secondary" onClick={props.onTheirs}>
        Use their version
      </Button>
      <Button size="sm" onClick={props.onMine}>
        Keep mine
      </Button>
    </Alert>
  );
}
