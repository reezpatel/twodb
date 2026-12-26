/** What the program around the screens can ask of them, such as an entry of its menu. */
export type Order = "write" | "look" | "search" | "mail" | "calendar" | "contacts" | "sms" | "settings" | "keys" | { mailto: string };
const NAMES = ["write", "look", "search", "mail", "calendar", "contacts", "sms", "settings", "keys"];
export const isOrder = (name: string): name is Exclude<Order, object> => NAMES.includes(name);

let listener: ((o: Order) => void) | undefined;
let waiting: Order[] = [];
/** If the screens are not there yet, it waits for them. */
export function tellEngage(o: Order) {
  if (listener) listener(o);
  else waiting.push(o);
}
/** For the screens. Gives a function that ends it. */
export function takeOrders(tell: (o: Order) => void): () => void {
  listener = tell;
  const all = waiting;
  waiting = [];
  all.forEach(tell);
  return () => {
    if (listener === tell) listener = undefined;
  };
}
