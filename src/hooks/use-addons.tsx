/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@/hooks/use-auth";
import { hashAccountId } from "@/features/finances/utils";
import {
  createCoreRecord,
  getLatestCoreRecord,
  updateCoreRecord,
} from "@/lib/core-client";
import { DEFAULT_ENABLED_MODULE_IDS, MODULE_CATALOG } from "@/modules/registry";
import type { LifeSyncModuleCatalogItem } from "@/module-sdk/registry";

interface AddonsContextType {
  isReady: boolean;
  installedIds: string[];
  install: (id: string) => void;
  uninstall: (id: string) => void;
  toggle: (id: string) => void;
  reorderInstalledAddons: (nextInstalledIds: string[]) => void;
  isInstalled: (id: string) => boolean;
  installedAddons: LifeSyncModuleCatalogItem[];
  allAddons: LifeSyncModuleCatalogItem[];
}

type AddonsStorageMode = "core" | "local";

type AddonsPayload = {
  schemaVersion: 1;
  accountId: string;
  installedIds: string[];
  updatedAt: string;
};

const AddonsContext = createContext<AddonsContextType | null>(null);

const CORE_KIND_PREFIX = "addons.state.v1:";
const LEGACY_STORAGE_KEY = "lifehub-addons";
const LOCAL_STORAGE_KEY_PREFIX = "lifehub-addons-local-v1:";

function nowIso() {
  return new Date().toISOString();
}

function isRecordNotFound(error: string) {
  return error.includes("record-not-found");
}

function isCoreUnavailable(error: string) {
  return error.includes("core-unreachable") || error.includes("core-request-failed");
}

function localStorageKey(accountId: string) {
  return `${LOCAL_STORAGE_KEY_PREFIX}${accountId}`;
}

function normalizeAddonIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(MODULE_CATALOG.map((addon) => addon.id));
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of raw) {
    const id = String(item ?? "").trim();
    if (!id || !allowed.has(id) || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }
  return normalized;
}

function createPayload(accountId: string, installedIds: string[]): AddonsPayload {
  return {
    schemaVersion: 1,
    accountId,
    installedIds: normalizeAddonIds(installedIds),
    updatedAt: nowIso(),
  };
}

function readLegacyInstalledIds() {
  try {
    const saved = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!saved) return [];
    return normalizeAddonIds(JSON.parse(saved));
  } catch {
    return [];
  }
}

function readLocalInstalledIds(accountId: string) {
  try {
    const saved = localStorage.getItem(localStorageKey(accountId));
    if (!saved) return [];
    return normalizeAddonIds(JSON.parse(saved));
  } catch {
    return [];
  }
}

function writeLocalInstalledIds(accountId: string, installedIds: string[]) {
  localStorage.setItem(localStorageKey(accountId), JSON.stringify(normalizeAddonIds(installedIds)));
}

