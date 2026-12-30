import { Field, Page, PageHeader, Select, Stack } from "../../src";
import { setTheme, themeOptions, useTheme } from "./show";

/** What everybody chooses for themselves. */
export function SettingsPage() {
  const theme = useTheme();
  return (
    <Page as="div" width="narrow">
      <Stack gap="lg">
        <PageHeader title="Settings" description="Only for you. Others see the boards as they chose." />
        <Field label="Theme of the diagrams" hint="For all boards. “Like the app” follows light and dark mode.">
          <Select aria-label="Theme of the diagrams" value={theme} onValueChange={setTheme} options={themeOptions} />
        </Field>
      </Stack>
    </Page>
  );
}
