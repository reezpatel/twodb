import { useEffect, useState } from "react";
import { useDispatchClient } from "./dispatch-context.js";

/** Public, non-secret runner endpoint supplied by the authenticated console host. */
export function useGatewayUrl() {
  const client = useDispatchClient();
  const [gatewayUrl, setGatewayUrl] = useState(() => window.location.origin);
  useEffect(() => {
    let active = true;
    void client.config
      .get()
      .then((config) => {
        if (!active) return;
        try {
          const url = new URL(config.gatewayUrl);
          if (url.protocol === "http:" || url.protocol === "https:") setGatewayUrl(url.origin);
        } catch {
          /* retain local origin */
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client]);
  return gatewayUrl;
}
