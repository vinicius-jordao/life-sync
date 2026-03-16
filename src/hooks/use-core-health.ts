import { useEffect, useState } from "react";
import { getCoreHealth, type CoreHealth } from "@/lib/core-client";

type CoreConnection = "loading" | "online" | "offline";

const REFRESH_INTERVAL_MS = 15000;

export function useCoreHealth() {
  const [connection, setConnection] = useState<CoreConnection>("loading");
  const [health, setHealth] = useState<CoreHealth | null>(null);

  useEffect(() => {
    let isCancelled = false;

    const load = async () => {
      const response = await getCoreHealth();
      if (isCancelled) {
        return;
      }

      if (response.ok) {
        setConnection("online");
        setHealth(response.data);
      } else {
        setConnection("offline");
      }
    };

    void load();
    const interval = window.setInterval(() => {
      void load();
    }, REFRESH_INTERVAL_MS);

    return () => {
      isCancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  return {
    connection,
    health,
  };
}
