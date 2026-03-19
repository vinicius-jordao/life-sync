export type CoreHealth = {
  status: string;
  mode: string;
  encryption: string;
  sync: string;
  coreVersion: string;
  currentTime: string;
  deviceScoped: boolean;
};

export type CoreRecord<TPayload = unknown> = {
  id: string;
  kind: string;
  payload: TPayload;
  createdAt: string;
  updatedAt: string;
};

export type FinanceAttachmentMeta = {
  attachmentId: string;
  accountId: string;
  versionId: string;
  obligationKey: string;
  item: string;
  amount: number;
  paidDate: string;
  plannedDate: string;
  fileName: string;
  mimeType: string;
  size: number;
  sha256: string;
  relativePath: string;
  uploadedAt: string;
};

export type FinanceAttachmentRecord = {
  recordId: string;
  meta: FinanceAttachmentMeta;
};

export type AppleReminderPriority = "low" | "medium" | "high";

export type AppleReminderItem = {
  id: string;
  title: string;
  notes: string;
  list: string;
  dueDate: string;
  remindAt: string;
  completed: boolean;
  completedAt: string;
  priority: AppleReminderPriority;
  createdAt: string;
  updatedAt: string;
};

export type CoreDatabaseColumn = {
  name: string;
  type: string;
  notNull: boolean;
  defaultValue: string;
  primaryKey: boolean;
};

export type CoreDatabaseIndex = {
  name: string;
  unique: boolean;
  origin: string;
};

export type CoreDatabaseTable = {
  name: string;
  rowCount: number;
  columns: CoreDatabaseColumn[];
  indexes: CoreDatabaseIndex[];
};

export type CoreDatabaseSchema = {
  storage: string;
  dataDir: string;
  databasePath: string;
  generatedAt: string;
  tables: CoreDatabaseTable[];
};

export type CoreMeta = {
  url: string;
  port: string;
  managed: boolean;
  runtime: string;
};

export type AppUpdateState = "idle" | "checking" | "available" | "unavailable" | "error" | "disabled";

export type AppUpdateStatus = {
  state: AppUpdateState;
  configured: boolean;
  currentVersion: string;
  latestVersion: string;
  downloadUrl: string;
  notes: string;
  publishedAt: string;
  checkedAt: string;
  channel: string;
  manifestUrl: string;
  error: string;
};

export type CoreSyncMode = "peer-http" | "relay";

export type CoreSyncConfig = {
  syncMode: CoreSyncMode;
  enabled: boolean;
  peerUrl: string;
  relayUrl: string;
  deviceId: string;
  token: string;
  intervalSeconds: number;
  updatedAt: string;
};

export type CoreSyncStatus = {
  running: boolean;
  lastRunAt: string;
  lastSuccessAt: string;
  lastError: string;
  lastTrigger: string;
  lastImportedInserted: number;
  lastImportedUpdated: number;
  lastImportedSkipped: number;
  lastImportedFailed: number;
  lastImportedAttachments: number;
  lastPushedRecords: number;
  lastPushedAttachments: number;
  lastPulledMessages: number;
  lastAckedMessages: number;
};

export type CoreHealthResult =
  | { ok: true; data: CoreHealth }
  | { ok: false; error: string };

export type CoreResult<TData> =
  | { ok: true; data: TData }
  | { ok: false; error: string };

const fallbackCoreUrl = import.meta.env.VITE_CORE_URL ?? "http://127.0.0.1:43123";

function asError(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

async function parseJSONOrThrow(response: Response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = payload && typeof payload.error === "string" ? payload.error : `core-request-failed:${response.status}`;
    throw new Error(code);
  }
  return payload;
}

async function fileToBase64(file: File) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary);
}

export async function getCoreHealth(): Promise<CoreHealthResult> {
  if (typeof window !== "undefined" && window.lifehubCore?.getHealth) {
    return window.lifehubCore.getHealth();
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/health`);
    if (!response.ok) {
      return { ok: false, error: `core-request-failed:${response.status}` };
    }

    const data = (await response.json()) as CoreHealth;
    return { ok: true, data };
  } catch {
    return { ok: false, error: "core-unreachable" };
  }
}

export async function getCoreDatabaseSchema(): Promise<CoreResult<CoreDatabaseSchema>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getDatabaseSchema) {
    return window.lifehubCore.getDatabaseSchema();
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/db/schema`);
    const payload = (await parseJSONOrThrow(response)) as CoreDatabaseSchema;
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function getCoreMeta(): Promise<CoreResult<CoreMeta>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getMeta) {
    try {
      const data = await window.lifehubCore.getMeta();
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: asError(error, "core-unreachable") };
    }
  }

  const url = fallbackCoreUrl;
  const port = url.split(":").at(-1) ?? "";
  return {
    ok: true,
    data: {
      url,
      port,
      managed: false,
      runtime: "web",
    },
  };
}

