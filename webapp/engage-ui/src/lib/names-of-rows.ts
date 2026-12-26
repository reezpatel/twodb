const WHAT: Record<string, [string, string?]> = {
  engage__account: ["The account", "address"], engage__draft: ["The draft", "subject"], engage__draft_file: ["A file of a draft", "name"], engage__thread: ["The conversation", "subject"], engage__thread_label: ["A label at a conversation"],
  engage__message: ["The mail", "subject"], engage__label: ["The label", "name"], engage__rule: ["A rule"], engage__sender: ["The sender", "address"], engage__calendar: ["The calendar", "name"], engage__calendar_member: ["How a calendar is shown"],
  engage__event: ["The event", "title"], engage__contact: ["The contact", "name"], engage__contact_value: ["A number or address of a contact"], engage__contact_group: ["The group", "name"], engage__contact_in_group: ["A contact in a group"],
  engage__sms: ["The SMS", "body"], engage__sms_line: ["A phone line", "number"], engage__sms_thread: ["An SMS conversation"], engage__identity: ["A sender address", "address"], engage__preference: ["A setting"],
};
/** What a row of the local copy is for a person, e.g. `The draft “Lunch”`. */
export function nameOfRow(table: string, row: Record<string, unknown> | null): string | undefined {
  const [what, column] = WHAT[table] ?? [];
  const name = column && row?.[column];
  return typeof name === "string" && name.trim() ? `${what} “${name.trim().slice(0, 80)}”` : what;
}
