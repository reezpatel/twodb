import type { StorybookConfig } from "@storybook/react-vite";

/** Blocks Storybook. Deprecated apps are reference-only and are not bundled. */
const config: StorybookConfig = {
  stories: ["../src/components/**/*.stories.@(js|jsx|mjs|ts|tsx)", "../src/theme/**/*.stories.@(js|jsx|mjs|ts|tsx)"],
  addons: ["@storybook/addon-a11y", "@storybook/addon-themes"],
  framework: {
    name: "@storybook/react-vite",
    options: {},
  },
  viteFinal: async (viteConfig) => {
    const { mergeConfig } = await import("vite");
    return mergeConfig(viteConfig, {
      resolve: {
        dedupe: ["react", "react-dom"],
      },
      server: { fs: { strict: false }, allowedHosts: true },
    });
  },
};

export default config;
