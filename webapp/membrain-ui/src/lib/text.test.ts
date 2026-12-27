import { deepStrictEqual, strictEqual } from "node:assert";
import { test } from "node:test";
import { count, lasting, nameFor, withIds, withNames } from "./text.ts";

const [A, B] = ["01MAV7CN9Z1N1TA859G3KK2F20", "01MAV7CN9Z1N1TA859G3KK2F21"];
const all = [{ id: A, name: "Launch" }, { id: B, name: "Launch plan" }];

test("a mention becomes an id only where it was chosen", () => {
  strictEqual(withIds("See @Launch plan, @Launch. @Launched mail@Launch", all), `See <@${B}>, <@${A}>. @Launched mail@Launch`);
  strictEqual(withIds("`@Launch` and ```\n@Launch\n``` @Launch", all), `\`@Launch\` and \`\`\`\n@Launch\n\`\`\` <@${A}>`);
  strictEqual(withIds("@Launch", []), "@Launch");
});
test("and back", () => {
  const text = "Hi @Launch plan and @Launch!";
  strictEqual(withNames(withIds(text, all), all), text);
  strictEqual(withNames(`<@${A}>`, []), `<@${A}>`);
});
test("two with the same name differ", () => {
  strictEqual(nameFor({ id: B, name: "Launch" }, [{ id: A, name: "Launch" }]), "Launch (2)");
  strictEqual(nameFor({ id: A, name: "Launch" }, [{ id: A, name: "Launch" }]), "Launch");
});
test("numbers for people", () => {
  deepStrictEqual([1_234, 59_600, 185_000, 7_260_000].map(lasting), ["1.2 s", "1 min", "3 min 5 s", "2 h 1 min"]);
  deepStrictEqual([999, 1_500, 25_400, 2_500_000].map(count), ["999", "1.5k", "25k", "2.5M"]);
});
