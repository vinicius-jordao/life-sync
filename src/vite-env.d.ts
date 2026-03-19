/// <reference types="vite/client" />

type CoreHealthPayload = {
  status: string;
  mode: string;
  encryption: string;
  sync: string;
  coreVersion: string;
  currentTime: string;
  deviceScoped: boolean;
};

type CoreHealthResult =
  | { ok: true; data: CoreHealthPayload }
  | { ok: false; error: string };

type CoreDatabaseSchemaPayload = {
  storage: string;
  dataDir: string;
  databasePath: string;
  generatedAt: string;
  tables: Array<{
    name: string;
    rowCount: number;
    columns: Array<{
      name: string;
      type: string;
      notNull: boolean;
      defaultValue: string;
      primaryKey: boolean;
    }>;
    indexes: Array<{
      name: string;
      unique: boolean;
      origin: string;
    }>;
  }>;
};

type AppUpdateStatusPayload = {
  state: "idle" | "checking" | "available" | "unavailable" | "error" | "disabled";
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

interface Window {
  lifehubCore?: {
    getAppUpdateStatus: () => Promise<{ ok: true; data: AppUpdateStatusPayload } | { ok: false; error: string }>;
    checkForAppUpdates: () => Promise<{ ok: true; data: AppUpdateStatusPayload } | { ok: false; error: string }>;
    openAppUpdateDownload: () => Promise<{ ok: true; data: { opened: boolean } } | { ok: false; error: string }>;
    getHealth: () => Promise<CoreHealthResult>;
    getDatabaseSchema: () => Promise<{ ok: true; data: CoreDatabaseSchemaPayload } | { ok: false; error: string }>;
    listRecords: (input?: { kind?: string; limit?: number }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getRecordLatest: (input: { kind: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    createRecord: (input: { kind: string; payload: unknown }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    updateRecord: (input: { id: string; kind: string; payload: unknown }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    deleteRecord: (input: { id: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    listFinanceAttachments: (input: { accountId: string; versionId: string; month?: string; q?: string; mode?: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    uploadFinanceAttachment: (input: { accountId: string; versionId: string; obligationKey?: string; item?: string; amount?: number; paidDate?: string; plannedDate?: string; fileName: string; fileType: string; fileBase64: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    deleteFinanceAttachment: (input: { attachmentId: string; accountId: string; versionId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getFinanceAttachmentDownloadUrl: (input: { attachmentId: string; accountId: string; versionId: string }) => Promise<{ ok: true; data: string } | { ok: false; error: string }>;
    syncAppleReminders: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getMeta: () => Promise<{
      url: string;
      port: string;
      managed: boolean;
      runtime: string;
    }>;
  };
}