function defaultAppUpdateStatus(): AppUpdateStatus {
  return {
    state: "disabled",
    configured: false,
    currentVersion: "web",
    latestVersion: "",
    downloadUrl: "",
    notes: "",
    publishedAt: "",
    checkedAt: "",
    channel: "stable",
    manifestUrl: "",
    error: "",
  };
}

export async function getAppUpdateStatus(): Promise<CoreResult<AppUpdateStatus>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getAppUpdateStatus) {
    return window.lifehubCore.getAppUpdateStatus() as Promise<CoreResult<AppUpdateStatus>>;
  }

  return {
    ok: true,
    data: defaultAppUpdateStatus(),
  };
}

export async function checkForAppUpdates(): Promise<CoreResult<AppUpdateStatus>> {
  if (typeof window !== "undefined" && window.lifehubCore?.checkForAppUpdates) {
    return window.lifehubCore.checkForAppUpdates() as Promise<CoreResult<AppUpdateStatus>>;
  }

  return {
    ok: true,
    data: defaultAppUpdateStatus(),
  };
}

export async function openAppUpdateDownload(): Promise<CoreResult<{ opened: boolean }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.openAppUpdateDownload) {
    return window.lifehubCore.openAppUpdateDownload() as Promise<CoreResult<{ opened: boolean }>>;
  }

  return {
    ok: false,
    error: "app-update-download-unsupported",
  };
}

