import { LogOut } from "lucide-react";
import { Button, DescriptionList, PageHeader, Stack } from "@twodb/blocks";
import { useApp } from "../state/AppProvider";

export function AccountPage() {
  const { session, signOut } = useApp();
  if (!session) return null;
  return (
    <Stack gap="lg" padding="lg" scroll="y">
      <PageHeader title="Account" description="Signed in with a MemBrain API key." />
      <DescriptionList
        items={[
          { label: "Console", value: session.base },
          { label: "Workspace", value: session.workspaceName || session.workspaceId },
          { label: "User", value: session.userName },
        ]}
      />
      <Stack direction="row">
        <Button variant="outlineDanger" onClick={() => void signOut()}>
          <LogOut className="size-4" /> Sign out
        </Button>
      </Stack>
    </Stack>
  );
}
