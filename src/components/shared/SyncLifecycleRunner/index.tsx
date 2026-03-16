import { useEffect, useRef } from "react";
import { useAuth } from "@/hooks/use-auth";
import { getCoreSyncConfig, runCoreSync } from "@/lib/core-client";

const lifecycleSyncMinIntervalMs = 15_000;

export function SyncLifecycleRunner() {
  const { isReady, isAuthenticated } = useAuth();
  const lastAttemptAtRef = useRef(0);
  const runningRef = useRef(false);

  useEffect(() => {
    if (!isReady || !isAuthenticated) return;

    const tryLifecycleSync = async () => {
      const now = Date.now();
      if (runningRef.current) return;
      if (now - lastAttemptAtRef.current < lifecycleSyncMinIntervalMs) return;

      lastAttemptAtRef.current = now;
      runningRef.current = true;
      try {
        const configResult = await getCoreSyncConfig();
        if (!configResult.ok || !configResult.data.enabled) {
          return;
        }
        await runCoreSync();
      } finally {
        runningRef.current = false;
      }
    };

    const startupTimer = window.setTimeout(() => {
      void tryLifecycleSync();
    }, 900);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void tryLifecycleSync();
      }
    };
    const onFocus = () => {
      void tryLifecycleSync();
    };
    const onOnline = () => {
      void tryLifecycleSync();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);

    return () => {
      window.clearTimeout(startupTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }, [isReady, isAuthenticated]);

  return null;
}

