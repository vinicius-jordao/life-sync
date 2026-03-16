import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  createCoreRecord,
  deleteCoreRecord,
  getLatestCoreRecord,
  listCoreRecords,
  updateCoreRecord,
} from "@/lib/core-client";
import { hashAccountId } from "@/features/finances/utils";

type StoredUser = {
  id: string;
  email: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
};

type StoredSession = {
  token: string;
  email: string;
  createdAt: string;
};

type StoredVaultKey = {
  vaultId: string;
  key: string;
  createdAt: string;
  updatedAt: string;
};

type AuthUsersPayload = {
  schemaVersion: 1;
  users: StoredUser[];
  updatedAt: string;
};

type AuthSessionPayload = {
  schemaVersion: 1;
  session: StoredSession | null;
  updatedAt: string;
};

type AuthKeysPayload = {
  schemaVersion: 1;
  keys: StoredVaultKey[];
  updatedAt: string;
};

type AuthStorageMode = "core" | "local";

type AuthResult = {
  ok: true;
} | {
  ok: false;
  message: string;
};

type AuthKeyResult = {
  ok: true;
  key: string;
  accountId: string;
} | {
  ok: false;
  message: string;
};

type AuthVault = {
  id: string;
  createdAt: string;
};

type AuthContextType = {
  isReady: boolean;
  isAuthenticated: boolean;
  userEmail: string | null;
  currentVaultKey: string | null;
  vaults: AuthVault[];
  loginWithKey: (key: string) => Promise<AuthResult>;
  createLoginKey: () => Promise<AuthKeyResult>;
  createCurrentVaultKey: () => Promise<AuthKeyResult>;
  switchVault: (vaultId: string) => Promise<AuthResult>;
  deleteVault: (vaultId: string) => Promise<AuthResult>;
  logout: () => void;
};

const USERS_KIND = "auth.users.v1:global";
const SESSION_KIND = "auth.session.v1:device";
const KEYS_KIND = "auth.keys.v1:device";
const STORAGE_USERS_KEY = "lifehub-auth-users";
const STORAGE_SESSION_KEY = "lifehub-auth-session";
const STORAGE_KEYS_KEY = "lifehub-auth-keys";
const PBKDF2_ITERATIONS = 120_000;
const LOGIN_KEY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOGIN_KEY_SEGMENT_SIZE = 4;
const LOGIN_KEY_SEGMENTS = 8;
const LOGIN_KEY_SEPARATOR = " ";

const AuthContext = createContext<AuthContextType | null>(null);

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function nowIso() {
  return new Date().toISOString();
}

function isRecordNotFound(error: string) {
  return error.includes("record-not-found");
}

function isCoreUnavailable(error: string) {
  return error.includes("core-unreachable") || error.includes("core-request-failed");
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomBase64(size: number) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return toBase64(bytes);
}

function randomLoginKeySegment(length: number) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let value = "";
  for (let index = 0; index < bytes.length; index += 1) {
    value += LOGIN_KEY_ALPHABET[bytes[index] % LOGIN_KEY_ALPHABET.length] ?? "2";
  }
  return value;
}

function generateLoginKey() {
  const segments = Array.from(
    { length: LOGIN_KEY_SEGMENTS },
    () => randomLoginKeySegment(LOGIN_KEY_SEGMENT_SIZE),
  );
  return `LSK1${LOGIN_KEY_SEPARATOR}${segments.join(LOGIN_KEY_SEPARATOR)}`;
}

