import { Loaded } from "@twodb/app-kit";
import { Badge, CheckRow, CheckRows, Disclosure, EmptyState, Stack, Text } from "@twodb/blocks";
import { useMemo, useState } from "react";
import type { ToolInfo } from "../api/membrain.ts";
import { several } from "../lib/text.ts";
import { useRead } from "../parts/data.ts";
import { SearchInput } from "../parts/Search.tsx";
import { byPlugin, has, inPlugin, withPlugin, withTool, type Plugin } from "./tools.ts";

/** Plugins and their methods with boxes. `inverted`: the list is of what is off. */
export function ToolPicker({ list, inverted = false, onChange }: { list: readonly string[]; inverted?: boolean; onChange: (list: string[]) => void }) {
  const tools = useRead("lists", "membrain.tools.list", {});
  return <Loaded of={tools}>{(all) => <Picker all={all} list={list} inverted={inverted} onChange={onChange} />}</Loaded>;
}
function Picker({ all, list, inverted, onChange }: { all: ToolInfo[]; list: readonly string[]; inverted: boolean; onChange: (list: string[]) => void }) {
  const [text, setText] = useState("");
  const plugins = useMemo(() => byPlugin(all), [all]);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (t: ToolInfo) => words.every((w) => t.name.includes(w) || t.about.toLowerCase().includes(w));
  const shown = plugins.map((p) => ({ p, tools: words.length ? p.tools.filter(fits) : p.tools })).filter((x) => x.tools.length);
  const on = (p: Plugin) => (inverted ? p.tools.length - inPlugin(list, p) : inPlugin(list, p));
  return (
    <Stack gap="sm">
      <SearchInput label="Search in tools" value={text} onChange={setText} />
      {shown.length ? null : <EmptyState size="sm" title="No tool found" />}
      {shown.map(({ p, tools }) => (
        <Stack key={p.id} gap="xs">
          <CheckRows label={p.name}>
            <CheckRow label={`All of ${p.name}`} done={on(p) > 0} onDone={(to) => onChange(withPlugin(list, p, to !== inverted))} actions={<Text as="span" variant="caption">{on(p) === p.tools.length ? "All" : `${on(p)} of ${p.tools.length}`}</Text>}>
              <Text as="span">{p.name}</Text>
            </CheckRow>
          </CheckRows>
          <Disclosure key={`${p.id} ${words.length > 0}`} label={several(tools.length, "tool")} defaultOpen={words.length > 0}>
            <CheckRows label={`Tools of ${p.name}`}>
              {tools.map((t) => (
                <CheckRow key={t.name} whole label={t.name} done={has(list, t.name) !== inverted} onDone={(to) => onChange(withTool(list, p, t.name, to !== inverted))} actions={t.reads ? <Badge size="sm">Reads</Badge> : undefined}>
                  <Text as="div" variant="mono" wrap="anywhere">
                    {t.name}
                  </Text>
                  <Text as="div" variant="caption" wrap="anywhere">
                    {t.about}
                  </Text>
                </CheckRow>
              ))}
            </CheckRows>
          </Disclosure>
        </Stack>
      ))}
    </Stack>
  );
}
