import { applyAssetSrc, type AssetUrlFetcher } from "../lib/assets.js";

/** Name of the TipTap `image` node (from `@tiptap/extension-image`, registered by `@twodb/editor`). */
export const IMAGE_NODE = "image";

/**
 * Images store the durable asset id (`asset:<id>`, see lib/assets.tsx) in `attrs.src`; the presigned URL is
 * resolved when the node is drawn. `@twodb/editor` has no image resolver hook, so this swaps the node view of
 * its `image` node from the outside: a `nodeViews` prop set directly on the ProseMirror view wins over the
 * plugin-provided ones. Call it from `BlockEditor`'s `onReady(editor)`; the view is torn down with the editor.
 */
export interface ImageView {
  setProps: (props: Record<string, unknown>) => void;
  /** ProseMirror's EditorView keeps the merged node views here (not in its public typings) */
  nodeViews?: Record<string, unknown>;
}

export function installImageNodeView(view: ImageView, fetcher: AssetUrlFetcher): void {
  const previous = view.nodeViews ?? {};
  view.setProps({
    nodeViews: {
      ...previous,
      [IMAGE_NODE]: () => {
        const img = document.createElement("img");
        img.draggable = false;
        return {
          dom: img,
          update(node: { type: { name: string }; attrs: Record<string, unknown> }) {
            if (node.type.name !== IMAGE_NODE) return false;
            for (const [key, value] of Object.entries(node.attrs)) {
              if (value == null || key === "src") continue;
              img.setAttribute(key, String(value));
            }
            applyAssetSrc(img, node.attrs.src, fetcher);
            return true;
          },
        };
      },
    },
  });
}
