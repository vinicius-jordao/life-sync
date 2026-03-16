import { useEffect, useMemo, useState } from "react";
import { IconDatabase, IconRefresh } from "@tabler/icons-react";
import { Button } from "@/components/ui/Button";
import {
  getCoreDatabaseSchema,
  getCoreHealth,
  getCoreMeta,
  listCoreRecords,
  type CoreDatabaseSchema,
  type CoreMeta,
  type CoreRecord,
} from "@/lib/core-client";
import styles from "./index.module.css";

type KindSummary = {
  kind: string;
  count: number;
  latestUpdatedAt: string;
};

function toDateTime(value: string) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("en-US");
}

function parseError(message: string) {
  const normalized = message.toLowerCase();
  if (normalized.includes("core-unreachable")) return "Core is unavailable.";
  if (normalized.includes("fetch failed") || normalized.includes("failed to fetch")) return "Core is unavailable.";
  if (normalized.includes("econnrefused")) return "Core is unavailable.";
  if (normalized.includes("core-request-failed:404")) return "Core is running, but this endpoint is unavailable.";
  if (normalized.includes("core-request-failed")) return "Core request failed.";
  if (message.includes("read-schema-failed")) return "Could not read database schema.";
  return "Could not load database structure.";
}

function buildKindSummary(records: CoreRecord[]) {
  const map = new Map<string, KindSummary>();
  for (const record of records) {
    const current = map.get(record.kind);
    if (!current) {
      map.set(record.kind, {
        kind: record.kind,
        count: 1,
        latestUpdatedAt: record.updatedAt,
      });
      continue;
    }

    map.set(record.kind, {
      kind: record.kind,
      count: current.count + 1,
      latestUpdatedAt:
        current.latestUpdatedAt >= record.updatedAt ? current.latestUpdatedAt : record.updatedAt,
    });
  }

  return [...map.values()].sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    return a.kind.localeCompare(b.kind);
  });
}

