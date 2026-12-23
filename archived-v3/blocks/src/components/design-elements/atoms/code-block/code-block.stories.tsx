import type { Meta, StoryObj } from "@storybook/react-vite";
import { CodeBlock } from "./code-block";
import { StorySection } from "../../story-section";

const TSX = `import { Button } from "@twodb/blocks";

export function Save({ busy }: { busy: boolean }) {
  return (
    <Button variant="primary" loading={busy}>
      Save changes
    </Button>
  );
}`;

const JSON_SRC = `{
  "name": "@twodb/blocks",
  "version": "0.1.3",
  "scripts": { "storybook": "storybook dev -p 6520" }
}`;

const SHELL = `pnpm install
pnpm --filter @twodb/blocks storybook`;

const CSS = `:root {
  --elevation-1: #e4e4e7;
  --elevation-2: #ebebee;
}`;

const SQL = `select id, name
from spaces
where archived = false
order by name;`;

const DIFF = `- <Button variant="selected">Day</Button>
+ <Button variant="selectedHighlight">Day</Button>`;

const LONG = `export const veryLongLine = "this line is deliberately long so the code area scrolls sideways and the edge fade shows up: ${"abcdefghij".repeat(12)}";`;

const LANGS = ["tsx", "ts", "js", "jsx", "json", "css", "html", "shell", "sql", "python", "go", "yaml", "diff"] as const;

const meta = {
  title: "Design Elements/Atoms/Code Block",
  component: CodeBlock,
  parameters: { layout: "padded" },
  args: { code: TSX, lang: "tsx", filename: "save.tsx", highlight: "4-6", lineNumbers: true, copyable: true, size: "sm", tone: "inset", reveal: false },
  argTypes: {
    code: { control: "text" },
    lang: { control: "select", options: LANGS },
    size: { control: "inline-radio", options: ["sm", "md"] },
    tone: { control: "inline-radio", options: ["inset", "plain"] },
    reveal: { control: "boolean" },
    lineNumbers: { control: "boolean" },
    copyable: { control: "boolean" },
  },
} satisfies Meta<typeof CodeBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Code Block",
  render: (args) => (
    <div className="grid gap-10 bg-paper p-6 text-ink">
      <StorySection title="Playground" note="Driven by the controls panel." code={`<CodeBlock code={source} lang="tsx" filename="save.tsx" highlight="4-6" />`}>
        <CodeBlock {...args} />
      </StorySection>

      <StorySection title="Filename or language" note="The header shows the filename when given, otherwise the language.">
        <div className="grid w-full max-w-2xl gap-3">
          <CodeBlock code={TSX} lang="tsx" filename="save.tsx" />
          <CodeBlock code={SHELL} lang="shell" />
        </div>
      </StorySection>

      <StorySection title="Highlighted lines" note={'highlight accepts "3", "3-5" or "3-5, 9".'}>
        <div className="grid w-full max-w-2xl gap-3">
          <CodeBlock code={TSX} lang="tsx" highlight="5" />
          <CodeBlock code={TSX} lang="tsx" highlight="4-6, 8" />
        </div>
      </StorySection>

      <StorySection title="Without line numbers or copy button">
        <div className="grid w-full max-w-2xl gap-3">
          <CodeBlock code={SHELL} lang="shell" lineNumbers={false} />
          <CodeBlock code={SHELL} lang="shell" lineNumbers={false} copyable={false} />
        </div>
      </StorySection>

      <StorySection title="Sizes & tones">
        <div className="grid w-full max-w-2xl gap-3">
          <CodeBlock code={CSS} lang="css" size="sm" />
          <CodeBlock code={CSS} lang="css" size="md" />
          <CodeBlock code={CSS} lang="css" tone="plain" />
        </div>
      </StorySection>

      <StorySection title="Languages">
        <div className="grid w-full max-w-2xl gap-3 sm:grid-cols-2">
          <CodeBlock code={JSON_SRC} lang="json" filename="package.json" />
          <CodeBlock code={SQL} lang="sql" />
          <CodeBlock code={DIFF} lang="diff" />
          <CodeBlock code={CSS} lang="css" filename="index.css" />
        </div>
      </StorySection>

      <StorySection title="Long lines" note="The code area scrolls sideways, with a fade at the scrolled edges. It is focusable so the keyboard can scroll it.">
        <div className="w-full max-w-xl">
          <CodeBlock code={LONG} lang="ts" />
        </div>
      </StorySection>

      <StorySection title="Reveal on scroll" note="reveal unrolls the code from the top the first time it scrolls into view.">
        <div className="w-full max-w-2xl">
          <CodeBlock code={TSX} lang="tsx" reveal />
        </div>
      </StorySection>
    </div>
  ),
};