export function AddonsProvider({ children }: { children: ReactNode }) {
  const { isReady: isAuthReady, userEmail } = useAuth();

  const [isReady, setIsReady] = useState(false);
  const [installedIds, setInstalledIds] = useState<string[]>([]);
  const [storageMode, setStorageMode] = useState<AddonsStorageMode>("core");
  const [recordId, setRecordId] = useState("");
  const [accountId, setAccountId] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!isAuthReady) {
        setIsReady(false);
        return;
      }

      if (!userEmail) {
        if (cancelled) return;
        setInstalledIds([]);
        setStorageMode("core");
        setRecordId("");
        setAccountId("");
        setIsReady(true);
        return;
      }

      setIsReady(false);

      try {
        const resolvedAccountId = await hashAccountId(userEmail);
        const kind = `${CORE_KIND_PREFIX}${resolvedAccountId}`;
        const latest = await getLatestCoreRecord<AddonsPayload>(kind);

        if (latest.ok) {
          const payload = latest.data.record.payload;
          const nextInstalled = normalizeAddonIds((payload as AddonsPayload).installedIds);
          if (cancelled) return;
          setInstalledIds(nextInstalled);
          setStorageMode("core");
          setRecordId(latest.data.record.id);
          setAccountId(resolvedAccountId);
          setIsReady(true);
          return;
        }

        if (!isRecordNotFound(latest.error)) {
          throw new Error(latest.error);
        }

        const localInstalled = readLocalInstalledIds(resolvedAccountId);
        const legacyInstalled = readLegacyInstalledIds();
        const seedInstalled = localInstalled.length > 0
          ? localInstalled
          : legacyInstalled.length > 0
            ? legacyInstalled
            : DEFAULT_ENABLED_MODULE_IDS;

        const created = await createCoreRecord<AddonsPayload>({
          kind,
          payload: createPayload(resolvedAccountId, seedInstalled),
        });
        if (!created.ok) {
          throw new Error(created.error);
        }

        if (cancelled) return;
        setInstalledIds(normalizeAddonIds(created.data.record.payload.installedIds));
        setStorageMode("core");
        setRecordId(created.data.record.id);
        setAccountId(resolvedAccountId);
        setIsReady(true);

        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        const resolvedAccountId = await hashAccountId(userEmail).catch(() => "");
        const fallbackInstalled =
          resolvedAccountId && readLocalInstalledIds(resolvedAccountId).length > 0
            ? readLocalInstalledIds(resolvedAccountId)
            : readLegacyInstalledIds();

        if (cancelled) return;
        setInstalledIds(fallbackInstalled);
        setStorageMode("local");
        setRecordId("");
        setAccountId(resolvedAccountId);
        setIsReady(true);
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [isAuthReady, userEmail]);

  const persistInstalledIds = useCallback(async (nextInstalled: string[]) => {
    const normalized = normalizeAddonIds(nextInstalled);

    if (!accountId || storageMode === "local") {
      if (accountId) {
        writeLocalInstalledIds(accountId, normalized);
      } else {
        localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(normalized));
      }
      return;
    }

    const kind = `${CORE_KIND_PREFIX}${accountId}`;
    const payload = createPayload(accountId, normalized);

    if (recordId) {
      const updated = await updateCoreRecord<AddonsPayload>({
        id: recordId,
        kind,
        payload,
      });
      if (updated.ok) {
        setRecordId(updated.data.record.id);
        return;
      }
      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        return;
      }
    }

    const created = await createCoreRecord<AddonsPayload>({
      kind,
      payload,
    });
    if (created.ok) {
      setRecordId(created.data.record.id);
      return;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalInstalledIds(accountId, normalized);
      setStorageMode("local");
      setRecordId("");
    }
  }, [accountId, recordId, storageMode]);

  const install = useCallback((id: string) => {
    setInstalledIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = normalizeAddonIds([...prev, id]);
      void persistInstalledIds(next);
      return next;
    });
  }, [persistInstalledIds]);

  const uninstall = useCallback((id: string) => {
    setInstalledIds((prev) => {
      const next = prev.filter((item) => item !== id);
      void persistInstalledIds(next);
      return next;
    });
  }, [persistInstalledIds]);

  const toggle = useCallback((id: string) => {
    setInstalledIds((prev) => {
      const next = prev.includes(id)
        ? prev.filter((item) => item !== id)
        : [...prev, id];
      const normalized = normalizeAddonIds(next);
      void persistInstalledIds(normalized);
      return normalized;
    });
  }, [persistInstalledIds]);

  const reorderInstalledAddons = useCallback((nextInstalledIds: string[]) => {
    setInstalledIds((prev) => {
      const normalized = normalizeAddonIds(nextInstalledIds);
      if (normalized.length !== prev.length) return prev;

      const prevSet = new Set(prev);
      const containsSameIds = normalized.every((id) => prevSet.has(id));
      if (!containsSameIds) return prev;

      const unchanged = normalized.every((id, index) => id === prev[index]);
      if (unchanged) return prev;

      void persistInstalledIds(normalized);
      return normalized;
    });
  }, [persistInstalledIds]);

  const isInstalled = useCallback((id: string) => installedIds.includes(id), [installedIds]);
  const addonsById = useMemo(() => {
    const entries = MODULE_CATALOG.map((addon) => [addon.id, addon] as const);
    return new Map(entries);
  }, []);
  const installedAddons = useMemo(() => (
    installedIds
      .map((id) => addonsById.get(id))
      .filter((addon): addon is LifeSyncModuleCatalogItem => Boolean(addon))
  ), [addonsById, installedIds]);

  return (
    <AddonsContext.Provider
      value={{
        isReady,
        installedIds,
        install,
        uninstall,
        toggle,
        reorderInstalledAddons,
        isInstalled,
        installedAddons,
        allAddons: MODULE_CATALOG,
      }}
    >
      {children}
    </AddonsContext.Provider>
  );
}

export function useAddons() {
  const ctx = useContext(AddonsContext);
  if (!ctx) throw new Error("useAddons must be used within AddonsProvider");
  return ctx;
}