export default function DatabasePage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [schema, setSchema] = useState<CoreDatabaseSchema | null>(null);
  const [kindSummary, setKindSummary] = useState<KindSummary[]>([]);
  const [coreMeta, setCoreMeta] = useState<CoreMeta | null>(null);
  const [coreStatus, setCoreStatus] = useState<"online" | "offline" | "unknown">("unknown");
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function loadData() {
      setLoading(true);
      setError("");
      setErrorCode("");

      const [schemaResult, recordsResult, healthResult, metaResult] = await Promise.all([
        getCoreDatabaseSchema(),
        listCoreRecords({ limit: 250 }),
        getCoreHealth(),
        getCoreMeta(),
      ]);

      if (cancelled) return;

      setCoreStatus(healthResult.ok ? "online" : "offline");
      setCoreMeta(metaResult.ok ? metaResult.data : null);

      if (!schemaResult.ok) {
        setError(parseError(schemaResult.error));
        setErrorCode(schemaResult.error);
        setSchema(null);
        setKindSummary([]);
        setLoading(false);
        return;
      }

      setSchema(schemaResult.data);

      if (recordsResult.ok) {
        setKindSummary(buildKindSummary(recordsResult.data.records as CoreRecord[]));
      } else {
        setKindSummary([]);
      }

      setLoading(false);
    }

    void loadData();

    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const totalRows = useMemo(() => {
    if (!schema) return 0;
    return schema.tables.reduce((sum, table) => sum + table.rowCount, 0);
  }, [schema]);

  return (
    <div className={styles.page}>
      <section className={styles.headerRow}>
        <div className={styles.headerMeta}>
          <h1 className={styles.pageTitle}>
            <IconDatabase className={styles.pageTitleIcon} />
            Database structure
          </h1>
          <p className={styles.pageSubtitle}>
            Real-time schema from the encrypted local Core database.
          </p>
        </div>
        <Button type="button" variant="outline" className={styles.refreshButton} onClick={() => setReloadToken((prev) => prev + 1)} disabled={loading}>
          <IconRefresh className={`${styles.iconSmall} ${loading ? styles.spin : ""}`} />
          Refresh
        </Button>
      </section>

      <section className={styles.card}>
        <p className={styles.metaText}>
          Core status: {coreStatus === "online" ? "online" : coreStatus === "offline" ? "offline" : "checking"}{coreMeta ? ` · ${coreMeta.runtime} · ${coreMeta.url}` : ""}
        </p>
      </section>

      {error && (
        <section className={styles.errorCard}>
          <p className={styles.errorText}>{error}</p>
          {errorCode ? (
            <p className={styles.errorCode}>{errorCode}</p>
          ) : null}
          <p className={styles.errorHint}>
            If you are in web mode, run `npm run dev:core`. If you are in desktop mode, restart the app.
          </p>
        </section>
      )}

      {schema && (
        <>
          <section className={`grid grid-cols-1 md:grid-cols-3 ${styles.summaryGrid}`}>
            <article className={styles.card}>
              <p className={styles.metaText}>Storage</p>
              <p className={styles.valueText}>{schema.storage}</p>
            </article>
            <article className={styles.card}>
              <p className={styles.metaText}>Tables</p>
              <p className={styles.valueText}>{schema.tables.length}</p>
            </article>
            <article className={styles.card}>
              <p className={styles.metaText}>Rows</p>
              <p className={styles.valueText}>{totalRows}</p>
            </article>
          </section>

          <section className={styles.cardStack}>
            <p className={styles.sectionLabel}>Core paths</p>
            <p className={styles.metaText}>Data directory: {schema.dataDir}</p>
            <p className={styles.metaText}>Database file: {schema.databasePath}</p>
            <p className={styles.metaText}>Generated at: {toDateTime(schema.generatedAt)}</p>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHeaderRow}>
              <h2 className={styles.cardTitle}>Record kinds</h2>
              <p className={styles.metaText}>Based on latest 250 records</p>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr className={styles.tableHeadRow}>
                    <th className={styles.cellY}>Kind</th>
                    <th className={styles.cellY}>Records</th>
                    <th className={styles.cellY}>Latest update</th>
                  </tr>
                </thead>
                <tbody>
                  {kindSummary.length === 0 && (
                    <tr>
                      <td className={styles.emptyCell} colSpan={3}>No records found.</td>
                    </tr>
                  )}
                  {kindSummary.map((row) => (
                    <tr key={row.kind} className={styles.tableRow}>
                      <td className={styles.kindCell}>{row.kind}</td>
                      <td className={styles.cellY}>{row.count}</td>
                      <td className={styles.cellY}>{toDateTime(row.latestUpdatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className={styles.tablesStack}>
            {schema.tables.map((table) => (
              <article key={table.name} className={styles.card}>
                <div className={styles.cardHeaderRow}>
                  <h2 className={styles.cardTitle}>{table.name}</h2>
                  <span className={styles.metaText}>{table.rowCount} row(s)</span>
                </div>

                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr className={styles.tableHeadRow}>
                        <th className={styles.cellY}>Column</th>
                        <th className={styles.cellY}>Type</th>
                        <th className={styles.cellY}>Not null</th>
                        <th className={styles.cellY}>Primary key</th>
                        <th className={styles.cellY}>Default</th>
                      </tr>
                    </thead>
                    <tbody>
                      {table.columns.map((column) => (
                        <tr key={`${table.name}:${column.name}`} className={styles.tableRow}>
                          <td className={styles.kindCell}>{column.name}</td>
                          <td className={styles.cellY}>{column.type || "-"}</td>
                          <td className={styles.cellY}>{column.notNull ? "Yes" : "No"}</td>
                          <td className={styles.cellY}>{column.primaryKey ? "Yes" : "No"}</td>
                          <td className={styles.cellY}>{column.defaultValue || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className={styles.indexesBlock}>
                  <p className={styles.metaText}>Indexes</p>
                  {table.indexes.length === 0 ? (
                    <p className={styles.metaText}>No indexes.</p>
                  ) : (
                    <div className={styles.indexesWrap}>
                      {table.indexes.map((index) => (
                        <span key={`${table.name}:${index.name}`} className={styles.indexPill}>
                          {index.name} · {index.unique ? "unique" : "non-unique"} · {index.origin}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </section>
        </>
      )}

      {loading && !schema && !error && (
        <section className={styles.card}>
          <p className={styles.loadingText}>Loading database structure...</p>
        </section>
      )}
    </div>
  );
}