function normalizeLoginKey(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function isValidCanonicalLoginKey(value: string) {
  return /^LSK1[A-Z0-9]{32}$/.test(value);
}

function formatCanonicalLoginKey(value: string) {
  if (!isValidCanonicalLoginKey(value)) return "";
  const body = value.slice(4);
  const segments = body.match(/.{1,4}/g) ?? [];
  return `LSK1${LOGIN_KEY_SEPARATOR}${segments.join(LOGIN_KEY_SEPARATOR)}`;
}

async function sha256Hex(value: string) {
  const subtle = crypto?.subtle;
  if (!subtle) {
    throw new Error("Encryption is not available in this environment.");
  }
  const encoder = new TextEncoder();
  const digest = await subtle.digest("SHA-256", encoder.encode(value));
  const bytes = new Uint8Array(digest);
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password: string, saltBase64: string) {
  const subtle = crypto?.subtle;
  if (!subtle) {
    throw new Error("Encryption is not available in this environment.");
  }

  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const bits = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: fromBase64(saltBase64),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256,
  );

  return toBase64(new Uint8Array(bits));
}

function normalizeUser(raw: unknown): StoredUser | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<StoredUser>;
  const id = String(value.id ?? "").trim();
  const email = normalizeEmail(String(value.email ?? ""));
  const salt = String(value.salt ?? "").trim();
  const passwordHash = String(value.passwordHash ?? "").trim();
  const createdAt = String(value.createdAt ?? "").trim();

  if (!id || !email || !salt || !passwordHash) return null;

  return {
    id,
    email,
    salt,
    passwordHash,
    createdAt: createdAt || nowIso(),
  };
}

function normalizeUsers(users: unknown): StoredUser[] {
  if (!Array.isArray(users)) return [];
  const list = users
    .map((item) => normalizeUser(item))
    .filter((item): item is StoredUser => Boolean(item));

  const seen = new Set<string>();
  const unique: StoredUser[] = [];
  for (const user of list) {
    if (seen.has(user.email)) continue;
    seen.add(user.email);
    unique.push(user);
  }
  return unique;
}

function normalizeSession(raw: unknown): StoredSession | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<StoredSession>;
  const email = normalizeEmail(String(value.email ?? ""));
  const token = String(value.token ?? "").trim();
  const createdAt = String(value.createdAt ?? "").trim();
  if (!email || !token) return null;
  return {
    email,
    token,
    createdAt: createdAt || nowIso(),
  };
}

function normalizeVaultKey(raw: unknown): StoredVaultKey | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<StoredVaultKey>;
  const vaultId = normalizeEmail(String(value.vaultId ?? ""));
  const canonicalLoginKey = normalizeLoginKey(String(value.key ?? ""));
  const key = formatCanonicalLoginKey(canonicalLoginKey);
  const createdAt = String(value.createdAt ?? "").trim();
  const updatedAt = String(value.updatedAt ?? "").trim();
  if (!vaultId || !key) return null;
  return {
    vaultId,
    key,
    createdAt: createdAt || nowIso(),
    updatedAt: updatedAt || nowIso(),
  };
}

