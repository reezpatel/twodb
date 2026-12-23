import type { Preview } from "@storybook/react-vite";
import { withThemeByDataAttribute } from "@storybook/addon-themes";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "../src/styles/index.css";
import { CodeVisibilityContext } from "../src/components/design-elements/story-section";

const preview: Preview = {
  globalTypes: {
    code: {
      description: "Show code next to design-element examples",
      toolbar: {
        title: "Code",
        icon: "ellipsis",
        dynamicTitle: true,
        items: [
          { value: "shown", title: "Code: shown" },
          { value: "hidden", title: "Code: hidden" },
        ],
      },
    },
  },
  initialGlobals: { code: "shown" },
  decorators: [
    (Story, context) => (
      <CodeVisibilityContext.Provider value={context.globals.code !== "hidden"}>
        <Story />
      </CodeVisibilityContext.Provider>
    ),
    withThemeByDataAttribute({
      themes: {
        light: "light",
        dark: "dark",
      },
      defaultTheme: "light",
      parentSelector: "html",
      attributeName: "data-theme",
    }),
  ],
  parameters: {
    layout: "fullscreen",
    a11y: {
      test: "todo",
    },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
  },
};

export default preview;
