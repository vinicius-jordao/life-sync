import type {
  AWSEC2ImagePreset,
  AWSEC2InstanceSummary,
  AWSEC2InstanceTypeOption,
  AWSEC2InstancesResult,
  AWSEC2KeyPairOption,
  AWSEC2LaunchDraft,
  AWSEC2LaunchOptions,
  AWSEC2LaunchResult,
  AWSEC2LaunchValidationResult,
  AWSEC2SecurityGroupOption,
  AWSEC2SubnetOption,
  AWSEC2VpcOption,
  AWSConnectionSummary,
  AWSConnectionUpsertInput,
  AWSConnectionValidationResult,
} from "@/features/aws/types";
import {
  normalizeAWSAccessKeyId,
  normalizeAWSExpectedAccountId,
} from "@/features/aws/utils";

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

export type FilesConfigV1 = {
  schemaVersion: number;
  accountId: string;
  maxUploadBytes: number;
  updatedAt: string;
};

export type FileScope = "active" | "trash" | "all";

export type FilesTypeFilter = "all" | "images" | "documents";

export type FileItemMetaV1 = {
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

export type FileItemRecord = {
  recordId: string;
  meta: FileItemMetaV1;
};

export type FileFolderV1 = {
  folderId: string;
  accountId: string;
  name: string;
  parentId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string;
  deletedByCascadeRootId: string;
};

export type FileFolderRecord = {
  recordId: string;
  meta: FileFolderV1;
};

export type FileListResponse = {
  records: FileItemRecord[];
  count: number;
  total: number;
};

export type FileFolderTreeNode = {
  folder: FileFolderRecord;
  children: FileFolderTreeNode[];
};

export type FilesViewPrefsV1 = {
  schemaVersion: 1;
  accountId: string;
  viewMode: "list" | "grid";
  updatedAt: string;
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

export type MacOSPortProtocol = "tcp" | "udp";

export type MacOSPortEntry = {
  protocol: MacOSPortProtocol;
  port: number;
  processName: string;
  pid: number;
  user: string;
  host: string;
  state: string;
  endpoint: string;
};

export type MacOSPortsResponse = {
  ports: MacOSPortEntry[];
  count: number;
  generatedAt: string;
};

export type MacOSUsageSnapshot = {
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
const awsConnectionsSchemaVersion = 1;
const awsConnectionsKindPrefix = "aws.connections.v1:";
const legacyAWSAccountsKindPrefix = "aws.accounts.v1:";
const awsConnectionAuthModeKeys = "access_keys";
let awsDedicatedRoutesAvailability: "unknown" | "available" | "missing" = "unknown";
let awsEC2RoutesAvailability: "unknown" | "available" | "missing" = "unknown";
let awsEC2LaunchRoutesAvailability: "unknown" | "available" | "missing" = "unknown";

type AWSConnectionSecretState = {
  id: string;
  label: string;
  expectedAccountId: string;
  primaryRegion: string;
  authMode: "access_keys";
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
  };
  connectionStatus: "unknown" | "valid" | "invalid";
  resolvedAccountId: string;
  callerArn: string;
  userId: string;
  lastValidatedAt: string;
  lastValidationError: string;
  createdAt: string;
  updatedAt: string;
};

type AWSConnectionsState = {
  schemaVersion: number;
  accountId: string;
  connections: AWSConnectionSecretState[];
  updatedAt: string;
};

type LegacyAWSAccountsState = {
  schemaVersion: number;
  accountId: string;
  accounts: Array<{
    id: string;
    name: string;
    accountNumber: string;
    primaryRegion: string;
  }>;
  updatedAt: string;
};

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

function awsConnectionsKind(accountId: string) {
  return `${awsConnectionsKindPrefix}${accountId}`;
}

function legacyAWSAccountsKind(accountId: string) {
  return `${legacyAWSAccountsKindPrefix}${accountId}`;
}

function isAWSConnectionsRouteMissing(error: string) {
  return error === "route-not-found" || error === "core-request-failed:404";
}

function markAWSDedicatedRoutesAvailable() {
  awsDedicatedRoutesAvailability = "available";
}

function markAWSDedicatedRoutesMissing() {
  awsDedicatedRoutesAvailability = "missing";
}

function awsDedicatedRoutesAreMissing() {
  return awsDedicatedRoutesAvailability === "missing";
}

function markAWSEC2RoutesAvailable() {
  awsEC2RoutesAvailability = "available";
}

function markAWSEC2RoutesMissing() {
  awsEC2RoutesAvailability = "missing";
}

function awsEC2RoutesAreMissing() {
  return awsEC2RoutesAvailability === "missing";
}

function markAWSEC2LaunchRoutesAvailable() {
  awsEC2LaunchRoutesAvailability = "available";
}

function markAWSEC2LaunchRoutesMissing() {
  awsEC2LaunchRoutesAvailability = "missing";
}

function awsEC2LaunchRoutesAreMissing() {
  return awsEC2LaunchRoutesAvailability === "missing";
}

function nowISOString() {
  return new Date().toISOString();
}

function createAWSConnectionId() {
  const randomPart = typeof globalThis !== "undefined" && typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID().replaceAll("-", "")
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `awsconn_${randomPart}`;
}

function createDefaultAWSConnectionsState(accountId: string): AWSConnectionsState {
  return {
    schemaVersion: awsConnectionsSchemaVersion,
    accountId,
    connections: [],
    updatedAt: nowISOString(),
  };
}

function summarizeAWSConnectionState(connection: AWSConnectionSecretState): AWSConnectionSummary {
  const accessKeyId = String(connection.credentials.accessKeyId ?? "").trim();
  const accessKeyIdLast4 = accessKeyId.length > 4 ? accessKeyId.slice(-4) : accessKeyId;
  return {
    id: connection.id,
    label: connection.label,
    expectedAccountId: connection.expectedAccountId,
    resolvedAccountId: connection.resolvedAccountId,
    primaryRegion: connection.primaryRegion,
    authMode: awsConnectionAuthModeKeys,
    connectionStatus: connection.connectionStatus,
    callerArn: connection.callerArn,
    userId: connection.userId,
    lastValidatedAt: connection.lastValidatedAt,
    lastValidationError: connection.lastValidationError,
    accessKeyIdLast4,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  };
}

function normalizeAWSConnectionsStatePayload(payload: Partial<AWSConnectionsState> | null | undefined, accountId: string): AWSConnectionsState {
  const connections = Array.isArray(payload?.connections)
    ? payload.connections
      .map((connection) => {
        const label = String(connection?.label ?? "").trim();
        const id = String(connection?.id ?? "").trim() || createAWSConnectionId();
        if (!label) {
          return null;
        }

        const createdAt = String(connection?.createdAt ?? "").trim() || nowISOString();
        const updatedAt = String(connection?.updatedAt ?? "").trim() || createdAt;
        const status = connection?.connectionStatus === "valid" || connection?.connectionStatus === "invalid"
          ? connection.connectionStatus
          : "unknown";

        return {
          id,
          label,
          expectedAccountId: normalizeAWSExpectedAccountId(connection?.expectedAccountId),
          primaryRegion: String(connection?.primaryRegion ?? "").trim().toLowerCase(),
          authMode: awsConnectionAuthModeKeys,
          credentials: {
            accessKeyId: normalizeAWSAccessKeyId(connection?.credentials?.accessKeyId),
            secretAccessKey: String(connection?.credentials?.secretAccessKey ?? "").trim(),
          },
          connectionStatus: status,
          resolvedAccountId: normalizeAWSExpectedAccountId(connection?.resolvedAccountId),
          callerArn: String(connection?.callerArn ?? "").trim(),
          userId: String(connection?.userId ?? "").trim(),
          lastValidatedAt: String(connection?.lastValidatedAt ?? "").trim(),
          lastValidationError: String(connection?.lastValidationError ?? "").trim(),
          createdAt,
          updatedAt,
        } satisfies AWSConnectionSecretState;
      })
      .filter((connection): connection is AWSConnectionSecretState => connection !== null)
    : [];

  return {
    schemaVersion: awsConnectionsSchemaVersion,
    accountId,
    connections,
    updatedAt: String(payload?.updatedAt ?? "").trim() || nowISOString(),
  };
}

function migrateLegacyAWSAccountsStatePayload(payload: Partial<LegacyAWSAccountsState> | null | undefined, accountId: string): AWSConnectionsState {
  const now = nowISOString();
  const connections = Array.isArray(payload?.accounts)
    ? payload.accounts
      .map((account) => {
        const label = String(account?.name ?? "").trim();
        const expectedAccountId = normalizeAWSExpectedAccountId(account?.accountNumber);
        const primaryRegion = String(account?.primaryRegion ?? "").trim().toLowerCase();
        if (!label && !expectedAccountId && !primaryRegion) {
          return null;
        }

        return {
          id: createAWSConnectionId(),
          label: label || "AWS connection",
          expectedAccountId,
          primaryRegion,
          authMode: awsConnectionAuthModeKeys,
          credentials: {
            accessKeyId: "",
            secretAccessKey: "",
          },
          connectionStatus: "unknown",
          resolvedAccountId: "",
          callerArn: "",
          userId: "",
          lastValidatedAt: "",
          lastValidationError: "",
          createdAt: now,
          updatedAt: now,
        } satisfies AWSConnectionSecretState;
      })
      .filter((connection): connection is AWSConnectionSecretState => connection !== null)
    : [];

  return {
    schemaVersion: awsConnectionsSchemaVersion,
    accountId,
    connections,
    updatedAt: now,
  };
}

async function readAWSConnectionsFallbackState(accountId: string): Promise<CoreResult<{ recordId: string; state: AWSConnectionsState }>> {
  const stateKind = awsConnectionsKind(accountId);
  const latestState = await getLatestCoreRecord<AWSConnectionsState>(stateKind);
  if (latestState.ok) {
    return {
      ok: true,
      data: {
        recordId: latestState.data.record.id,
        state: normalizeAWSConnectionsStatePayload(latestState.data.record.payload, accountId),
      },
    };
  }

  if (latestState.error !== "record-not-found") {
    return { ok: false, error: latestState.error };
  }

  const legacyState = await getLatestCoreRecord<LegacyAWSAccountsState>(legacyAWSAccountsKind(accountId));
  if (legacyState.ok) {
    return {
      ok: true,
      data: {
        recordId: "",
        state: migrateLegacyAWSAccountsStatePayload(legacyState.data.record.payload, accountId),
      },
    };
  }

  if (legacyState.error !== "record-not-found") {
    return { ok: false, error: legacyState.error };
  }

  return {
    ok: true,
    data: {
      recordId: "",
      state: createDefaultAWSConnectionsState(accountId),
    },
  };
}

async function saveAWSConnectionsFallbackState(accountId: string, recordId: string, state: AWSConnectionsState): Promise<CoreResult<{ recordId: string; state: AWSConnectionsState }>> {
  const kind = awsConnectionsKind(accountId);
  const normalizedState = normalizeAWSConnectionsStatePayload(state, accountId);
  normalizedState.updatedAt = nowISOString();

  if (recordId) {
    const updated = await updateCoreRecord({
      id: recordId,
      kind,
      payload: normalizedState,
    });
    if (!updated.ok) {
      return { ok: false, error: updated.error };
    }
    return {
      ok: true,
      data: {
        recordId: updated.data.record.id,
        state: normalizeAWSConnectionsStatePayload(updated.data.record.payload, accountId),
      },
    };
  }

  const created = await createCoreRecord({
    kind,
    payload: normalizedState,
  });
  if (!created.ok) {
    return { ok: false, error: created.error };
  }
  return {
    ok: true,
    data: {
      recordId: created.data.record.id,
      state: normalizeAWSConnectionsStatePayload(created.data.record.payload, accountId),
    },
  };
}

async function listAWSConnectionsFromFallbackRecords(accountId: string): Promise<CoreResult<{ connections: AWSConnectionSummary[]; count: number }>> {
  const state = await readAWSConnectionsFallbackState(accountId);
  if (!state.ok) {
    return { ok: false, error: state.error };
  }

  const connections = state.data.state.connections.map(summarizeAWSConnectionState);
  return {
    ok: true,
    data: {
      connections,
      count: connections.length,
    },
  };
}

async function createAWSConnectionFromFallbackRecords(input: AWSConnectionUpsertInput): Promise<CoreResult<AWSConnectionValidationResult>> {
  const label = String(input.label ?? "").trim();
  const expectedAccountId = normalizeAWSExpectedAccountId(input.expectedAccountId);
  const primaryRegion = String(input.primaryRegion ?? "").trim().toLowerCase();
  const accessKeyId = normalizeAWSAccessKeyId(input.accessKeyId);
  const secretAccessKey = String(input.secretAccessKey ?? "").trim();

  if (!label) {
    return { ok: false, error: "aws-label-required" };
  }
  if (String(input.expectedAccountId ?? "").trim() && expectedAccountId.length !== 12) {
    return { ok: false, error: "aws-expected-account-id-invalid" };
  }
  if (!primaryRegion) {
    return { ok: false, error: "aws-region-required" };
  }
  if (!accessKeyId) {
    return { ok: false, error: "aws-access-key-required" };
  }
  if (!secretAccessKey) {
    return { ok: false, error: "aws-secret-key-required" };
  }

  const current = await readAWSConnectionsFallbackState(input.accountId);
  if (!current.ok) {
    return { ok: false, error: current.error };
  }

  const now = nowISOString();
  const connection: AWSConnectionSecretState = {
    id: createAWSConnectionId(),
    label,
    expectedAccountId,
    primaryRegion,
    authMode: awsConnectionAuthModeKeys,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    connectionStatus: "unknown",
    resolvedAccountId: "",
    callerArn: "",
    userId: "",
    lastValidatedAt: "",
    lastValidationError: "",
    createdAt: now,
    updatedAt: now,
  };

  const nextState: AWSConnectionsState = {
    ...current.data.state,
    connections: [...current.data.state.connections, connection],
    updatedAt: now,
  };
  const saved = await saveAWSConnectionsFallbackState(input.accountId, current.data.recordId, nextState);
  if (!saved.ok) {
    return saved;
  }

  const savedConnection = saved.data.state.connections.find((item) => item.id === connection.id) ?? connection;
  return {
    ok: true,
    data: {
      connection: summarizeAWSConnectionState(savedConnection),
    },
  };
}

async function updateAWSConnectionFromFallbackRecords(input: AWSConnectionUpsertInput & { connectionId: string }): Promise<CoreResult<AWSConnectionValidationResult>> {
  const current = await readAWSConnectionsFallbackState(input.accountId);
  if (!current.ok) {
    return { ok: false, error: current.error };
  }

  const index = current.data.state.connections.findIndex((connection) => connection.id === input.connectionId);
  if (index < 0) {
    return { ok: false, error: "aws-connection-not-found" };
  }

  const label = String(input.label ?? "").trim();
  const expectedAccountId = normalizeAWSExpectedAccountId(input.expectedAccountId);
  const primaryRegion = String(input.primaryRegion ?? "").trim().toLowerCase();
  const accessKeyId = normalizeAWSAccessKeyId(input.accessKeyId);
  const secretAccessKey = String(input.secretAccessKey ?? "").trim();

  if (!label) {
    return { ok: false, error: "aws-label-required" };
  }
  if (String(input.expectedAccountId ?? "").trim() && expectedAccountId.length !== 12) {
    return { ok: false, error: "aws-expected-account-id-invalid" };
  }
  if (!primaryRegion) {
    return { ok: false, error: "aws-region-required" };
  }

  const replaceCredentials = accessKeyId !== "" || secretAccessKey !== "";
  if (replaceCredentials && (!accessKeyId || !secretAccessKey)) {
    return { ok: false, error: "aws-credentials-incomplete" };
  }

  const existing = current.data.state.connections[index];
  const now = nowISOString();
  const next: AWSConnectionSecretState = {
    ...existing,
    label,
    expectedAccountId,
    primaryRegion,
    updatedAt: now,
  };

  if (replaceCredentials) {
    next.credentials = {
      accessKeyId,
      secretAccessKey,
    };
  }

  if (replaceCredentials || existing.expectedAccountId !== expectedAccountId || existing.primaryRegion !== primaryRegion) {
    next.connectionStatus = "unknown";
    next.resolvedAccountId = "";
    next.callerArn = "";
    next.userId = "";
    next.lastValidatedAt = "";
    next.lastValidationError = "";
  }

  const nextConnections = [...current.data.state.connections];
  nextConnections[index] = next;
  const saved = await saveAWSConnectionsFallbackState(input.accountId, current.data.recordId, {
    ...current.data.state,
    connections: nextConnections,
    updatedAt: now,
  });
  if (!saved.ok) {
    return saved;
  }

  const savedConnection = saved.data.state.connections.find((item) => item.id === input.connectionId) ?? next;
  return {
    ok: true,
    data: {
      connection: summarizeAWSConnectionState(savedConnection),
    },
  };
}

async function deleteAWSConnectionFromFallbackRecords(input: { accountId: string; connectionId: string }): Promise<CoreResult<{ ok: boolean }>> {
  const current = await readAWSConnectionsFallbackState(input.accountId);
  if (!current.ok) {
    return { ok: false, error: current.error };
  }

  const nextConnections = current.data.state.connections.filter((connection) => connection.id !== input.connectionId);
  if (nextConnections.length === current.data.state.connections.length) {
    return { ok: false, error: "aws-connection-not-found" };
  }

  const saved = await saveAWSConnectionsFallbackState(input.accountId, current.data.recordId, {
    ...current.data.state,
    connections: nextConnections,
    updatedAt: nowISOString(),
  });
  if (!saved.ok) {
    return saved;
  }

  return { ok: true, data: { ok: true } };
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

export async function getFilesConfig(input: { accountId: string }): Promise<CoreResult<{ recordId: string; config: FilesConfigV1 }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getFilesConfig) {
    return window.lifehubCore.getFilesConfig(input) as Promise<CoreResult<{ recordId: string; config: FilesConfigV1 }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/config?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as { recordId: string; config: FilesConfigV1 };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function updateFilesConfig(input: { accountId: string; maxUploadBytes: number }): Promise<CoreResult<{ recordId: string; config: FilesConfigV1 }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.updateFilesConfig) {
    return window.lifehubCore.updateFilesConfig(input) as Promise<CoreResult<{ recordId: string; config: FilesConfigV1 }>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/files/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = (await parseJSONOrThrow(response)) as { recordId: string; config: FilesConfigV1 };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function listFiles(input: {
  accountId: string;
  folderId?: string;
  q?: string;
  tag?: string;
  favorite?: boolean;
  type?: FilesTypeFilter;
  scope?: FileScope;
  limit?: number;
  offset?: number;
}): Promise<CoreResult<FileListResponse>> {
  if (typeof window !== "undefined" && window.lifehubCore?.listFiles) {
    return window.lifehubCore.listFiles(input) as Promise<CoreResult<FileListResponse>>;
  }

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

    const response = await fetch(`${fallbackCoreUrl}/files?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as FileListResponse;
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function uploadFile(input: {
  accountId: string;
  folderId?: string;
  tags?: string[];
  favorite?: boolean;
  file: File;
}): Promise<CoreResult<{ record: FileItemRecord }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.uploadFile) {
    try {
      const fileBase64 = await fileToBase64(input.file);
      return window.lifehubCore.uploadFile({
        accountId: input.accountId,
        folderId: input.folderId,
        tags: input.tags,
        favorite: input.favorite,
        fileName: input.file.name,
        fileType: input.file.type,
        fileBase64,
      }) as Promise<CoreResult<{ record: FileItemRecord }>>;
    } catch (error) {
      return { ok: false, error: asError(error, "core-unreachable") };
    }
  }

  try {
    const formData = new FormData();
    formData.set("accountId", input.accountId);
    if (input.folderId) formData.set("folderId", input.folderId);
    if (input.tags && input.tags.length > 0) formData.set("tags", JSON.stringify(input.tags));
    if (typeof input.favorite === "boolean") formData.set("favorite", String(input.favorite));
    formData.set("file", input.file);

    const response = await fetch(`${fallbackCoreUrl}/files`, {
      method: "POST",
      body: formData,
    });
    const payload = (await parseJSONOrThrow(response)) as { record: FileItemRecord };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function getFile(input: { accountId: string; fileId: string }): Promise<CoreResult<{ record: FileItemRecord }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getFile) {
    return window.lifehubCore.getFile(input) as Promise<CoreResult<{ record: FileItemRecord }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/${encodeURIComponent(input.fileId)}?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as { record: FileItemRecord };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function updateFile(input: {
  accountId: string;
  fileId: string;
  name?: string;
  folderId?: string;
  tags?: string[];
  favorite?: boolean;
}): Promise<CoreResult<{ record: FileItemRecord }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.updateFile) {
    return window.lifehubCore.updateFile(input) as Promise<CoreResult<{ record: FileItemRecord }>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/files/${encodeURIComponent(input.fileId)}`, {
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
    const payload = (await parseJSONOrThrow(response)) as { record: FileItemRecord };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function moveFileToTrash(input: { accountId: string; fileId: string }): Promise<CoreResult<{ ok: boolean }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.moveFileToTrash) {
    return window.lifehubCore.moveFileToTrash(input) as Promise<CoreResult<{ ok: boolean }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/${encodeURIComponent(input.fileId)}/trash?${params.toString()}`, {
      method: "POST",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function restoreFile(input: { accountId: string; fileId: string }): Promise<CoreResult<{ ok: boolean }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.restoreFile) {
    return window.lifehubCore.restoreFile(input) as Promise<CoreResult<{ ok: boolean }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/${encodeURIComponent(input.fileId)}/restore?${params.toString()}`, {
      method: "POST",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function deleteFilePermanent(input: { accountId: string; fileId: string }): Promise<CoreResult<{ ok: boolean }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.deleteFilePermanent) {
    return window.lifehubCore.deleteFilePermanent(input) as Promise<CoreResult<{ ok: boolean }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/${encodeURIComponent(input.fileId)}/permanent?${params.toString()}`, {
      method: "DELETE",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function getFileDownloadUrl(input: { accountId: string; fileId: string }): Promise<CoreResult<{ url: string }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getFileDownloadUrl) {
    const response = await window.lifehubCore.getFileDownloadUrl(input);
    if (response.ok) {
      return { ok: true, data: { url: response.data } };
    }
    return { ok: false, error: response.error };
  }

  const params = new URLSearchParams({ accountId: input.accountId });
  return {
    ok: true,
    data: { url: `${fallbackCoreUrl}/files/${encodeURIComponent(input.fileId)}/download?${params.toString()}` },
  };
}

export async function listFileFolders(input: { accountId: string; scope?: FileScope }): Promise<CoreResult<{ records: FileFolderRecord[]; count: number }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.listFileFolders) {
    return window.lifehubCore.listFileFolders(input) as Promise<CoreResult<{ records: FileFolderRecord[]; count: number }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    if (input.scope) params.set("scope", input.scope);
    const response = await fetch(`${fallbackCoreUrl}/files/folders?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as { records: FileFolderRecord[]; count: number };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function createFileFolder(input: { accountId: string; name: string; parentId?: string }): Promise<CoreResult<{ record: FileFolderRecord }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.createFileFolder) {
    return window.lifehubCore.createFileFolder(input) as Promise<CoreResult<{ record: FileFolderRecord }>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/files/folders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = (await parseJSONOrThrow(response)) as { record: FileFolderRecord };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function updateFileFolder(input: { accountId: string; folderId: string; name?: string; parentId?: string }): Promise<CoreResult<{ record: FileFolderRecord }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.updateFileFolder) {
    return window.lifehubCore.updateFileFolder(input) as Promise<CoreResult<{ record: FileFolderRecord }>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/files/folders/${encodeURIComponent(input.folderId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId: input.accountId,
        name: input.name,
        parentId: input.parentId,
      }),
    });
    const payload = (await parseJSONOrThrow(response)) as { record: FileFolderRecord };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function moveFileFolderToTrash(input: { accountId: string; folderId: string }): Promise<CoreResult<{ ok: boolean; updatedFolders: number; updatedFiles: number }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.moveFileFolderToTrash) {
    return window.lifehubCore.moveFileFolderToTrash(input) as Promise<CoreResult<{ ok: boolean; updatedFolders: number; updatedFiles: number }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/folders/${encodeURIComponent(input.folderId)}/trash?${params.toString()}`, {
      method: "POST",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean; updatedFolders: number; updatedFiles: number };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function restoreFileFolder(input: { accountId: string; folderId: string }): Promise<CoreResult<{ ok: boolean }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.restoreFileFolder) {
    return window.lifehubCore.restoreFileFolder(input) as Promise<CoreResult<{ ok: boolean }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/folders/${encodeURIComponent(input.folderId)}/restore?${params.toString()}`, {
      method: "POST",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function deleteFileFolderPermanent(input: { accountId: string; folderId: string }): Promise<CoreResult<{ ok: boolean }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.deleteFileFolderPermanent) {
    return window.lifehubCore.deleteFileFolderPermanent(input) as Promise<CoreResult<{ ok: boolean }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/folders/${encodeURIComponent(input.folderId)}/permanent?${params.toString()}`, {
      method: "DELETE",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function emptyFilesTrash(input: { accountId: string }): Promise<CoreResult<{ ok: boolean; deletedFiles: number; deletedFolders: number }>> {
  if (typeof window !== "undefined" && window.lifehubCore?.emptyFilesTrash) {
    return window.lifehubCore.emptyFilesTrash(input) as Promise<CoreResult<{ ok: boolean; deletedFiles: number; deletedFolders: number }>>;
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/files/trash/empty?${params.toString()}`, {
      method: "POST",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean; deletedFiles: number; deletedFolders: number };
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function listAWSConnections(input: { accountId: string }): Promise<CoreResult<{ connections: AWSConnectionSummary[]; count: number }>> {
  if (awsDedicatedRoutesAreMissing()) {
    return listAWSConnectionsFromFallbackRecords(input.accountId);
  }

  if (typeof window !== "undefined" && window.lifehubCore?.listAWSConnections) {
    const result = await window.lifehubCore.listAWSConnections(input) as CoreResult<{ connections: AWSConnectionSummary[]; count: number }>;
    if (result.ok) {
      markAWSDedicatedRoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSDedicatedRoutesMissing();
    return listAWSConnectionsFromFallbackRecords(input.accountId);
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/aws/connections?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as { connections: AWSConnectionSummary[]; count: number };
    markAWSDedicatedRoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSDedicatedRoutesMissing();
    return listAWSConnectionsFromFallbackRecords(input.accountId);
  }
}

export async function createAWSConnection(input: AWSConnectionUpsertInput): Promise<CoreResult<AWSConnectionValidationResult>> {
  if (awsDedicatedRoutesAreMissing()) {
    return createAWSConnectionFromFallbackRecords(input);
  }

  if (typeof window !== "undefined" && window.lifehubCore?.createAWSConnection) {
    const result = await window.lifehubCore.createAWSConnection({
      accountId: input.accountId,
      label: input.label,
      expectedAccountId: input.expectedAccountId,
      primaryRegion: input.primaryRegion,
      accessKeyId: input.accessKeyId ?? "",
      secretAccessKey: input.secretAccessKey ?? "",
    }) as CoreResult<AWSConnectionValidationResult>;
    if (result.ok) {
      markAWSDedicatedRoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSDedicatedRoutesMissing();
    return createAWSConnectionFromFallbackRecords(input);
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/aws/connections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = (await parseJSONOrThrow(response)) as AWSConnectionValidationResult;
    markAWSDedicatedRoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSDedicatedRoutesMissing();
    return createAWSConnectionFromFallbackRecords(input);
  }
}

export async function updateAWSConnection(input: AWSConnectionUpsertInput & { connectionId: string }): Promise<CoreResult<AWSConnectionValidationResult>> {
  if (awsDedicatedRoutesAreMissing()) {
    return updateAWSConnectionFromFallbackRecords(input);
  }

  if (typeof window !== "undefined" && window.lifehubCore?.updateAWSConnection) {
    const result = await window.lifehubCore.updateAWSConnection({
      accountId: input.accountId,
      connectionId: input.connectionId,
      label: input.label,
      expectedAccountId: input.expectedAccountId,
      primaryRegion: input.primaryRegion,
      accessKeyId: input.accessKeyId ?? "",
      secretAccessKey: input.secretAccessKey ?? "",
    }) as CoreResult<AWSConnectionValidationResult>;
    if (result.ok) {
      markAWSDedicatedRoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSDedicatedRoutesMissing();
    return updateAWSConnectionFromFallbackRecords(input);
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/aws/connections/${encodeURIComponent(input.connectionId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId: input.accountId,
        label: input.label,
        expectedAccountId: input.expectedAccountId,
        primaryRegion: input.primaryRegion,
        accessKeyId: input.accessKeyId ?? "",
        secretAccessKey: input.secretAccessKey ?? "",
      }),
    });
    const payload = (await parseJSONOrThrow(response)) as AWSConnectionValidationResult;
    markAWSDedicatedRoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSDedicatedRoutesMissing();
    return updateAWSConnectionFromFallbackRecords(input);
  }
}

export async function deleteAWSConnection(input: { accountId: string; connectionId: string }): Promise<CoreResult<{ ok: boolean }>> {
  if (awsDedicatedRoutesAreMissing()) {
    return deleteAWSConnectionFromFallbackRecords(input);
  }

  if (typeof window !== "undefined" && window.lifehubCore?.deleteAWSConnection) {
    const result = await window.lifehubCore.deleteAWSConnection(input) as CoreResult<{ ok: boolean }>;
    if (result.ok) {
      markAWSDedicatedRoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSDedicatedRoutesMissing();
    return deleteAWSConnectionFromFallbackRecords(input);
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/aws/connections/${encodeURIComponent(input.connectionId)}?${params.toString()}`, {
      method: "DELETE",
    });
    const payload = (await parseJSONOrThrow(response)) as { ok: boolean };
    markAWSDedicatedRoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSDedicatedRoutesMissing();
    return deleteAWSConnectionFromFallbackRecords(input);
  }
}

export async function validateAWSConnection(input: { accountId: string; connectionId: string }): Promise<CoreResult<AWSConnectionValidationResult>> {
  if (awsDedicatedRoutesAreMissing()) {
    return { ok: false, error: "aws-core-upgrade-required" };
  }

  if (typeof window !== "undefined" && window.lifehubCore?.validateAWSConnection) {
    const result = await window.lifehubCore.validateAWSConnection(input) as CoreResult<AWSConnectionValidationResult>;
    if (result.ok) {
      markAWSDedicatedRoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSDedicatedRoutesMissing();
    return { ok: false, error: "aws-core-upgrade-required" };
  }

  try {
    const params = new URLSearchParams({ accountId: input.accountId });
    const response = await fetch(`${fallbackCoreUrl}/aws/connections/${encodeURIComponent(input.connectionId)}/validate?${params.toString()}`, {
      method: "POST",
    });
    const payload = (await parseJSONOrThrow(response)) as AWSConnectionValidationResult;
    markAWSDedicatedRoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSDedicatedRoutesMissing();
    return { ok: false, error: "aws-core-upgrade-required" };
  }
}

export async function listAWSEC2Instances(input: { accountId: string; connectionId: string }): Promise<CoreResult<AWSEC2InstancesResult>> {
  if (awsDedicatedRoutesAreMissing() || awsEC2RoutesAreMissing()) {
    return { ok: false, error: "aws-ec2-core-upgrade-required" };
  }

  if (typeof window !== "undefined" && window.lifehubCore?.listAWSEC2Instances) {
    const result = await window.lifehubCore.listAWSEC2Instances(input) as CoreResult<AWSEC2InstancesResult>;
    if (result.ok) {
      markAWSEC2RoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSEC2RoutesMissing();
    return { ok: false, error: "aws-ec2-core-upgrade-required" };
  }

  try {
    const params = new URLSearchParams({
      accountId: input.accountId,
      connectionId: input.connectionId,
    });
    const response = await fetch(`${fallbackCoreUrl}/aws/ec2/instances?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as {
      connection: AWSConnectionSummary;
      instances: AWSEC2InstanceSummary[];
      count: number;
    };
    markAWSEC2RoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSEC2RoutesMissing();
    return { ok: false, error: "aws-ec2-core-upgrade-required" };
  }
}

export async function listAWSEC2LaunchOptions(input: { accountId: string; connectionId: string }): Promise<CoreResult<AWSEC2LaunchOptions>> {
  if (awsDedicatedRoutesAreMissing() || awsEC2LaunchRoutesAreMissing()) {
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }

  if (typeof window !== "undefined" && window.lifehubCore?.listAWSEC2LaunchOptions) {
    const result = await window.lifehubCore.listAWSEC2LaunchOptions(input) as CoreResult<AWSEC2LaunchOptions>;
    if (result.ok) {
      markAWSEC2LaunchRoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSEC2LaunchRoutesMissing();
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }

  try {
    const params = new URLSearchParams({
      accountId: input.accountId,
      connectionId: input.connectionId,
    });
    const response = await fetch(`${fallbackCoreUrl}/aws/ec2/launch/options?${params.toString()}`);
    const payload = (await parseJSONOrThrow(response)) as AWSEC2LaunchOptions;
    markAWSEC2LaunchRoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSEC2LaunchRoutesMissing();
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }
}

export async function validateAWSEC2Launch(input: AWSEC2LaunchDraft): Promise<CoreResult<AWSEC2LaunchValidationResult>> {
  if (awsDedicatedRoutesAreMissing() || awsEC2LaunchRoutesAreMissing()) {
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }

  if (typeof window !== "undefined" && window.lifehubCore?.validateAWSEC2Launch) {
    const result = await window.lifehubCore.validateAWSEC2Launch(input) as CoreResult<AWSEC2LaunchValidationResult>;
    if (result.ok) {
      markAWSEC2LaunchRoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSEC2LaunchRoutesMissing();
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/aws/ec2/launch/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = (await parseJSONOrThrow(response)) as AWSEC2LaunchValidationResult;
    markAWSEC2LaunchRoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSEC2LaunchRoutesMissing();
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }
}

export async function launchAWSEC2Instance(input: AWSEC2LaunchDraft): Promise<CoreResult<AWSEC2LaunchResult>> {
  if (awsDedicatedRoutesAreMissing() || awsEC2LaunchRoutesAreMissing()) {
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }

  if (typeof window !== "undefined" && window.lifehubCore?.launchAWSEC2Instance) {
    const result = await window.lifehubCore.launchAWSEC2Instance(input) as CoreResult<AWSEC2LaunchResult>;
    if (result.ok) {
      markAWSEC2LaunchRoutesAvailable();
      return result;
    }
    if (!isAWSConnectionsRouteMissing(result.error)) {
      return result;
    }
    markAWSEC2LaunchRoutesMissing();
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/aws/ec2/launch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = (await parseJSONOrThrow(response)) as AWSEC2LaunchResult;
    markAWSEC2LaunchRoutesAvailable();
    return { ok: true, data: payload };
  } catch (error) {
    const code = asError(error, "core-unreachable");
    if (!isAWSConnectionsRouteMissing(code)) {
      return { ok: false, error: code };
    }
    markAWSEC2LaunchRoutesMissing();
    return { ok: false, error: "aws-ec2-launch-core-upgrade-required" };
  }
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

export async function listMacOSPorts(input: { protocol?: "tcp" | "udp" | "both" } = {}): Promise<CoreResult<MacOSPortsResponse>> {
  if (typeof window !== "undefined" && window.lifehubCore?.listMacOSPorts) {
    return window.lifehubCore.listMacOSPorts(input) as Promise<CoreResult<MacOSPortsResponse>>;
  }

  try {
    const params = new URLSearchParams();
    if (input.protocol) {
      params.set("protocol", input.protocol);
    }
    const query = params.toString();
    const response = await fetch(`${fallbackCoreUrl}/integrations/macos/ports${query ? `?${query}` : ""}`);
    const payload = (await parseJSONOrThrow(response)) as MacOSPortsResponse;
    return { ok: true, data: payload };
  } catch (error) {
    return { ok: false, error: asError(error, "core-unreachable") };
  }
}

export async function getMacOSUsage(): Promise<CoreResult<MacOSUsageSnapshot>> {
  if (typeof window !== "undefined" && window.lifehubCore?.getMacOSUsage) {
    return window.lifehubCore.getMacOSUsage() as Promise<CoreResult<MacOSUsageSnapshot>>;
  }

  try {
    const response = await fetch(`${fallbackCoreUrl}/integrations/macos/usage`);
    const payload = (await parseJSONOrThrow(response)) as MacOSUsageSnapshot;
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