function normalizeVaultKeys(raw: unknown): StoredVaultKey[] {
  if (!Array.isArray(raw)) return [];
  const normalized = raw
    .map((item) => normalizeVaultKey(item))
    .filter((item): item is StoredVaultKey => Boolean(item));

  const byVaultId = new Map<string, StoredVaultKey>();
  for (const item of normalized) {
    const previous = byVaultId.get(item.vaultId);
    if (!previous || item.updatedAt >= previous.updatedAt) {
      byVaultId.set(item.vaultId, item);
    }
  }

  return [...byVaultId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function normalizeUsersPayload(raw: unknown): AuthUsersPayload {
  if (!raw || typeof raw !== "object") {
    return {
      schemaVersion: 1,
      users: [],
      updatedAt: nowIso(),
    };
  }

  const value = raw as Partial<AuthUsersPayload>;
  return {
    schemaVersion: 1,
    users: normalizeUsers(value.users),
    updatedAt: typeof value.updatedAt === "string" && value.updatedAt ? value.updatedAt : nowIso(),
  };
}

function normalizeSessionPayload(raw: unknown): AuthSessionPayload {
  if (!raw || typeof raw !== "object") {
    return {
      schemaVersion: 1,
      session: null,
      updatedAt: nowIso(),
    };
  }

  const value = raw as Partial<AuthSessionPayload>;
  return {
    schemaVersion: 1,
    session: normalizeSession(value.session),
    updatedAt: typeof value.updatedAt === "string" && value.updatedAt ? value.updatedAt : nowIso(),
  };
}

function normalizeKeysPayload(raw: unknown): AuthKeysPayload {
  if (!raw || typeof raw !== "object") {
    return {
      schemaVersion: 1,
      keys: [],
      updatedAt: nowIso(),
    };
  }

  const value = raw as Partial<AuthKeysPayload>;
  return {
    schemaVersion: 1,
    keys: normalizeVaultKeys(value.keys),
    updatedAt: typeof value.updatedAt === "string" && value.updatedAt ? value.updatedAt : nowIso(),
  };
}

function createUsersPayload(users: StoredUser[]): AuthUsersPayload {
  return {
    schemaVersion: 1,
    users: normalizeUsers(users),
    updatedAt: nowIso(),
  };
}

function createSessionPayload(session: StoredSession | null): AuthSessionPayload {
  return {
    schemaVersion: 1,
    session: normalizeSession(session),
    updatedAt: nowIso(),
  };
}

function createKeysPayload(keys: StoredVaultKey[]): AuthKeysPayload {
  return {
    schemaVersion: 1,
    keys: normalizeVaultKeys(keys),
    updatedAt: nowIso(),
  };
}

function readLocalUsers(): StoredUser[] {
  try {
    const raw = localStorage.getItem(STORAGE_USERS_KEY);
    if (!raw) return [];
    return normalizeUsers(JSON.parse(raw));
  } catch {
    return [];
  }
}

function writeLocalUsers(users: StoredUser[]) {
  localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(normalizeUsers(users)));
}

function readLocalSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_SESSION_KEY);
    if (!raw) return null;
    return normalizeSession(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalSession(session: StoredSession | null) {
  if (!session) {
    localStorage.removeItem(STORAGE_SESSION_KEY);
    return;
  }
  localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(session));
}

function readLocalKeys(): StoredVaultKey[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS_KEY);
    if (!raw) return [];
    return normalizeVaultKeys(JSON.parse(raw));
  } catch {
    return [];
  }
}

function writeLocalKeys(keys: StoredVaultKey[]) {
  localStorage.setItem(STORAGE_KEYS_KEY, JSON.stringify(normalizeVaultKeys(keys)));
}

function clearLocalSession() {
  localStorage.removeItem(STORAGE_SESSION_KEY);
}

