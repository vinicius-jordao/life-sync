import { useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  IconCheck,
  IconDots,
  IconPlus,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Switch } from "@/components/ui/Switch";
import { ContextMenu, type ContextMenuOption, useContextMenu } from "@/components/ui/ContextMenu";
import { Dropdown } from "@/components/ui/Dropdown";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { useAuth } from "@/hooks/use-auth";
import {
  createCoreRecord,
  getLatestCoreRecord,
  updateCoreRecord,
} from "@/lib/core-client";
import { hashAccountId } from "@/features/finances/utils";
import styles from "./index.module.css";

type ReminderPriority = "low" | "medium" | "high";
type ReminderModuleTab = "board" | "archived" | "settings";

type ReminderAuditEntry = {
  id: string;
  entityType: "task" | "column" | "settings" | "system";
  entityId: string;
  action: string;
  description: string;
  createdAt: string;
};

type ReminderTask = {
  id: string;
  title: string;
  notes: string;
  linkedNoteIds: string[];
  list: string;
  status: string;
  priority: ReminderPriority;
  dueDate: string;
  remindAt: string;
  externalSource: string;
  externalId: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string;
  archivedAt: string;
};

type ReminderColumn = {
  id: string;
  title: string;
  subtitle: string;
  isDoneColumn: boolean;
  createdAt: string;
  updatedAt: string;
};

type ReminderBoardState = {
  schemaVersion: 1 | 2;
  accountId: string;
  lists: string[];
  columns: ReminderColumn[];
  tasks: ReminderTask[];
  settings: {
    autoArchiveDoneDays: number;
  };
  auditLog: ReminderAuditEntry[];
  updatedAt: string;
};

type ReminderFormState = {
  title: string;
  notes: string;
  linkedNoteIds: string[];
  list: string;
  status: string;
  priority: ReminderPriority;
  dueDate: string;
  remindAt: string;
};

type ReminderNoteSummary = {
  id: string;
  title: string;
};

type ColumnFormState = {
  title: string;
  subtitle: string;
  isDoneColumn: boolean;
};

type StorageMode = "core" | "local";

type RemindersContextPayload =
  | { type: "task"; task: ReminderTask; isDoneTask: boolean }
  | { type: "column"; column: ReminderColumn };

const CORE_KIND_PREFIX = "reminders.kanban.v1:";
const LOCAL_STORAGE_KEY_PREFIX = "lifehub-reminders-local-v1:";
const NOTES_CORE_KIND_PREFIX = "notes.state.v1:";
const NOTES_LOCAL_STORAGE_KEY_PREFIX = "lifehub-notes-local-v1:";
const DEFAULT_AUTO_ARCHIVE_DONE_DAYS = 7;
const MAX_AUDIT_LOG_ENTRIES = 5000;
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LISTS = ["Personal", "Work", "Errands"];
const DEFAULT_COLUMNS: ReminderColumn[] = [
  {
    id: "backlog",
    title: "Backlog",
    subtitle: "Upcoming reminders",
    isDoneColumn: false,
    createdAt: "",
    updatedAt: "",
  },
  {
    id: "today",
    title: "Today",
    subtitle: "Needs your attention now",
    isDoneColumn: false,
    createdAt: "",
    updatedAt: "",
  },
  {
    id: "inProgress",
    title: "In progress",
    subtitle: "Currently being worked on",
    isDoneColumn: false,
    createdAt: "",
    updatedAt: "",
  },
  {
    id: "done",
    title: "Done",
    subtitle: "Completed reminders",
    isDoneColumn: true,
    createdAt: "",
    updatedAt: "",
  },
];
const PRIORITY_META: Record<ReminderPriority, { title: string; weight: number }> = {
  high: { title: "High", weight: 3 },
  medium: { title: "Medium", weight: 2 },
  low: { title: "Low", weight: 1 },
};

const priorityOptions = ["high", "medium", "low"].map((priority) => ({
  value: priority,
  label: PRIORITY_META[priority as ReminderPriority].title,
}));

const moduleTabOptions: Array<{ value: ReminderModuleTab; label: string }> = [
  { value: "board", label: "Board" },
  { value: "archived", label: "Archived" },
  { value: "settings", label: "Settings" },
];

function localStorageKey(accountId: string) {
  return `${LOCAL_STORAGE_KEY_PREFIX}${accountId}`;
}

function nowIso() {
  return new Date().toISOString();
}

