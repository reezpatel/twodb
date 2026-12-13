import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Inbox, Trash2, Plus } from "lucide-react";
import { Breadcrumbs } from "./breadcrumbs/breadcrumbs";
import { Button } from "../design-elements/atoms/button/button";
import { EmptyState } from "./empty-state/empty-state";
import { IconButton } from "./icon-button/icon-button";
import { Grid, Page, Stack } from "./layout/layout";
import { PageHeader } from "./page-header/page-header";
import { SegmentedControl } from "./segmented-control/segmented-control";
import { Text } from "./text/text";

const meta = { title: "Blocks/UI/Primitives", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const IconButtons: Story = {
  render: () => (
    <Stack direction="row" gap="sm" align="center">
      <IconButton label="Add" size="sm"><Plus /></IconButton>
      <IconButton label="Add"><Plus /></IconButton>
      <IconButton label="Add" size="lg"><Plus /></IconButton>
      <IconButton label="Delete" variant="danger"><Trash2 /></IconButton>
      <IconButton label="Active" active><Inbox /></IconButton>
      <IconButton label="Disabled" disabled><Inbox /></IconButton>
    </Stack>
  ),
};

export const Segmented: Story = {
  render: () => {
    const [v, setV] = React.useState("a");
    return (
      <Stack gap="md" align="start">
        <SegmentedControl value={v} onChange={setV} options={[{ value: "a", label: "View all" }, { value: "b", label: "Documents" }, { value: "c", label: "PDFs" }]} />
        <SegmentedControl size="md" value={v} onChange={setV} options={[{ value: "a", label: "One" }, { value: "b", label: "Two" }]} />
      </Stack>
    );
  },
};

export const Typography: Story = {
  render: () => (
    <Stack gap="xs">
      {(["title", "heading", "subheading", "body", "muted", "caption", "tiny", "label", "mono", "danger", "success"] as const).map((v) => (
        <Text key={v} variant={v}>{v} — The quick brown fox</Text>
      ))}
    </Stack>
  ),
};

export const Layouts: Story = {
  render: () => (
    <Stack gap="lg">
      <Stack direction="row" gap="sm" justify="between" align="center"><Text>Left</Text><Button size="sm">Right</Button></Stack>
      <Grid columns="auto-md" gap="md">
        {[1, 2, 3, 4].map((n) => <div key={n} className="rounded-lg border border-outline p-4">Cell {n}</div>)}
      </Grid>
    </Stack>
  ),
};

export const EmptyStates: Story = {
  render: () => (
    <Stack gap="lg">
      <EmptyState icon={<Inbox />} title="No virtual storage selected" description="Create a backend + virtual storage in Settings." action={<Button size="sm">Open settings</Button>} />
      <EmptyState size="sm" title="Trash is empty." />
    </Stack>
  ),
};

export const Headers: Story = {
  render: () => (
    <div className="h-72 border border-outline">
      <Page>
        <PageHeader eyebrow={<Breadcrumbs root="Files" items={[{ label: "personal", onClick: () => {} }, { label: "docs" }]} />} title="docs" description="3 items" actions={<Button size="sm">Upload</Button>} />
      </Page>
    </div>
  ),
};
