import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import {
  createCoreRecord,
  getLatestCoreRecord,
  updateCoreRecord,
} from "@/lib/core-client";

type Theme = "light" | "dark";
type ThemeMode = Theme | "system";

type ThemeStorageMode = "core" | "local";

type ThemePayload = {
  schemaVersion: 1;
  mode: ThemeMode;
  updatedAt: string;
};

interface ThemeContextType {
  theme: Theme;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | null>(null);

const LEGACY_STORAGE_KEY = "lifehub-theme-mode";
const THEME_KIND = "settings.theme.v1:global";

function nowIso() {
  return new Date().toISOString();
}

function normalizeThemeMode(value: unknown): ThemeMode {
  if (value === "light" || value === "dark" || value === "system") {
    return value;
  }
  return "system";
}

function createPayload(mode: ThemeMode): ThemePayload {
  return {
    schemaVersion: 1,
    mode: normalizeThemeMode(mode),
    updatedAt: nowIso(),
  };
}

function readLegacyThemeMode() {
  try {
    const saved = localStorage.getItem(LEGACY_STORAGE_KEY);
    return normalizeThemeMode(saved);
  } catch {
    return "system";
  }
}

function isRecordNotFound(error: string) {
  return error.includes("record-not-found");
}

function isCoreUnavailable(error: string) {
  return error.includes("core-unreachable") || error.includes("core-request-failed");
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    if (typeof window === "undefined") {
      return "system";
    }
    return readLegacyThemeMode();
  });
  const [storageMode, setStorageMode] = useState<ThemeStorageMode>("core");
  const [recordId, setRecordId] = useState("");
  const [isHydrated, setIsHydrated] = useState(false);

  const [systemTheme, setSystemTheme] = useState<Theme>(() => {
    if (typeof window !== "undefined") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    return "light";
  });

  const theme: Theme = themeMode === "system" ? systemTheme : themeMode;

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const legacyThemeMode = readLegacyThemeMode();
      try {
        const latest = await getLatestCoreRecord<ThemePayload>(THEME_KIND);
        if (latest.ok) {
          const nextMode = normalizeThemeMode(latest.data.record.payload?.mode);
          if (cancelled) return;
          setThemeMode(nextMode);
          setRecordId(latest.data.record.id);
          setStorageMode("core");
          setIsHydrated(true);
          localStorage.removeItem(LEGACY_STORAGE_KEY);
          return;
        }

        if (!isRecordNotFound(latest.error)) {
          throw new Error(latest.error);
        }

        const created = await createCoreRecord<ThemePayload>({
          kind: THEME_KIND,
          payload: createPayload(legacyThemeMode),
        });
        if (!created.ok) {
          throw new Error(created.error);
        }

        if (cancelled) return;
        setThemeMode(normalizeThemeMode(created.data.record.payload?.mode));
        setRecordId(created.data.record.id);
        setStorageMode("core");
        setIsHydrated(true);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        if (cancelled) return;
        setThemeMode(legacyThemeMode);
        setStorageMode("local");
        setRecordId("");
        setIsHydrated(true);
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? "dark" : "light");
    };

    setSystemTheme(mediaQuery.matches ? "dark" : "light");
    mediaQuery.addEventListener("change", onChange);
    return () => mediaQuery.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(theme);
  }, [theme]);

  useEffect(() => {
    if (!isHydrated) return;
    if (storageMode === "local") {
      localStorage.setItem(LEGACY_STORAGE_KEY, themeMode);
      return;
    }

    let cancelled = false;

    async function persist() {
      const payload = createPayload(themeMode);

      if (recordId) {
        const updated = await updateCoreRecord<ThemePayload>({
          id: recordId,
          kind: THEME_KIND,
          payload,
        });
        if (updated.ok) {
          if (cancelled) return;
          setRecordId(updated.data.record.id);
          return;
        }
        if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
          return;
        }
      }

      const created = await createCoreRecord<ThemePayload>({
        kind: THEME_KIND,
        payload,
      });
      if (created.ok) {
        if (cancelled) return;
        setRecordId(created.data.record.id);
        return;
      }

      if (isCoreUnavailable(created.error)) {
        if (cancelled) return;
        localStorage.setItem(LEGACY_STORAGE_KEY, themeMode);
        setStorageMode("local");
        setRecordId("");
      }
    }

    void persist();

    return () => {
      cancelled = true;
    };
  }, [isHydrated, storageMode, recordId, themeMode]);

  const toggleTheme = () => {
    setThemeMode((mode) => {
      const baseTheme = mode === "system" ? systemTheme : mode;
      return baseTheme === "dark" ? "light" : "dark";
    });
  };

  return (
    <ThemeContext.Provider value={{ theme, themeMode, setThemeMode, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
