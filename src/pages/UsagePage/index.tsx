import { useEffect, useMemo, useState } from "react";
import {
  IconChartBar,
  IconDatabase,
  IconRefresh,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/Button";
import { useAddons } from "@/hooks/use-addons";
import { useAuth } from "@/hooks/use-auth";
import { hashAccountId } from "@/features/finances/utils";
import {
  getCoreDatabaseSchema,
  getCoreHealth,
  getCoreMeta,
  getFilesConfig,
  getLatestCoreRecord,
  listCoreRecords,
  listFileFolders,
  listFiles,
  listFinanceAttachments,
  type CoreDatabaseSchema,
  type CoreMeta,
  type CoreRecord,
  type FileItemRecord,
} from "@/lib/core-client";
import styles from "./index.module.css";

type UsageStatus = "ready" | "partial" | "empty";

type UsageModuleRow = {
  id: string;
  label: string;
  items: number;
  estimatedBytes: number;
  details: string;
  status: UsageStatus;
};

type KindSampleRow = {
  kind: string;
  count: number;
  estimatedPayloadBytes: number;
  latestUpdatedAt: string;
};

type UsageSnapshot = {
  generatedAt: string;
  accountId: string;
  coreStatus: "online" | "offline" | "unknown";
  coreMeta: CoreMeta | null;
  schema: CoreDatabaseSchema | null;
  localStorageBytes: number;
  recentRecordsCount: number;
  recentRecordsPayloadBytes: number;
  kindRows: KindSampleRow[];
  moduleRows: UsageModuleRow[];
  filesMaxUploadBytes: number;
  warnings: string[];
};

type NotesPayload = {
  notes?: Array<{
    blocks?: Array<{
      attachment?: {
        size?: number;
      } | null;
    }>;
  }>;
};

type RemindersPayload = {
  tasks?: Array<{
    archivedAt?: string;
  }>;
  columns?: unknown[];
  lists?: unknown[];
};

type VehiclesPayload = {
  vehicles?: Array<{
    fuelHistory?: unknown[];
    maintenanceHistory?: unknown[];
    preventivePlan?: unknown[];
  }>;
};

type FinanceIndexPayload = {
  activeVersionId?: string;
  defaultVersionId?: string;
  versions?: unknown[];
};

type FinanceStatePayload = {
  entries?: {
    items?: unknown[];
  };
  confirmedIncomes?: unknown[];
  outcomes?: unknown[];
  paymentEvents?: {
    monthlyRules?: unknown[];
    oneTimeRules?: unknown[];
  };
  sinkingFunds?: {
    items?: unknown[];
  };
  projection?: {
    rows?: unknown[];
    unresolvedItems?: unknown[];
  };
};

const numberFormatter = new Intl.NumberFormat("en-US");
const MIN_FILES_UPLOAD_LIMIT_BYTES = 10 * 1024 * 1024;

function nowIso() {
  return new Date().toISOString();
}

function safeArrayLength(value: unknown) {
  return Array.isArray(value) ? value.length : 0;
}

function estimatePayloadBytes(value: unknown) {
  try {
    return new TextEncoder().encode(JSON.stringify(value ?? null)).length;
  } catch {
    return 0;
  }
}

function estimateLocalStorageBytes() {
  if (typeof window === "undefined") return 0;
  try {
    let total = 0;
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key) continue;
      const value = window.localStorage.getItem(key) ?? "";
      total += new TextEncoder().encode(key).length;
      total += new TextEncoder().encode(value).length;
    }
    return total;
  } catch {
    return 0;
  }
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const scaled = value / (1024 ** exponent);
  const precision = scaled >= 100 || exponent === 0 ? 0 : scaled >= 10 ? 1 : 2;
  return `${scaled.toFixed(precision)} ${units[exponent]}`;
}

