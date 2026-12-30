import { Loaded } from "@twodb/app-kit";
import { Field, Page, PageHeader, Select, Stack } from "@twodb/blocks";
import { useHost, useQuickAction, useRead } from "./parts/data.ts";

/** What everybody chooses for themselves. */
export function SettingsPage() {
  const host = useHost();
  const read = useRead("preference", "layers.preference.get", {});
  const save = useQuickAction((theme: string) => host.call("layers.preference.save", { theme }), ["preference"]);
  return (
    <Page as="div" width="narrow">
      <Stack gap="lg">
        <PageHeader title="Settings" description="Only for you. Others see the boards as they chose." />
        <Loaded of={read}>
          {({ theme, themes }) => (
            <Field label="Theme of the diagrams" hint={"For all boards. \u201cLike the app\u201d follows light and dark mode."}>
              <Select aria-label="Theme of the diagrams" value={theme} disabled={save.busy} onValueChange={save.run} options={[{ value: "twodb", label: "Like the app" }, ...themes.filter((t) => !t.id.startsWith("twodb")).map((t) => ({ value: t.id, label: t.name }))]} />
            </Field>
          )}
        </Loaded>
      </Stack>
    </Page>
  );
}
