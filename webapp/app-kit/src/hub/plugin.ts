import type { ComponentType, ReactNode } from "react";
import { PluginStore, RendererPlugin, type IPlugin } from "react-pluggable";
import type { Me } from "../lib/index.ts";

/** What the hub gives to the screens of a plugin. They begin anew when the workspace changes. */
export interface ContentProps {
  /** The open one. All calls go to it. */
  workspace: string;
  /** Who is signed in, and what they are in this workspace. */
  me: Me;
  /** What all addresses of the plugin begin with. What follows is up to the plugin. */
  base: string;
  /** Where the user makes API keys of this workspace. */
  keysPage: string;
}
export type Content = ComponentType<ContentProps>;

/** Where the hub looks for the screens of a plugin. */
export const contentOf = (id: string) => `main:content:${id}`;

/** A plugin of the website. The rest is for the ribbon and the first page of a workspace. */
export interface HubPlugin extends IPlugin {
  /** As on the server. */
  id: string;
  label: string;
  about: string;
  icon: ReactNode;
}
/** Registers the screens of a plugin. `content` should be `lazy`, so that they are only loaded when somebody opens them. */
export function hubPlugin({ content, ...about }: Pick<HubPlugin, "id" | "label" | "about" | "icon"> & { content: Content }): HubPlugin {
  const place = contentOf(about.id);
  return {
    ...about,
    pluginStore: new PluginStore(),
    getPluginName: () => `${about.id}@1.0.0`,
    getDependencies: () => ["Renderer@1.0.0"],
    init(store) {
      this.pluginStore = store;
    },
    activate() {
      this.pluginStore.executeFunction("Renderer.add", place, content, about.id);
    },
    deactivate() {
      this.pluginStore.executeFunction("Renderer.remove", place, content);
    },
  };
}
export function hubStore(plugins: HubPlugin[]): PluginStore {
  const store = new PluginStore();
  store.install(new RendererPlugin());
  for (const p of plugins) store.install(p);
  return store;
}
/** The screens of a plugin, if it has registered some. */
export const contentIn = (store: PluginStore, id: string): Content | undefined => store.executeFunction("Renderer.getComponentsInPosition", contentOf(id))[0]?.component;
