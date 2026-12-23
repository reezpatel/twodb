import { useMemo, useState } from "react";
import { Button } from "../design-elements/atoms/button/button";
import { Input } from "../design-elements/atoms/input/input";
import { Grid, Stack } from "../ui/layout/layout";
import { Text } from "../ui/text/text";

// Compact curated set (no dependency): enough for page icons, grouped like AFFiNE's picker.
const GROUPS: { name: string; emojis: string }[] = [
  {
    name: "Smileys",
    emojis:
      "😀😃😄😁😆🥹😅😂🤣🥲☺️😊😇🙂🙃😉😌😍🥰😘😋😛😜🤪🤨🧐🤓😎🥸🤩🥳😏😒😞😔😟😕🙁😣😖😫😩🥺😢😭😤😠😡🤯😳🥵🥶😱😨😰😥😓🤗🤔🫣🤭🫢🤫🤥😶😐😑😬🙄😯😦😧😮😲🥱😴🤤😪😵🤐🥴🤢🤮🤧😷🤒🤕",
  },
  { name: "People", emojis: "👋🤚🖐️✋🖖👌🤌🤏✌️🤞🫰🤟🤘🤙👈👉👆👇☝️👍👎✊👊🤛🤜👏🙌🫶👐🤲🤝🙏✍️💪🧠👀👁️👤👥🧑‍💻👩‍🔬🧑‍🎨🧑‍🚀🧑‍🏫🧑‍🍳" },
  { name: "Nature", emojis: "🌱🌿☘️🍀🌵🌲🌳🌴🪴🍃🍂🍁🌾🌷🌹🥀🌺🌸🌼🌻🌞🌝🌛⭐🌟✨⚡🔥🌈☀️⛅☁️🌧️❄️🌊💧🐶🐱🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🐔🐧🐦🦉🦋🐝🐞🐢🐙🐳🐬" },
  { name: "Food", emojis: "🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍒🍑🥭🍍🥥🥝🍅🥑🥦🥕🌽🌶️🥐🍞🧀🥚🍳🥞🥓🍔🍟🍕🌮🍣🍜🍝🍰🎂🍪🍩🍫🍿☕🍵🧃🍷🍺" },
  {
    name: "Objects",
    emojis:
      "💡🔦🕯️📱💻⌨️🖥️🖨️🖱️💾💿📷🎥📺📻⏰⌛📡🔋🔌💰💳💎⚖️🧰🔧🔨⚙️🧲🔬🔭💊🩺🧬🧪🌡️🧹🧺🧻🛒🎁🎈🎉🎊📦📫📮📝📄📃📑📊📈📉🗂️📁📂🗃️🗄️📅📆🗓️📇📋📌📍📎🖇️📏📐✂️🖊️🖋️✒️🖌️🖍️✏️🔍🔎🔒🔓🔑🗝️🏷️📚📖📕📗📘📙📓📔📒",
  },
  { name: "Travel", emojis: "🚗🚕🚙🚌🏎️🚓🚑🚒🚲🛴✈️🚀🛸🚁⛵🚤🚢⚓🗺️🧭🏔️⛰️🌋🏕️🏖️🏜️🏝️🏞️🏟️🏛️🏗️🏠🏡🏢🏬🏣🏥🏦🏨🏪🏫🏰🗼🗽⛪🕌🌁🌃🌄🌅🌆🌇🌉" },
  {
    name: "Symbols",
    emojis: "❤️🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝✅☑️✔️❌❎➕➖➗✖️♾️❓❗‼️⁉️💯🔴🟠🟡🟢🔵🟣⚫⚪🟥🟧🟨🟩🟦🟪⬛⬜🔶🔷🔸🔹🔺🔻💠🔘🏁🚩🎯🏆🥇🥈🥉🎖️🏅",
  },
];

const split = (s: string) => Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s), (x) => x.segment);

/** Emoji grid popover body: filter by group name, pick one, optionally remove the current icon. */
export function EmojiPicker({ onPick, onRemove }: { onPick: (emoji: string) => void; onRemove?: () => void }) {
  const [q, setQ] = useState("");
  const groups = useMemo(() => GROUPS.map((g) => ({ ...g, list: split(g.emojis) })), []);
  const filtered = q ? groups.filter((g) => g.name.toLowerCase().includes(q.toLowerCase())) : groups;
  return (
    <div className="w-full max-w-82.5">
      <Stack direction="row" align="center" gap="sm" padding="sm" divider="bottom">
        <Input size="sm" appearance="soft" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by group…" />
        {onRemove ? (
          <Button type="button" variant="quiet" size="xs" onClick={onRemove}>
            Remove
          </Button>
        ) : null}
      </Stack>
      <Stack padding="sm" gap="sm" scroll="y" className="max-h-75">
        {filtered.length === 0 ? (
          <Text variant="muted" align="center" className="px-1 py-6">
            No emoji groups found.
          </Text>
        ) : null}
        {filtered.map((g) => (
          <Stack key={g.name} gap="xs">
            <Text variant="label" className="px-1 normal-case tracking-normal">
              {g.name}
            </Text>
            <Grid columns={9} gap="none">
              {g.list.map((e, i) => (
                <Button key={`${e}${i}`} type="button" variant="ghost" size="sm" className="size-8 p-0 text-[19px]" onClick={() => onPick(e)}>
                  {e}
                </Button>
              ))}
            </Grid>
          </Stack>
        ))}
      </Stack>
    </div>
  );
}

export const randomEmoji = () => {
  const all = split(GROUPS[2].emojis + GROUPS[4].emojis);
  return all[Math.floor(Math.random() * all.length)];
};