function toDateTime(value: string) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parseError(error: string) {
  const normalized = error.toLowerCase();
  if (normalized.includes("core-unreachable")) return "Core is unavailable.";
  if (normalized.includes("fetch failed") || normalized.includes("failed to fetch")) return "Core is unavailable.";
  if (normalized.includes("econnrefused")) return "Core is unavailable.";
  if (normalized.includes("core-request-failed:404")) return "Core is running, but this endpoint is unavailable.";
  if (normalized.includes("core-request-failed")) return "Core request failed.";
  return "Could not load usage data.";
}

function buildKindRows(records: CoreRecord[]) {
  const map = new Map<string, KindSampleRow>();

  for (const record of records) {
    const current = map.get(record.kind);
    const estimatedPayloadBytes = estimatePayloadBytes(record.payload);

    if (!current) {
      map.set(record.kind, {
        kind: record.kind,
        count: 1,
        estimatedPayloadBytes,
        latestUpdatedAt: record.updatedAt,
      });
      continue;
    }

    map.set(record.kind, {
      kind: record.kind,
      count: current.count + 1,
      estimatedPayloadBytes: current.estimatedPayloadBytes + estimatedPayloadBytes,
      latestUpdatedAt: current.latestUpdatedAt >= record.updatedAt ? current.latestUpdatedAt : record.updatedAt,
    });
  }

  return [...map.values()]
    .sort((a, b) => {
      if (a.count !== b.count) return b.count - a.count;
      if (a.estimatedPayloadBytes !== b.estimatedPayloadBytes) return b.estimatedPayloadBytes - a.estimatedPayloadBytes;
      return a.kind.localeCompare(b.kind);
    })
    .slice(0, 14);
}

function emptyModuleRows(): UsageModuleRow[] {
  return [
    {
      id: "finances",
      label: "Finances",
      items: 0,
      estimatedBytes: 0,
      details: "No finance dataset loaded.",
      status: "empty",
    },
    {
      id: "vehicles",
      label: "Vehicles",
      items: 0,
      estimatedBytes: 0,
      details: "No vehicles dataset loaded.",
      status: "empty",
    },
    {
      id: "reminders",
      label: "Reminders",
      items: 0,
      estimatedBytes: 0,
      details: "No reminders dataset loaded.",
      status: "empty",
    },
    {
      id: "notes",
      label: "Notes",
      items: 0,
      estimatedBytes: 0,
      details: "No notes dataset loaded.",
      status: "empty",
    },
    {
      id: "files",
      label: "Files",
      items: 0,
      estimatedBytes: 0,
      details: "No files dataset loaded.",
      status: "empty",
    },
  ];
}

function replaceModuleRow(rows: UsageModuleRow[], next: UsageModuleRow) {
  return rows.map((row) => (row.id === next.id ? next : row));
}

function sumFileBytes(records: FileItemRecord[]) {
  return records.reduce((total, record) => total + (Number(record.meta?.size) || 0), 0);
}

