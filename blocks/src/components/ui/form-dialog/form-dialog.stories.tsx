import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../button/button";
import { Field } from "../field/field";
import { Input } from "../form/input";
import { FormDialog } from "./form-dialog";

const meta = { title: "Blocks/UI/FormDialog", parameters: { layout: "centered" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Basic: Story = {
  render: () => {
    const [open, setOpen] = React.useState(true);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open</Button>
        <FormDialog open={open} onOpenChange={setOpen} title="Add MCP server" submitLabel="Add" onSubmit={() => setOpen(false)} error="Could not reach host">
          <Field label="Name"><Input placeholder="my-server" /></Field>
          <Field label="URL"><Input font="mono" placeholder="https://…" /></Field>
        </FormDialog>
      </>
    );
  },
};
