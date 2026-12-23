import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { api } from "../lib/api";

/** <img> for a photo stored in the plugin's database (loaded through an RPC, then shown as an object URL). */
export function StoredImage({ id, alt = "", ...rest }: { id: string } & Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "id">) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    api.imageUrl(id).then(
      (url) => live && setSrc(url),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [id]);
  return src ? <img src={src} alt={alt} {...rest} /> : <div aria-hidden className={rest.className} />;
}