export async function listCoreRecords<TPayload = unknown>(input: { kind?: string; limit?: number }): Promise<CoreResult<{ records: CoreRecord<TPayload>[]; count: number }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.listRecords) {
    return window.lifehubCore.listRecords(input) as Promise<CoreResult<{ records: CoreRecord<TPayload>[]; count: number }>>;
  }

  try {
    const params = new URLSearchParams();
    if (input.kind) params.set("kind", input.kind);
    if (input.limit) params.set("limit", String(input.limit));
    const query = params.toString();
    const response = await fetch(`${fallbackCoreUrl}/records${query ? `?${query}` : ""}`);
    const payload = (await parseJSONOrThrow(response)) as { records: CoreRecord<TPayload>[]; count: number };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function getLatestCoreRecord<TPayload = unknown>(kind: string): Promise<CoreResult<{ record: CoreRecord<TPayload> }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getRecordLatest) {
    return window.lifehubCore.getRecordLatest({ kind }) as Promise<CoreResult<{ record: CoreRecord<TPayload> }>>;
  }

  try {
    const params = new URLSearchParams({ kind });
    const response = await fetch(`${fallbackCoreUrl}/records/latest?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as { record: CoreRecord<TPayload> };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function createCoreRecord<TPayload = unknown>(input: { kind: string; payload: TPayload }): Promise<CoreResult<{ record: CoreRecord<TPayload> }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.createRecord) {
    return window.lifehubCore.createRecord(input) as Promise<CoreResult<{ record: CoreRecord<TPayload> }>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/records`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = (await parseJSONOrThrow(response)) as { record: CoreRecord<TPayload> };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function updateCoreRecord<TPayload = unknown>(input: { id: string; kind: string; payload: TPayload }): Promise<CoreResult<{ record: CoreRecord<TPayload> }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.updateRecord) {
    return window.lifehubCore.updateRecord(input) as Promise<CoreResult<{ record: CoreRecord<TPayload> }>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/records/${encodeURIComponent(input.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: input.kind, payload: input.payload }),
    });
    const payload = (await parseJSONOrThrow(response)) as { record: CoreRecord<TPayload> };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function deleteCoreRecord(id: string): Promise<CoreResult<{ ok: boolean }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.deleteRecord) {
    return window.lifehubCore.deleteRecord({ id }) as Promise<CoreResult<{ ok: boolean }>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/records/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function listFinanceAttachments(input: { accountId: string; versionId: string; month?: string; q?: string; mode?: string }): Promise<CoreResult<{ records: FinanceAttachmentRecord[]; count: number }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.listFinanceAttachments) {
    return window.lifehubCore.listFinanceAttachments(input) as Promise<CoreResult<{ records: FinanceAttachmentRecord[]; count: number }>>;
  }

  try {
    const params = new URLSearchParams({
      accountId: input.accountId,
      versionId: input.versionId,
    });
    if (input.month) params.set("month", input.month);
    if (input.q) params.set("q", input.q);
    if (input.mode) params.set("mode", input.mode);

    const response = await fetch(`${fallbackCoreUrl}/finance/attachments?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as { records: FinanceAttachmentRecord[]; count: number };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function uploadFinanceAttachment(input: {
  accountId: string;
  versionId: string;
  obligationKey?: string;
  item?: string;
  amount?: number;
  paidDate?: string;
  plannedDate?: string;
  file: File;
}): Promise<CoreResult<{ record: FinanceAttachmentRecord }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.uploadFinanceAttachment) {
    try {
      const fileBase64 = await fileToBase64(input.file);
      return window.lifehubCore.uploadFinanceAttachment({
        accountId: input.accountId,
        versionId: input.versionId,
        obligationKey: input.obligationKey,
        item: input.item,
        amount: input.amount,
        paidDate: input.paidDate,
        plannedDate: input.plannedDate,
        fileName: input.file.name,
        fileType: input.file.type,
        fileBase64,
      }) as Promise<CoreResult<{ record: FinanceAttachmentRecord }>>;
    } catch (error) {
      return { ok: false, error: asError(error, "core-unreachable") };
    }
  }

  try {
    const formData = new FormData();
    formData.set("accountId", input.accountId);
    formData.set("versionId", input.versionId);
    if (input.obligationKey) formData.set("obligationKey", input.obligationKey);
    if (input.item) formData.set("item", input.item);
    if (typeof input.amount === "number") formData.set("amount", String(input.amount));
    if (input.paidDate) formData.set("paidDate", input.paidDate);
    if (input.plannedDate) formData.set("plannedDate", input.plannedDate);
    formData.set("file", input.file);

    const response = await fetch(`${fallbackCoreUrl}/finance/attachments`, {
      method: "POST",
      body: formData,
    });
    const payload = (await parseJSONOrThrow(response)) as { record: FinanceAttachmentRecord };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function deleteFinanceAttachment(input: { attachmentId: string; accountId: string; versionId: string }): Promise<CoreResult<{ ok: boolean }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.deleteFinanceAttachment) {
    return window.lifehubCore.deleteFinanceAttachment(input) as Promise<CoreResult<{ ok: boolean }>>;
  }

  try {
    const params = new URLSearchParams({
      accountId: input.accountId,
      versionId: input.versionId,
    });
    const response = await fetch(`${fallbackCoreUrl}/finance/attachments/${encodeURIComponent(input.attachmentId)}?${params.toString()}`, {
      method: "DELETE",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function getFinanceAttachmentDownloadUrl(input: { attachmentId: string; accountId: string; versionId: string }): Promise<CoreResult<{ url: string }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getFinanceAttachmentDownloadUrl) {
    const response = await window.lifehubCore.getFinanceAttachmentDownloadUrl(input);
    if (response.ok) {
      return { ok: true, data: { url: response.data } };
    }
    return { ok: false, error: response.error };
  }

  const params = new URLSearchParams({
    accountId: input.accountId,
    versionId: input.versionId,
  });
  return {
    ok: true,
    data: { url: `${fallbackCoreUrl}/finance/attachments/${encodeURIComponent(input.attachmentId)}/download?${params.toString()}` },
  };
}

export async function syncAppleReminders(): Promise<CoreResult<{ reminders: AppleReminderItem[]; count: number }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.syncAppleReminders) {
    return window.lifehubCore.syncAppleReminders() as Promise<CoreResult<{ reminders: AppleReminderItem[]; count: number }>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/integrations/apple-reminders/sync`);
    const payload = (await parseJSONOrThrow(response)) as { reminders: AppleReminderItem[]; count: number };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function getCoreSyncConfig(): Promise<CoreResult<CoreSyncConfig>> {
  try {
    const response = await fetch(`${fallbackCoreUrl}/sync/config`);
    const payload = (await parseJSONOrThrow(response)) as { config: CoreSyncConfig };
    return { ok: true, data: payload.config };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function updateCoreSyncConfig(input: CoreSyncConfig): Promise<CoreResult<CoreSyncConfig>> {
  try {
    const response = await fetch(`${fallbackCoreUrl}/sync/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = (await parseJSONOrThrow(response)) as { config: CoreSyncConfig };
    return { ok: true, data: payload.config };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function getCoreSyncStatus(): Promise<CoreResult<CoreSyncStatus>> {
  try {
    const response = await fetch(`${fallbackCoreUrl}/sync/status`);
    const payload = (await parseJSONOrThrow(response)) as { status: CoreSyncStatus };
    return { ok: true, data: payload.status };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function runCoreSync(): Promise<CoreResult<{ ok: boolean; status?: CoreSyncStatus }>> {
  try {
    const response = await fetch(`${fallbackCoreUrl}/sync/run`, {
      method: "POST",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean; status?: CoreSyncStatus };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}
