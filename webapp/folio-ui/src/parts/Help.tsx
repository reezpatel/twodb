import type { Shortcuts } from "@twodb/app-kit";
import { Badge, Dialog, DialogContent, DialogHeader, DialogTitle, Row, Rows, Section, Stack, Text } from "@twodb/blocks";

const isMac = /Mac|iP(hone|ad|od)/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl ";
const START: [string, string][] = [
  ["Pages", "A page has a text, and other pages below it. Type / in the text for headings, lists, pictures, databases and more."],
  ["Properties", "A page or row has properties, such as a day or a choice. “All pages” shows the properties of every page of the space as a table."],
  ["Databases", "A database is a table of rows. Every row can be opened and has a text of its own. Views show the same rows in other ways: as a table, board, calendar, list or gallery."],
  ["Relations and rollups", "A relation links rows of two databases. A rollup then shows something of the linked rows, such as the sum of their prices."],
  ["Formulas", "A formula calculates a property from others of the same row, such as {Price} * {Amount}."],
  ["Templates", "“Use as template” in the menu of a page offers it below “New page”. In a template, {{today}} and {{me}} are filled in when it is used."],
  ["Spaces", "Each space has its own pages. Everybody in this workspace can open every space."],
  ["Trash and history", "What is deleted can come back for 30 days. “History” in the menu of a page shows older versions of its text."],
];
const KEYS: Shortcuts = [
  ["Keys anywhere, while you are not typing", [["c", "New page"], ["/", "Search"], ["g a", "All pages"], ["g t", "Trash"], ["z", "Undo what the last message is about"], ["?", "This help"]]],
  ["Keys anywhere, also while typing", [[`${MOD}K`, "Find a page"]]],
  ["In the menu", [["↑ ↓", "From page to page"], ["→ ←", "Show and hide what is below it"], [`${MOD}⇧↑ ${MOD}⇧↓`, "Move the page up and down"]]],
  [
    "In a table",
    [
      ["↑ ↓ ← →", "From cell to cell"], ["Enter", "Change the cell, or open the row if it cannot be changed"], [`${MOD}Enter`, "Open the row"], ["Any letter", "Write over it"], ["Tab ⇧Tab", "Next cell, one before"], ["Esc", "Leave it as it was"], ["⇧↑ ⇧↓", "Mark several cells"],
      [`${MOD}C ${MOD}V`, "Copy and paste cells, also from a spreadsheet"], ["Del", "Empty the cells"], ["Space", "Tick a box, or select the row"],
    ],
  ],
  [
    "In a text",
    [
      ["/", "Another kind of block"], ["@", "Link to a page"], ["Tab ⇧Tab", "Move in and out"], ["Esc", "Mark the whole block"], [`${MOD}⇧↑ ${MOD}⇧↓`, "Move the block"], [`${MOD}D`, "Copy the block"], [`${MOD}/`, "Menu of the block"],
      [`${MOD}Enter`, "Tick, or open a toggle"], [`${MOD}B ${MOD}I ${MOD}U`, "Bold, italic, underlined"], [`${MOD}K`, "Link, if a text is marked"], ["Alt Enter", "Open the link at the cursor"],
    ],
  ],
  ["In a formula or query", [["↑ ↓ Enter", "Take what is offered"], [`${MOD}Enter`, "Save the formula, run the query"]]],
];
/** What the words mean, and the keys. */
export function Help({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body" size="lg">
        <DialogHeader><DialogTitle>Help</DialogTitle></DialogHeader>
        <Stack>
          <Section title="How it works" level={2}>
            <Stack gap="sm">{START.map(([word, about]) => <Text key={word}><Text as="span" type="body-bold">{word}.</Text> {about}</Text>)}</Stack>
          </Section>
          {KEYS.map(([title, keys]) => (
            <Section key={title} title={title} level={2}>
              <Rows>{keys.map(([key, about]) => <Row key={key} title={about} actions={<Badge size="sm" font="mono">{key}</Badge>} />)}</Rows>
            </Section>
          ))}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
