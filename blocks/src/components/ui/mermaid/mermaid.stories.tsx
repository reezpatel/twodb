import type { Meta, StoryObj } from "@storybook/react-vite";
import { Markdown } from "../../ai-code/ai-agent-response";
import { Mermaid } from "./mermaid";

const meta = { title: "Blocks/UI/Mermaid", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const FLOWCHART = `flowchart LR
    A[Message] --> B{Queued?}
    B -->|yes| C[(Queue)]
    B -->|no| D[Run now]
    C -.->|run ends| D
    subgraph runner [Runner]
      D --> E((Done))
    end`;

const SEQUENCE = `sequenceDiagram
    participant U as User
    participant D as Decode
    participant M as Model
    U->>D: send message
    D->>M: stream chat
    M-->>D: deltas
    Note over D,M: tokens batched per frame
    D-->>U: message_done
    D-xU: error`;

export const Flowchart: Story = {
  render: () => (
    <div className="max-w-3xl">
      <Mermaid source={FLOWCHART} />
    </div>
  ),
};

export const Sequence: Story = {
  render: () => (
    <div className="max-w-3xl">
      <Mermaid source={SEQUENCE} />
    </div>
  ),
};

/** An unsupported type keeps its source instead of failing the page. */
export const UnsupportedFallsBackToSource: Story = {
  render: () => (
    <div className="max-w-3xl">
      <Mermaid source={"gantt\ntitle Ship it\ndateFormat YYYY-MM-DD"} />
    </div>
  ),
};

/** Inside Markdown: a ```mermaid fence becomes a diagram. */
export const InMarkdown: Story = {
  render: () => (
    <div className="max-w-3xl">
      <Markdown
        text={`## How a message moves

\`\`\`mermaid
${FLOWCHART}
\`\`\`

A plain fenced block still renders as code.`}
      />
    </div>
  ),
};

/** Long diagrams scroll inside the frame rather than breaking the layout. */
export const TallDiagramScrolls: Story = {
  render: () => (
    <div className="max-w-3xl">
      <Mermaid
        size="sm"
        source={`flowchart TB
    A --> B --> C --> D --> E --> F --> G --> H`}
      />
    </div>
  ),
};


/** Zoom controls, drag-to-pan and fullscreen are on by default. */
export const WithZoomControls: Story = {
  render: () => (
    <div className="max-w-2xl">
      <Mermaid size="md" source={FLOWCHART} />
      <p className="mt-2 text-sm text-ink-muted">
        Buttons, ctrl/⌘-wheel, <kbd>+</kbd>/<kbd>−</kbd>/<kbd>0</kbd>, <kbd>f</kbd> for fullscreen. Drag to pan.
      </p>
    </div>
  ),
};

/** A diagram bigger than its frame auto-fits on first paint so nothing is hidden. */
export const WideDiagramAutoFits: Story = {
  render: () => (
    <div className="max-w-md">
      <Mermaid size="sm" source={FLOWCHART} />
    </div>
  ),
};

/** `controls={false}` for a decorative diagram with no chrome. */
export const NoControls: Story = {
  render: () => (
    <div className="max-w-3xl">
      <Mermaid controls={false} source={SEQUENCE} />
    </div>
  ),
};
