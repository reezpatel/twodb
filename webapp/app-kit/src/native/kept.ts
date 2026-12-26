/** What the page remembers: the address of the server, and which workspace and spaces were open. Only ids, nothing of the content. */
export const kept = {
  get: (key: string) => localStorage.getItem(key) ?? "",
  set: (key: string, value: string) => localStorage.setItem(key, value),
};