function upsertVaultKey(
  keys: StoredVaultKey[],
  vaultId: string,
  key: string,
) {
  const normalizedVaultId = normalizeEmail(vaultId);
  const canonicalLoginKey = normalizeLoginKey(key);
  const formattedKey = formatCanonicalLoginKey(canonicalLoginKey);
  if (!normalizedVaultId || !formattedKey) return normalizeVaultKeys(keys);

  const existing = keys.find((item) => item.vaultId === normalizedVaultId);
  const now = nowIso();

  const nextKeys = keys.filter((item) => item.vaultId !== normalizedVaultId);
  nextKeys.push({
    vaultId: normalizedVaultId,
    key: formattedKey,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
  return normalizeVaultKeys(nextKeys);
}

async function deleteVaultScopedRecords(vaultId: string) {
  const accountId = await hashAccountId(vaultId).catch(() => "");
  if (!accountId || accountId === "anon") return true;

  // Records are namespaced by account hash in `kind`; remove all matching kinds.
  for (let iteration = 0; iteration < 20; iteration += 1) {
    const listed = await listCoreRecords({ limit: 5000 });
    if (!listed.ok) {
      return isCoreUnavailable(listed.error);
    }

    const scopedRecords = listed.data.records.filter((record) => {
      if (!record || typeof record.kind !== "string") return false;
      return record.kind.includes(accountId);
    });

    if (scopedRecords.length === 0) {
      break;
    }

    for (const record of scopedRecords) {
      const removed = await deleteCoreRecord(record.id);
      if (!removed.ok && !isRecordNotFound(removed.error)) {
        return false;
      }
    }
  }

  if (typeof localStorage !== "undefined") {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (!key) continue;
      if (key.includes(accountId)) {
        localStorage.removeItem(key);
      }
    }
  }

  return true;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isReady, setIsReady] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [users, setUsers] = useState<StoredUser[]>([]);
  const [vaultKeys, setVaultKeys] = useState<StoredVaultKey[]>([]);
  const [storageMode, setStorageMode] = useState<AuthStorageMode>("core");
  const [usersRecordId, setUsersRecordId] = useState("");
  const [sessionRecordId, setSessionRecordId] = useState("");
  const [keysRecordId, setKeysRecordId] = useState("");

  const persistUsers = useCallback(async (nextUsers: StoredUser[]) => {
    const normalizedUsers = normalizeUsers(nextUsers);

    if (storageMode === "local") {
      writeLocalUsers(normalizedUsers);
      return true;
    }

    const payload = createUsersPayload(normalizedUsers);
    if (usersRecordId) {
      const updated = await updateCoreRecord<AuthUsersPayload>({
        id: usersRecordId,
        kind: USERS_KIND,
        payload,
      });
      if (updated.ok) {
        setUsersRecordId(updated.data.record.id);
        return true;
      }
      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        return false;
      }
    }

    const created = await createCoreRecord<AuthUsersPayload>({
      kind: USERS_KIND,
      payload,
    });
    if (created.ok) {
      setUsersRecordId(created.data.record.id);
      return true;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalUsers(normalizedUsers);
      setStorageMode("local");
      setUsersRecordId("");
      return true;
    }

    return false;
  }, [storageMode, usersRecordId]);

  const persistSession = useCallback(async (session: StoredSession | null) => {
    const normalizedSession = normalizeSession(session);

    if (storageMode === "local") {
      writeLocalSession(normalizedSession);
      return true;
    }

    const payload = createSessionPayload(normalizedSession);
    if (sessionRecordId) {
      const updated = await updateCoreRecord<AuthSessionPayload>({
        id: sessionRecordId,
        kind: SESSION_KIND,
        payload,
      });
      if (updated.ok) {
        setSessionRecordId(updated.data.record.id);
        return true;
      }
      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        return false;
      }
    }

    const created = await createCoreRecord<AuthSessionPayload>({
      kind: SESSION_KIND,
      payload,
    });
    if (created.ok) {
      setSessionRecordId(created.data.record.id);
      return true;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalSession(normalizedSession);
      setStorageMode("local");
      setSessionRecordId("");
      return true;
    }

    return false;
  }, [storageMode, sessionRecordId]);

  const persistKeys = useCallback(async (nextKeys: StoredVaultKey[]) => {
    const normalizedKeys = normalizeVaultKeys(nextKeys);

    if (storageMode === "local") {
      writeLocalKeys(normalizedKeys);
      return true;
    }

    const payload = createKeysPayload(normalizedKeys);
    if (keysRecordId) {
      const updated = await updateCoreRecord<AuthKeysPayload>({
        id: keysRecordId,
        kind: KEYS_KIND,
        payload,
      });
      if (updated.ok) {
        setKeysRecordId(updated.data.record.id);
        return true;
      }
      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        return false;
      }
    }

    const created = await createCoreRecord<AuthKeysPayload>({
      kind: KEYS_KIND,
      payload,
    });
    if (created.ok) {
      setKeysRecordId(created.data.record.id);
      return true;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalKeys(normalizedKeys);
      setStorageMode("local");
      setKeysRecordId("");
      return true;
    }

    return false;
  }, [storageMode, keysRecordId]);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setIsReady(false);

      const localUsers = readLocalUsers();
      const localSession = readLocalSession();
      const localKeys = readLocalKeys();

      try {
        let nextUsers: StoredUser[] = [];
        let nextUsersRecordId = "";

        const usersLatest = await getLatestCoreRecord<AuthUsersPayload>(USERS_KIND);
        if (usersLatest.ok) {
          nextUsers = normalizeUsersPayload(usersLatest.data.record.payload).users;
          nextUsersRecordId = usersLatest.data.record.id;
        } else if (isRecordNotFound(usersLatest.error)) {
          const seededUsers = localUsers;
          const createdUsers = await createCoreRecord<AuthUsersPayload>({
            kind: USERS_KIND,
            payload: createUsersPayload(seededUsers),
          });
          if (!createdUsers.ok) {
            throw new Error(createdUsers.error);
          }
          nextUsers = normalizeUsersPayload(createdUsers.data.record.payload).users;
          nextUsersRecordId = createdUsers.data.record.id;
        } else {
          throw new Error(usersLatest.error);
        }

        let nextSession: StoredSession | null = null;
        let nextSessionRecordId = "";

        const sessionLatest = await getLatestCoreRecord<AuthSessionPayload>(SESSION_KIND);
        if (sessionLatest.ok) {
          nextSession = normalizeSessionPayload(sessionLatest.data.record.payload).session;
          nextSessionRecordId = sessionLatest.data.record.id;
        } else if (isRecordNotFound(sessionLatest.error)) {
          const seededSession =
            localSession && nextUsers.some((item) => item.email === localSession.email)
              ? localSession
              : null;

          const createdSession = await createCoreRecord<AuthSessionPayload>({
            kind: SESSION_KIND,
            payload: createSessionPayload(seededSession),
          });
          if (!createdSession.ok) {
            throw new Error(createdSession.error);
          }
          nextSession = normalizeSessionPayload(createdSession.data.record.payload).session;
          nextSessionRecordId = createdSession.data.record.id;
        } else {
          throw new Error(sessionLatest.error);
        }

        let nextKeys: StoredVaultKey[] = [];
        let nextKeysRecordId = "";

        const keysLatest = await getLatestCoreRecord<AuthKeysPayload>(KEYS_KIND);
        if (keysLatest.ok) {
          nextKeys = normalizeKeysPayload(keysLatest.data.record.payload).keys;
          nextKeysRecordId = keysLatest.data.record.id;
        } else if (isRecordNotFound(keysLatest.error)) {
          const createdKeys = await createCoreRecord<AuthKeysPayload>({
            kind: KEYS_KIND,
            payload: createKeysPayload(localKeys),
          });
          if (!createdKeys.ok) {
            throw new Error(createdKeys.error);
          }
          nextKeys = normalizeKeysPayload(createdKeys.data.record.payload).keys;
          nextKeysRecordId = createdKeys.data.record.id;
        } else {
          throw new Error(keysLatest.error);
        }

        const validSession =
          nextSession && nextUsers.some((item) => item.email === nextSession.email)
            ? nextSession
            : null;

        if (cancelled) return;
        setUsers(nextUsers);
        setVaultKeys(nextKeys);
        setUsersRecordId(nextUsersRecordId);
        setSessionRecordId(nextSessionRecordId);
        setKeysRecordId(nextKeysRecordId);
        setStorageMode("core");
        setUserEmail(validSession?.email ?? null);
        setIsReady(true);

        localStorage.removeItem(STORAGE_USERS_KEY);
        localStorage.removeItem(STORAGE_SESSION_KEY);
        localStorage.removeItem(STORAGE_KEYS_KEY);
      } catch {
        if (cancelled) return;
        const validSession =
          localSession && localUsers.some((item) => item.email === localSession.email)
            ? localSession
            : null;
        if (!validSession) {
          clearLocalSession();
        }
        setUsers(localUsers);
        setVaultKeys(localKeys);
        setUserEmail(validSession?.email ?? null);
        setUsersRecordId("");
        setSessionRecordId("");
        setKeysRecordId("");
        setStorageMode("local");
        setIsReady(true);
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, []);

  const createLoginKey = useCallback(async (): Promise<AuthKeyResult> => {
    try {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const loginKey = generateLoginKey();
        const canonicalLoginKey = normalizeLoginKey(loginKey);
        const fingerprint = (await sha256Hex(canonicalLoginKey)).slice(0, 12);
        const accountId = `vault-${fingerprint}`;

        if (users.some((item) => item.email === accountId)) {
          continue;
        }

        const salt = randomBase64(16);
        const passwordHash = await hashPassword(canonicalLoginKey, salt);

        const newUser: StoredUser = {
          id: randomBase64(12),
          email: accountId,
          salt,
          passwordHash,
          createdAt: nowIso(),
        };

        const nextUsers = [...users, newUser];
        const usersSaved = await persistUsers(nextUsers);
        if (!usersSaved) {
          return { ok: false, message: "Failed to create key. Try again." };
        }

        const nextKeys = upsertVaultKey(vaultKeys, accountId, loginKey);
        const keysSaved = await persistKeys(nextKeys);
        if (!keysSaved) {
          writeLocalKeys(nextKeys);
        }

        setUsers(normalizeUsers(nextUsers));
        setVaultKeys(nextKeys);
        return { ok: true, key: loginKey, accountId };
      }

      return { ok: false, message: "Failed to create key. Try again." };
    } catch {
      return { ok: false, message: "Failed to create key. Try again." };
    }
  }, [users, vaultKeys, persistUsers, persistKeys]);

  const createCurrentVaultKey = useCallback(async (): Promise<AuthKeyResult> => {
    if (!userEmail) {
      return { ok: false, message: "No active vault selected." };
    }

    const currentUser = users.find((item) => item.email === userEmail);
    if (!currentUser) {
      return { ok: false, message: "Vault not found on this device." };
    }

    const existingKey = vaultKeys.find((item) => item.vaultId === currentUser.email)?.key ?? "";
    if (existingKey) {
      return { ok: true, key: existingKey, accountId: currentUser.email };
    }

    try {
      const loginKey = generateLoginKey();
      const canonicalLoginKey = normalizeLoginKey(loginKey);
      const salt = randomBase64(16);
      const passwordHash = await hashPassword(canonicalLoginKey, salt);

      const nextUsers = users.map((item) => {
        if (item.email !== currentUser.email) {
          return item;
        }

        return {
          ...item,
          salt,
          passwordHash,
        };
      });

      const usersSaved = await persistUsers(nextUsers);
      if (!usersSaved) {
        return { ok: false, message: "Failed to create secret words. Try again." };
      }

      const nextKeys = upsertVaultKey(vaultKeys, currentUser.email, loginKey);
      const keysSaved = await persistKeys(nextKeys);
      if (!keysSaved) {
        writeLocalKeys(nextKeys);
      }

      setUsers(normalizeUsers(nextUsers));
      setVaultKeys(nextKeys);
      return { ok: true, key: loginKey, accountId: currentUser.email };
    } catch {
      return { ok: false, message: "Failed to create secret words. Try again." };
    }
  }, [userEmail, users, vaultKeys, persistUsers, persistKeys]);

  const switchVault = useCallback(async (vaultId: string): Promise<AuthResult> => {
    const normalizedVaultId = normalizeEmail(vaultId);
    const target = users.find((item) => item.email === normalizedVaultId);
    if (!target) {
      return { ok: false, message: "Vault not found on this device." };
    }

    const nextSession: StoredSession = {
      token: randomBase64(24),
      email: target.email,
      createdAt: nowIso(),
    };
    const sessionSaved = await persistSession(nextSession);
    if (!sessionSaved) {
      return { ok: false, message: "Could not switch vault. Try again." };
    }

    setUserEmail(target.email);
    return { ok: true };
  }, [users, persistSession]);

  const deleteVault = useCallback(async (vaultId: string): Promise<AuthResult> => {
    const normalizedVaultId = normalizeEmail(vaultId);
    const exists = users.some((item) => item.email === normalizedVaultId);
    if (!exists) {
      return { ok: false, message: "Vault not found on this device." };
    }

    const nextUsers = users.filter((item) => item.email !== normalizedVaultId);
    const nextKeys = vaultKeys.filter((item) => item.vaultId !== normalizedVaultId);

    const usersSaved = await persistUsers(nextUsers);
    if (!usersSaved) {
      return { ok: false, message: "Could not delete vault. Try again." };
    }

    const keysSaved = await persistKeys(nextKeys);
    if (!keysSaved) {
      writeLocalKeys(nextKeys);
    }

    setUsers(normalizeUsers(nextUsers));
    setVaultKeys(nextKeys);

    if (userEmail === normalizedVaultId) {
      const fallbackVaultId = nextUsers[0]?.email ?? null;
      const nextSession = fallbackVaultId
        ? {
          token: randomBase64(24),
          email: fallbackVaultId,
          createdAt: nowIso(),
        }
        : null;

      const sessionSaved = await persistSession(nextSession);
      if (!sessionSaved) {
        return { ok: false, message: "Vault removed, but session update failed. Reload the app." };
      }

      setUserEmail(fallbackVaultId);
    }

    const scopedCleanupOk = await deleteVaultScopedRecords(normalizedVaultId);
    if (!scopedCleanupOk) {
      return { ok: false, message: "Vault deleted, but some records could not be cleaned." };
    }

    return { ok: true };
  }, [users, vaultKeys, userEmail, persistUsers, persistKeys, persistSession]);

  const loginWithKey = useCallback(async (key: string): Promise<AuthResult> => {
    const canonicalLoginKey = normalizeLoginKey(key);

    if (!isValidCanonicalLoginKey(canonicalLoginKey)) {
      return { ok: false, message: "Enter a valid login key." };
    }

    if (users.length === 0) {
      return {
        ok: false,
        message: "No vault was found in this app data yet. Your key may be correct, but this install does not know that vault.",
      };
    }

    try {
      for (const user of users) {
        const passwordHash = await hashPassword(canonicalLoginKey, user.salt);
        if (passwordHash !== user.passwordHash) {
          continue;
        }

        const nextSession: StoredSession = {
          token: randomBase64(24),
          email: user.email,
          createdAt: nowIso(),
        };
        const sessionSaved = await persistSession(nextSession);
        if (!sessionSaved) {
          return { ok: false, message: "Login failed. Try again." };
        }

        const nextKeys = upsertVaultKey(vaultKeys, user.email, canonicalLoginKey);
        const keysSaved = await persistKeys(nextKeys);
        if (!keysSaved) {
          writeLocalKeys(nextKeys);
        }
        setVaultKeys(nextKeys);

        setUserEmail(user.email);
        return { ok: true };
      }

      return { ok: false, message: "Key not recognized." };
    } catch {
      return { ok: false, message: "Login failed. Try again." };
    }
  }, [users, vaultKeys, persistSession, persistKeys]);

  const logout = useCallback(() => {
    setUserEmail(null);
    void persistSession(null);
  }, [persistSession]);

  const vaults = useMemo<AuthVault[]>(() => {
    return [...users]
      .map((user) => ({
        id: user.email,
        createdAt: user.createdAt,
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [users]);

  const currentVaultKey = useMemo(() => {
    if (!userEmail) return null;
    return vaultKeys.find((item) => item.vaultId === userEmail)?.key ?? null;
  }, [vaultKeys, userEmail]);

  const value = useMemo<AuthContextType>(() => {
    return {
      isReady,
      isAuthenticated: Boolean(userEmail),
      userEmail,
      currentVaultKey,
      vaults,
      loginWithKey,
      createLoginKey,
      createCurrentVaultKey,
      switchVault,
      deleteVault,
      logout,
    };
  }, [isReady, userEmail, currentVaultKey, vaults, loginWithKey, createLoginKey, createCurrentVaultKey, switchVault, deleteVault, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}
