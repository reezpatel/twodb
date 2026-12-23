import type { ConsolePluginView } from "@twodb/plugin-sdk/browser";

/** Reference ESM microfrontend. The shell supplies authenticated host calls and current tenancy. */
export const DemoView: ConsolePluginView = {
  mount(element, context) {
    const section = document.createElement("section");
    const title = document.createElement("h1");
    title.textContent = "Demo Notes";
    const meta = document.createElement("p");
    meta.textContent = `Plugin ${context.pluginId} · workspace ${context.workspaceId}`;
    const button = document.createElement("button");
    button.textContent = "Create a sample note";
    const output = document.createElement("pre");
    output.setAttribute("aria-live", "polite");
    section.append(title, meta, button, output);
    element.replaceChildren(section);
    let controller: AbortController | null = null;
    button.addEventListener("click", async () => {
      controller?.abort();
      controller = new AbortController();
      button.disabled = true;
      try {
        if (!context.spaceIds.length) throw new Error("Select a Space before creating a note");
        const note = await context.call("notes.create", { title: "Microfrontend note", body: "Created from a plugin UI.", spaceId: context.spaceIds[0] });
        if (!controller.signal.aborted) output.textContent = JSON.stringify(note, null, 2);
      } catch (error) {
        if (!controller.signal.aborted) output.textContent = error instanceof Error ? error.message : "Unable to create note";
      } finally {
        button.disabled = false;
      }
    });
    return () => {
      controller?.abort();
      element.replaceChildren();
    };
  },
};
export default DemoView;
