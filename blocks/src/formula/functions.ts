/** The functions of formulas, with an example of each. */
export interface FormulaFunction {
  name: string;
  group: string;
  /** What it does, in a few words. */
  about: string;
  example: string;
}
const of = (group: string, all: [string, string, string][]): FormulaFunction[] => all.map(([name, about, example]) => ({ name, group, about, example }));
export const FUNCTIONS: FormulaFunction[] = [
  ...of("Conditions", [
    ["if", "One of two values", 'if({Status} = "Done", 0, {Price})'],
    ["empty", "Whether there is no value", "empty({Due})"],
    ["and", "All of them are right", "and({Paid}, {Sent})"],
    ["or", "One of them is right", "or({Paid}, {Price} = 0)"],
    ["not", "The opposite", "not({Paid})"],
    ["true", "Yes", "true"],
    ["false", "No", "false"],
  ]),
  ...of("Numbers", [
    ["round", "Fewer decimals", "round({Price} * 1.19, 2)"],
    ["floor", "The whole number below", "floor(2.7)"],
    ["ceil", "The whole number above", "ceil(2.1)"],
    ["abs", "Without the minus", "abs({Balance})"],
    ["min", "The smallest", "min({Price}, 100)"],
    ["max", "The largest", "max({Price}, 0)"],
    ["mod", "What is left after dividing", "mod({Number}, 2)"],
  ]),
  ...of("Text", [
    ["concat", "Puts values together", 'concat({Name}, ": ", {Price})'],
    ["contains", "Whether a text is in it", 'contains({Notes}, "urgent")'],
    ["length", "Number of letters", "length({Notes})"],
    ["replace", "Another text instead", 'replace({Notes}, "old", "new")'],
    ["left", "The first letters", "left({Name}, 3)"],
    ["right", "The last letters", "right({Name}, 3)"],
    ["lower", "In small letters", "lower({Name})"],
    ["upper", "In capitals", "upper({Name})"],
    ["trim", "Without spaces around it", "trim({Notes})"],
  ]),
  ...of("Days", [
    ["today", "The day today", "{Due} < today()"],
    ["now", "The time now", "now()"],
    ["dateadd", "Some time later or before", 'dateadd({Start}, 2, "weeks")'],
    ["datebetween", "How long from one to the other", 'datebetween({End}, {Start}, "days")'],
    ["year", "The year of a day", "year({Due})"],
    ["month", "Its month, 1 to 12", "month({Due})"],
    ["day", "Its day of the month", "day({Due})"],
    ["weekday", "Monday is 1, Sunday is 7", "weekday({Due})"],
    ["formatdate", "A day as you want to read it", 'formatdate({Due}, "D MMMM YYYY")'],
  ]),
];
/** These take nothing between their brackets. */
export const WITHOUT = ["today", "now"];
