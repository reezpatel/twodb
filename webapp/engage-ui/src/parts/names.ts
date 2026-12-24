import { useQueries, useQuery } from "@tanstack/react-query";
import type { ContactRow } from "../api/engage.ts";
import { asData } from "../mail/pictures.ts";
import { useHost } from "./context.tsx";

const digits = (n: string) => n.replace(/[^\d+]/g, "");
const isNumber = (n: string) => /^\+?[\d\s()/-]{5,}$/.test(n);

/** The contacts with these phone numbers, as far as there are any. */
export function useCallers(numbers: string[]) {
  const host = useHost();
  return useQueries({ queries: numbers.map((number) => ({
    queryKey: ["contacts", "caller", number],
    enabled: isNumber(number),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const found = await host.call("engage.contact.list", { text: digits(number), group: null, starred_only: false, after: null, count: 5 });
      return found.contacts.find((c) => c.values.some((v) => v.kind === "phone" && digits(v.plain || v.value) === digits(number)))?.contact ?? null;
    },
  })) }).map((q) => q.data);
}

/** The photo of a contact, as an address for a picture. */
export const usePhoto = (c: ContactRow | null | undefined) => useStored("engage__contact", c ? [c.id] : [], c?.photo, "small").data;

/** A picture that belongs to a row, as an address for a picture. */
export function useStored(table: string, key: string[], id: string | null | undefined, size: "small" | "large") {
  const host = useHost();
  return useQuery({
    queryKey: ["picture", table, id, size],
    enabled: !!id,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const file = await host.readFile(await host.call("kernel.file.download_link", { table, key, file: id!, name: "picture", image: size }));
      // The kind comes from the storage, so only pictures are taken.
      return asData(file, /^image\/(png|jpeg|gif|webp)$/.test(file.type) ? file.type : "image/jpeg");
    },
  });
}