export default function UsagePage() {
  const { userEmail } = useAuth();
  const { installedAddons } = useAddons();

  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [snapshot, setSnapshot] = useState<UsageSnapshot | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadUsage() {
      setLoading(true);
      setError("");
      setErrorCode("");

      const warnings: string[] = [];
      const accountId = userEmail ? await hashAccountId(userEmail).catch(() => "anon") : "anon";

      const [healthResult, metaResult, schemaResult, recordsResult] = await Promise.all([
        getCoreHealth(),
        getCoreMeta(),
        getCoreDatabaseSchema(),
        listCoreRecords({ limit: 250 }),
      ]);

      if (cancelled) return;

      const coreStatus: UsageSnapshot["coreStatus"] = healthResult.ok
        ? "online"
        : healthResult.error.includes("core-unreachable") || healthResult.error.includes("fetch")
          ? "offline"
          : "unknown";

      const coreMeta = metaResult.ok ? metaResult.data : null;
      const schema = schemaResult.ok ? schemaResult.data : null;
      const records = recordsResult.ok ? (recordsResult.data.records as CoreRecord[]) : [];
      const kindRows = buildKindRows(records);
      const recentRecordsPayloadBytes = records.reduce((total, record) => total + estimatePayloadBytes(record.payload), 0);

      if (!schemaResult.ok) {
        warnings.push(parseError(schemaResult.error));
      }
      if (!recordsResult.ok) {
        warnings.push(`Could not read records sample: ${recordsResult.error}`);
      }

      let moduleRows = emptyModuleRows();
      let filesMaxUploadBytes = MIN_FILES_UPLOAD_LIMIT_BYTES;

      if (userEmail) {
        const [notesResult, remindersResult, vehiclesResult] = await Promise.all([
          getLatestCoreRecord<NotesPayload>(`notes.state.v1:${accountId}`),
          getLatestCoreRecord<RemindersPayload>(`reminders.kanban.v1:${accountId}`),
          getLatestCoreRecord<VehiclesPayload>(`vehicles.state.v2:${accountId}`),
        ]);

        if (!cancelled) {
          if (notesResult.ok) {
            const notesPayload = notesResult.data.record.payload;
            const notes = Array.isArray(notesPayload.notes) ? notesPayload.notes : [];
            let blocksCount = 0;
            let attachmentsCount = 0;
            let attachmentsBytes = 0;

            for (const note of notes) {
              const blocks = Array.isArray(note.blocks) ? note.blocks : [];
              blocksCount += blocks.length;
              for (const block of blocks) {
                if (!block.attachment) continue;
                attachmentsCount += 1;
                attachmentsBytes += Number(block.attachment.size) || 0;
              }
            }

            moduleRows = replaceModuleRow(moduleRows, {
              id: "notes",
              label: "Notes",
              items: notes.length,
              estimatedBytes: estimatePayloadBytes(notesPayload) + attachmentsBytes,
              details: `${numberFormatter.format(blocksCount)} blocks · ${numberFormatter.format(attachmentsCount)} attachments`,
              status: notes.length > 0 ? "ready" : "empty",
            });
          } else if (!notesResult.error.includes("record-not-found")) {
            warnings.push(`Notes: ${notesResult.error}`);
            moduleRows = replaceModuleRow(moduleRows, {
              id: "notes",
              label: "Notes",
              items: 0,
              estimatedBytes: 0,
              details: "Could not load notes dataset.",
              status: "partial",
            });
          }

          if (remindersResult.ok) {
            const remindersPayload = remindersResult.data.record.payload;
            const tasks = Array.isArray(remindersPayload.tasks) ? remindersPayload.tasks : [];
            const columns = safeArrayLength(remindersPayload.columns);
            const lists = safeArrayLength(remindersPayload.lists);
            const archived = tasks.filter((task) => Boolean(task.archivedAt)).length;

            moduleRows = replaceModuleRow(moduleRows, {
              id: "reminders",
              label: "Reminders",
              items: tasks.length,
              estimatedBytes: estimatePayloadBytes(remindersPayload),
              details: `${numberFormatter.format(columns)} columns · ${numberFormatter.format(lists)} lists · ${numberFormatter.format(archived)} archived`,
              status: tasks.length > 0 || columns > 0 ? "ready" : "empty",
            });
          } else if (!remindersResult.error.includes("record-not-found")) {
            warnings.push(`Reminders: ${remindersResult.error}`);
            moduleRows = replaceModuleRow(moduleRows, {
              id: "reminders",
              label: "Reminders",
              items: 0,
              estimatedBytes: 0,
              details: "Could not load reminders dataset.",
              status: "partial",
            });
          }

          if (vehiclesResult.ok) {
            const vehiclesPayload = vehiclesResult.data.record.payload;
            const vehicles = Array.isArray(vehiclesPayload.vehicles) ? vehiclesPayload.vehicles : [];

            let fuelLogs = 0;
            let maintenanceLogs = 0;
            let preventiveItems = 0;
            for (const vehicle of vehicles) {
              fuelLogs += safeArrayLength(vehicle.fuelHistory);
              maintenanceLogs += safeArrayLength(vehicle.maintenanceHistory);
              preventiveItems += safeArrayLength(vehicle.preventivePlan);
            }

            moduleRows = replaceModuleRow(moduleRows, {
              id: "vehicles",
              label: "Vehicles",
              items: vehicles.length,
              estimatedBytes: estimatePayloadBytes(vehiclesPayload),
              details: `${numberFormatter.format(fuelLogs)} fuel logs · ${numberFormatter.format(maintenanceLogs)} maintenances · ${numberFormatter.format(preventiveItems)} preventive`,
              status: vehicles.length > 0 ? "ready" : "empty",
            });
          } else if (!vehiclesResult.error.includes("record-not-found")) {
            warnings.push(`Vehicles: ${vehiclesResult.error}`);
            moduleRows = replaceModuleRow(moduleRows, {
              id: "vehicles",
              label: "Vehicles",
              items: 0,
              estimatedBytes: 0,
              details: "Could not load vehicles dataset.",
              status: "partial",
            });
          }

          const financeIndexResult = await getLatestCoreRecord<FinanceIndexPayload>(`finance.index.v2:${accountId}`);
          if (financeIndexResult.ok) {
            const indexPayload = financeIndexResult.data.record.payload;
            const activeVersionId = String(indexPayload.activeVersionId || indexPayload.defaultVersionId || "default");

            const [financeStateResult, financeAttachmentsResult] = await Promise.all([
              getLatestCoreRecord<FinanceStatePayload>(`finance.state.v2:${accountId}:${activeVersionId}`),
              listFinanceAttachments({ accountId, versionId: activeVersionId }),
            ]);

            if (financeStateResult.ok) {
              const financePayload = financeStateResult.data.record.payload;
              const entries = safeArrayLength(financePayload.entries?.items);
              const confirmedIncomes = safeArrayLength(financePayload.confirmedIncomes);
              const outcomes = safeArrayLength(financePayload.outcomes);
              const monthlyRules = safeArrayLength(financePayload.paymentEvents?.monthlyRules);
              const oneTimeRules = safeArrayLength(financePayload.paymentEvents?.oneTimeRules);
              const sinkingFunds = safeArrayLength(financePayload.sinkingFunds?.items);
              const projectedRows = safeArrayLength(financePayload.projection?.rows);
              const unresolvedRows = safeArrayLength(financePayload.projection?.unresolvedItems);

              const attachmentsCount = financeAttachmentsResult.ok ? financeAttachmentsResult.data.count : 0;
              const attachmentsBytes = financeAttachmentsResult.ok
                ? financeAttachmentsResult.data.records.reduce((total, row) => total + (Number(row.meta.size) || 0), 0)
                : 0;

              moduleRows = replaceModuleRow(moduleRows, {
                id: "finances",
                label: "Finances",
                items: entries + confirmedIncomes + outcomes + monthlyRules + oneTimeRules + sinkingFunds,
                estimatedBytes: estimatePayloadBytes(financePayload) + attachmentsBytes,
                details: `${numberFormatter.format(entries + confirmedIncomes)} incomes · ${numberFormatter.format(outcomes)} outcomes · ${numberFormatter.format(monthlyRules + oneTimeRules)} schedule rules · ${numberFormatter.format(projectedRows)} projected rows · ${numberFormatter.format(unresolvedRows)} unresolved`,
                status: "ready",
              });

              if (!financeAttachmentsResult.ok && !financeAttachmentsResult.error.includes("record-not-found")) {
                warnings.push(`Finance attachments: ${financeAttachmentsResult.error}`);
              }
            } else if (!financeStateResult.error.includes("record-not-found")) {
              warnings.push(`Finances: ${financeStateResult.error}`);
              moduleRows = replaceModuleRow(moduleRows, {
                id: "finances",
                label: "Finances",
                items: 0,
                estimatedBytes: 0,
                details: "Could not load finances dataset.",
                status: "partial",
              });
            }
          } else if (!financeIndexResult.error.includes("record-not-found")) {
            warnings.push(`Finances index: ${financeIndexResult.error}`);
            moduleRows = replaceModuleRow(moduleRows, {
              id: "finances",
              label: "Finances",
              items: 0,
              estimatedBytes: 0,
              details: "Could not load finances index.",
              status: "partial",
            });
          }

          const [filesConfigResult, filesActiveResult, filesTrashResult, fileFoldersResult] = await Promise.all([
            getFilesConfig({ accountId }),
            listFiles({ accountId, scope: "active", limit: 250 }),
            listFiles({ accountId, scope: "trash", limit: 250 }),
            listFileFolders({ accountId, scope: "all" }),
          ]);

          if (filesConfigResult.ok) {
            filesMaxUploadBytes = filesConfigResult.data.config.maxUploadBytes;
          }

          const activeFilesTotal = filesActiveResult.ok ? filesActiveResult.data.total : 0;
          const trashFilesTotal = filesTrashResult.ok ? filesTrashResult.data.total : 0;
          const activeSample = filesActiveResult.ok ? filesActiveResult.data.records.length : 0;
          const trashSample = filesTrashResult.ok ? filesTrashResult.data.records.length : 0;
          const folderCount = fileFoldersResult.ok ? fileFoldersResult.data.count : 0;
          const sampledBytes = (filesActiveResult.ok ? sumFileBytes(filesActiveResult.data.records) : 0)
            + (filesTrashResult.ok ? sumFileBytes(filesTrashResult.data.records) : 0);

          const filesPartial = (filesActiveResult.ok && activeFilesTotal > activeSample)
            || (filesTrashResult.ok && trashFilesTotal > trashSample)
            || !filesActiveResult.ok
            || !filesTrashResult.ok;

          if (!filesActiveResult.ok) {
            warnings.push(`Files (active): ${filesActiveResult.error}`);
          }
          if (!filesTrashResult.ok) {
            warnings.push(`Files (trash): ${filesTrashResult.error}`);
          }
          if (!fileFoldersResult.ok) {
            warnings.push(`Files (folders): ${fileFoldersResult.error}`);
          }

          moduleRows = replaceModuleRow(moduleRows, {
            id: "files",
            label: "Files",
            items: activeFilesTotal + trashFilesTotal,
            estimatedBytes: sampledBytes,
            details: `${numberFormatter.format(activeFilesTotal)} active · ${numberFormatter.format(trashFilesTotal)} trash · ${numberFormatter.format(folderCount)} folders${filesPartial ? " · size sampled" : ""}`,
            status: activeFilesTotal + trashFilesTotal > 0 ? (filesPartial ? "partial" : "ready") : "empty",
          });
        }
      }

      const nextSnapshot: UsageSnapshot = {
        generatedAt: nowIso(),
        accountId,
        coreStatus,
        coreMeta,
        schema,
        localStorageBytes: estimateLocalStorageBytes(),
        recentRecordsCount: recordsResult.ok ? recordsResult.data.count : 0,
        recentRecordsPayloadBytes,
        kindRows,
        moduleRows,
        filesMaxUploadBytes,
        warnings,
      };

      if (!schemaResult.ok && !recordsResult.ok) {
        setError(parseError(schemaResult.error));
        setErrorCode(schemaResult.error);
      }

      if (!cancelled) {
        setSnapshot(nextSnapshot);
        setLoading(false);
      }
    }

    void loadUsage();

    return () => {
      cancelled = true;
    };
  }, [reloadToken, userEmail]);

  const totalRows = useMemo(() => {
    if (!snapshot?.schema) return 0;
    return snapshot.schema.tables.reduce((sum, table) => sum + table.rowCount, 0);
  }, [snapshot]);

  const encryptedRows = useMemo(() => {
    if (!snapshot?.schema) return 0;
    const encryptedTable = snapshot.schema.tables.find((table) => table.name === "encrypted_records");
    return encryptedTable?.rowCount ?? 0;
  }, [snapshot]);

  const moduleItems = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.moduleRows.reduce((sum, row) => sum + row.items, 0);
  }, [snapshot]);

  const moduleEstimatedBytes = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.moduleRows.reduce((sum, row) => sum + row.estimatedBytes, 0);
  }, [snapshot]);

  return (
    <div className={styles.page}>
      <section className={styles.headerRow}>
        <div className={styles.headerMeta}>
          <h1 className={styles.pageTitle}>
            <IconChartBar className={styles.pageTitleIcon} />
            Usage report
          </h1>
          <p className={styles.pageSubtitle}>
            Storage usage and dataset quantities by module.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className={styles.refreshButton}
          onClick={() => setReloadToken((previous) => previous + 1)}
          disabled={loading}
        >
          <IconRefresh className={`${styles.iconSmall} ${loading ? styles.spin : ""}`} />
          Refresh
        </Button>
      </section>

      <section className={styles.card}>
        <p className={styles.metaText}>
          Core status: {snapshot?.coreStatus ?? "checking"}
          {snapshot?.coreMeta ? ` · ${snapshot.coreMeta.runtime} · ${snapshot.coreMeta.url}` : ""}
        </p>
        <p className={styles.metaText}>
          Account dataset: {snapshot?.accountId ?? "-"}
        </p>
        <p className={styles.metaText}>
          Generated at: {toDateTime(snapshot?.generatedAt ?? "")}
        </p>
      </section>

      {error && (
        <section className={styles.errorCard}>
          <p className={styles.errorText}>{error}</p>
          {errorCode ? <p className={styles.errorCode}>{errorCode}</p> : null}
          <p className={styles.errorHint}>
            If you are in web mode, run `npm run dev:core`. If you are in desktop mode, restart the app.
          </p>
        </section>
      )}

      {snapshot && snapshot.warnings.length > 0 && (
        <section className={styles.warningCard}>
          <p className={styles.warningTitle}>Partial data loaded</p>
          <div className={styles.warningList}>
            {snapshot.warnings.slice(0, 6).map((warning) => (
              <p key={warning} className={styles.warningText}>{warning}</p>
            ))}
          </div>
        </section>
      )}

      <section className={styles.summaryGrid}>
        <article className={styles.card}>
          <p className={styles.metaText}>Encrypted records</p>
          <p className={styles.valueText}>{numberFormatter.format(encryptedRows)}</p>
        </article>
        <article className={styles.card}>
          <p className={styles.metaText}>Total rows (all tables)</p>
          <p className={styles.valueText}>{numberFormatter.format(totalRows)}</p>
        </article>
        <article className={styles.card}>
          <p className={styles.metaText}>Estimated module size</p>
          <p className={styles.valueText}>{formatBytes(moduleEstimatedBytes)}</p>
        </article>
        <article className={styles.card}>
          <p className={styles.metaText}>Local browser cache</p>
          <p className={styles.valueText}>{formatBytes(snapshot?.localStorageBytes ?? 0)}</p>
        </article>
      </section>

      <section className={styles.summaryGrid}>
        <article className={styles.card}>
          <p className={styles.metaText}>Installed modules</p>
          <p className={styles.valueText}>{numberFormatter.format(installedAddons.length)}</p>
        </article>
        <article className={styles.card}>
          <p className={styles.metaText}>Items across modules</p>
          <p className={styles.valueText}>{numberFormatter.format(moduleItems)}</p>
        </article>
        <article className={styles.card}>
          <p className={styles.metaText}>Sampled records payload</p>
          <p className={styles.valueText}>{formatBytes(snapshot?.recentRecordsPayloadBytes ?? 0)}</p>
          <p className={styles.metaText}>Window: latest {numberFormatter.format(snapshot?.recentRecordsCount ?? 0)} records</p>
        </article>
        <article className={styles.card}>
          <p className={styles.metaText}>Files max upload limit</p>
          <p className={styles.valueText}>{formatBytes(snapshot?.filesMaxUploadBytes ?? MIN_FILES_UPLOAD_LIMIT_BYTES)}</p>
        </article>
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeaderRow}>
          <h2 className={styles.cardTitle}>Module usage</h2>
          <p className={styles.metaText}>Estimated from each module dataset</p>
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr className={styles.tableHeadRow}>
                <th className={styles.cell}>Module</th>
                <th className={styles.cell}>Items</th>
                <th className={styles.cell}>Estimated size</th>
                <th className={styles.cell}>Details</th>
                <th className={styles.cell}>Status</th>
              </tr>
            </thead>
            <tbody>
              {!snapshot || snapshot.moduleRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className={styles.emptyCell}>No usage rows available.</td>
                </tr>
              ) : (
                snapshot.moduleRows.map((row) => (
                  <tr key={row.id} className={styles.tableRow}>
                    <td className={styles.cellStrong}>{row.label}</td>
                    <td className={styles.cell}>{numberFormatter.format(row.items)}</td>
                    <td className={styles.cell}>{formatBytes(row.estimatedBytes)}</td>
                    <td className={styles.cell}>{row.details}</td>
                    <td className={styles.cell}>
                      <span className={`${styles.statusPill} ${row.status === "ready" ? styles.statusReady : row.status === "partial" ? styles.statusPartial : styles.statusEmpty}`}>
                        {row.status === "ready" ? "Ready" : row.status === "partial" ? "Partial" : "Empty"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeaderRow}>
          <h2 className={styles.cardTitle}>Top kinds (latest records sample)</h2>
          <p className={styles.metaText}>Grouped by record kind</p>
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr className={styles.tableHeadRow}>
                <th className={styles.cell}>Kind</th>
                <th className={styles.cell}>Records</th>
                <th className={styles.cell}>Estimated payload</th>
                <th className={styles.cell}>Latest update</th>
              </tr>
            </thead>
            <tbody>
              {!snapshot || snapshot.kindRows.length === 0 ? (
                <tr>
                  <td className={styles.emptyCell} colSpan={4}>No records found.</td>
                </tr>
              ) : (
                snapshot.kindRows.map((row) => (
                  <tr key={row.kind} className={styles.tableRow}>
                    <td className={styles.kindCell}>{row.kind}</td>
                    <td className={styles.cell}>{numberFormatter.format(row.count)}</td>
                    <td className={styles.cell}>{formatBytes(row.estimatedPayloadBytes)}</td>
                    <td className={styles.cell}>{toDateTime(row.latestUpdatedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {snapshot?.schema && (
        <section className={styles.cardStack}>
          <p className={styles.sectionLabel}>Core paths</p>
          <p className={styles.metaText}>Storage: {snapshot.schema.storage}</p>
          <p className={styles.metaText}>Data directory: {snapshot.schema.dataDir}</p>
          <p className={styles.metaText}>Database file: {snapshot.schema.databasePath}</p>
        </section>
      )}

      {loading && !snapshot && !error && (
        <section className={styles.card}>
          <p className={styles.loadingText}>Loading usage report...</p>
        </section>
      )}

      {!userEmail && (
        <section className={styles.card}>
          <p className={styles.loadingText}>Sign in to load account-scoped usage metrics.</p>
        </section>
      )}

      <section className={styles.cardStack}>
        <p className={styles.sectionLabel}>Notes about this report</p>
        <p className={styles.metaText}>Sizes are estimates based on payload JSON and known metadata.</p>
        <p className={styles.metaText}>Files size can be sampled when there are more than 250 entries.</p>
      </section>

      <section className={styles.footerCard}>
        <IconDatabase className={styles.footerIcon} />
        <p className={styles.footerText}>Usage report is account-scoped and refreshes on demand.</p>
      </section>
    </div>
  );
}
