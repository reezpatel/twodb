import { Badge, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Row, Rows, Section, Stack } from "@twodb/blocks";

/** Groups with a title: a key, and what it does. */
export type Shortcuts = [string, [string, string][]][];

/** What can be done with the keyboard. */
export function KeysHelp({ shortcuts, onClose }: { shortcuts: Shortcuts; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body" size="lg">
        <DialogHeader>
          <DialogTitle>Keys</DialogTitle>
          <DialogDescription>They work while you are not typing.</DialogDescription>
        </DialogHeader>
        <Stack>
          {shortcuts.map(([title, keys]) => (
            <Section key={title} title={title}>
              <Rows>
                {keys.map(([key, about]) => (
                  <Row key={key} title={about} actions={<Badge size="sm" font="mono">{key}</Badge>} />
                ))}
              </Rows>
            </Section>
          ))}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
