import { app, BrowserWindow, ipcMain } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createDesktopUpdateService } from "./app-update.js";

type CoreHealth = {
  status: string;
  mode: string;
  encryption: string;
  sync: string;
  coreVersion: string;
  currentTime: string;
  deviceScoped: boolean;
};

type CoreRecord = {
  id: string;
  kind: string;
  payload: unknown;
  createdAt: string;
  updatedAt: string;
};

type CoreDatabaseSchema = {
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

type RecordMutation = {
  kind: string;
  payload: unknown;
};

type UploadAttachmentInput = {
  accountId: string;
  versionId: string;
  obligationKey?: string;
  item?: string;
  amount?: number;
  paidDate?: string;
  plannedDate?: string;
  fileName: string;
  fileType: string;
  fileBase64: string;
};

type FilesConfig = {
  schemaVersion: number;
  accountId: string;
  maxUploadBytes: number;
  updatedAt: string;
};

type FileItemMeta = {
  fileId: string;
  accountId: string;
  folderId: string;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  tags: string[];
  favorite: boolean;
  relativePath: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string;
  deletedByCascadeRootId: string;
};

type FileFolderMeta = {
  folderId: string;
  accountId: string;
  name: string;
  parentId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string;
  deletedByCascadeRootId: string;
};

type UploadFileInput = {
  accountId: string;
  folderId?: string;
  tags?: string[];
  favorite?: boolean;
  fileName: string;
  fileType: string;
  fileBase64: string;
};

type AWSConnectionSummary = {
  id: string;
  label: string;
  expectedAccountId: string;
  resolvedAccountId: string;
  primaryRegion: string;
  authMode: "access_keys";
  connectionStatus: "unknown" | "valid" | "invalid";
  callerArn: string;
  userId: string;
  lastValidatedAt: string;
  lastValidationError: string;
  accessKeyIdLast4: string;
  createdAt: string;
  updatedAt: string;
};

type AWSConnectionUpsertInput = {
  accountId: string;
  label: string;
  expectedAccountId?: string;
  primaryRegion: string;
  accessKeyId?: string;
  secretAccessKey?: string;
};

type AWSEC2InstanceSummary = {
  connectionId: string;
  connectionLabel: string;
  instanceId: string;
  name: string;
  state: string;
  instanceType: string;
  availabilityZone: string;
  privateIpAddress: string;
  publicIpAddress: string;
  vpcId: string;
  subnetId: string;
  architecture: string;
  platform: string;
  launchTime: string;
};

type AWSEC2ImagePreset = {
  id: string;
  label: string;
  description: string;
  amiId: string;
  architecture: string;
  platform: string;
  rootDeviceName: string;
  rootVolumeSizeGiB: number;
  rootVolumeType: string;
};

type AWSEC2InstanceTypeOption = {
  value: string;
  label: string;
  summary: string;
  architecture: string;
  hourlyPriceUSD?: number;
};

type AWSEC2KeyPairOption = {
  keyName: string;
  keyType: string;
  fingerprint: string;
};

type AWSEC2VpcOption = {
  vpcId: string;
  name: string;
  cidrBlock: string;
  isDefault: boolean;
};

type AWSEC2SubnetOption = {
  subnetId: string;
  vpcId: string;
  name: string;
  availabilityZone: string;
  cidrBlock: string;
  mapPublicIpOnLaunch: boolean;
};

type AWSEC2SecurityGroupOption = {
  groupId: string;
  vpcId: string;
  groupName: string;
  description: string;
};

type AWSEC2TagInput = {
  key: string;
  value: string;
};

type AWSEC2LaunchOptions = {
  connection: AWSConnectionSummary;
  region: string;
  imagePresets: AWSEC2ImagePreset[];
  instanceTypes: AWSEC2InstanceTypeOption[];
  keyPairs: AWSEC2KeyPairOption[];
  vpcs: AWSEC2VpcOption[];
  subnets: AWSEC2SubnetOption[];
  securityGroups: AWSEC2SecurityGroupOption[];
  missingRequirements: string[];
  warnings: string[];
};

type AWSEC2LaunchDraft = {
  accountId: string;
  connectionId: string;
  name: string;
  imagePresetId?: string;
  customAmiId?: string;
  instanceType: string;
  keyName: string;
  vpcId: string;
  subnetId: string;
  securityGroupIds: string[];
  assignPublicIp?: boolean;
  rootVolumeSizeGiB?: number;
  rootVolumeType?: string;
  deleteOnTermination?: boolean;
  additionalTags?: AWSEC2TagInput[];
};

type AWSEC2LaunchValidationResult = {
  connection: AWSConnectionSummary;
  region: string;
  warnings: string[];
  summary: {
    name: string;
    region: string;
    imageLabel: string;
    resolvedAmiId: string;
    instanceType: string;
    keyName: string;
    vpcId: string;
    subnetId: string;
    securityGroupIds: string[];
    assignPublicIp: boolean;
    rootVolumeSizeGiB: number;
    rootVolumeType: string;
    deleteOnTermination: boolean;
    tags: AWSEC2TagInput[];
  };
};

type AWSEC2LaunchResult = {
  reservationId: string;
  instanceId: string;
  instance: AWSEC2InstanceSummary;
};

type AppleReminderPriority = "low" | "medium" | "high";

type AppleReminderItem = {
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

type AppleRemindersSyncPayload = {
  reminders: AppleReminderItem[];
  count: number;
};

type MacOSPortEntry = {
  protocol: "tcp" | "udp";
  port: number;
  processName: string;
  pid: number;
  user: string;
  host: string;
  state: string;
  endpoint: string;
};

type MacOSPortsPayload = {
  ports: MacOSPortEntry[];
  count: number;
  generatedAt: string;
};

type MacOSUsagePayload = {
  cpu: {
    userPct: number;
    sysPct: number;
    idlePct: number;
    usedPct: number;
    loadAverage1: number;
    loadAverage5: number;
    loadAverage15: number;
  };
  memory: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPct: number;
  };
  gpu: {
    available: boolean;
    model: string;
    cores: number;
    utilizationPct: number;
    rendererUtilizationPct: number;
    tilerUtilizationPct: number;
    memoryInUseBytes: number;
  };
  network: {
    primaryInterface: string;
    rxBytes: number;
    txBytes: number;
  };
  storage: {
    mountPoint: string;
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    usedPct: number;
  };
  warnings: string[];
  generatedAt: string;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = !app.isPackaged;
const corePort = process.env.LIFEHUB_CORE_PORT ?? "43123";
const coreUrl = `http://127.0.0.1:${corePort}`;
const desktopUpdateService = createDesktopUpdateService({ isDev });

let mainWindow: BrowserWindow | null = null;
let coreProcess: ChildProcessWithoutNullStreams | null = null;

function resolveBundledCorePath() {
  return path.join(process.resourcesPath, "core", "lifesync-core");
}

async function fetchCoreJSON<T>(endpoint: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${coreUrl}${endpoint}`, init);
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof (payload as { error?: unknown }).error === "string"
        ? (payload as { error: string }).error
        : `core-request-failed:${response.status}`;
    throw new Error(code);
  }
  return payload as T;
}

function toBase64Bytes(raw: string) {
  return Uint8Array.from(Buffer.from(raw, "base64"));
}

function toApplePriority(value: unknown): AppleReminderPriority {
  if (value === "high" || value === "low") return value;
  return "medium";
}

function fallbackAppleReminderId(parts: string[]) {
  const base = parts.map((part) => part.trim()).filter(Boolean).join("|");
  if (!base) {
    return `apple-${Date.now()}`;
  }

  let hash = 0;
  for (let index = 0; index < base.length; index += 1) {
    hash = (hash * 31 + base.charCodeAt(index)) >>> 0;
  }
  return `apple-${hash.toString(16).padStart(8, "0")}`;
}

function normalizeAppleRemindersPayload(value: unknown): AppleRemindersSyncPayload {
  const source = (
    typeof value === "object" &&
    value !== null &&
    "reminders" in value &&
    Array.isArray((value as { reminders?: unknown }).reminders)
  )
    ? (value as { reminders: unknown[] }).reminders
    : [];

  const reminders: AppleReminderItem[] = source.map((item) => {
    const raw = (item && typeof item === "object") ? (item as Record<string, unknown>) : {};
    const notes = String(raw.notes ?? "").trim();
    const list = String(raw.list ?? "").trim() || "Reminders";
    const dueDate = String(raw.dueDate ?? "").trim();
    const remindAt = String(raw.remindAt ?? "").trim();
    const title = String(raw.title ?? "").trim() || notes || "Untitled reminder";
    const id = String(raw.id ?? "").trim() || fallbackAppleReminderId([list, title, dueDate, remindAt, notes]);

    return {
      id,
      title,
      notes,
      list,
      dueDate,
      remindAt,
      completed: Boolean(raw.completed),
      completedAt: String(raw.completedAt ?? "").trim(),
      priority: toApplePriority(raw.priority),
      createdAt: String(raw.createdAt ?? "").trim(),
      updatedAt: String(raw.updatedAt ?? "").trim(),
    };
  });

  return {
    reminders,
    count: reminders.length,
  };
}

function runAppleRemindersSync() {
  const script = `
function toIso(value) {
  try {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    return date.toISOString();
  } catch (error) {
    return "";
  }
}

function toLocalDate(value) {
  try {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    var year = date.getFullYear();
    var month = String(date.getMonth() + 1).padStart(2, "0");
    var day = String(date.getDate()).padStart(2, "0");
    return String(year) + "-" + month + "-" + day;
  } catch (error) {
    return "";
  }
}

function toPriority(value) {
  var numeric = Number(value);
  if (!isFinite(numeric) || numeric <= 0) return "medium";
  if (numeric <= 3) return "high";
  if (numeric >= 7) return "low";
  return "medium";
}

function safeString(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

function run() {
  var remindersApp = Application("Reminders");
  var lists = remindersApp.lists();
  var rows = [];

  for (var listIndex = 0; listIndex < lists.length; listIndex += 1) {
    var list = lists[listIndex];
    var listName = safeString(list.name());
    var reminders = list.reminders();

    for (var reminderIndex = 0; reminderIndex < reminders.length; reminderIndex += 1) {
      var reminder = reminders[reminderIndex];

      rows.push({
        id: safeString(reminder.id()),
        title: safeString(reminder.name()),
        notes: safeString(reminder.body()),
        list: listName || "Reminders",
        dueDate: toLocalDate(reminder.dueDate()),
        remindAt: toIso(reminder.remindMeDate()),
        completed: Boolean(reminder.completed()),
        completedAt: toIso(reminder.completionDate()),
        priority: toPriority(reminder.priority()),
        createdAt: toIso(reminder.creationDate()),
        updatedAt: toIso(reminder.modificationDate()),
      });
    }
  }

  return JSON.stringify({ reminders: rows, count: rows.length });
}
`;

  return new Promise<AppleRemindersSyncPayload>((resolve, reject) => {
    const child = spawn("osascript", ["-l", "JavaScript", "-e", script], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `apple-reminders-sync-failed:${code}`));
        return;
      }

      try {
        const parsed = JSON.parse(stdout.trim() || "{}");
        resolve(normalizeAppleRemindersPayload(parsed));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("apple-reminders-parse-failed"));
      }
    });
  });
}

function startCoreProcess() {
  if (process.env.LIFEHUB_SKIP_MANAGED_CORE === "1") {
    return;
  }

  if (isDev) {
    const coreCwd = path.join(process.cwd(), "core");
    coreProcess = spawn("go", ["run", "."], {
      cwd: coreCwd,
      env: {
        ...process.env,
        LIFEHUB_CORE_PORT: corePort,
      },
      stdio: "pipe",
    });
  } else {
    const bundledCorePath = resolveBundledCorePath();
    coreProcess = spawn(bundledCorePath, [], {
      env: {
        ...process.env,
        LIFEHUB_CORE_PORT: corePort,
      },
      stdio: "pipe",
    });
  }

  coreProcess.stdout.on("data", (chunk) => {
    process.stdout.write(`[core] ${chunk}`);
  });

  coreProcess.stderr.on("data", (chunk) => {
    process.stderr.write(`[core] ${chunk}`);
  });

  coreProcess.on("error", (error) => {
    console.error("Failed to start managed core process:", error);
  });

  coreProcess.on("exit", (code, signal) => {
    console.log(`Core process exited (code=${code} signal=${signal})`);
    coreProcess = null;
  });
}

function stopCoreProcess() {
  if (!coreProcess) {
    return;
  }

  coreProcess.kill("SIGTERM");
  coreProcess = null;
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: "LifeSync",
    autoHideMenuBar: true,
    backgroundColor: "white",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  if (isDev) {
    const devServerUrl = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:8080";
    await mainWindow.loadURL(devServerUrl);
  } else {
    const rendererPath = path.join(__dirname, "..", "dist", "index.html");
    await mainWindow.loadFile(rendererPath);
  }
}

function registerIpcHandlers() {
  ipcMain.handle("app:get-update-status", async () => {
    try {
      return {
        ok: true,
        data: await desktopUpdateService.getStatus(),
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "app-update-status-failed",
      };
    }
  });

  ipcMain.handle("app:check-for-updates", async () => {
    try {
      return {
        ok: true,
        data: await desktopUpdateService.checkForUpdates(),
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "app-update-check-failed",
      };
    }
  });

  ipcMain.handle("app:open-update-download", async () => {
    return desktopUpdateService.openDownload();
  });

  ipcMain.handle("core:get-health", async () => {
    try {
      const health = await fetchCoreJSON<CoreHealth>("/health");
      return {
        ok: true,
        data: health,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "core-unreachable",
      };
    }
  });

  ipcMain.handle("core:get-db-schema", async () => {
    try {
      const schema = await fetchCoreJSON<CoreDatabaseSchema>("/db/schema");
      return {
        ok: true,
        data: schema,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "core-unreachable",
      };
    }
  });

  ipcMain.handle("core:list-records", async (_event, input: { kind?: string; limit?: number } = {}) => {
    try {
      const params = new URLSearchParams();
      if (input.kind) params.set("kind", input.kind);
      if (input.limit) params.set("limit", String(input.limit));

      const payload = await fetchCoreJSON<{ records: CoreRecord[]; count: number }>(`/records?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:get-record-latest", async (_event, input: { kind: string }) => {
    try {
      const params = new URLSearchParams({ kind: input.kind });
      const payload = await fetchCoreJSON<{ record: CoreRecord }>(`/records/latest?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:create-record", async (_event, input: RecordMutation) => {
    try {
      const payload = await fetchCoreJSON<{ record: CoreRecord }>("/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:update-record", async (_event, input: { id: string } & RecordMutation) => {
    try {
      const payload = await fetchCoreJSON<{ record: CoreRecord }>(`/records/${encodeURIComponent(input.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: input.kind, payload: input.payload }),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:delete-record", async (_event, input: { id: string }) => {
    try {
      const payload = await fetchCoreJSON<{ ok: boolean }>(`/records/${encodeURIComponent(input.id)}`, {
        method: "DELETE",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:list-finance-attachments", async (_event, input: { accountId: string; versionId: string; month?: string; q?: string; mode?: string }) => {
    try {
      const params = new URLSearchParams({
        accountId: input.accountId,
        versionId: input.versionId,
      });
      if (input.month) params.set("month", input.month);
      if (input.q) params.set("q", input.q);
      if (input.mode) params.set("mode", input.mode);

      const payload = await fetchCoreJSON<{ records: Array<{ recordId: string; meta: unknown }>; count: number }>(`/finance/attachments?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:upload-finance-attachment", async (_event, input: UploadAttachmentInput) => {
    try {
      const formData = new FormData();
      formData.set("accountId", input.accountId);
      formData.set("versionId", input.versionId);
      if (input.obligationKey) formData.set("obligationKey", input.obligationKey);
      if (input.item) formData.set("item", input.item);
      if (typeof input.amount === "number") formData.set("amount", String(input.amount));
      if (input.paidDate) formData.set("paidDate", input.paidDate);
      if (input.plannedDate) formData.set("plannedDate", input.plannedDate);

      const bytes = toBase64Bytes(input.fileBase64);
      const blob = new Blob([bytes], { type: input.fileType || "application/octet-stream" });
      formData.set("file", blob, input.fileName || "attachment.bin");

      const response = await fetch(`${coreUrl}/finance/attachments`, {
        method: "POST",
        body: formData,
      });
      const payload: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const code =
          typeof payload === "object" &&
          payload !== null &&
          "error" in payload &&
          typeof (payload as { error?: unknown }).error === "string"
            ? (payload as { error: string }).error
            : `core-request-failed:${response.status}`;
        throw new Error(code);
      }

      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:delete-finance-attachment", async (_event, input: { attachmentId: string; accountId: string; versionId: string }) => {
    try {
      const params = new URLSearchParams({
        accountId: input.accountId,
        versionId: input.versionId,
      });
      const payload = await fetchCoreJSON<{ ok: boolean }>(`/finance/attachments/${encodeURIComponent(input.attachmentId)}?${params.toString()}`, {
        method: "DELETE",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:get-finance-attachment-download-url", async (_event, input: { attachmentId: string; accountId: string; versionId: string }) => {
    const params = new URLSearchParams({
      accountId: input.accountId,
      versionId: input.versionId,
    });
    return {
      ok: true,
      data: `${coreUrl}/finance/attachments/${encodeURIComponent(input.attachmentId)}/download?${params.toString()}`,
    };
  });

  ipcMain.handle("core:get-files-config", async (_event, input: { accountId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ recordId: string; config: FilesConfig }>(`/files/config?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:update-files-config", async (_event, input: { accountId: string; maxUploadBytes: number }) => {
    try {
      const payload = await fetchCoreJSON<{ recordId: string; config: FilesConfig }>("/files/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:list-files", async (_event, input: { accountId: string; folderId?: string; q?: string; tag?: string; favorite?: boolean; type?: string; scope?: string; limit?: number; offset?: number }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      if (input.folderId) params.set("folderId", input.folderId);
      if (input.q) params.set("q", input.q);
      if (input.tag) params.set("tag", input.tag);
      if (typeof input.favorite === "boolean") params.set("favorite", String(input.favorite));
      if (input.type) params.set("type", input.type);
      if (input.scope) params.set("scope", input.scope);
      if (typeof input.limit === "number") params.set("limit", String(input.limit));
      if (typeof input.offset === "number") params.set("offset", String(input.offset));

      const payload = await fetchCoreJSON<{ records: Array<{ recordId: string; meta: FileItemMeta }>; count: number; total: number }>(`/files?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:upload-file", async (_event, input: UploadFileInput) => {
    try {
      const formData = new FormData();
      formData.set("accountId", input.accountId);
      if (input.folderId) formData.set("folderId", input.folderId);
      if (Array.isArray(input.tags) && input.tags.length > 0) formData.set("tags", JSON.stringify(input.tags));
      if (typeof input.favorite === "boolean") formData.set("favorite", String(input.favorite));

      const bytes = toBase64Bytes(input.fileBase64);
      const blob = new Blob([bytes], { type: input.fileType || "application/octet-stream" });
      formData.set("file", blob, input.fileName || "file.bin");

      const response = await fetch(`${coreUrl}/files`, {
        method: "POST",
        body: formData,
      });
      const payload: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const code =
          typeof payload === "object" &&
          payload !== null &&
          "error" in payload &&
          typeof (payload as { error?: unknown }).error === "string"
            ? (payload as { error: string }).error
            : `core-request-failed:${response.status}`;
        throw new Error(code);
      }
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:get-file", async (_event, input: { accountId: string; fileId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ record: { recordId: string; meta: FileItemMeta } }>(`/files/${encodeURIComponent(input.fileId)}?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:update-file", async (_event, input: { accountId: string; fileId: string; name?: string; folderId?: string; tags?: string[]; favorite?: boolean }) => {
    try {
      const payload = await fetchCoreJSON<{ record: { recordId: string; meta: FileItemMeta } }>(`/files/${encodeURIComponent(input.fileId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: input.accountId,
          name: input.name,
          folderId: input.folderId,
          tags: input.tags,
          favorite: input.favorite,
        }),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:move-file-to-trash", async (_event, input: { accountId: string; fileId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ ok: boolean }>(`/files/${encodeURIComponent(input.fileId)}/trash?${params.toString()}`, {
        method: "POST",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:restore-file", async (_event, input: { accountId: string; fileId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ ok: boolean }>(`/files/${encodeURIComponent(input.fileId)}/restore?${params.toString()}`, {
        method: "POST",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:delete-file-permanent", async (_event, input: { accountId: string; fileId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ ok: boolean }>(`/files/${encodeURIComponent(input.fileId)}/permanent?${params.toString()}`, {
        method: "DELETE",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:get-file-download-url", async (_event, input: { accountId: string; fileId: string }) => {
    const params = new URLSearchParams({ accountId: input.accountId });
    return {
      ok: true,
      data: `${coreUrl}/files/${encodeURIComponent(input.fileId)}/download?${params.toString()}`,
    };
  });

  ipcMain.handle("core:list-file-folders", async (_event, input: { accountId: string; scope?: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      if (input.scope) params.set("scope", input.scope);
      const payload = await fetchCoreJSON<{ records: Array<{ recordId: string; meta: FileFolderMeta }>; count: number }>(`/files/folders?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:create-file-folder", async (_event, input: { accountId: string; name: string; parentId?: string }) => {
    try {
      const payload = await fetchCoreJSON<{ record: { recordId: string; meta: FileFolderMeta } }>("/files/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:update-file-folder", async (_event, input: { accountId: string; folderId: string; name?: string; parentId?: string }) => {
    try {
      const payload = await fetchCoreJSON<{ record: { recordId: string; meta: FileFolderMeta } }>(`/files/folders/${encodeURIComponent(input.folderId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: input.accountId,
          name: input.name,
          parentId: input.parentId,
        }),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:move-file-folder-to-trash", async (_event, input: { accountId: string; folderId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ ok: boolean; updatedFolders: number; updatedFiles: number }>(`/files/folders/${encodeURIComponent(input.folderId)}/trash?${params.toString()}`, {
        method: "POST",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:restore-file-folder", async (_event, input: { accountId: string; folderId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ ok: boolean }>(`/files/folders/${encodeURIComponent(input.folderId)}/restore?${params.toString()}`, {
        method: "POST",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:delete-file-folder-permanent", async (_event, input: { accountId: string; folderId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ ok: boolean }>(`/files/folders/${encodeURIComponent(input.folderId)}/permanent?${params.toString()}`, {
        method: "DELETE",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:empty-files-trash", async (_event, input: { accountId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ ok: boolean; deletedFiles: number; deletedFolders: number }>(`/files/trash/empty?${params.toString()}`, {
        method: "POST",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:list-aws-connections", async (_event, input: { accountId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ connections: AWSConnectionSummary[]; count: number }>(`/aws/connections?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:list-aws-ec2-instances", async (_event, input: { accountId: string; connectionId: string }) => {
    try {
      const params = new URLSearchParams({
        accountId: input.accountId,
        connectionId: input.connectionId,
      });
      const payload = await fetchCoreJSON<{ connection: AWSConnectionSummary; instances: AWSEC2InstanceSummary[]; count: number }>(`/aws/ec2/instances?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:list-aws-ec2-launch-options", async (_event, input: { accountId: string; connectionId: string }) => {
    try {
      const params = new URLSearchParams({
        accountId: input.accountId,
        connectionId: input.connectionId,
      });
      const payload = await fetchCoreJSON<AWSEC2LaunchOptions>(`/aws/ec2/launch/options?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:validate-aws-ec2-launch", async (_event, input: AWSEC2LaunchDraft) => {
    try {
      const payload = await fetchCoreJSON<AWSEC2LaunchValidationResult>("/aws/ec2/launch/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:launch-aws-ec2-instance", async (_event, input: AWSEC2LaunchDraft) => {
    try {
      const payload = await fetchCoreJSON<AWSEC2LaunchResult>("/aws/ec2/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:create-aws-connection", async (_event, input: AWSConnectionUpsertInput) => {
    try {
      const payload = await fetchCoreJSON<{ connection: AWSConnectionSummary }>("/aws/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:update-aws-connection", async (_event, input: AWSConnectionUpsertInput & { connectionId: string }) => {
    try {
      const payload = await fetchCoreJSON<{ connection: AWSConnectionSummary }>(`/aws/connections/${encodeURIComponent(input.connectionId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: input.accountId,
          label: input.label,
          expectedAccountId: input.expectedAccountId,
          primaryRegion: input.primaryRegion,
          accessKeyId: input.accessKeyId,
          secretAccessKey: input.secretAccessKey,
        }),
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:delete-aws-connection", async (_event, input: { accountId: string; connectionId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ ok: boolean }>(`/aws/connections/${encodeURIComponent(input.connectionId)}?${params.toString()}`, {
        method: "DELETE",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("core:validate-aws-connection", async (_event, input: { accountId: string; connectionId: string }) => {
    try {
      const params = new URLSearchParams({ accountId: input.accountId });
      const payload = await fetchCoreJSON<{ connection: AWSConnectionSummary }>(`/aws/connections/${encodeURIComponent(input.connectionId)}/validate?${params.toString()}`, {
        method: "POST",
      });
      return { ok: true, data: payload };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "core-unreachable" };
    }
  });

  ipcMain.handle("integrations:apple-reminders-sync", async () => {
    if (process.platform !== "darwin") {
      return {
        ok: false,
        error: "apple-reminders-unsupported-platform",
      };
    }

    try {
      const payload = await runAppleRemindersSync();
      return {
        ok: true,
        data: payload,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "apple-reminders-sync-failed",
      };
    }
  });

  ipcMain.handle("integrations:macos-ports-list", async (_event, input: { protocol?: "tcp" | "udp" | "both" } = {}) => {
    try {
      const protocol = input.protocol ?? "tcp";
      const params = new URLSearchParams({ protocol });
      const payload = await fetchCoreJSON<MacOSPortsPayload>(`/integrations/macos/ports?${params.toString()}`);
      return { ok: true, data: payload };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "core-unreachable",
      };
    }
  });

  ipcMain.handle("integrations:macos-usage-get", async () => {
    try {
      const payload = await fetchCoreJSON<MacOSUsagePayload>("/integrations/macos/usage");
      return { ok: true, data: payload };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "core-unreachable",
      };
    }
  });

  ipcMain.handle("core:get-meta", async () => {
    return {
      url: coreUrl,
      port: corePort,
      managed: Boolean(coreProcess),
      runtime: isDev ? "development" : "production",
    };
  });
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  startCoreProcess();
  await createWindow();

  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  stopCoreProcess();
});