function uid(prefix: string) {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${random}`;
}

function getTodayIsoLocal() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeLegacyStatus(value: unknown): string {
  if (value === "today" || value === "inProgress" || value === "done") {
    return String(value);
  }
  return "backlog";
}

function normalizePriority(value: unknown): ReminderPriority {
  if (value === "high" || value === "low") {
    return value;
  }
  return "medium";
}

function normalizeAutoArchiveDoneDays(value: unknown) {
  const parsed = Number.parseInt(String(value ?? DEFAULT_AUTO_ARCHIVE_DONE_DAYS), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_AUTO_ARCHIVE_DONE_DAYS;
  return Math.min(365, Math.max(1, parsed));
}

function normalizeLinkedNoteIds(value: unknown) {
  const source = Array.isArray(value) ? value : [];
  const dedup = new Set<string>();
  const next: string[] = [];
  for (const item of source) {
    const parsed = String(item ?? "").trim();
    if (!parsed || dedup.has(parsed)) continue;
    dedup.add(parsed);
    next.push(parsed);
  }
  return next;
}

function normalizeAuditEntry(value: unknown): ReminderAuditEntry | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ReminderAuditEntry>;
  const entityType = String(raw.entityType ?? "").trim();
  const allowedEntityTypes = new Set(["task", "column", "settings", "system"]);
  if (!allowedEntityTypes.has(entityType)) return null;
  const action = String(raw.action ?? "").trim();
  const description = String(raw.description ?? "").trim();
  const createdAt = String(raw.createdAt ?? "").trim();
  if (!action || !description || !createdAt) return null;
  return {
    id: String(raw.id ?? "").trim() || uid("reminder-audit"),
    entityType: entityType as ReminderAuditEntry["entityType"],
    entityId: String(raw.entityId ?? "").trim(),
    action,
    description,
    createdAt,
  };
}

function normalizeAuditLog(value: unknown) {
  if (!Array.isArray(value)) return [];
  const result: ReminderAuditEntry[] = [];
  for (const item of value) {
    const entry = normalizeAuditEntry(item);
    if (!entry) continue;
    result.push(entry);
    if (result.length >= MAX_AUDIT_LOG_ENTRIES) break;
  }
  return result;
}

function appendAuditEntry(state: ReminderBoardState, entry: ReminderAuditEntry): ReminderBoardState {
  const nextLog = [entry, ...state.auditLog].slice(0, MAX_AUDIT_LOG_ENTRIES);
  return {
    ...state,
    auditLog: nextLog,
  };
}

function withAudit(
  state: ReminderBoardState,
  entry: Omit<ReminderAuditEntry, "id" | "createdAt"> & { createdAt?: string },
): ReminderBoardState {
  return appendAuditEntry(state, {
    ...entry,
    id: uid("reminder-audit"),
    createdAt: entry.createdAt || nowIso(),
  });
}

function parseIsoTimestamp(value: string) {
  if (!value) return Number.NaN;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function autoArchiveDoneTasks(state: ReminderBoardState, referenceNowIso = nowIso()) {
  const doneIds = new Set(state.columns.filter((column) => column.isDoneColumn).map((column) => column.id));
  if (doneIds.size === 0) {
    return { state, changed: false };
  }

  const threshold = parseIsoTimestamp(referenceNowIso) - (state.settings.autoArchiveDoneDays * DAY_IN_MS);
  if (!Number.isFinite(threshold)) {
    return { state, changed: false };
  }

  let changed = false;
  let nextState = state;
  const archivedTaskIds = new Set<string>();
  const nextTasks = state.tasks.map((task) => {
    if (task.archivedAt) return task;
    if (!doneIds.has(task.status)) return task;
    const anchorTime = parseIsoTimestamp(task.completedAt || task.updatedAt);
    if (!Number.isFinite(anchorTime) || anchorTime > threshold) return task;
    changed = true;
    archivedTaskIds.add(task.id);
    return {
      ...task,
      archivedAt: referenceNowIso,
      updatedAt: referenceNowIso,
    };
  });

  if (!changed) {
    return { state, changed: false };
  }

  nextState = {
    ...state,
    tasks: sortTasks(nextTasks, state.columns),
    updatedAt: referenceNowIso,
  };

  for (const task of nextTasks) {
    if (!archivedTaskIds.has(task.id)) continue;
    nextState = withAudit(nextState, {
      entityType: "task",
      entityId: task.id,
      action: "auto-archived",
      description: `Task auto-archived after ${state.settings.autoArchiveDoneDays} day(s) in Done.`,
      createdAt: referenceNowIso,
    });
  }

  return { state: nextState, changed: true };
}

function normalizeReminderNotesCatalog(value: unknown): ReminderNoteSummary[] {
  if (!value || typeof value !== "object") return [];
  const raw = value as { notes?: unknown };
  const notes = Array.isArray(raw.notes) ? raw.notes : [];
  const dedup = new Set<string>();
  const next: ReminderNoteSummary[] = [];
  for (const note of notes) {
    if (!note || typeof note !== "object") continue;
    const record = note as { id?: unknown; title?: unknown };
    const id = String(record.id ?? "").trim();
    if (!id || dedup.has(id)) continue;
    dedup.add(id);
    const title = String(record.title ?? "").trim() || "Untitled note";
    next.push({ id, title });
  }
  return next.sort((a, b) => a.title.localeCompare(b.title));
}

function readLocalNotesCatalog(accountId: string) {
  try {
    const raw = localStorage.getItem(`${NOTES_LOCAL_STORAGE_KEY_PREFIX}${accountId}`);
    if (!raw) return [];
    return normalizeReminderNotesCatalog(JSON.parse(raw));
  } catch {
    return [];
  }
}

async function loadNotesCatalog(accountId: string) {
  if (!accountId) return [];
  const kind = `${NOTES_CORE_KIND_PREFIX}${accountId}`;
  const latest = await getLatestCoreRecord<unknown>(kind);
  if (latest.ok) {
    return normalizeReminderNotesCatalog(latest.data.record.payload);
  }
  return readLocalNotesCatalog(accountId);
}

function toArrayValue(value: string | number | Array<string | number>) {
  return Array.isArray(value) ? value : [value];
}

function normalizeTask(value: unknown): ReminderTask | null {
  if (!value || typeof value !== "object") return null;

  const raw = value as Partial<ReminderTask>;
  const title = String(raw.title ?? "").trim();
  if (!title) return null;
  const rawStatus = String(raw.status ?? "").trim();

  return {
    id: String(raw.id ?? "").trim() || uid("reminder"),
    title,
    notes: String(raw.notes ?? "").trim(),
    linkedNoteIds: normalizeLinkedNoteIds((raw as { linkedNoteIds?: unknown }).linkedNoteIds),
    list: String(raw.list ?? "").trim() || "Personal",
    status: rawStatus || "backlog",
    priority: normalizePriority(raw.priority),
    dueDate: String(raw.dueDate ?? "").trim(),
    remindAt: String(raw.remindAt ?? "").trim(),
    externalSource: String((raw as { externalSource?: unknown }).externalSource ?? "").trim(),
    externalId: String((raw as { externalId?: unknown }).externalId ?? "").trim(),
    createdAt: String(raw.createdAt ?? "").trim() || nowIso(),
    updatedAt: String(raw.updatedAt ?? "").trim() || nowIso(),
    completedAt: String(raw.completedAt ?? "").trim(),
    archivedAt: String((raw as { archivedAt?: unknown }).archivedAt ?? "").trim(),
  };
}

function normalizeColumn(value: unknown): ReminderColumn | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ReminderColumn>;

  const id = String(raw.id ?? "").trim();
  const title = String(raw.title ?? "").trim();
  if (!id || !title) return null;

  return {
    id,
    title,
    subtitle: String(raw.subtitle ?? "").trim(),
    isDoneColumn: Boolean(raw.isDoneColumn),
    createdAt: String(raw.createdAt ?? "").trim() || nowIso(),
    updatedAt: String(raw.updatedAt ?? "").trim() || nowIso(),
  };
}

function normalizeColumns(value: unknown): ReminderColumn[] {
  const source = Array.isArray(value) ? value : [];
  const dedup = new Set<string>();
  const columns: ReminderColumn[] = [];

  for (const item of source) {
    const parsed = normalizeColumn(item);
    if (!parsed) continue;
    if (dedup.has(parsed.id)) continue;
    dedup.add(parsed.id);
    columns.push(parsed);
  }

  if (columns.length === 0) {
    return DEFAULT_COLUMNS.map((column) => ({
      ...column,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }));
  }

  const doneColumns = columns.filter((column) => column.isDoneColumn);
  if (doneColumns.length === 0) {
    columns.push({
      id: "done",
      title: "Done",
      subtitle: "Completed reminders",
      isDoneColumn: true,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
  } else if (doneColumns.length > 1) {
    let doneFound = false;
    for (let index = 0; index < columns.length; index += 1) {
      if (!columns[index].isDoneColumn) continue;
      if (!doneFound) {
        doneFound = true;
        continue;
      }
      columns[index] = { ...columns[index], isDoneColumn: false };
    }
  }

  return columns;
}

function normalizeLists(value: unknown, tasks: ReminderTask[]) {
  const fromPayload = Array.isArray(value)
    ? value
      .map((item) => String(item ?? "").trim())
      .filter(Boolean)
    : [];

  const fromTasks = tasks.map((task) => task.list).filter(Boolean);

  const dedup = new Set<string>([...DEFAULT_LISTS, ...fromPayload, ...fromTasks]);
  return [...dedup].sort((a, b) => a.localeCompare(b));
}

function normalizeBoardPayload(value: unknown, accountId: string): ReminderBoardState {
  if (!value || typeof value !== "object") {
    return {
      schemaVersion: 2,
      accountId,
      lists: [...DEFAULT_LISTS],
      columns: normalizeColumns(null),
      tasks: [],
      settings: {
        autoArchiveDoneDays: DEFAULT_AUTO_ARCHIVE_DONE_DAYS,
      },
      auditLog: [],
      updatedAt: nowIso(),
    };
  }

  const raw = value as Partial<ReminderBoardState>;
  const columns = normalizeColumns(raw.columns);
  const columnIds = new Set(columns.map((column) => column.id));
  const fallbackColumnId = columns[0]?.id ?? "backlog";

  const tasks = (Array.isArray(raw.tasks)
    ? raw.tasks.map((task) => normalizeTask(task)).filter((task): task is ReminderTask => Boolean(task))
    : []).map((task) => {
    if (columnIds.has(task.status)) return task;
    const legacyStatus = normalizeLegacyStatus(task.status);
    if (columnIds.has(legacyStatus)) {
      return {
        ...task,
        status: legacyStatus,
      };
    }
    return {
      ...task,
      status: fallbackColumnId,
    };
  });

  return {
    schemaVersion: 2,
    accountId,
    lists: normalizeLists(raw.lists, tasks),
    columns,
    tasks,
    settings: {
      autoArchiveDoneDays: normalizeAutoArchiveDoneDays((raw as { settings?: { autoArchiveDoneDays?: unknown } }).settings?.autoArchiveDoneDays),
    },
    auditLog: normalizeAuditLog((raw as { auditLog?: unknown }).auditLog),
    updatedAt: String(raw.updatedAt ?? "").trim() || nowIso(),
  };
}

function readLocalState(accountId: string) {
  try {
    const raw = localStorage.getItem(localStorageKey(accountId));
    if (!raw) return null;
    return normalizeBoardPayload(JSON.parse(raw), accountId);
  } catch {
    return null;
  }
}

function writeLocalState(state: ReminderBoardState) {
  localStorage.setItem(localStorageKey(state.accountId), JSON.stringify(state));
}

function isRecordNotFound(error: string) {
  return error.includes("record-not-found");
}

function isCoreUnavailable(error: string) {
  return error.includes("core-unreachable") || error.includes("core-request-failed");
}

function toDateLabel(dateIso: string) {
  if (!dateIso) return "No date";
  const parsed = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateIso;
  return parsed.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function toDateTimeLabel(dateTime: string) {
  if (!dateTime) return "No reminder";
  const parsed = new Date(dateTime);
  if (Number.isNaN(parsed.getTime())) return dateTime;
  return parsed.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dueState(dueDate: string, todayIso: string): "none" | "today" | "upcoming" | "overdue" {
  if (!dueDate) return "none";
  if (dueDate === todayIso) return "today";
  if (dueDate < todayIso) return "overdue";
  return "upcoming";
}

function defaultFormState(): ReminderFormState {
  return {
    title: "",
    notes: "",
    linkedNoteIds: [],
    list: "Personal",
    status: "backlog",
    priority: "medium",
    dueDate: "",
    remindAt: "",
  };
}

function defaultColumnFormState(): ColumnFormState {
  return {
    title: "",
    subtitle: "",
    isDoneColumn: false,
  };
}

function getPrimaryDoneColumn(columns: ReminderColumn[]) {
  return columns.find((column) => column.isDoneColumn) ?? null;
}

function getTodayColumn(columns: ReminderColumn[]) {
  return columns.find((column) => column.id === "today") ?? null;
}

function getBacklogColumn(columns: ReminderColumn[]) {
  return columns.find((column) => column.id === "backlog") ?? null;
}

function getFirstActiveColumn(columns: ReminderColumn[]) {
  return columns.find((column) => !column.isDoneColumn) ?? columns[0] ?? null;
}

function resolveActiveColumnForTask(columns: ReminderColumn[], task: ReminderTask, todayIso: string) {
  const todayColumn = getTodayColumn(columns);
  if (todayColumn && task.dueDate === todayIso) {
    return todayColumn.id;
  }
  const backlog = getBacklogColumn(columns);
  if (backlog) return backlog.id;
  return getFirstActiveColumn(columns)?.id ?? "backlog";
}

function sortTasks(tasks: ReminderTask[], columns: ReminderColumn[]) {
  const order = new Map<string, number>();
  for (let index = 0; index < columns.length; index += 1) {
    order.set(columns[index].id, index);
  }

  return [...tasks].sort((a, b) => {
    if (a.status !== b.status) {
      const aOrder = order.has(a.status) ? (order.get(a.status) as number) : Number.MAX_SAFE_INTEGER;
      const bOrder = order.has(b.status) ? (order.get(b.status) as number) : Number.MAX_SAFE_INTEGER;
      if (aOrder !== bOrder) return aOrder - bOrder;
    }

    const dueA = a.dueDate || "9999-99-99";
    const dueB = b.dueDate || "9999-99-99";
    if (dueA !== dueB) return dueA.localeCompare(dueB);

    const priorityGap = PRIORITY_META[b.priority].weight - PRIORITY_META[a.priority].weight;
    if (priorityGap !== 0) return priorityGap;

    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function RemindersAddon() {
  const { isReady: isAuthReady, userEmail } = useAuth();
  const todayIso = getTodayIsoLocal();

  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState("");
  const [storageMode, setStorageMode] = useState<StorageMode>("core");
  const [recordId, setRecordId] = useState("");
  const [board, setBoard] = useState<ReminderBoardState>(() => normalizeBoardPayload(null, ""));
  const [noteCatalog, setNoteCatalog] = useState<ReminderNoteSummary[]>([]);
  const [activeTab, setActiveTab] = useState<ReminderModuleTab>("board");
  const [autoArchiveDaysInput, setAutoArchiveDaysInput] = useState(String(DEFAULT_AUTO_ARCHIVE_DONE_DAYS));
  const [settingsError, setSettingsError] = useState("");
  const [settingsNotice, setSettingsNotice] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState<ReminderFormState>(() => defaultFormState());
  const [columnEditorOpen, setColumnEditorOpen] = useState(false);
  const [editingColumnId, setEditingColumnId] = useState("");
  const [columnFormError, setColumnFormError] = useState("");
  const [columnForm, setColumnForm] = useState<ColumnFormState>(() => defaultColumnFormState());

  const [draggingTaskId, setDraggingTaskId] = useState("");
  const [dragOverStatus, setDragOverStatus] = useState<string>("");
  const {
    state: contextMenuState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<RemindersContextPayload>();

  const persistState = useCallback(async (nextState: ReminderBoardState) => {
    if (!nextState.accountId || storageMode === "local") {
      if (nextState.accountId) {
        writeLocalState(nextState);
      }
      return;
    }

    const kind = `${CORE_KIND_PREFIX}${nextState.accountId}`;

    if (recordId) {
      const updated = await updateCoreRecord<ReminderBoardState>({
        id: recordId,
        kind,
        payload: nextState,
      });
      if (updated.ok) {
        setRecordId(updated.data.record.id);
        return;
      }

      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        return;
      }
    }

    const created = await createCoreRecord<ReminderBoardState>({
      kind,
      payload: nextState,
    });

    if (created.ok) {
      setRecordId(created.data.record.id);
      return;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalState(nextState);
      setStorageMode("local");
      setRecordId("");
    }
  }, [recordId, storageMode]);

  const commitState = useCallback((updater: (previous: ReminderBoardState) => ReminderBoardState) => {
    setBoard((previous) => {
      const drafted = updater(previous);
      const autoArchiveResult = autoArchiveDoneTasks(drafted);
      const next = autoArchiveResult.state;
      void persistState(next);
      return next;
    });
  }, [persistState]);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!isAuthReady) {
        setIsReady(false);
        return;
      }

      if (!userEmail) {
        if (cancelled) return;
        setBoard(normalizeBoardPayload(null, ""));
        setNoteCatalog([]);
        setRecordId("");
        setStorageMode("core");
        setError("");
        setIsReady(true);
        return;
      }

      setIsReady(false);
      setError("");

      const resolvedAccountId = await hashAccountId(userEmail);
      const notesCatalog = await loadNotesCatalog(resolvedAccountId);
      if (cancelled) return;
      setNoteCatalog(notesCatalog);
      const kind = `${CORE_KIND_PREFIX}${resolvedAccountId}`;

      try {
        const latest = await getLatestCoreRecord<ReminderBoardState>(kind);

        if (latest.ok) {
          const payload = normalizeBoardPayload(latest.data.record.payload, resolvedAccountId);
          const nextPayload = autoArchiveDoneTasks(payload).state;
          if (cancelled) return;
          setBoard(nextPayload);
          setRecordId(latest.data.record.id);
          setStorageMode("core");
          setIsReady(true);
          if (nextPayload !== payload) {
            void updateCoreRecord<ReminderBoardState>({
              id: latest.data.record.id,
              kind,
              payload: nextPayload,
            });
          }
          return;
        }

        if (!isRecordNotFound(latest.error)) {
          throw new Error(latest.error);
        }

        const localSeed = readLocalState(resolvedAccountId);
        const payload = localSeed ?? normalizeBoardPayload(null, resolvedAccountId);
        const nextPayload = autoArchiveDoneTasks(payload).state;

        const created = await createCoreRecord<ReminderBoardState>({
          kind,
          payload: nextPayload,
        });

        if (!created.ok) {
          throw new Error(created.error);
        }

        if (cancelled) return;
        setBoard(normalizeBoardPayload(created.data.record.payload, resolvedAccountId));
        setRecordId(created.data.record.id);
        setStorageMode("core");
        setIsReady(true);
      } catch (loadError) {
        const loadErrorMessage = loadError instanceof Error ? loadError.message : "core-unreachable";
        const localState = readLocalState(resolvedAccountId) ?? normalizeBoardPayload(null, resolvedAccountId);
        const localAutoArchiveResult = autoArchiveDoneTasks(localState);
        const nextLocalState = localAutoArchiveResult.state;
        if (localAutoArchiveResult.changed) {
          writeLocalState(nextLocalState);
        }
        if (cancelled) return;
        setBoard(nextLocalState);
        setRecordId("");
        setStorageMode("local");
        if (isCoreUnavailable(loadErrorMessage)) {
          setError("Core is offline. Start the local Core process (npm run dev).");
        } else {
          setError(loadErrorMessage);
        }
        setIsReady(true);
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [isAuthReady, userEmail]);

  useEffect(() => {
    if (!modalOpen) {
      setForm(defaultFormState());
      setFormError("");
      setEditingId("");
    }
  }, [modalOpen]);

  useEffect(() => {
    setAutoArchiveDaysInput(String(board.settings.autoArchiveDoneDays));
  }, [board.settings.autoArchiveDoneDays]);

  useEffect(() => {
    setSettingsError("");
    setSettingsNotice("");
  }, [activeTab]);

  useEffect(() => {
    if (!isReady || !board.accountId) return;
    const autoArchiveResult = autoArchiveDoneTasks(board);
    if (!autoArchiveResult.changed) return;
    setBoard(autoArchiveResult.state);
    void persistState(autoArchiveResult.state);
  }, [board, isReady, persistState]);

  const sortedTasks = useMemo(() => sortTasks(board.tasks, board.columns), [board.columns, board.tasks]);
  const filteredTasks = useMemo(
    () => sortedTasks.filter((task) => !task.archivedAt),
    [sortedTasks],
  );
  const archivedTasks = useMemo(
    () => board.tasks
      .filter((task) => Boolean(task.archivedAt))
      .sort((a, b) => {
        if (a.archivedAt !== b.archivedAt) return b.archivedAt.localeCompare(a.archivedAt);
        return b.updatedAt.localeCompare(a.updatedAt);
      }),
    [board.tasks],
  );

  const availableLists = useMemo(() => {
    const dedup = new Set([...board.lists, ...filteredTasks.map((task) => task.list)]);
    return [...dedup].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [board.lists, filteredTasks]);

  const noteOptions = useMemo(
    () => noteCatalog.map((note) => ({ value: note.id, label: note.title })),
    [noteCatalog],
  );

  const noteTitleMap = useMemo(
    () => new Map(noteCatalog.map((note) => [note.id, note.title])),
    [noteCatalog],
  );

  const statusOptions = useMemo(() => {
    return board.columns.map((column) => ({
      value: column.id,
      label: column.title,
    }));
  }, [board.columns]);

  const doneColumnIds = useMemo(() => {
    return new Set(board.columns.filter((column) => column.isDoneColumn).map((column) => column.id));
  }, [board.columns]);

  const tasksByStatus = useMemo(() => {
    const groups: Record<string, ReminderTask[]> = {};
    for (const column of board.columns) {
      groups[column.id] = [];
    }
    const fallback = board.columns[0]?.id ?? "";

    for (const task of filteredTasks) {
      if (task.status in groups) {
        groups[task.status].push(task);
        continue;
      }
      if (fallback) {
        groups[fallback].push(task);
      }
    }

    return groups;
  }, [board.columns, filteredTasks]);

  const closeColumnEditor = () => {
    setColumnEditorOpen(false);
    setEditingColumnId("");
    setColumnForm(defaultColumnFormState());
    setColumnFormError("");
  };

  const openColumnCreate = () => {
    setColumnEditorOpen(true);
    setEditingColumnId("");
    setColumnForm(defaultColumnFormState());
    setColumnFormError("");
  };

  const openColumnEdit = (column: ReminderColumn) => {
    setColumnEditorOpen(true);
    setEditingColumnId(column.id);
    setColumnForm({
      title: column.title,
      subtitle: column.subtitle,
      isDoneColumn: column.isDoneColumn,
    });
    setColumnFormError("");
  };

  const handleSaveColumn = () => {
    const title = columnForm.title.trim();
    if (!title) {
      setColumnFormError("Column title is required.");
      return;
    }

    const subtitle = columnForm.subtitle.trim();
    const timestamp = nowIso();

    commitState((previous) => {
      if (!editingColumnId) {
        const idBase = title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 24);
        const nextId = `${idBase || "column"}-${uid("col").slice(-6)}`;

        const nextColumn: ReminderColumn = {
          id: nextId,
          title,
          subtitle,
          isDoneColumn: columnForm.isDoneColumn,
          createdAt: timestamp,
          updatedAt: timestamp,
        };

        const nextColumns = [...previous.columns, nextColumn].map((column) => {
          if (!columnForm.isDoneColumn) return column;
          if (column.id === nextColumn.id) return column;
          return { ...column, isDoneColumn: false, updatedAt: timestamp };
        });

        const nextState: ReminderBoardState = {
          ...previous,
          columns: nextColumns,
          tasks: sortTasks(previous.tasks, nextColumns),
          updatedAt: timestamp,
        };
        return withAudit(nextState, {
          entityType: "column",
          entityId: nextColumn.id,
          action: "created",
          description: `Column "${title}" created.`,
          createdAt: timestamp,
        });
      }

      const nextColumns = previous.columns.map((column) => {
        if (column.id !== editingColumnId) {
          if (!columnForm.isDoneColumn) return column;
          return { ...column, isDoneColumn: false, updatedAt: timestamp };
        }
        return {
          ...column,
          title,
          subtitle,
          isDoneColumn: columnForm.isDoneColumn,
          updatedAt: timestamp,
        };
      });

      const hasDone = nextColumns.some((column) => column.isDoneColumn);
      if (!hasDone && nextColumns.length > 0) {
        nextColumns[nextColumns.length - 1] = {
          ...nextColumns[nextColumns.length - 1],
          isDoneColumn: true,
          updatedAt: timestamp,
        };
      }

      const nextState: ReminderBoardState = {
        ...previous,
        columns: nextColumns,
        tasks: sortTasks(previous.tasks, nextColumns),
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "column",
        entityId: editingColumnId,
        action: "updated",
        description: `Column "${title}" updated.`,
        createdAt: timestamp,
      });
    });

    closeColumnEditor();
  };

  const handleDeleteColumn = (columnId: string) => {
    commitState((previous) => {
      if (previous.columns.length <= 1) return previous;

      const timestamp = nowIso();
      const nextColumns = previous.columns.filter((column) => column.id !== columnId);
      if (nextColumns.length === 0) return previous;

      if (!nextColumns.some((column) => column.isDoneColumn)) {
        nextColumns[nextColumns.length - 1] = {
          ...nextColumns[nextColumns.length - 1],
          isDoneColumn: true,
          updatedAt: timestamp,
        };
      }

      const fallbackStatus = getFirstActiveColumn(nextColumns)?.id ?? nextColumns[0].id;
      const nextTasks = previous.tasks.map((task) => {
        if (task.status !== columnId) return task;
        const doneIds = new Set(nextColumns.filter((column) => column.isDoneColumn).map((column) => column.id));
        return {
          ...task,
          status: fallbackStatus,
          completedAt: doneIds.has(fallbackStatus) ? (task.completedAt || timestamp) : "",
          updatedAt: timestamp,
        };
      });

      const nextState: ReminderBoardState = {
        ...previous,
        columns: nextColumns,
        tasks: sortTasks(nextTasks, nextColumns),
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "column",
        entityId: columnId,
        action: "deleted",
        description: "Column deleted and tasks moved to an active column.",
        createdAt: timestamp,
      });
    });

    if (editingColumnId === columnId) {
      closeColumnEditor();
    }
  };

  const openCreateModal = (preferredStatus = "") => {
    const statusExists = preferredStatus && board.columns.some((column) => column.id === preferredStatus);
    const defaultStatus = statusExists
      ? preferredStatus
      : (getFirstActiveColumn(board.columns)?.id ?? board.columns[0]?.id ?? "backlog");
    setEditingId("");
    setForm({
      ...defaultFormState(),
      list: availableLists[0] ?? "Personal",
      status: defaultStatus,
    });
    setModalOpen(true);
  };

  const openEditModal = (task: ReminderTask) => {
    setEditingId(task.id);
    setForm({
      title: task.title,
      notes: task.notes,
      linkedNoteIds: task.linkedNoteIds,
      list: task.list,
      status: task.status,
      priority: task.priority,
      dueDate: task.dueDate,
      remindAt: task.remindAt,
    });
    setFormError("");
    setModalOpen(true);
  };

  const handleSaveTask = () => {
    const title = form.title.trim();
    if (!title) {
      setFormError("Title is required.");
      return;
    }

    const listName = form.list.trim() || "Personal";
    const timestamp = nowIso();

    commitState((previous) => {
      const lists = previous.lists.includes(listName)
        ? previous.lists
        : [...previous.lists, listName].sort((a, b) => a.localeCompare(b));
      const doneIds = new Set(previous.columns.filter((column) => column.isDoneColumn).map((column) => column.id));

      if (!editingId) {
        const newTask: ReminderTask = {
          id: uid("reminder"),
          title,
          notes: form.notes.trim(),
          linkedNoteIds: normalizeLinkedNoteIds(form.linkedNoteIds),
          list: listName,
          status: form.status,
          priority: form.priority,
          dueDate: form.dueDate,
          remindAt: form.remindAt,
          externalSource: "",
          externalId: "",
          createdAt: timestamp,
          updatedAt: timestamp,
          completedAt: doneIds.has(form.status) ? timestamp : "",
          archivedAt: "",
        };

        const nextState: ReminderBoardState = {
          ...previous,
          lists,
          tasks: sortTasks([...previous.tasks, newTask], previous.columns),
          updatedAt: timestamp,
        };
        return withAudit(nextState, {
          entityType: "task",
          entityId: newTask.id,
          action: "created",
          description: `Reminder "${title}" created.`,
          createdAt: timestamp,
        });
      }

      const nextTasks = previous.tasks.map((task) => {
        if (task.id !== editingId) return task;
        const wasDone = doneIds.has(task.status);
        const nextDone = doneIds.has(form.status);

        return {
          ...task,
          title,
          notes: form.notes.trim(),
          linkedNoteIds: normalizeLinkedNoteIds(form.linkedNoteIds),
          list: listName,
          status: form.status,
          priority: form.priority,
          dueDate: form.dueDate,
          remindAt: form.remindAt,
          updatedAt: timestamp,
          completedAt: nextDone ? (wasDone ? task.completedAt : timestamp) : "",
        };
      });

      const nextState: ReminderBoardState = {
        ...previous,
        lists,
        tasks: sortTasks(nextTasks, previous.columns),
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "task",
        entityId: editingId,
        action: "updated",
        description: `Reminder "${title}" updated.`,
        createdAt: timestamp,
      });
    });

    setModalOpen(false);
  };

  const handleDeleteTask = (taskId: string) => {
    commitState((previous) => {
      const timestamp = nowIso();
      const nextState: ReminderBoardState = {
        ...previous,
        tasks: previous.tasks.filter((task) => task.id !== taskId),
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "task",
        entityId: taskId,
        action: "deleted",
        description: "Reminder deleted.",
        createdAt: timestamp,
      });
    });
  };

  const handleToggleDone = (task: ReminderTask) => {
    const timestamp = nowIso();

    commitState((previous) => {
      const doneIds = new Set(previous.columns.filter((column) => column.isDoneColumn).map((column) => column.id));
      const doneColumnId = getPrimaryDoneColumn(previous.columns)?.id ?? previous.columns[previous.columns.length - 1]?.id ?? task.status;

      const nextTasks = previous.tasks.map((current) => {
        if (current.id !== task.id) return current;

        if (doneIds.has(current.status)) {
          return {
            ...current,
            status: resolveActiveColumnForTask(previous.columns, current, todayIso),
            completedAt: "",
            archivedAt: "",
            updatedAt: timestamp,
          };
        }

        return {
          ...current,
          status: doneColumnId,
          completedAt: timestamp,
          archivedAt: "",
          updatedAt: timestamp,
        };
      });

      const nextState: ReminderBoardState = {
        ...previous,
        tasks: sortTasks(nextTasks, previous.columns),
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "task",
        entityId: task.id,
        action: doneIds.has(task.status) ? "reopened" : "marked-done",
        description: doneIds.has(task.status)
          ? "Reminder moved back to active."
          : "Reminder marked as done.",
        createdAt: timestamp,
      });
    });
  };

  const handleMoveStatus = (taskId: string, status: string) => {
    commitState((previous) => {
      const timestamp = nowIso();
      const doneIds = new Set(previous.columns.filter((column) => column.isDoneColumn).map((column) => column.id));
      const validStatus = previous.columns.some((column) => column.id === status)
        ? status
        : getFirstActiveColumn(previous.columns)?.id ?? previous.columns[0]?.id ?? status;

      const nextTasks = previous.tasks.map((task) => {
        if (task.id !== taskId) return task;

        return {
          ...task,
          status: validStatus,
          updatedAt: timestamp,
          archivedAt: "",
          completedAt: doneIds.has(validStatus) ? (task.completedAt || timestamp) : "",
        };
      });

      const nextState: ReminderBoardState = {
        ...previous,
        tasks: sortTasks(nextTasks, previous.columns),
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "task",
        entityId: taskId,
        action: "status-moved",
        description: "Reminder moved to a different status column.",
        createdAt: timestamp,
      });
    });
  };

  const handleMoveColumn = (columnId: string, direction: "left" | "right") => {
    commitState((previous) => {
      const currentIndex = previous.columns.findIndex((column) => column.id === columnId);
      if (currentIndex < 0) return previous;

      const nextIndex = direction === "left" ? currentIndex - 1 : currentIndex + 1;
      if (nextIndex < 0 || nextIndex >= previous.columns.length) return previous;

      const timestamp = nowIso();
      const nextColumns = [...previous.columns];
      const movingColumn = {
        ...nextColumns[currentIndex],
        updatedAt: timestamp,
      };
      const targetColumn = {
        ...nextColumns[nextIndex],
        updatedAt: timestamp,
      };
      nextColumns[currentIndex] = targetColumn;
      nextColumns[nextIndex] = movingColumn;

      const nextState: ReminderBoardState = {
        ...previous,
        columns: nextColumns,
        tasks: sortTasks(previous.tasks, nextColumns),
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "column",
        entityId: columnId,
        action: "reordered",
        description: `Column moved ${direction === "left" ? "left" : "right"}.`,
        createdAt: timestamp,
      });
    });
  };

  const handleRestoreArchivedTask = (taskId: string) => {
    commitState((previous) => {
      const timestamp = nowIso();
      const nextTasks = previous.tasks.map((task) => {
        if (task.id !== taskId) return task;
        return {
          ...task,
          archivedAt: "",
          status: resolveActiveColumnForTask(previous.columns, task, todayIso),
          updatedAt: timestamp,
        };
      });
      const nextState: ReminderBoardState = {
        ...previous,
        tasks: sortTasks(nextTasks, previous.columns),
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "task",
        entityId: taskId,
        action: "restored",
        description: "Archived reminder restored to active board.",
        createdAt: timestamp,
      });
    });
  };

  const handleSaveAutoArchiveSettings = () => {
    const parsed = Number.parseInt(autoArchiveDaysInput, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setSettingsNotice("");
      setSettingsError("Auto-archive days must be at least 1.");
      return;
    }
    const nextDays = normalizeAutoArchiveDoneDays(autoArchiveDaysInput);
    commitState((previous) => {
      const timestamp = nowIso();
      const nextState: ReminderBoardState = {
        ...previous,
        settings: {
          ...previous.settings,
          autoArchiveDoneDays: nextDays,
        },
        updatedAt: timestamp,
      };
      return withAudit(nextState, {
        entityType: "settings",
        entityId: "auto-archive-done-days",
        action: "updated",
        description: `Auto-archive threshold set to ${nextDays} day(s).`,
        createdAt: timestamp,
      });
    });
    setAutoArchiveDaysInput(String(nextDays));
    setSettingsError("");
    setSettingsNotice("Auto-archive settings saved.");
  };

  const handleDragStart = (taskId: string) => {
    setDraggingTaskId(taskId);
  };

  const handleDragEnd = () => {
    setDraggingTaskId("");
    setDragOverStatus("");
  };

  const handleDropStatus = (status: string) => {
    if (!draggingTaskId) return;
    handleMoveStatus(draggingTaskId, status);
    setDraggingTaskId("");
    setDragOverStatus("");
  };

  const buildTaskActionOptions = (task: ReminderTask, isDoneTask: boolean) => {
    return [
      { value: "edit", label: "Edit reminder" },
      ...(isDoneTask
        ? [{ value: "undo", label: "Mark as active" }]
        : [{ value: "done", label: "Mark as done" }]),
      ...board.columns
        .filter((nextColumn) => nextColumn.id !== task.status)
        .map((nextColumn) => ({
          value: `move:${nextColumn.id}`,
          label: `Move to ${nextColumn.title}`,
        })),
      { value: "delete", label: "Delete reminder" },
    ];
  };

  const handleTaskAction = (task: ReminderTask, value: string) => {
    if (value === "edit") {
      openEditModal(task);
      return;
    }
    if (value === "done" || value === "undo") {
      handleToggleDone(task);
      return;
    }
    if (value === "delete") {
      handleDeleteTask(task.id);
      return;
    }
    if (value.startsWith("move:")) {
      handleMoveStatus(task.id, value.replace("move:", ""));
    }
  };

  const buildColumnActionOptions = (column: ReminderColumn) => {
    const index = board.columns.findIndex((item) => item.id === column.id);
    const isFirst = index <= 0;
    const isLast = index === -1 || index >= board.columns.length - 1;

    return [
      { value: "move-left", label: "Move left", disabled: isFirst },
      { value: "move-right", label: "Move right", disabled: isLast },
      { value: "edit", label: "Edit column" },
      { value: "delete", label: "Delete column", disabled: board.columns.length <= 1 },
    ];
  };

  const handleColumnAction = (column: ReminderColumn, value: string) => {
    if (value === "move-left") {
      handleMoveColumn(column.id, "left");
      return;
    }

    if (value === "move-right") {
      handleMoveColumn(column.id, "right");
      return;
    }

    if (value === "edit") {
      openColumnEdit(column);
      return;
    }

    if (value === "delete") {
      handleDeleteColumn(column.id);
    }
  };

  const toContextOptions = (
    options: Array<{ value: string; label: string; disabled?: boolean }>,
  ): ContextMenuOption[] => (
    options.map((option) => ({
      value: option.value,
      label: option.label,
      disabled: option.disabled,
      destructive: option.value === "delete",
    }))
  );

  const openTaskContextMenu = (event: ReactMouseEvent, task: ReminderTask, isDoneTask: boolean) => {
    openContextMenu(event, toContextOptions(buildTaskActionOptions(task, isDoneTask)), {
      type: "task",
      task,
      isDoneTask,
    });
  };

  const openColumnContextMenu = (event: ReactMouseEvent, column: ReminderColumn) => {
    openContextMenu(event, toContextOptions(buildColumnActionOptions(column)), {
      type: "column",
      column,
    });
  };

  const handleRemindersContextAction = (value: string, payload: RemindersContextPayload) => {
    if (payload.type === "task") {
      handleTaskAction(payload.task, value);
      return;
    }
    handleColumnAction(payload.column, value);
  };

  const renderTaskCard = (task: ReminderTask, draggable = false) => {
    const state = dueState(task.dueDate, todayIso);
    const priority = PRIORITY_META[task.priority];
    const isDoneTask = doneColumnIds.has(task.status);
    const linkedNotes = task.linkedNoteIds.map((noteId) => ({
      id: noteId,
      title: noteTitleMap.get(noteId) ?? "Untitled note",
    }));

    return (
      <div
        key={task.id}
        className={`${styles.taskCard} ${draggable ? "" : styles.taskCardList}`}
        draggable={draggable}
        onDragStart={draggable ? () => handleDragStart(task.id) : undefined}
        onDragEnd={draggable ? handleDragEnd : undefined}
        onContextMenu={(event) => openTaskContextMenu(event, task, isDoneTask)}
      >
        <div className={styles.taskHead}>
          <button
            type="button"
            className={`${styles.checkButton} ${isDoneTask ? styles.checkButtonDone : ""}`}
            onClick={() => handleToggleDone(task)}
            aria-label={isDoneTask ? "Mark as active" : "Mark as done"}
          >
            {isDoneTask ? <IconCheck size={14} /> : null}
          </button>

          <div className={styles.taskMain}>
            <p className={`${styles.taskTitle} ${isDoneTask ? styles.taskTitleDone : ""}`}>
              {task.title}
            </p>
            <p className={styles.taskList}>{task.list}</p>
          </div>

          <Dropdown
            className={styles.actionDropdownRoot}
            buttonClassName={styles.actionDropdownButton}
            displayValue={<IconDots size={16} />}
            ariaLabel="Reminder actions"
            position="right"
            hideCaret
            showCheckIcon={false}
            value={null}
            options={buildTaskActionOptions(task, isDoneTask)}
            onChange={(value) => handleTaskAction(task, String(value))}
          />
        </div>

        {task.notes && (
          <p className={styles.taskNotes}>{task.notes}</p>
        )}

        {linkedNotes.length > 0 && (
          <div className={styles.taskLinkedNotes}>
            {linkedNotes.map((linkedNote) => (
              <span key={`${task.id}:${linkedNote.id}`} className={styles.taskLinkedNoteChip}>
                {linkedNote.title}
              </span>
            ))}
          </div>
        )}

        <div className={styles.taskMetaRow}>
          <span className={`${styles.priorityChip} ${styles[`priority${priority.title}`]}`}>
            {priority.title}
          </span>

          <span className={`${styles.dueChip} ${styles[`due${state.charAt(0).toUpperCase()}${state.slice(1)}`]}`}>
            {state === "none" ? "No date" : state === "today" ? "Due today" : state === "overdue" ? "Overdue" : toDateLabel(task.dueDate)}
          </span>
        </div>

        {task.remindAt && (
          <p className={styles.reminderText}>Reminder: {toDateTimeLabel(task.remindAt)}</p>
        )}
      </div>
    );
  };

  const boardTitle = activeTab === "archived"
    ? "Archived reminders"
    : activeTab === "settings"
      ? "Reminder settings"
      : "Reminders board";
  const boardDescription = activeTab === "archived"
    ? "Cards archived automatically after staying in Done beyond the configured threshold."
    : activeTab === "settings"
      ? "Configure automation behavior for reminders."
      : "Apple-style reminders with Kanban status workflow.";

  if (!isReady) {
    return (
      <div className={styles.page}>
        <p className={styles.loadingText}>Loading reminders module...</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div className={styles.headerMeta}>
          <h1 className={styles.title}>{boardTitle}</h1>
          <p className={styles.subtitle}>{boardDescription}</p>
        </div>

      </section>

      {error && (
        <section className={styles.errorCard}>
          <p className={styles.errorText}>Reminders warning</p>
          <p className={styles.errorCode}>{error}</p>
        </section>
      )}

      <section>
        <SegmentedTabs
          ariaLabel="Reminders sections"
          options={moduleTabOptions}
          value={activeTab}
          onChange={(value) => setActiveTab(value)}
          size="sm"
        />
      </section>

      {activeTab === "board" && (
        <section className={styles.boardScroller}>
          <div className={styles.boardTrack}>
            {board.columns.map((column) => {
              const columnTasks = tasksByStatus[column.id] ?? [];
              const isDropTarget = dragOverStatus === column.id;

              return (
                <article
                  key={column.id}
                  className={`${styles.column} ${isDropTarget ? styles.columnDropTarget : ""}`}
                  onContextMenu={(event) => openColumnContextMenu(event, column)}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragOverStatus(column.id);
                  }}
                  onDragLeave={() => {
                    setDragOverStatus((current) => (current === column.id ? "" : current));
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    handleDropStatus(column.id);
                  }}
                >
                  <div className={styles.columnHeader}>
                    <div className={styles.columnText}>
                      <p className={styles.columnTitle}>{column.title}</p>
                      <p className={styles.columnSubtitle}>{column.subtitle || "No subtitle"}</p>
                    </div>
                    <div className={styles.columnHeaderActions}>
                      <Badge variant="secondary">{columnTasks.length}</Badge>
                      <button
                        type="button"
                        className={styles.columnQuickAddButton}
                        onClick={() => openCreateModal(column.id)}
                        aria-label={`Add reminder to ${column.title}`}
                      >
                        <IconPlus size={14} />
                      </button>
                      <Dropdown
                        className={styles.actionDropdownRoot}
                        buttonClassName={styles.actionDropdownButton}
                        displayValue={<IconDots size={16} />}
                        ariaLabel={`Actions for ${column.title}`}
                        position="right"
                        hideCaret
                        showCheckIcon={false}
                        value={null}
                        options={buildColumnActionOptions(column)}
                        onChange={(value) => handleColumnAction(column, String(value))}
                      />
                    </div>
                  </div>

                  <div className={styles.columnBody}>
                    {columnTasks.length === 0 && (
                      <p className={styles.emptyColumnText}>No reminders in this status.</p>
                    )}

                    {columnTasks.map((task) => renderTaskCard(task, true))}

                    <button
                      type="button"
                      className={styles.columnAddTaskButton}
                      onClick={() => openCreateModal(column.id)}
                    >
                      <IconPlus size={14} />
                      New reminder
                    </button>
                  </div>
                </article>
              );
            })}
            <article className={`${styles.column} ${styles.columnCreateSlot}`}>
              <button type="button" className={styles.columnCreateButton} onClick={openColumnCreate}>
                <IconPlus size={18} />
                <span className={styles.columnCreateTitle}>Create column</span>
                <span className={styles.columnCreateHint}>Add another status to your Kanban flow.</span>
              </button>
            </article>
          </div>
        </section>
      )}

      {activeTab === "archived" && (
        <section className={styles.archivedList}>
          {archivedTasks.length === 0 && (
            <article className={styles.listSectionEmpty}>
              <p className={styles.emptyColumnText}>No archived reminders yet.</p>
            </article>
          )}
          {archivedTasks.map((task) => (
            <article key={task.id} className={styles.archivedCard}>
              <div className={styles.archivedCardHead}>
                <div className={styles.archivedCardTitleWrap}>
                  <p className={styles.archivedCardTitle}>{task.title}</p>
                  <p className={styles.archivedCardMeta}>
                    Archived: {toDateTimeLabel(task.archivedAt)}{task.completedAt ? ` · Completed: ${toDateTimeLabel(task.completedAt)}` : ""}
                  </p>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => handleRestoreArchivedTask(task.id)}>
                  Restore
                </Button>
              </div>
              {task.notes && <p className={styles.taskNotes}>{task.notes}</p>}
            </article>
          ))}
        </section>
      )}

      {activeTab === "settings" && (
        <section className={styles.settingsPanel}>
          <div className={styles.settingsCard}>
            <div className={styles.field}>
              Auto-archive days (Done column)
              <Input
                type="number"
                min={1}
                max={365}
                value={autoArchiveDaysInput}
                onChange={(event) => setAutoArchiveDaysInput(event.target.value)}
              />
            </div>
            <p className={styles.settingsHint}>
              Reminders that stay in a column marked as Done for longer than this value are archived automatically.
            </p>
            {settingsError && <p className={styles.formError}>{settingsError}</p>}
            {settingsNotice && <p className={styles.settingsNotice}>{settingsNotice}</p>}
            <div className={styles.settingsActions}>
              <Button type="button" onClick={handleSaveAutoArchiveSettings}>Save settings</Button>
            </div>
          </div>
        </section>
      )}

      <ContextMenu
        state={contextMenuState}
        onClose={closeContextMenu}
        onSelect={handleRemindersContextAction}
      />

      <AddonModal
        open={columnEditorOpen}
        title={editingColumnId ? "Edit column" : "New column"}
        onClose={closeColumnEditor}
        size="sm"
      >
        <div className={styles.modalBody}>
          <div className={styles.field}>
            Column title
            <Input
              value={columnForm.title}
              onChange={(event) => setColumnForm((previous) => ({ ...previous, title: event.target.value }))}
              placeholder="In review"
              maxLength={40}
            />
          </div>

          <div className={styles.field}>
            Subtitle
            <Input
              value={columnForm.subtitle}
              onChange={(event) => setColumnForm((previous) => ({ ...previous, subtitle: event.target.value }))}
              placeholder="Waiting for feedback"
              maxLength={80}
            />
          </div>

          <div className={styles.switchRow}>
            <Switch
              checked={columnForm.isDoneColumn}
              onCheckedChange={(value) => setColumnForm((previous) => ({ ...previous, isDoneColumn: value }))}
            />
            Use as Done column
          </div>

          {columnFormError && (
            <div className={styles.formError}>{columnFormError}</div>
          )}

          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={closeColumnEditor}>Cancel</Button>
            <Button type="button" onClick={handleSaveColumn}>{editingColumnId ? "Update column" : "Create column"}</Button>
          </div>
        </div>
      </AddonModal>

      <AddonModal
        open={modalOpen}
        title={editingId ? "Edit reminder" : "New reminder"}
        onClose={() => setModalOpen(false)}
        size="md"
      >
        <div className={styles.modalBody}>
          <div className={styles.field}>
            Title
            <Input
              value={form.title}
              onChange={(event) => setForm((previous) => ({ ...previous, title: event.target.value }))}
              placeholder="Reminder title"
              maxLength={140}
            />
          </div>

          <div className={styles.field}>
            Notes
            <textarea
              className={styles.textarea}
              value={form.notes}
              onChange={(event) => setForm((previous) => ({ ...previous, notes: event.target.value }))}
              rows={3}
              placeholder="Optional details"
            />
          </div>

          <div className={styles.field}>
            Linked notes
            <Dropdown
              className={styles.dropdownRoot}
              multiple
              searchable
              value={form.linkedNoteIds}
              options={noteOptions}
              onChange={(value) => setForm((previous) => ({
                ...previous,
                linkedNoteIds: normalizeLinkedNoteIds(toArrayValue(value)),
              }))}
              placeholder={noteOptions.length > 0 ? "Select notes..." : "No notes available"}
              emptyMessage="No notes found."
              showCheckIcon={false}
            />
          </div>

          <div className={`grid grid-cols-1 sm:grid-cols-2 ${styles.modalGrid}`}>
            <div className={styles.field}>
              List
              <Input
                value={form.list}
                onChange={(event) => setForm((previous) => ({ ...previous, list: event.target.value }))}
                placeholder="Personal"
                maxLength={40}
              />
            </div>

            <div className={styles.field}>
              Status
              <Dropdown
                className={styles.dropdownRoot}
                value={form.status}
                options={statusOptions}
                onChange={(value) => setForm((previous) => ({ ...previous, status: String(value) }))}
                showCheckIcon={false}
              />
            </div>

            <div className={styles.field}>
              Priority
              <Dropdown
                className={styles.dropdownRoot}
                value={form.priority}
                options={priorityOptions}
                onChange={(value) => setForm((previous) => ({ ...previous, priority: String(value) as ReminderPriority }))}
                showCheckIcon={false}
              />
            </div>

            <div className={styles.field}>
              Due date (optional)
              <Input
                type="date"
                value={form.dueDate}
                onChange={(event) => setForm((previous) => ({ ...previous, dueDate: event.target.value }))}
              />
            </div>
          </div>

          <div className={styles.field}>
            Reminder date and time
            <Input
              type="datetime-local"
              value={form.remindAt}
              onChange={(event) => setForm((previous) => ({ ...previous, remindAt: event.target.value }))}
            />
          </div>

          {formError && (
            <div className={styles.formError}>{formError}</div>
          )}

          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="button" onClick={handleSaveTask}>{editingId ? "Update" : "Create reminder"}</Button>
          </div>
        </div>
      </AddonModal>
    </div>
  );
}
