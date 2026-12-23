import { releasePlugins } from "../../../../tools/plugin-release-list.mjs";

let ids: ReadonlySet<string> | undefined;

/**
 * Plugin IDs shipped and maintained as TwoDB's default release set.
 *
 * The source list is loaded from the repository rather than duplicated here so
 * adding a first-party plugin cannot silently leave its bridge calls unapproved.
 */
export async function defaultPluginIds(): Promise<ReadonlySet<string>> {
  return (ids ??= new Set(await releasePlugins()));
}
