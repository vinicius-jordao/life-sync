import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { IconDots } from "@tabler/icons-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ContextMenu, type ContextMenuOption, useContextMenu } from "@/components/ui/ContextMenu";
import { Input } from "@/components/ui/Input";
import { Dropdown } from "@/components/ui/Dropdown";
import { Switch } from "@/components/ui/Switch";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { useAuth } from "@/hooks/use-auth";
import { buildProjection, buildProjectionForScope } from "@/features/finances/planner";
import { createDefaultFinanceState, importReferenceFinance, migrateLegacyState, LEGACY_STORAGE_KEY } from "@/features/finances/migration";
import {
  buildFinanceKinds,
  deleteVersionStateRecord,
  ensureFinanceVersion,
  loadFinanceIndex,
  migrateLegacyIfNeeded,
  resolveAccountId,
  saveFinanceIndex,
  saveFinanceState,
  loadFinanceState,
} from "@/features/finances/storage";
import type {
  AgendaProjectionRow,
  FinanceAccount,
  FinanceCostCenter,
  FinanceEntryItem,
  FinanceExpenseType,
  FinanceFrequency,
  FinanceOneTimeRule,
  FinanceRecordDocument,
  FinanceRecordType,
  FinanceSpace,
  FinanceStateV2,
  FinanceTab,
  FinanceTransfer,
  FinanceTransferExecution,
  FinanceVersionIndexV2,
} from "@/features/finances/types";
import {
  addMonths,
  buildFinanceTransferOccurrenceKey,
  buildBalanceBaseFromAccounts,
  clampPriority,
  createFinanceAccountId,
  createCostCenterId,
  ensureFinanceCostCenters,
  ensureFinanceAccounts,
  ensureFinanceSpaces,
  materializeResolvedFinanceTransferOccurrences,
  monthDistanceInclusive,
  monthFromDate,
  monthKey,
  nowIso,
  resolveFinanceTransferReferenceDate,
  resolveDefaultFinanceAccountId,
  todayIso,
  toNumber,
  uid,
} from "@/features/finances/utils";
import {
  uploadFinanceAttachment,
} from "@/lib/core-client";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

type FinanceModal =
  | "entry"
  | "income"
  | "outcome"
  | "rule"
  | "fund"
  | "transfer"
  | "transferConfirm"
  | "account"
  | "balance"
  | "reconcile"
  | "versionCreate"
  | "payment"
  | "importJson"
  | null;

type ScheduleRuleRow =
  | (FinanceStateV2["paymentEvents"]["monthlyRules"][number] & { mode: "mensal"; sortDate: string })
  | (FinanceOneTimeRule & { mode: "pontual"; sortDate: string });

type AccountPostedLedgerRow = {
  id: string;
  accountId: string;
  group: "posted";
  kind: "income" | "expense" | "bill-payment" | "transfer-in" | "transfer-out";
  date: string;
  label: string;
  detail: string;
  delta: number;
  balanceAfter: number;
};

type FinancesContextPayload =
  | { type: "planned-projection"; projection: AgendaProjectionRow }
  | { type: "schedule-rule"; rule: ScheduleRuleRow }
  | { type: "reserve"; reserveId: string }
  | { type: "planned-income"; entry: FinanceEntryItem }
  | { type: "confirmed-income"; income: FinanceStateV2["confirmedIncomes"][number] }
  | { type: "expense"; outcome: FinanceStateV2["outcomes"][number] }
  | {
    type: "transfer";
    transfer: FinanceTransfer;
    occurrence?: {
      occurrenceKey: string;
      scheduledDate: string;
      actualDate: string;
      actualAmount: number;
      isCompleted: boolean;
    };
  };

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
type FinanceScreenId =
  | "income-history"
  | "transfer-history"
  | "expense-history"
  | "recurring-bills"
  | "income-schedules"
  | "one-time-bills"
  | "transfer-schedules"
  | "reserves"
  | "account-balances"
  | "posted-ledger"
  | "planned-cash-flow"
  | "scenario-horizon"
  | "spaces"
  | "cost-centers"
  | "import";

type FinanceScreenOption = {
  id: FinanceScreenId;
  label: string;
  description: string;
};

type FinanceSectionOption = {
  value: FinanceTab;
  label: string;
  description: string;
  screens: FinanceScreenOption[];
};

const financeNavigationSections: FinanceSectionOption[] = [
  {
    value: "transactions",
    label: "Transactions",
    description: "Posted history and confirmed cash movement.",
    screens: [
      {
        id: "income-history",
        label: "Income history",
        description: "Money that already arrived inside the selected history window.",
      },
      {
        id: "transfer-history",
        label: "Transfer history",
        description: "Transfers already confirmed inside the selected history window.",
      },
      {
        id: "expense-history",
        label: "Expense history",
        description: "Real expenses that already happened inside the selected history window.",
      },
    ],
  },
  {
    value: "recurring",
    label: "Recurring",
    description: "Rules that keep future cash flow predictable.",
    screens: [
      {
        id: "recurring-bills",
        label: "Recurring bills",
        description: "Monthly rules that drive the deterministic schedule.",
      },
      {
        id: "income-schedules",
        label: "Income schedules",
        description: "Expected income rules and one-off planned deposits.",
      },
      {
        id: "one-time-bills",
        label: "One-time bills",
        description: "Single due dates that should be considered in the plan.",
      },
      {
        id: "transfer-schedules",
        label: "Transfer schedules",
        description: "Move money between accounts without changing the global balance.",
      },
      {
        id: "reserves",
        label: "Reserves",
        description: "Save ahead for future large expenses.",
      },
    ],
  },
  {
    value: "accounts",
    label: "Accounts",
    description: "Balances, snapshots, and reconciliation.",
    screens: [
      {
        id: "account-balances",
        label: "Account balances",
        description: "Base snapshots and running balances for the selected scope.",
      },
      {
        id: "posted-ledger",
        label: "Posted ledger",
        description: "Real transactions only, with running balance after each posted row.",
      },
    ],
  },
  {
    value: "planning",
    label: "Planning",
    description: "Future simulation based on current rules and balances.",
    screens: [
      {
        id: "planned-cash-flow",
        label: "Planned cash flow",
        description: "Future cash movements from today onward inside the selected planning scope.",
      },
    ],
  },
  {
    value: "settings",
    label: "Settings",
    description: "Scenario controls and supporting data.",
    screens: [
      {
        id: "scenario-horizon",
        label: "Scenario and horizon",
        description: "Advanced controls for the active planning scenario.",
      },
      {
        id: "spaces",
        label: "Spaces",
        description: "Use spaces as a light classification layer without splitting cash yet.",
      },
      {
        id: "cost-centers",
        label: "Cost centers",
        description: "Operational categories used across income, bills, expenses, and reserves.",
      },
      {
        id: "import",
        label: "Import",
        description: "Bring data from the legacy JSON reference when needed.",
      },
    ],
  },
];

const financeDefaultScreenByTab: Record<FinanceTab, FinanceScreenId> = {
  transactions: "income-history",
  recurring: "recurring-bills",
  accounts: "account-balances",
  planning: "planned-cash-flow",
  settings: "scenario-horizon",
};
type TimelineStatusFilter = "all" | "expected" | "confirmed" | "paid" | "rescheduled" | "unresolved";
type TimelineKindFilter = "all" | "income" | "expense" | "bill" | "reserve" | "transfer";
type TimelineMonthPreset = "current" | "next" | "horizon";
type TransactionHistoryRange = "30d" | "90d" | "365d" | "all";
type FinanceTableId =
  | "recurring-bills"
  | "income-schedules"
  | "one-time-bills"
  | "transfer-schedules"
  | "reserves"
  | "income-history"
  | "transfer-history"
  | "expense-history"
  | "account-balances"
  | "posted-ledger"
  | "planned-cash-flow"
  | "spaces"
  | "cost-centers";
const timelineStatusOptions: Array<{ value: TimelineStatusFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "expected", label: "Expected" },
  { value: "confirmed", label: "Confirmed" },
  { value: "paid", label: "Paid" },
  { value: "rescheduled", label: "Rescheduled" },
  { value: "unresolved", label: "Unresolved" },
];
const timelineKindOptions: Array<{ value: TimelineKindFilter; label: string }> = [
  { value: "all", label: "All types" },
  { value: "income", label: "Income" },
  { value: "expense", label: "Expense" },
  { value: "bill", label: "Bill" },
  { value: "reserve", label: "Reserve" },
  { value: "transfer", label: "Transfer" },
];
const timelineMonthPresetOptions: Array<{ value: TimelineMonthPreset; label: string }> = [
  { value: "current", label: "Current month" },
  { value: "next", label: "Next month" },
  { value: "horizon", label: "Full horizon" },
];
const transactionHistoryRangeOptions: Array<{ value: TransactionHistoryRange; label: string }> = [
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "365d", label: "Last 12 months" },
  { value: "all", label: "All history" },
];
const FINANCE_TABLE_PAGE_SIZE = 10;

function paginateRows<T>(rows: T[], page: number, pageSize = FINANCE_TABLE_PAGE_SIZE) {
  const totalItems = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = startIndex + pageSize;

  return {
    currentPage,
    totalItems,
    totalPages,
    pageRows: rows.slice(startIndex, endIndex),
    rangeStart: totalItems === 0 ? 0 : startIndex + 1,
    rangeEnd: Math.min(endIndex, totalItems),
  };
}
const transferFrequencyOptions: Array<{ value: FinanceFrequency; label: string }> = [
  { value: "pontual", label: "One-time" },
  { value: "mensal", label: "Monthly" },
];

function toDateLabel(value: string) {
  if (!value) return "-";

  // Keep calendar dates stable for YYYY-MM-DD values (avoid timezone shifts).
  const isoDateMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateMatch) {
    const year = Number.parseInt(isoDateMatch[1] ?? "", 10);
    const month = Number.parseInt(isoDateMatch[2] ?? "", 10);
    const day = Number.parseInt(isoDateMatch[3] ?? "", 10);
    if (Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)) {
      return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
    }
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function parseRecordError(error: string) {
  if (error.includes("record-not-found")) return "Record not found.";
  if (error.includes("kind-is-required")) return "Invalid record kind.";
  if (error.includes("account-and-version-required")) return "Account and scenario are required.";
  if (error.includes("file-too-large")) return "File is too large. Limit: 10 MB.";
  if (error.includes("unsupported-file-type")) return "Unsupported format. Use PDF/JPG/JPEG/PNG/WEBP.";
  if (error.includes("core-unreachable")) return "Core is currently unavailable.";
  return "Could not complete the operation.";
}

const LOCAL_INDEX_KEY_PREFIX = "lifehub-finance-local-index-v2:";
const LOCAL_STATE_KEY_PREFIX = "lifehub-finance-local-state-v2:";

function localIndexKey(accountId: string) {
  return `${LOCAL_INDEX_KEY_PREFIX}${accountId}`;
}

function localStateKey(accountId: string, versionId: string) {
  return `${LOCAL_STATE_KEY_PREFIX}${accountId}:${versionId}`;
}

function readLocalIndex(accountId: string): FinanceVersionIndexV2 {
  try {
    const raw = localStorage.getItem(localIndexKey(accountId));
    if (!raw) return createDefaultVersionIndexFallback();
    const parsed = JSON.parse(raw) as FinanceVersionIndexV2;
    if (!parsed || typeof parsed !== "object") return createDefaultVersionIndexFallback();
    if (!Array.isArray(parsed.versions) || parsed.versions.length === 0) return createDefaultVersionIndexFallback();
    return parsed;
  } catch {
    return createDefaultVersionIndexFallback();
  }
}

function writeLocalIndex(accountId: string, index: FinanceVersionIndexV2) {
  localStorage.setItem(localIndexKey(accountId), JSON.stringify(index));
}

function readLocalState(accountId: string, versionId: string, startMonth: string): FinanceStateV2 {
  try {
    const raw = localStorage.getItem(localStateKey(accountId, versionId));
    if (!raw) return createDefaultFinanceState(startMonth);
    const parsed = JSON.parse(raw) as FinanceStateV2;
    if (!parsed || typeof parsed !== "object") return createDefaultFinanceState(startMonth);
    const entries = parsed.entries?.items ?? [];
    const outcomes = parsed.outcomes ?? [];
    const transferExecutions = parsed.transferExecutions ?? [];
    const monthlyRules = parsed.paymentEvents?.monthlyRules ?? [];
    const oneTimeRules = parsed.paymentEvents?.oneTimeRules ?? [];
    const funds = parsed.sinkingFunds?.items ?? [];
    const financeCostCenters = ensureFinanceCostCenters(parsed.financeCostCenters, [
      ...entries.map((item) => item.type),
      ...outcomes.map((item) => item.type),
      ...monthlyRules.map((item) => item.type),
      ...oneTimeRules.map((item) => item.type),
      ...funds.map((item) => item.type),
    ]);
    const spaces = ensureFinanceSpaces(parsed.spaces, [
      parsed.defaultSpaceId,
      ...entries.map((item) => item.spaceId),
      ...(parsed.confirmedIncomes ?? []).map((item) => item.spaceId),
      ...outcomes.map((item) => item.spaceId),
      ...monthlyRules.map((item) => item.spaceId),
      ...oneTimeRules.map((item) => item.spaceId),
      ...funds.map((item) => item.spaceId),
    ]);
    const activeDefaultSpaceId =
      spaces.find((item) => item.id === parsed.defaultSpaceId)?.id
      ?? spaces.find((item) => item.active)?.id
      ?? spaces[0]?.id
      ?? "personal";
    const accounts = ensureFinanceAccounts(parsed.accounts, spaces, parsed.balanceBase?.date ?? todayIso());
    const activeAccounts = accounts.filter((item) => item.active);
    const defaultAccountIdsBySpace = new Map<string, string>();
    for (const space of spaces) {
      const match = activeAccounts.find((item) => item.spaceId === space.id) ?? accounts.find((item) => item.spaceId === space.id);
      if (match) {
        defaultAccountIdsBySpace.set(space.id, match.id);
      }
    }
    const fallbackAccountId =
      defaultAccountIdsBySpace.get(activeDefaultSpaceId)
      ?? activeAccounts[0]?.id
      ?? accounts[0]?.id
      ?? "";
    const accountIdSet = new Set(accounts.map((item) => item.id));
    const normalizeAccount = (rawAccountId: unknown, rawSpaceId: unknown) => {
      const candidateId = typeof rawAccountId === "string" ? rawAccountId : "";
      if (candidateId && accountIdSet.has(candidateId)) return candidateId;
      const candidateSpaceId = typeof rawSpaceId === "string" && spaces.some((item) => item.id === rawSpaceId)
        ? rawSpaceId
        : activeDefaultSpaceId;
      return defaultAccountIdsBySpace.get(candidateSpaceId) ?? fallbackAccountId;
    };
    const balanceBase = buildBalanceBaseFromAccounts(accounts, parsed.balanceBase?.date ?? todayIso());
    return {
      ...createDefaultFinanceState(startMonth),
      ...parsed,
      schemaVersion: 3,
      financeCostCenters,
      spaces,
      defaultSpaceId: activeDefaultSpaceId,
      accounts,
      activeScopeId: typeof parsed.activeScopeId === "string" && parsed.activeScopeId ? parsed.activeScopeId : "all",
      balanceBase,
      entries: {
        items: entries.map((item) => ({
          ...item,
          spaceId: spaces.some((space) => space.id === item.spaceId) ? item.spaceId : activeDefaultSpaceId,
          accountId: normalizeAccount(item.accountId, item.spaceId),
        })),
      },
      confirmedIncomes: (parsed.confirmedIncomes ?? []).map((item) => ({
        ...item,
        spaceId: spaces.some((space) => space.id === item.spaceId) ? item.spaceId : activeDefaultSpaceId,
        accountId: normalizeAccount(item.accountId, item.spaceId),
      })),
      outcomes: outcomes.map((item) => ({
        ...item,
        spaceId: spaces.some((space) => space.id === item.spaceId) ? item.spaceId : activeDefaultSpaceId,
        accountId: normalizeAccount(item.accountId, item.spaceId),
      })),
      transfers: (parsed.transfers ?? [])
        .map((item) => {
          const fromAccountId = normalizeAccount(item.fromAccountId, activeDefaultSpaceId);
          const toAccountId = normalizeAccount(item.toAccountId, activeDefaultSpaceId);
          if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return null;
          const frequency: FinanceFrequency = item.frequency === "mensal" ? "mensal" : "pontual";
          const startDate = item.startDate || item.date || (parsed.balanceBase?.date ?? todayIso());
          const day = Math.max(1, Math.min(31, Number.parseInt(String(item.day ?? startDate.slice(8, 10)), 10) || 1));
          return {
            ...item,
            fromAccountId,
            toAccountId,
            frequency,
            date: resolveFinanceTransferReferenceDate({ frequency, date: item.date, startDate }, parsed.balanceBase?.date ?? todayIso()),
            day,
            startDate,
            endDate: item.endDate || "",
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item)),
      transferExecutions: transferExecutions
        .map((item) => {
          const fromAccountId = normalizeAccount(item.fromAccountId, activeDefaultSpaceId);
          const toAccountId = normalizeAccount(item.toAccountId, activeDefaultSpaceId);
          const scheduledDate = item.scheduledDate || todayIso();
          if (!item.transferId || !fromAccountId || !toAccountId || fromAccountId === toAccountId) return null;
          return {
            ...item,
            occurrenceKey: item.occurrenceKey || buildFinanceTransferOccurrenceKey(item.transferId, scheduledDate),
            scheduledDate,
            actualDate: item.actualDate || scheduledDate,
            actualAmount: Math.max(0, toNumber(item.actualAmount)),
            fromAccountId,
            toAccountId,
            updatedAt: item.updatedAt || nowIso(),
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item) && item.actualAmount > 0),
      paymentEvents: {
        monthlyRules: monthlyRules.map((item) => ({
          ...item,
          accountId: normalizeAccount(item.accountId, item.spaceId),
          spaceId: spaces.some((space) => space.id === item.spaceId) ? item.spaceId : activeDefaultSpaceId,
        })),
        oneTimeRules: oneTimeRules.map((item) => ({
          ...item,
          accountId: normalizeAccount(item.accountId, item.spaceId),
          spaceId: spaces.some((space) => space.id === item.spaceId) ? item.spaceId : activeDefaultSpaceId,
        })),
      },
      sinkingFunds: {
        items: funds.map((item) => ({
          ...item,
          accountId: normalizeAccount(item.accountId, item.spaceId),
          spaceId: spaces.some((space) => space.id === item.spaceId) ? item.spaceId : activeDefaultSpaceId,
        })),
      },
      paymentStatus: (parsed.paymentStatus ?? []).map((item) => ({
        ...item,
        accountId: normalizeAccount(item.accountId, activeDefaultSpaceId),
      })),
    };
  } catch {
    return createDefaultFinanceState(startMonth);
  }
}

function writeLocalState(accountId: string, versionId: string, state: FinanceStateV2) {
  localStorage.setItem(localStateKey(accountId, versionId), JSON.stringify(state));
}

function removeLocalState(accountId: string, versionId: string) {
  localStorage.removeItem(localStateKey(accountId, versionId));
}

function createDefaultVersionIndexFallback(): FinanceVersionIndexV2 {
  const now = nowIso();
  const currentMonth = monthFromDate(new Date());
  return {
    schemaVersion: 2,
    defaultVersionId: "default",
    activeVersionId: "default",
    cardsMonth: currentMonth,
    visualHorizonMonths: 12,
    versions: [{ id: "default", name: "Default", createdAt: now, updatedAt: now }],
    createdAt: now,
    updatedAt: now,
  };
}

function cloneState(state: FinanceStateV2): FinanceStateV2 {
  return JSON.parse(JSON.stringify(state)) as FinanceStateV2;
}

function sortProjectionRows(rows: AgendaProjectionRow[]) {
  return [...rows].sort((a, b) => {
    if (a.month !== b.month) return a.month.localeCompare(b.month);
    if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    return b.priority - a.priority;
  });
}

function resolveDateFromMonthDay(month: string, day: number) {
  const [yearText, monthText] = month.split("-");
  const year = Number.parseInt(yearText, 10);
  const monthNumber = Number.parseInt(monthText, 10);
  if (!Number.isFinite(year) || !Number.isFinite(monthNumber) || monthNumber < 1 || monthNumber > 12) {
    return `${month}-01`;
  }
  const monthZero = monthNumber - 1;
  const maxDay = new Date(year, monthZero + 1, 0).getDate();
  const safeDay = Math.max(1, Math.min(maxDay, Math.round(day || 1)));
  return `${month}-${String(safeDay).padStart(2, "0")}`;
}

function addDaysIso(value: string, days: number) {
  const base = new Date(`${value}T12:00:00`);
  if (Number.isNaN(base.getTime())) return value;
  base.setDate(base.getDate() + days);
  return base.toISOString().slice(0, 10);
}

function resolveTransactionHistoryStartDate(range: TransactionHistoryRange, referenceDate = todayIso()) {
  if (range === "all") return "";
  if (range === "365d") return addDaysIso(referenceDate, -364);
  if (range === "90d") return addDaysIso(referenceDate, -89);
  return addDaysIso(referenceDate, -29);
}

function isOnOrAfterIsoDate(value: string, startDate: string) {
  if (!startDate) return true;
  if (!value) return false;
  return value >= startDate;
}

function computeCostCenterUsage(state: FinanceStateV2, centerId: string) {
  let total = 0;
  total += state.entries.items.filter((item) => item.type === centerId).length;
  total += state.outcomes.filter((item) => item.type === centerId).length;
  total += state.paymentEvents.monthlyRules.filter((item) => item.type === centerId).length;
  total += state.paymentEvents.oneTimeRules.filter((item) => item.type === centerId).length;
  total += state.sinkingFunds.items.filter((item) => item.type === centerId).length;
  return total;
}

type FinanceStatusBadge = AgendaProjectionRow["status"] | "income-confirmed" | "income-planned" | "scheduled" | "transfer";

function projectionStatusLabel(status: FinanceStatusBadge) {
  if (status === "income-confirmed") return "Confirmed";
  if (status === "income-planned") return "Planned";
  if (status === "scheduled") return "Scheduled";
  if (status === "transfer") return "Transferred";
  if (status === "pago") return "Paid";
  if (status === "remanejado") return "Rescheduled";
  if (status === "nao-resolvido") return "Unresolved";
  return "Pending";
}

type PlannedTimelineRow = {
  id: string;
  entityId: string;
  date: string;
  month: string;
  type: "income" | "expense" | "outcome" | "transfer";
  itemKind: "income" | "expense" | "bill" | "reserve" | "transfer";
  item: string;
  amount: number;
  timelineDelta: number;
  incomeOrigin: "planned" | "confirmed" | null;
  transferFrequency?: FinanceFrequency | null;
  transferOccurrenceKey?: string;
  transferScheduledDate?: string;
  transferCompleted?: boolean;
  spaceId: string;
  secondarySpaceId?: string;
  accountId?: string;
  counterpartyAccountId?: string;
  projectedBalance: number | null;
  projectionRow: AgendaProjectionRow | null;
  timelineBalance: number;
};

type PlannedTimelineDisplayRow = PlannedTimelineRow & {
  displayId: string;
  displayDate: string;
  displayStatus: FinanceStatusBadge;
  displayAmount: number;
  displayDirection: "positive" | "negative" | "neutral";
  displayBalance: number | null;
  showActions: boolean;
  showScheduledHint: boolean;
  rowVariant: "default" | "rescheduled-due" | "rescheduled-scheduled";
  statusGroup: TimelineStatusFilter;
};

function isValidMonthKeyValue(value: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function normalizeCardsMonth(rawMonth: string | undefined) {
  if (typeof rawMonth === "string" && isValidMonthKeyValue(rawMonth)) {
    return rawMonth;
  }
  return monthFromDate(new Date());
}

function extractMonthFromDate(rawDate: string | undefined) {
  if (typeof rawDate !== "string" || rawDate.trim().length === 0) return "";
  const resolved = monthKey(rawDate);
  return isValidMonthKeyValue(resolved) ? resolved : "";
}

function resolveCardsMonth(rawCardsMonth: string | undefined, state: FinanceStateV2 | null) {
  const baseMonth = normalizeCardsMonth(rawCardsMonth);
  if (!state) return baseMonth;

  let earliestMonth = baseMonth;
  const include = (rawDate: string | undefined) => {
    const month = extractMonthFromDate(rawDate);
    if (!month) return;
    if (month < earliestMonth) {
      earliestMonth = month;
    }
  };

  include(state.balanceBase.date);

  for (const entry of state.entries.items) {
    include(entry.frequency === "mensal" ? entry.startDate : entry.date);
  }

  for (const income of state.confirmedIncomes) {
    include(income.date);
  }

  for (const outcome of state.outcomes) {
    include(outcome.date);
  }

  for (const transfer of state.transfers) {
    include(resolveFinanceTransferReferenceDate(transfer, state.balanceBase.date));
  }

  for (const execution of state.transferExecutions ?? []) {
    include(execution.actualDate);
  }

  for (const rule of state.paymentEvents.monthlyRules) {
    include(rule.startDate);
  }

  for (const rule of state.paymentEvents.oneTimeRules) {
    include(rule.date);
  }

  for (const fund of state.sinkingFunds.items) {
    include(fund.startDate);
    include(fund.dueDate);
  }

  for (const payment of state.paymentStatus) {
    include(payment.paidDate);
  }

  return earliestMonth;
}

function transferScheduleLabel(transfer: Pick<FinanceTransfer, "frequency" | "date" | "day" | "startDate" | "endDate">) {
  if (transfer.frequency === "mensal") {
    const endLabel = transfer.endDate ? ` · until ${toDateLabel(transfer.endDate)}` : "";
    return `Monthly · day ${transfer.day} · starts ${toDateLabel(transfer.startDate)}${endLabel}`;
  }
  return `One-time · ${toDateLabel(resolveFinanceTransferReferenceDate(transfer))}`;
}

export function FinancesAddon() {
  const { userEmail } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [storageMode, setStorageMode] = useState<"core" | "local">("core");
  const [reloadToken, setReloadToken] = useState(0);

  const [accountId, setAccountId] = useState("");
  const [indexDoc, setIndexDoc] = useState<FinanceRecordDocument<FinanceVersionIndexV2> | null>(null);
  const [stateDoc, setStateDoc] = useState<FinanceRecordDocument<FinanceStateV2> | null>(null);

  const [activeTab, setActiveTab] = useState<FinanceTab>("transactions");
  const [activeScreen, setActiveScreen] = useState<FinanceScreenId>(financeDefaultScreenByTab.transactions);
  const [activeModal, setActiveModal] = useState<FinanceModal>(null);
  const [timelineSearch, setTimelineSearch] = useState("");
  const [timelineStatusFilter, setTimelineStatusFilter] = useState<TimelineStatusFilter>("all");
  const [timelineKindFilter, setTimelineKindFilter] = useState<TimelineKindFilter>("all");
  const [timelineSpaceFilter, setTimelineSpaceFilter] = useState("all");
  const [timelineMonthPreset, setTimelineMonthPreset] = useState<TimelineMonthPreset>("horizon");
  const [billSearch, setBillSearch] = useState("");
  const [transactionSearch, setTransactionSearch] = useState("");
  const [transactionHistoryRange, setTransactionHistoryRange] = useState<TransactionHistoryRange>("30d");
  const [planningAccountFilter, setPlanningAccountFilter] = useState("all");
  const [accountsDetailAccountId, setAccountsDetailAccountId] = useState("");
  const [tablePages, setTablePages] = useState<Record<FinanceTableId, number>>({
    "recurring-bills": 1,
    "income-schedules": 1,
    "one-time-bills": 1,
    "transfer-schedules": 1,
    reserves: 1,
    "income-history": 1,
    "transfer-history": 1,
    "expense-history": 1,
    "account-balances": 1,
    "posted-ledger": 1,
    "planned-cash-flow": 1,
    spaces: 1,
    "cost-centers": 1,
  });

  const [entryEditId, setEntryEditId] = useState("");
  const [incomeEditId, setIncomeEditId] = useState("");
  const [outcomeEditId, setOutcomeEditId] = useState("");
  const [ruleEditId, setRuleEditId] = useState("");
  const [fundEditId, setFundEditId] = useState("");
  const [transferEditId, setTransferEditId] = useState("");
  const [accountEditId, setAccountEditId] = useState("");

  const [versionNameInput, setVersionNameInput] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);

  const [paymentTarget, setPaymentTarget] = useState<AgendaProjectionRow | null>(null);
  const [paymentAmountInput, setPaymentAmountInput] = useState("");
  const [paymentDateInput, setPaymentDateInput] = useState("");
  const [paymentAccountId, setPaymentAccountId] = useState("");
  const [paymentFile, setPaymentFile] = useState<File | null>(null);
  const [transferExecutionTarget, setTransferExecutionTarget] = useState<{
    transferId: string;
    occurrenceKey: string;
    scheduledDate: string;
    fromAccountId: string;
    toAccountId: string;
    note: string;
  } | null>(null);
  const [transferExecutionAmountInput, setTransferExecutionAmountInput] = useState("");
  const [transferExecutionDateInput, setTransferExecutionDateInput] = useState("");

  const {
    state: contextMenuState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<FinancesContextPayload>();

  const [balanceForm, setBalanceForm] = useState({
    accountId: "",
    amount: "0",
    date: todayIso(),
  });
  const [reconcileForm, setReconcileForm] = useState({
    accountId: "",
    amount: "0",
    date: todayIso(),
  });
  const [newCostCenterName, setNewCostCenterName] = useState("");
  const [editingCostCenterId, setEditingCostCenterId] = useState("");
  const [editingCostCenterName, setEditingCostCenterName] = useState("");

  const [entryForm, setEntryForm] = useState({
    name: "",
    amount: "",
    type: "personal" as FinanceRecordType,
    spaceId: "personal",
    accountId: "",
    frequency: "mensal" as FinanceFrequency,
    day: "10",
    date: todayIso(),
    startDate: todayIso(),
  });

  const [incomeForm, setIncomeForm] = useState({
    source: "",
    amount: "",
    spaceId: "personal",
    accountId: "",
    date: todayIso(),
    plannedEntryId: "",
    plannedOccurrenceDate: "",
  });

  const [outcomeForm, setOutcomeForm] = useState({
    name: "",
    amount: "",
    date: todayIso(),
    type: "personal" as FinanceExpenseType,
    spaceId: "personal",
    accountId: "",
  });

  const [ruleForm, setRuleForm] = useState({
    mode: "mensal" as FinanceFrequency,
    item: "",
    value: "",
    type: "personal" as FinanceExpenseType,
    spaceId: "personal",
    accountId: "",
    priority: "5",
    maxDelayMonths: "0",
    lateFinePercent: "0",
    lateInterestMonthlyPercent: "0",
    day: "10",
    startDate: todayIso(),
    endDate: "",
    date: todayIso(),
  });

  const [fundForm, setFundForm] = useState({
    name: "",
    targetAmount: "",
    savedAmount: "",
    startDate: todayIso(),
    dueDate: todayIso(),
    type: "personal" as FinanceExpenseType,
    spaceId: "personal",
    accountId: "",
    priority: "5",
  });

  const [transferForm, setTransferForm] = useState({
    fromAccountId: "",
    toAccountId: "",
    frequency: "pontual" as FinanceFrequency,
    date: todayIso(),
    day: String(new Date().getDate()),
    startDate: todayIso(),
    endDate: "",
    amount: "",
    note: "",
  });

  const [accountForm, setAccountForm] = useState({
    name: "",
    spaceId: "personal",
    openingBalance: "0",
    balanceDate: todayIso(),
    active: true,
  });

  const activeVersion = useMemo(() => {
    if (!indexDoc) return null;
    return indexDoc.payload.versions.find((version) => version.id === indexDoc.payload.activeVersionId) ?? null;
  }, [indexDoc]);

  const state = stateDoc?.payload ?? null;
  const financeSpaces = useMemo<FinanceSpace[]>(
    () => ensureFinanceSpaces(state?.spaces, [
      state?.defaultSpaceId,
      ...(state?.entries.items ?? []).map((item) => item.spaceId),
      ...(state?.confirmedIncomes ?? []).map((item) => item.spaceId),
      ...(state?.outcomes ?? []).map((item) => item.spaceId),
      ...(state?.paymentEvents.monthlyRules ?? []).map((item) => item.spaceId),
      ...(state?.paymentEvents.oneTimeRules ?? []).map((item) => item.spaceId),
      ...(state?.sinkingFunds.items ?? []).map((item) => item.spaceId),
    ]),
    [state],
  );
  const financeSpaceOptions = useMemo(
    () => financeSpaces.map((item) => ({ value: item.id, label: item.name })),
    [financeSpaces],
  );
  const financeSpaceLabelMap = useMemo(
    () => new Map(financeSpaces.map((item) => [item.id, item.name])),
    [financeSpaces],
  );
  const financeSpaceColorMap = useMemo(
    () => new Map(financeSpaces.map((item) => [item.id, item.color])),
    [financeSpaces],
  );
  const financeSpaceIdSet = useMemo(
    () => new Set(financeSpaces.map((item) => item.id)),
    [financeSpaces],
  );
  const defaultSpaceId = useMemo(
    () => (state?.defaultSpaceId && financeSpaceIdSet.has(state.defaultSpaceId) ? state.defaultSpaceId : financeSpaces.find((item) => item.active)?.id ?? financeSpaces[0]?.id ?? "personal"),
    [financeSpaces, financeSpaceIdSet, state?.defaultSpaceId],
  );
  const resolveSpaceId = useCallback(
    (value: string) => (financeSpaceIdSet.has(value) ? value : defaultSpaceId),
    [defaultSpaceId, financeSpaceIdSet],
  );
  const recordSpaceLabel = useCallback(
    (value: string) => financeSpaceLabelMap.get(value) ?? financeSpaceLabelMap.get(defaultSpaceId) ?? value,
    [defaultSpaceId, financeSpaceLabelMap],
  );
  const financeAccounts = useMemo<FinanceAccount[]>(
    () => ensureFinanceAccounts(state?.accounts, financeSpaces, state?.balanceBase.date ?? todayIso()),
    [financeSpaces, state?.accounts, state?.balanceBase.date],
  );
  const financeAccountOptions = useMemo(
    () => financeAccounts.map((item) => ({
      value: item.id,
      label: `${item.name} · ${recordSpaceLabel(item.spaceId)}`,
    })),
    [financeAccounts, recordSpaceLabel],
  );
  const financeAccountIdSet = useMemo(
    () => new Set(financeAccounts.map((item) => item.id)),
    [financeAccounts],
  );
  const financeAccountMap = useMemo(
    () => new Map(financeAccounts.map((item) => [item.id, item])),
    [financeAccounts],
  );
  const financeAccountLabelMap = useMemo(
    () => new Map(financeAccounts.map((item) => [item.id, item.name])),
    [financeAccounts],
  );
  const defaultFinanceAccountId = useMemo(
    () => resolveDefaultFinanceAccountId(financeAccounts, defaultSpaceId),
    [defaultSpaceId, financeAccounts],
  );
  const resolveAccountForSpace = useCallback((spaceId: string) => {
    const normalizedSpaceId = resolveSpaceId(spaceId);
    return financeAccounts.find((item) => item.spaceId === normalizedSpaceId && item.active)?.id
      ?? financeAccounts.find((item) => item.spaceId === normalizedSpaceId)?.id
      ?? defaultFinanceAccountId;
  }, [defaultFinanceAccountId, financeAccounts, resolveSpaceId]);
  const resolveAccountIdValue = useCallback((accountId: string, spaceId: string) => {
    if (accountId && financeAccountIdSet.has(accountId)) return accountId;
    return resolveAccountForSpace(spaceId);
  }, [financeAccountIdSet, resolveAccountForSpace]);
  const accountOptionsForSpace = (spaceId: string) => {
    const normalizedSpaceId = resolveSpaceId(spaceId);
    const scoped = financeAccounts.filter((item) => item.spaceId === normalizedSpaceId);
    const source = scoped.length > 0 ? scoped : financeAccounts;
    return source.map((item) => ({
      value: item.id,
      label: item.name,
    }));
  };
  const recordAccountLabel = useCallback((accountIdValue?: string) => {
    if (!accountIdValue) return "";
    return financeAccountLabelMap.get(accountIdValue) ?? "";
  }, [financeAccountLabelMap]);
  const activeScopeId = useMemo(
    () => (state?.activeScopeId && state.activeScopeId !== "all" && financeSpaceIdSet.has(state.activeScopeId) ? state.activeScopeId : "all"),
    [financeSpaceIdSet, state?.activeScopeId],
  );
  const scopeOptions = useMemo(
    () => [
      { value: "all", label: "All spaces" },
      ...financeSpaces.filter((item) => item.active).map((item) => ({ value: item.id, label: item.name })),
    ],
    [financeSpaces],
  );
  const visibleScopeAccounts = useMemo(
    () => (
      activeScopeId === "all"
        ? financeAccounts
        : financeAccounts.filter((item) => item.spaceId === activeScopeId)
    ),
    [activeScopeId, financeAccounts],
  );
  const accountFilterOptions = useMemo(
    () => [
      { value: "all", label: "All accounts" },
      ...visibleScopeAccounts.map((item) => ({
        value: item.id,
        label: item.name,
      })),
    ],
    [visibleScopeAccounts],
  );
  const accountsDetailOptions = useMemo(
    () => (
      visibleScopeAccounts.length > 0
        ? visibleScopeAccounts.map((item) => ({
          value: item.id,
          label: `${item.name} · ${recordSpaceLabel(item.spaceId)}`,
        }))
        : [{ value: "", label: "No account in scope" }]
    ),
    [recordSpaceLabel, visibleScopeAccounts],
  );

  const financeCostCenters = useMemo(() => {
    if (!state) {
      return ensureFinanceCostCenters([], []);
    }
    return ensureFinanceCostCenters(state.financeCostCenters, [
      ...state.entries.items.map((item) => item.type),
      ...state.outcomes.map((item) => item.type),
      ...state.paymentEvents.monthlyRules.map((item) => item.type),
      ...state.paymentEvents.oneTimeRules.map((item) => item.type),
      ...state.sinkingFunds.items.map((item) => item.type),
    ]);
  }, [state]);
  const financeCostCenterOptions = useMemo(
    () => financeCostCenters.map((item) => ({ value: item.id, label: item.name })),
    [financeCostCenters],
  );
  const financeCostCenterLabelMap = useMemo(
    () => new Map(financeCostCenters.map((item) => [item.id, item.name])),
    [financeCostCenters],
  );
  const financeCostCenterIdSet = useMemo(
    () => new Set(financeCostCenters.map((item) => item.id)),
    [financeCostCenters],
  );
  const defaultCostCenterId = financeCostCenters[0]?.id ?? "personal";
  const resolveCostCenterType = (value: string) => (financeCostCenterIdSet.has(value) ? value : defaultCostCenterId);
  const recordTypeLabel = (value: string) => financeCostCenterLabelMap.get(value) ?? value;

  const financeCostCenterUsage = useMemo(() => {
    const usage = new Map<string, number>();
    if (!state) return usage;
    for (const center of financeCostCenters) {
      usage.set(center.id, computeCostCenterUsage(state, center.id));
    }
    return usage;
  }, [financeCostCenters, state]);
  const monthlyRuleSpaceMap = useMemo(
    () => new Map((state?.paymentEvents.monthlyRules ?? []).map((rule) => [rule.id, resolveSpaceId(rule.spaceId ?? defaultSpaceId)])),
    [defaultSpaceId, resolveSpaceId, state?.paymentEvents.monthlyRules],
  );
  const oneTimeRuleSpaceMap = useMemo(
    () => new Map((state?.paymentEvents.oneTimeRules ?? []).map((rule) => [rule.id, resolveSpaceId(rule.spaceId ?? defaultSpaceId)])),
    [defaultSpaceId, resolveSpaceId, state?.paymentEvents.oneTimeRules],
  );
  const fundSpaceMap = useMemo(
    () => new Map((state?.sinkingFunds.items ?? []).map((fund) => [fund.id, resolveSpaceId(fund.spaceId ?? defaultSpaceId)])),
    [defaultSpaceId, resolveSpaceId, state?.sinkingFunds.items],
  );
  const activeSpacesCount = financeSpaces.filter((item) => item.active).length;
  const cardsMonth = useMemo(
    () => resolveCardsMonth(indexDoc?.payload.cardsMonth, state),
    [indexDoc?.payload.cardsMonth, state],
  );
  const visualHorizon = indexDoc?.payload.visualHorizonMonths ?? 12;
  const viewState = useMemo(
    () => {
      if (!state) return null;
      if (activeScopeId === "all") return state;
      return buildProjectionForScope(state, { startMonth: cardsMonth, monthsCount: visualHorizon }, activeScopeId);
    },
    [activeScopeId, cardsMonth, state, visualHorizon],
  );
  const planningState = useMemo(
    () => {
      if (!state) return null;
      const accountScopeId = planningAccountFilter === "all" ? undefined : planningAccountFilter;
      return buildProjectionForScope(state, { startMonth: cardsMonth, monthsCount: visualHorizon }, activeScopeId, accountScopeId);
    },
    [activeScopeId, cardsMonth, planningAccountFilter, state, visualHorizon],
  );
  const scheduleStartDate = useMemo(() => {
    const monthStartDate = `${cardsMonth}-01`;
    if (!viewState?.balanceBase.date) return monthStartDate;
    return viewState.balanceBase.date > monthStartDate ? monthStartDate : viewState.balanceBase.date;
  }, [cardsMonth, viewState?.balanceBase.date]);
  const planningFlowStartDate = useMemo(() => {
    const today = todayIso();
    return today > scheduleStartDate ? today : scheduleStartDate;
  }, [scheduleStartDate]);
  const projectionRows = useMemo(
    () => sortProjectionRows(viewState?.projection.rows ?? []),
    [viewState?.projection.rows],
  );

  const upcomingEntries = useMemo(() => {
    if (!viewState) return [];
    return viewState.entries.items
      .map((entry) => {
        if (entry.frequency === "pontual") {
          return {
            id: `${entry.id}:${entry.date}`,
            source: entry.name,
            date: entry.date,
            amount: entry.amount,
          };
        }
        const nextDate = `${cardsMonth}-${String(Math.max(1, Math.min(31, entry.day))).padStart(2, "0")}`;
        return {
          id: `${entry.id}:${nextDate}`,
          source: entry.name,
          date: nextDate,
          amount: entry.amount,
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [viewState, cardsMonth]);

  const plannedEntries = useMemo(() => {
    if (!viewState) return [];
    const horizonMonths = Array.from({ length: visualHorizon }, (_, index) =>
      addMonths(cardsMonth, index));
    const horizonSet = new Set(horizonMonths);
    const confirmedPlannedIncomeLinks = new Set(
      viewState.confirmedIncomes
        .filter((income) => income.plannedEntryId && income.plannedOccurrenceDate)
        .map((income) => `${income.plannedEntryId}:${income.plannedOccurrenceDate}`),
    );
    const rows: Array<{
      id: string;
      month: string;
      source: string;
      date: string;
      amount: number;
      spaceId: string;
      accountId: string;
      origin: "planned" | "confirmed";
    }> = [];

    for (const entry of viewState.entries.items) {
      if (entry.frequency === "mensal") {
        const startMonth = monthKey(entry.startDate) || horizonMonths[0];
        for (const month of horizonMonths) {
          if (month < startMonth) continue;
          const resolvedDate = resolveDateFromMonthDay(month, entry.day);
          if (resolvedDate < scheduleStartDate) continue;
          const occurrenceKey = `${entry.id}:${resolvedDate}`;
          if (confirmedPlannedIncomeLinks.has(occurrenceKey)) continue;
          rows.push({
            id: `${entry.id}:${month}`,
            month,
            source: entry.name,
            date: resolvedDate,
            amount: entry.amount,
            spaceId: resolveSpaceId(entry.spaceId ?? defaultSpaceId),
            accountId: resolveAccountIdValue(entry.accountId ?? "", entry.spaceId ?? defaultSpaceId),
            origin: "planned",
          });
        }
        continue;
      }

      const rowMonth = monthKey(entry.date);
      if (!horizonSet.has(rowMonth) || entry.date < scheduleStartDate) continue;
      if (confirmedPlannedIncomeLinks.has(`${entry.id}:${entry.date}`)) continue;
      rows.push({
        id: `${entry.id}:${entry.date}`,
        month: rowMonth,
        source: entry.name,
        date: entry.date,
        amount: entry.amount,
        spaceId: resolveSpaceId(entry.spaceId ?? defaultSpaceId),
        accountId: resolveAccountIdValue(entry.accountId ?? "", entry.spaceId ?? defaultSpaceId),
        origin: "planned",
      });
    }

    for (const income of viewState.confirmedIncomes) {
      const rowMonth = monthKey(income.date);
      if (!horizonSet.has(rowMonth) || income.date < scheduleStartDate) continue;
      rows.push({
        id: `${income.id}:${income.date}`,
        month: rowMonth,
        source: income.source,
        date: income.date,
        amount: income.amount,
        spaceId: resolveSpaceId(income.spaceId ?? defaultSpaceId),
        accountId: resolveAccountIdValue(income.accountId ?? "", income.spaceId ?? defaultSpaceId),
        origin: "confirmed",
      });
    }

    return rows.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.origin !== b.origin) return a.origin === "confirmed" ? -1 : 1;
      return a.source.localeCompare(b.source);
    });
  }, [viewState, cardsMonth, defaultSpaceId, resolveAccountIdValue, resolveSpaceId, scheduleStartDate, visualHorizon]);

  const transferOccurrences = useMemo(
    () => materializeResolvedFinanceTransferOccurrences(
      viewState?.transfers ?? [],
      viewState?.transferExecutions ?? [],
      cardsMonth,
      visualHorizon,
      { minDate: scheduleStartDate },
    ),
    [cardsMonth, scheduleStartDate, viewState?.transferExecutions, viewState?.transfers, visualHorizon],
  );

  const plannedTimeline = useMemo<PlannedTimelineRow[]>(() => {
    const incomeRows = plannedEntries.map((entry) => ({
      id: `income:${entry.id}`,
      entityId: entry.id.split(":")[0] ?? entry.id,
      date: entry.date,
      month: entry.month,
      type: "income" as const,
      itemKind: "income" as const,
      item: entry.source,
      amount: entry.amount,
      timelineDelta: entry.amount,
      incomeOrigin: entry.origin,
      spaceId: entry.spaceId,
      accountId: entry.accountId,
      projectedBalance: null as number | null,
      projectionRow: null as AgendaProjectionRow | null,
    }));

    const horizonMonths = Array.from({ length: visualHorizon }, (_, index) => addMonths(cardsMonth, index));
    const horizonSet = new Set(horizonMonths);
    const outcomeRows = (viewState?.outcomes ?? [])
      .filter((outcome) => horizonSet.has(monthKey(outcome.date)) && outcome.date >= scheduleStartDate)
      .map((outcome) => ({
        id: `outcome:${outcome.id}`,
        entityId: outcome.id,
        date: outcome.date,
        month: monthKey(outcome.date),
        type: "outcome" as const,
        itemKind: "expense" as const,
        item: outcome.name,
        amount: outcome.amount,
        timelineDelta: outcome.amount * -1,
        incomeOrigin: null as "planned" | "confirmed" | null,
        spaceId: resolveSpaceId(outcome.spaceId ?? defaultSpaceId),
        accountId: resolveAccountIdValue(outcome.accountId ?? "", outcome.spaceId ?? defaultSpaceId),
        projectedBalance: null as number | null,
        projectionRow: null as AgendaProjectionRow | null,
      }));

    const expenseRows = projectionRows
      .filter((row) => (row.scheduledDate || row.dueDate) >= scheduleStartDate)
      .map((row) => ({
        id: `expense:${row.id}`,
        entityId: row.id,
        date: row.scheduledDate || row.dueDate,
        month: row.month,
        type: "expense" as const,
        itemKind: row.source === "fund" ? "reserve" as const : "bill" as const,
        item: row.item,
        amount: row.amount,
        timelineDelta: row.amount * -1,
        incomeOrigin: null as "planned" | "confirmed" | null,
        spaceId: (() => {
          const segments = row.obligationKey.split(":");
          if (row.source === "fund") {
            return resolveSpaceId(fundSpaceMap.get(segments[1] ?? "") ?? defaultSpaceId);
          }
          return resolveSpaceId(
            monthlyRuleSpaceMap.get(segments[0] ?? "")
              ?? oneTimeRuleSpaceMap.get(segments[0] ?? "")
              ?? defaultSpaceId,
          );
        })(),
        accountId: row.accountId ?? "",
        projectedBalance: row.projectedBalance,
        projectionRow: row,
      }));

    const scopedAccountIds = new Set((viewState?.accounts ?? []).map((item) => item.id));
    const transferRows = transferOccurrences.map((occurrence) => {
        const fromAccount = financeAccountMap.get(occurrence.fromAccountId);
        const toAccount = financeAccountMap.get(occurrence.toAccountId);
        const outgoing = scopedAccountIds.has(occurrence.fromAccountId);
        const incoming = scopedAccountIds.has(occurrence.toAccountId);
        const timelineDelta = incoming && !outgoing ? occurrence.amount : outgoing && !incoming ? occurrence.amount * -1 : 0;
        return {
          id: `transfer:${occurrence.occurrenceKey}`,
          entityId: occurrence.transferId,
          date: occurrence.date,
          month: occurrence.month,
          type: "transfer" as const,
          itemKind: "transfer" as const,
          item: occurrence.note.trim() || `${fromAccount?.name ?? "Account"} -> ${toAccount?.name ?? "Account"}`,
          amount: occurrence.amount,
          timelineDelta,
          incomeOrigin: null as "planned" | "confirmed" | null,
          transferFrequency: occurrence.frequency,
          transferOccurrenceKey: occurrence.occurrenceKey,
          transferScheduledDate: occurrence.scheduledDate,
          transferCompleted: occurrence.isCompleted,
          spaceId: fromAccount?.spaceId ?? defaultSpaceId,
          secondarySpaceId: toAccount?.spaceId ?? defaultSpaceId,
          accountId: occurrence.fromAccountId,
          counterpartyAccountId: occurrence.toAccountId,
          projectedBalance: null as number | null,
          projectionRow: null as AgendaProjectionRow | null,
        };
      });

    const sortedRows = [...incomeRows, ...outcomeRows, ...expenseRows, ...transferRows].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      const order = { income: 0, transfer: 1, outcome: 2, expense: 3 };
      if (a.type !== b.type) return order[a.type] - order[b.type];
      return a.item.localeCompare(b.item);
    });

    let runningBalance = Number.isFinite(viewState?.balanceBase.amount) ? (viewState?.balanceBase.amount ?? 0) : 0;
    return sortedRows.map((row) => {
      if (row.type === "income") {
        runningBalance += row.amount;
        return {
          ...row,
          timelineBalance: runningBalance,
        };
      }

      if (row.type === "outcome") {
        runningBalance -= row.amount;
        return {
          ...row,
          timelineBalance: runningBalance,
        };
      }

      if (row.type === "transfer") {
        runningBalance += row.timelineDelta;
        return {
          ...row,
          timelineBalance: runningBalance,
        };
      }

      const projectionStatus = row.projectionRow?.status;
      if (projectionStatus === "pago") {
        runningBalance -= row.amount;
      } else if (typeof row.projectedBalance === "number" && Number.isFinite(row.projectedBalance)) {
        runningBalance = row.projectedBalance;
      } else {
        runningBalance -= row.amount;
      }

      return {
        ...row,
        timelineBalance: runningBalance,
      };
    });
  }, [defaultSpaceId, financeAccountMap, fundSpaceMap, monthlyRuleSpaceMap, oneTimeRuleSpaceMap, plannedEntries, projectionRows, resolveSpaceId, transferOccurrences, viewState?.accounts, viewState?.balanceBase.amount, viewState?.outcomes, viewState?.transfers]);

  const resolveProjectionSpaceId = (projection: AgendaProjectionRow) => {
    const segments = projection.obligationKey.split(":");
    if (projection.source === "fund") {
      return resolveSpaceId(fundSpaceMap.get(segments[1] ?? "") ?? defaultSpaceId);
    }
    return resolveSpaceId(
      monthlyRuleSpaceMap.get(segments[0] ?? "")
        ?? oneTimeRuleSpaceMap.get(segments[0] ?? "")
        ?? defaultSpaceId,
    );
  };

  const plannedTimelineDisplayRows = useMemo<PlannedTimelineDisplayRow[]>(() => {
    const rows: PlannedTimelineDisplayRow[] = [];

    for (const row of plannedTimeline) {
      if (row.type === "income") {
        rows.push({
          ...row,
          displayId: row.id,
          displayDate: row.date,
          displayStatus: row.incomeOrigin === "confirmed" ? "income-confirmed" : "income-planned",
          displayAmount: row.amount,
          displayDirection: "positive",
          displayBalance: row.timelineBalance,
          showActions: true,
          showScheduledHint: false,
          rowVariant: "default",
          statusGroup: row.incomeOrigin === "confirmed" ? "confirmed" : "expected",
        });
        continue;
      }

      if (row.type === "outcome") {
        rows.push({
          ...row,
          displayId: row.id,
          displayDate: row.date,
          displayStatus: "pago",
          displayAmount: row.amount,
          displayDirection: "negative",
          displayBalance: row.timelineBalance,
          showActions: true,
          showScheduledHint: false,
          rowVariant: "default",
          statusGroup: "paid",
        });
        continue;
      }

      if (row.type === "transfer") {
        rows.push({
          ...row,
          displayId: row.id,
          displayDate: row.date,
          displayStatus: row.transferCompleted ? "transfer" : "scheduled",
          displayAmount: row.amount,
          displayDirection: row.timelineDelta > 0 ? "positive" : row.timelineDelta < 0 ? "negative" : "neutral",
          displayBalance: row.timelineBalance,
          showActions: true,
          showScheduledHint: false,
          rowVariant: "default",
          statusGroup: row.transferCompleted ? "confirmed" : "expected",
        });
        continue;
      }

      const projection = row.projectionRow;

      rows.push({
        ...row,
        displayId: row.id,
        displayDate: row.date,
        displayStatus: projection?.status ?? "pendente",
        displayAmount: row.amount,
        displayDirection: "negative",
        displayBalance: row.timelineBalance,
        showActions: true,
        showScheduledHint:
          Boolean(
            projection?.status === "remanejado" &&
            projection?.scheduledDate &&
            projection.scheduledDate !== projection.dueDate,
          ),
        rowVariant: "default",
        statusGroup:
          projection?.status === "pago"
            ? "paid"
            : projection?.status === "remanejado"
              ? "rescheduled"
              : projection?.status === "nao-resolvido"
                ? "unresolved"
                : "expected",
      });
    }

    return rows.sort((a, b) => {
      if (a.displayDate !== b.displayDate) return a.displayDate.localeCompare(b.displayDate);
      if (a.type !== b.type) return a.type === "income" ? -1 : 1;
      return a.item.localeCompare(b.item);
    });
  }, [plannedTimeline]);

  const filteredPlannedTimelineRows = useMemo(() => {
    const query = timelineSearch.trim().toLowerCase();
    const targetMonth =
      timelineMonthPreset === "current"
        ? cardsMonth
        : timelineMonthPreset === "next"
          ? addMonths(cardsMonth, 1)
          : "";

    return plannedTimelineDisplayRows.filter((row) => {
      const projection = row.projectionRow;
      const values = [
        row.item,
        row.itemKind,
        recordSpaceLabel(row.spaceId),
        row.secondarySpaceId ? recordSpaceLabel(row.secondarySpaceId) : "",
        row.accountId ? recordAccountLabel(row.accountId) : "",
        row.counterpartyAccountId ? recordAccountLabel(row.counterpartyAccountId) : "",
        projectionStatusLabel(row.displayStatus),
        row.type === "transfer" ? (row.transferFrequency === "mensal" ? "monthly" : "one-time") : "",
        row.displayDate,
        toDateLabel(row.displayDate),
        row.transferScheduledDate ?? "",
        row.transferScheduledDate ? toDateLabel(row.transferScheduledDate) : "",
        projection?.dueDate ?? "",
        projection?.scheduledDate ?? "",
        projection?.reason ?? "",
      ];
      if (row.displayDate < planningFlowStartDate) {
        return false;
      }
      if (query && !values.some((value) => value.toLowerCase().includes(query))) {
        return false;
      }
      if (timelineStatusFilter !== "all" && row.statusGroup !== timelineStatusFilter) {
        return false;
      }
      if (timelineKindFilter !== "all" && row.itemKind !== timelineKindFilter) {
        return false;
      }
      if (timelineSpaceFilter !== "all" && row.spaceId !== timelineSpaceFilter) {
        if (row.secondarySpaceId !== timelineSpaceFilter) {
          return false;
        }
      }
      if (planningAccountFilter !== "all" && row.accountId !== planningAccountFilter && row.counterpartyAccountId !== planningAccountFilter) {
        return false;
      }
      if (targetMonth && monthKey(row.displayDate) !== targetMonth) {
        return false;
      }
      return true;
    });
  }, [cardsMonth, plannedTimelineDisplayRows, planningAccountFilter, planningFlowStartDate, recordAccountLabel, recordSpaceLabel, timelineKindFilter, timelineMonthPreset, timelineSearch, timelineSpaceFilter, timelineStatusFilter]);

  const plannedExpenseRows = useMemo(
    () =>
      projectionRows
        .filter((row) => (row.scheduledDate || row.dueDate) >= scheduleStartDate)
        .slice()
        .sort((a, b) => {
          const dateA = a.scheduledDate || a.dueDate;
          const dateB = b.scheduledDate || b.dueDate;
          if (dateA !== dateB) return dateA.localeCompare(dateB);
          if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
          return a.item.localeCompare(b.item);
        }),
    [projectionRows, scheduleStartDate],
  );

  const financeKinds = useMemo(() => {
    if (!accountId || !indexDoc) return null;
    return buildFinanceKinds(accountId, indexDoc.payload.activeVersionId);
  }, [accountId, indexDoc]);

  async function persistState(
    next: FinanceStateV2,
    options?: {
      startMonth?: string;
      monthsCount?: number;
    },
  ) {
    if (!stateDoc || !indexDoc || !accountId) return;
    const normalizedCostCenters = ensureFinanceCostCenters(next.financeCostCenters, [
      ...next.entries.items.map((item) => item.type),
      ...next.outcomes.map((item) => item.type),
      ...next.paymentEvents.monthlyRules.map((item) => item.type),
      ...next.paymentEvents.oneTimeRules.map((item) => item.type),
      ...next.sinkingFunds.items.map((item) => item.type),
    ]);
    const normalizedCostCenterIds = new Set(normalizedCostCenters.map((item) => item.id));
    const fallbackCostCenterId = normalizedCostCenters[0]?.id ?? "personal";
    const normalizeType = (type: string) => (normalizedCostCenterIds.has(type) ? type : fallbackCostCenterId);
    const normalizedSpaces = ensureFinanceSpaces(next.spaces, [
      next.defaultSpaceId,
      ...next.entries.items.map((item) => item.spaceId),
      ...next.confirmedIncomes.map((item) => item.spaceId),
      ...next.outcomes.map((item) => item.spaceId),
      ...next.paymentEvents.monthlyRules.map((item) => item.spaceId),
      ...next.paymentEvents.oneTimeRules.map((item) => item.spaceId),
      ...next.sinkingFunds.items.map((item) => item.spaceId),
    ]);
    const normalizedSpaceIds = new Set(normalizedSpaces.map((item) => item.id));
    const fallbackSpaceId =
      normalizedSpaces.find((item) => item.id === next.defaultSpaceId)?.id
      ?? normalizedSpaces.find((item) => item.active)?.id
      ?? normalizedSpaces[0]?.id
      ?? "personal";
    const normalizeSpace = (value?: string) => {
      if (typeof value === "string" && normalizedSpaceIds.has(value)) return value;
      return fallbackSpaceId;
    };
    const normalizedAccounts = ensureFinanceAccounts(next.accounts, normalizedSpaces, next.balanceBase.date || todayIso());
    const activeAccounts = normalizedAccounts.filter((item) => item.active);
    const defaultAccountIdsBySpace = new Map<string, string>();
    for (const space of normalizedSpaces) {
      const match = activeAccounts.find((item) => item.spaceId === space.id) ?? normalizedAccounts.find((item) => item.spaceId === space.id);
      if (match) {
        defaultAccountIdsBySpace.set(space.id, match.id);
      }
    }
    const fallbackAccountId =
      defaultAccountIdsBySpace.get(fallbackSpaceId)
      ?? activeAccounts[0]?.id
      ?? normalizedAccounts[0]?.id
      ?? "";
    const normalizedAccountIds = new Set(normalizedAccounts.map((item) => item.id));
    const normalizeAccount = (accountId?: string, spaceId?: string) => {
      if (typeof accountId === "string" && normalizedAccountIds.has(accountId)) return accountId;
      const normalizedSpaceId = normalizeSpace(spaceId);
      return defaultAccountIdsBySpace.get(normalizedSpaceId) ?? fallbackAccountId;
    };
    const balanceBase = buildBalanceBaseFromAccounts(normalizedAccounts, next.balanceBase.date || todayIso());

    const normalizedState: FinanceStateV2 = {
      ...next,
      schemaVersion: 3,
      financeCostCenters: normalizedCostCenters,
      spaces: normalizedSpaces,
      defaultSpaceId: fallbackSpaceId,
      accounts: normalizedAccounts,
      balanceBase,
      entries: {
        items: next.entries.items.map((item) => ({
          ...item,
          type: normalizeType(item.type),
          spaceId: normalizeSpace(item.spaceId),
          accountId: normalizeAccount(item.accountId, item.spaceId),
        })),
      },
      confirmedIncomes: next.confirmedIncomes.map((item) => ({
        ...item,
        spaceId: normalizeSpace(item.spaceId),
        accountId: normalizeAccount(item.accountId, item.spaceId),
      })),
      outcomes: next.outcomes.map((item) => ({
        ...item,
        type: normalizeType(item.type),
        spaceId: normalizeSpace(item.spaceId),
        accountId: normalizeAccount(item.accountId, item.spaceId),
      })),
      transfers: next.transfers
        .map((item) => {
          const fromAccountId = normalizeAccount(item.fromAccountId, financeAccountMap.get(item.fromAccountId)?.spaceId ?? fallbackSpaceId);
          const toAccountId = normalizeAccount(item.toAccountId, financeAccountMap.get(item.toAccountId)?.spaceId ?? fallbackSpaceId);
          if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return null;
          const frequency: FinanceFrequency = item.frequency === "mensal" ? "mensal" : "pontual";
          const startDate = item.startDate || item.date || balanceBase.date;
          return {
            ...item,
            fromAccountId,
            toAccountId,
            frequency,
            date: resolveFinanceTransferReferenceDate({ frequency, date: item.date, startDate }, balanceBase.date),
            day: Math.max(1, Math.min(31, Math.round(toNumber(item.day) || Number.parseInt(startDate.slice(8, 10), 10) || 1))),
            startDate,
            endDate: frequency === "mensal" ? item.endDate || "" : "",
            amount: Math.max(0, item.amount),
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item) && item.amount > 0),
      transferExecutions: (next.transferExecutions ?? [])
        .map((item) => {
          const fromAccountId = normalizeAccount(item.fromAccountId, financeAccountMap.get(item.fromAccountId)?.spaceId ?? fallbackSpaceId);
          const toAccountId = normalizeAccount(item.toAccountId, financeAccountMap.get(item.toAccountId)?.spaceId ?? fallbackSpaceId);
          if (!item.transferId || !fromAccountId || !toAccountId || fromAccountId === toAccountId) return null;
          const scheduledDate = item.scheduledDate || balanceBase.date;
          return {
            ...item,
            occurrenceKey: item.occurrenceKey || buildFinanceTransferOccurrenceKey(item.transferId, scheduledDate),
            scheduledDate,
            actualDate: item.actualDate || scheduledDate,
            actualAmount: Math.max(0, item.actualAmount),
            fromAccountId,
            toAccountId,
            updatedAt: item.updatedAt || nowIso(),
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item) && item.actualAmount > 0),
      paymentEvents: {
        monthlyRules: next.paymentEvents.monthlyRules.map((item) => ({
          ...item,
          type: normalizeType(item.type),
          spaceId: normalizeSpace(item.spaceId),
          accountId: normalizeAccount(item.accountId, item.spaceId),
        })),
        oneTimeRules: next.paymentEvents.oneTimeRules.map((item) => ({
          ...item,
          type: normalizeType(item.type),
          spaceId: normalizeSpace(item.spaceId),
          accountId: normalizeAccount(item.accountId, item.spaceId),
        })),
      },
      sinkingFunds: {
        items: next.sinkingFunds.items.map((item) => ({
          ...item,
          type: normalizeType(item.type),
          spaceId: normalizeSpace(item.spaceId),
          accountId: normalizeAccount(item.accountId, item.spaceId),
        })),
      },
      paymentStatus: next.paymentStatus.map((item) => ({
        ...item,
        accountId: normalizeAccount(item.accountId, fallbackSpaceId),
      })),
    };

    const projectionStartMonth = options?.startMonth ?? cardsMonth;
    const projectionMonthsCount = options?.monthsCount ?? visualHorizon;
    const projection = buildProjection(normalizedState, {
      startMonth: projectionStartMonth,
      monthsCount: projectionMonthsCount,
    });
    const payload: FinanceStateV2 = {
      ...normalizedState,
      schemaVersion: 3,
      projection,
      diagnostics: projection.diagnostics,
      updatedAt: nowIso(),
    };

    if (storageMode === "local") {
      const localDoc: FinanceRecordDocument<FinanceStateV2> = {
        ...stateDoc,
        payload,
      };
      setStateDoc(localDoc);
      writeLocalState(accountId, indexDoc.payload.activeVersionId, payload);
      return;
    }

    setSaving(true);
    const updated = await saveFinanceState({
      ...stateDoc,
      payload,
    });
    setStateDoc(updated);
    setSaving(false);
  }

  async function persistIndex(next: FinanceVersionIndexV2) {
    if (!indexDoc || !accountId) return;
    if (storageMode === "local") {
      const payload = {
        ...next,
        updatedAt: nowIso(),
      };
      setIndexDoc({
        ...indexDoc,
        payload,
      });
      writeLocalIndex(accountId, payload);
      return;
    }
    setSaving(true);
    const updated = await saveFinanceIndex({
      ...indexDoc,
      payload: {
        ...next,
        updatedAt: nowIso(),
      },
    });
    setIndexDoc(updated);
    setSaving(false);
  }

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!userEmail) {
        if (!cancelled) {
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      setError("");
      setNotice("");
      try {
        const resolvedAccountId = await resolveAccountId(userEmail);
        const loadedIndex = await loadFinanceIndex(resolvedAccountId);
        const ensured = await ensureFinanceVersion(resolvedAccountId, loadedIndex);
        const migrated = await migrateLegacyIfNeeded(ensured.stateDoc);
        const projectionStartMonth = resolveCardsMonth(ensured.indexDoc.payload.cardsMonth, migrated.payload);

        const projection = buildProjection(migrated.payload, {
          startMonth: projectionStartMonth,
          monthsCount: ensured.indexDoc.payload.visualHorizonMonths,
        });
        const recalculated = await saveFinanceState({
          ...migrated,
          payload: {
            ...migrated.payload,
            projection,
            diagnostics: projection.diagnostics,
            updatedAt: nowIso(),
          },
        });

        if (cancelled) return;
        setAccountId(resolvedAccountId);
        setIndexDoc(ensured.indexDoc);
        setStateDoc(recalculated);
        setStorageMode("core");
        setBalanceForm({
          accountId: "",
          amount: String(recalculated.payload.balanceBase.amount),
          date: recalculated.payload.balanceBase.date || todayIso(),
        });
      } catch (loadError) {
        if (cancelled) return;
        const rawError = loadError instanceof Error ? loadError.message : "core-unreachable";
        const parsedError = parseRecordError(rawError);

        // Fallback local when core is unavailable.
        if (rawError.includes("core-unreachable") || rawError.includes("core-request-failed")) {
          try {
            const resolvedAccountId = await resolveAccountId(userEmail);
            let localIndex = readLocalIndex(resolvedAccountId);

            if (!localIndex.versions.some((version) => version.id === localIndex.activeVersionId)) {
              localIndex = {
                ...localIndex,
                activeVersionId: localIndex.defaultVersionId,
              };
            }
            if (!localIndex.versions.some((version) => version.id === localIndex.defaultVersionId)) {
              localIndex = createDefaultVersionIndexFallback();
            }

            let projectionStartMonth = resolveCardsMonth(localIndex.cardsMonth, null);
            let localState = readLocalState(resolvedAccountId, localIndex.activeVersionId, projectionStartMonth);

            const hasData =
              localState.entries.items.length > 0 ||
              localState.paymentEvents.monthlyRules.length > 0 ||
              localState.paymentEvents.oneTimeRules.length > 0 ||
              localState.confirmedIncomes.length > 0 ||
              localState.outcomes.length > 0 ||
              localState.transfers.length > 0 ||
              localState.sinkingFunds.items.length > 0;

            if (!hasData) {
              try {
                const rawLegacy = localStorage.getItem(LEGACY_STORAGE_KEY) ?? "";
                if (rawLegacy) {
                  const migrated = migrateLegacyState(JSON.parse(rawLegacy));
                  if (migrated) {
                    localState = migrated;
                    localStorage.removeItem(LEGACY_STORAGE_KEY);
                  }
                }
              } catch {
                // ignore local migration parse issues
              }
            }

            projectionStartMonth = resolveCardsMonth(localIndex.cardsMonth, localState);

            const projection = buildProjection(localState, {
              startMonth: projectionStartMonth,
              monthsCount: localIndex.visualHorizonMonths,
            });
            const hydratedState: FinanceStateV2 = {
              ...localState,
              projection,
              diagnostics: projection.diagnostics,
              updatedAt: nowIso(),
            };

            writeLocalIndex(resolvedAccountId, localIndex);
            writeLocalState(resolvedAccountId, localIndex.activeVersionId, hydratedState);

            const kinds = buildFinanceKinds(resolvedAccountId, localIndex.activeVersionId);
            setAccountId(resolvedAccountId);
            setIndexDoc({
              recordId: "__local_index__",
              kind: kinds.indexKind,
              payload: localIndex,
            });
            setStateDoc({
              recordId: `__local_state__:${localIndex.activeVersionId}`,
              kind: kinds.stateKind,
              payload: hydratedState,
            });
            setStorageMode("local");
            setNotice("Core offline: using temporary local storage for Finances.");
            setError("");
            setBalanceForm({
              accountId: "",
              amount: String(hydratedState.balanceBase.amount),
              date: hydratedState.balanceBase.date || todayIso(),
            });
            return;
          } catch {
            setError(parsedError);
            return;
          }
        }

        setError(parsedError);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [userEmail, reloadToken]);

  useEffect(() => {
    setEntryForm((previous) => (financeCostCenterIdSet.has(previous.type) ? previous : { ...previous, type: defaultCostCenterId }));
    setOutcomeForm((previous) => (financeCostCenterIdSet.has(previous.type) ? previous : { ...previous, type: defaultCostCenterId }));
    setRuleForm((previous) => (financeCostCenterIdSet.has(previous.type) ? previous : { ...previous, type: defaultCostCenterId }));
    setFundForm((previous) => (financeCostCenterIdSet.has(previous.type) ? previous : { ...previous, type: defaultCostCenterId }));
  }, [defaultCostCenterId, financeCostCenterIdSet]);

  useEffect(() => {
    setEntryForm((previous) => (financeSpaceIdSet.has(previous.spaceId) ? previous : { ...previous, spaceId: defaultSpaceId, accountId: resolveAccountForSpace(defaultSpaceId) }));
    setIncomeForm((previous) => (financeSpaceIdSet.has(previous.spaceId) ? previous : { ...previous, spaceId: defaultSpaceId, accountId: resolveAccountForSpace(defaultSpaceId) }));
    setOutcomeForm((previous) => (financeSpaceIdSet.has(previous.spaceId) ? previous : { ...previous, spaceId: defaultSpaceId, accountId: resolveAccountForSpace(defaultSpaceId) }));
    setRuleForm((previous) => (financeSpaceIdSet.has(previous.spaceId) ? previous : { ...previous, spaceId: defaultSpaceId, accountId: resolveAccountForSpace(defaultSpaceId) }));
    setFundForm((previous) => (financeSpaceIdSet.has(previous.spaceId) ? previous : { ...previous, spaceId: defaultSpaceId, accountId: resolveAccountForSpace(defaultSpaceId) }));
    setAccountForm((previous) => (financeSpaceIdSet.has(previous.spaceId) ? previous : { ...previous, spaceId: defaultSpaceId }));
  }, [defaultSpaceId, financeSpaceIdSet, resolveAccountForSpace]);

  useEffect(() => {
    setBalanceForm((previous) => {
      const accountId = resolveAccountIdValue(previous.accountId, defaultSpaceId);
      return accountId === previous.accountId ? previous : { ...previous, accountId };
    });
    setEntryForm((previous) => {
      const accountId = resolveAccountIdValue(previous.accountId, previous.spaceId);
      return accountId === previous.accountId ? previous : { ...previous, accountId };
    });
    setIncomeForm((previous) => {
      const accountId = resolveAccountIdValue(previous.accountId, previous.spaceId);
      return accountId === previous.accountId ? previous : { ...previous, accountId };
    });
    setOutcomeForm((previous) => {
      const accountId = resolveAccountIdValue(previous.accountId, previous.spaceId);
      return accountId === previous.accountId ? previous : { ...previous, accountId };
    });
    setRuleForm((previous) => {
      const accountId = resolveAccountIdValue(previous.accountId, previous.spaceId);
      return accountId === previous.accountId ? previous : { ...previous, accountId };
    });
    setFundForm((previous) => {
      const accountId = resolveAccountIdValue(previous.accountId, previous.spaceId);
      return accountId === previous.accountId ? previous : { ...previous, accountId };
    });
    setPaymentAccountId((previous) => resolveAccountIdValue(previous, defaultSpaceId));
  }, [defaultSpaceId, financeAccountIdSet, resolveAccountIdValue]);

  useEffect(() => {
    const visibleAccountIdSet = new Set(visibleScopeAccounts.map((item) => item.id));
    setPlanningAccountFilter((previous) => (previous === "all" || visibleAccountIdSet.has(previous) ? previous : "all"));
    setTransferForm((previous) => {
      const fromAccountId = previous.fromAccountId && financeAccountIdSet.has(previous.fromAccountId)
        ? previous.fromAccountId
        : visibleScopeAccounts[0]?.id ?? defaultFinanceAccountId;
      const fallbackTo = visibleScopeAccounts.find((item) => item.id !== fromAccountId)?.id
        ?? financeAccounts.find((item) => item.id !== fromAccountId)?.id
        ?? fromAccountId;
      const toAccountId = previous.toAccountId && financeAccountIdSet.has(previous.toAccountId) && previous.toAccountId !== fromAccountId
        ? previous.toAccountId
        : fallbackTo;
      if (previous.fromAccountId === fromAccountId && previous.toAccountId === toAccountId) {
        return previous;
      }
      return { ...previous, fromAccountId, toAccountId };
    });
  }, [defaultFinanceAccountId, financeAccountIdSet, financeAccounts, visibleScopeAccounts]);

  useEffect(() => {
    const visibleAccountIdSet = new Set(visibleScopeAccounts.map((item) => item.id));
    setAccountsDetailAccountId((previous) => {
      if (previous && visibleAccountIdSet.has(previous)) return previous;
      return visibleScopeAccounts[0]?.id ?? "";
    });
  }, [visibleScopeAccounts]);

  async function handleCreateCostCenter() {
    if (!state) return;
    const name = newCostCenterName.trim();
    if (!name) return;
    if (financeCostCenters.some((item) => item.name.trim().toLowerCase() === name.toLowerCase())) {
      setError("A cost center with this name already exists.");
      return;
    }

    const next = cloneState(state);
    const id = createCostCenterId(name, financeCostCenters.map((item) => item.id));
    next.financeCostCenters = [...financeCostCenters, { id, name }];
    await persistState(next);
    setNewCostCenterName("");
    setEditingCostCenterId("");
    setEditingCostCenterName("");
  }

  function handleStartCostCenterRename(center: FinanceCostCenter) {
    setEditingCostCenterId(center.id);
    setEditingCostCenterName(center.name);
  }

  async function handleApplyCostCenterRename() {
    if (!state || !editingCostCenterId) return;
    const nextName = editingCostCenterName.trim();
    if (!nextName) return;
    if (financeCostCenters.some((item) => item.id !== editingCostCenterId && item.name.trim().toLowerCase() === nextName.toLowerCase())) {
      setError("A cost center with this name already exists.");
      return;
    }

    const next = cloneState(state);
    const nextId = createCostCenterId(
      nextName,
      financeCostCenters
        .filter((item) => item.id !== editingCostCenterId)
        .map((item) => item.id),
    );
    next.financeCostCenters = financeCostCenters.map((item) =>
      item.id === editingCostCenterId
        ? { ...item, id: nextId, name: nextName }
        : item);
    if (nextId !== editingCostCenterId) {
      next.entries.items = next.entries.items.map((item) =>
        item.type === editingCostCenterId ? { ...item, type: nextId } : item);
      next.outcomes = next.outcomes.map((item) =>
        item.type === editingCostCenterId ? { ...item, type: nextId } : item);
      next.paymentEvents.monthlyRules = next.paymentEvents.monthlyRules.map((item) =>
        item.type === editingCostCenterId ? { ...item, type: nextId } : item);
      next.paymentEvents.oneTimeRules = next.paymentEvents.oneTimeRules.map((item) =>
        item.type === editingCostCenterId ? { ...item, type: nextId } : item);
      next.sinkingFunds.items = next.sinkingFunds.items.map((item) =>
        item.type === editingCostCenterId ? { ...item, type: nextId } : item);
      setEntryForm((previous) => (previous.type === editingCostCenterId ? { ...previous, type: nextId } : previous));
      setOutcomeForm((previous) => (previous.type === editingCostCenterId ? { ...previous, type: nextId } : previous));
      setRuleForm((previous) => (previous.type === editingCostCenterId ? { ...previous, type: nextId } : previous));
      setFundForm((previous) => (previous.type === editingCostCenterId ? { ...previous, type: nextId } : previous));
    }
    await persistState(next);
    setEditingCostCenterId("");
    setEditingCostCenterName("");
  }

  async function handleDeleteCostCenter(centerId: string) {
    if (!state) return;
    if (!financeCostCenters.some((item) => item.id === centerId)) return;
    if (financeCostCenters.length <= 1) {
      setError("At least one cost center must remain.");
      return;
    }

    const replacement = financeCostCenters.find((item) => item.id !== centerId);
    if (!replacement) return;

    const next = cloneState(state);
    next.financeCostCenters = financeCostCenters.filter((item) => item.id !== centerId);
    next.entries.items = next.entries.items.map((item) => (item.type === centerId ? { ...item, type: replacement.id } : item));
    next.outcomes = next.outcomes.map((item) => (item.type === centerId ? { ...item, type: replacement.id } : item));
    next.paymentEvents.monthlyRules = next.paymentEvents.monthlyRules.map((item) =>
      (item.type === centerId ? { ...item, type: replacement.id } : item));
    next.paymentEvents.oneTimeRules = next.paymentEvents.oneTimeRules.map((item) =>
      (item.type === centerId ? { ...item, type: replacement.id } : item));
    next.sinkingFunds.items = next.sinkingFunds.items.map((item) => (item.type === centerId ? { ...item, type: replacement.id } : item));
    await persistState(next);

    setEntryForm((previous) => (previous.type === centerId ? { ...previous, type: replacement.id } : previous));
    setOutcomeForm((previous) => (previous.type === centerId ? { ...previous, type: replacement.id } : previous));
    setRuleForm((previous) => (previous.type === centerId ? { ...previous, type: replacement.id } : previous));
    setFundForm((previous) => (previous.type === centerId ? { ...previous, type: replacement.id } : previous));
    if (editingCostCenterId === centerId) {
      setEditingCostCenterId("");
      setEditingCostCenterName("");
    }
    setNotice(`Cost center removed. Related items moved to "${replacement.name}".`);
  }

  async function handleToggleSpace(spaceId: string, active: boolean) {
    if (!state) return;
    const current = financeSpaces.find((item) => item.id === spaceId);
    if (!current) return;
    if (!active && activeSpacesCount <= 1) {
      setError("At least one space must remain active.");
      return;
    }

    const next = cloneState(state);
    const updatedSpaces = financeSpaces.map((item) => (item.id === spaceId ? { ...item, active } : item));
    const fallbackDefaultId =
      updatedSpaces.find((item) => item.id === defaultSpaceId && item.active)?.id
      ?? updatedSpaces.find((item) => item.active)?.id
      ?? updatedSpaces[0]?.id
      ?? "personal";

    next.spaces = updatedSpaces;
    next.defaultSpaceId = active ? (next.defaultSpaceId === spaceId ? spaceId : next.defaultSpaceId || fallbackDefaultId) : fallbackDefaultId;
    await persistState(next);
  }

  async function handleSetDefaultSpace(spaceId: string) {
    if (!state) return;
    if (!financeSpaces.some((item) => item.id === spaceId)) return;

    const next = cloneState(state);
    next.spaces = financeSpaces.map((item) => (item.id === spaceId ? { ...item, active: true } : item));
    next.defaultSpaceId = spaceId;
    await persistState(next);
  }

  async function handleSetActiveScope(scopeId: string) {
    if (!state) return;
    const next = cloneState(state);
    next.activeScopeId = scopeId === "all" ? "all" : resolveSpaceId(scopeId);
    await persistState(next);
  }

  const openEntryCreate = () => {
    setEntryEditId("");
    setEntryForm({
      name: "",
      amount: "",
      type: defaultCostCenterId,
      spaceId: defaultSpaceId,
      accountId: resolveAccountForSpace(defaultSpaceId),
      frequency: "mensal",
      day: "10",
      date: todayIso(),
      startDate: todayIso(),
    });
    setActiveModal("entry");
  };

  const openEntryEdit = (entry: FinanceEntryItem) => {
    setEntryEditId(entry.id);
    setEntryForm({
      name: entry.name,
      amount: String(entry.amount),
      type: entry.type,
      spaceId: resolveSpaceId(entry.spaceId ?? defaultSpaceId),
      accountId: resolveAccountIdValue(entry.accountId ?? "", entry.spaceId ?? defaultSpaceId),
      frequency: entry.frequency,
      day: String(entry.day || 10),
      date: entry.date || todayIso(),
      startDate: entry.startDate || todayIso(),
    });
    setActiveModal("entry");
  };

  const openIncomeCreate = () => {
    setIncomeEditId("");
    setIncomeForm({
      source: "",
      amount: "",
      spaceId: activeScopeId === "all" ? defaultSpaceId : activeScopeId,
      accountId: resolveAccountForSpace(activeScopeId === "all" ? defaultSpaceId : activeScopeId),
      date: todayIso(),
      plannedEntryId: "",
      plannedOccurrenceDate: "",
    });
    setActiveModal("income");
  };

  const openIncomeConfirmFromEntry = (entry: FinanceEntryItem, occurrenceDate: string) => {
    const spaceId = resolveSpaceId(entry.spaceId ?? defaultSpaceId);
    setIncomeEditId("");
    setIncomeForm({
      source: entry.name,
      amount: String(entry.amount),
      spaceId,
      accountId: resolveAccountIdValue(entry.accountId ?? "", spaceId),
      date: occurrenceDate || todayIso(),
      plannedEntryId: entry.id,
      plannedOccurrenceDate: occurrenceDate || todayIso(),
    });
    setActiveModal("income");
  };

  const openIncomeEdit = (income: FinanceStateV2["confirmedIncomes"][number]) => {
    setIncomeEditId(income.id);
    setIncomeForm({
      source: income.source,
      amount: String(income.amount),
      spaceId: resolveSpaceId(income.spaceId ?? defaultSpaceId),
      accountId: resolveAccountIdValue(income.accountId ?? "", income.spaceId ?? defaultSpaceId),
      date: income.date,
      plannedEntryId: income.plannedEntryId ?? "",
      plannedOccurrenceDate: income.plannedOccurrenceDate ?? "",
    });
    setActiveModal("income");
  };

  const openOutcomeCreate = () => {
    setOutcomeEditId("");
    const scopeSpaceId = activeScopeId === "all" ? defaultSpaceId : activeScopeId;
    setOutcomeForm({
      name: "",
      amount: "",
      date: todayIso(),
      type: defaultCostCenterId,
      spaceId: scopeSpaceId,
      accountId: resolveAccountForSpace(scopeSpaceId),
    });
    setActiveModal("outcome");
  };

  const openOutcomeEdit = (outcome: FinanceStateV2["outcomes"][number]) => {
    setOutcomeEditId(outcome.id);
    setOutcomeForm({
      name: outcome.name,
      amount: String(outcome.amount),
      date: outcome.date,
      type: outcome.type,
      spaceId: resolveSpaceId(outcome.spaceId ?? defaultSpaceId),
      accountId: resolveAccountIdValue(outcome.accountId ?? "", outcome.spaceId ?? defaultSpaceId),
    });
    setActiveModal("outcome");
  };

  const openRuleCreate = () => {
    setRuleEditId("");
    setRuleForm({
      mode: "mensal",
      item: "",
      value: "",
      type: defaultCostCenterId,
      spaceId: defaultSpaceId,
      accountId: resolveAccountForSpace(defaultSpaceId),
      priority: "5",
      maxDelayMonths: "0",
      lateFinePercent: "0",
      lateInterestMonthlyPercent: "0",
      day: "10",
      startDate: todayIso(),
      endDate: "",
      date: todayIso(),
    });
    setActiveModal("rule");
  };

  const openRuleEdit = (rule: FinanceStateV2["paymentEvents"]["monthlyRules"][number] | FinanceOneTimeRule) => {
    const mode: FinanceFrequency = "day" in rule ? "mensal" : "pontual";
    setRuleEditId(rule.id);
    setRuleForm({
      mode,
      item: rule.item,
      value: String(rule.value),
      type: rule.type,
      spaceId: resolveSpaceId(rule.spaceId ?? defaultSpaceId),
      accountId: resolveAccountIdValue(rule.accountId ?? "", rule.spaceId ?? defaultSpaceId),
      priority: String(rule.priority),
      maxDelayMonths: String(rule.maxDelayMonths),
      lateFinePercent: String(rule.lateFinePercent),
      lateInterestMonthlyPercent: String(rule.lateInterestMonthlyPercent),
      day: mode === "mensal" ? String((rule as FinanceStateV2["paymentEvents"]["monthlyRules"][number]).day) : "10",
      startDate: mode === "mensal" ? (rule as FinanceStateV2["paymentEvents"]["monthlyRules"][number]).startDate : todayIso(),
      endDate: mode === "mensal" ? (rule as FinanceStateV2["paymentEvents"]["monthlyRules"][number]).endDate : "",
      date: mode === "pontual" ? (rule as FinanceOneTimeRule).date : todayIso(),
    });
    setActiveModal("rule");
  };

  const openFundCreate = () => {
    setFundEditId("");
    setFundForm({
      name: "",
      targetAmount: "",
      savedAmount: "",
      startDate: todayIso(),
      dueDate: todayIso(),
      type: defaultCostCenterId,
      spaceId: defaultSpaceId,
      accountId: resolveAccountForSpace(defaultSpaceId),
      priority: "5",
    });
    setActiveModal("fund");
  };

  const openFundEdit = (fund: FinanceStateV2["sinkingFunds"]["items"][number]) => {
    setFundEditId(fund.id);
    setFundForm({
      name: fund.name,
      targetAmount: String(fund.targetAmount),
      savedAmount: String(fund.savedAmount),
      startDate: fund.startDate,
      dueDate: fund.dueDate,
      type: fund.type,
      spaceId: resolveSpaceId(fund.spaceId ?? defaultSpaceId),
      accountId: resolveAccountIdValue(fund.accountId ?? "", fund.spaceId ?? defaultSpaceId),
      priority: String(fund.priority),
    });
    setActiveModal("fund");
  };

  const openTransferCreate = () => {
    const fromAccountId = visibleScopeAccounts[0]?.id ?? defaultFinanceAccountId;
    const toAccountId =
      visibleScopeAccounts.find((item) => item.id !== fromAccountId)?.id
      ?? financeAccounts.find((item) => item.id !== fromAccountId)?.id
      ?? fromAccountId;
    setTransferEditId("");
    setTransferForm({
      fromAccountId,
      toAccountId,
      frequency: "pontual",
      date: todayIso(),
      day: String(new Date().getDate()),
      startDate: todayIso(),
      endDate: "",
      amount: "",
      note: "",
    });
    setActiveModal("transfer");
  };

  const openTransferEdit = (transfer: FinanceTransfer) => {
    setTransferEditId(transfer.id);
    setTransferForm({
      fromAccountId: transfer.fromAccountId,
      toAccountId: transfer.toAccountId,
      frequency: transfer.frequency === "mensal" ? "mensal" : "pontual",
      date: resolveFinanceTransferReferenceDate(transfer),
      day: String(transfer.day || 1),
      startDate: transfer.startDate || transfer.date,
      endDate: transfer.endDate || "",
      amount: String(transfer.amount),
      note: transfer.note,
    });
    setActiveModal("transfer");
  };

  const openAccountCreate = () => {
    const scopeSpaceId = activeScopeId === "all" ? defaultSpaceId : activeScopeId;
    setAccountEditId("");
    setAccountForm({
      name: "",
      spaceId: scopeSpaceId,
      openingBalance: "0",
      balanceDate: todayIso(),
      active: true,
    });
    setActiveModal("account");
  };

  const openAccountEdit = (account: FinanceAccount) => {
    setAccountEditId(account.id);
    setAccountForm({
      name: account.name,
      spaceId: account.spaceId,
      openingBalance: String(account.openingBalance),
      balanceDate: account.balanceDate,
      active: account.active,
    });
    setActiveModal("account");
  };

  const openBalanceModal = (accountIdOverride?: string) => {
    const targetAccountId = resolveAccountIdValue(accountIdOverride ?? "", defaultSpaceId);
    const targetAccount = financeAccountMap.get(targetAccountId);
    setBalanceForm({
      accountId: targetAccountId,
      amount: String(targetAccount?.openingBalance ?? state?.balanceBase.amount ?? 0),
      date: targetAccount?.balanceDate ?? state?.balanceBase.date ?? todayIso(),
    });
    setActiveModal("balance");
  };

  const openReconcileModal = (accountIdOverride?: string) => {
    const targetAccountId = resolveAccountIdValue(accountIdOverride ?? "", defaultSpaceId);
    const expectedBalance = accountCurrentBalanceMap.get(targetAccountId) ?? financeAccountMap.get(targetAccountId)?.openingBalance ?? 0;
    setReconcileForm({
      accountId: targetAccountId,
      amount: String(expectedBalance),
      date: todayIso(),
    });
    setActiveModal("reconcile");
  };

  async function handleSaveEntry() {
    if (!state) return;
    const name = entryForm.name.trim();
    const amount = toNumber(entryForm.amount);
    if (!name || amount <= 0) return;

    const next = cloneState(state);
    const payload: FinanceEntryItem = {
      id: entryEditId || uid("entry"),
      name,
      amount,
      type: resolveCostCenterType(entryForm.type),
      spaceId: resolveSpaceId(entryForm.spaceId),
      accountId: resolveAccountIdValue(entryForm.accountId, entryForm.spaceId),
      frequency: entryForm.frequency,
      day: Math.max(1, Math.min(31, Math.round(toNumber(entryForm.day) || 10))),
      date: entryForm.date,
      startDate: entryForm.startDate,
    };

    if (entryEditId) {
      next.entries.items = next.entries.items.map((item) => (item.id === entryEditId ? payload : item));
    } else {
      next.entries.items = [...next.entries.items, payload];
    }

    await persistState(next);
    setActiveModal(null);
  }

  async function handleDeleteEntry(id: string) {
    if (!state) return;
    const next = cloneState(state);
    next.entries.items = next.entries.items.filter((item) => item.id !== id);
    await persistState(next);
  }

  async function handleSaveIncome() {
    if (!state) return;
    const source = incomeForm.source.trim();
    const amount = toNumber(incomeForm.amount);
    if (!source || amount <= 0) return;

    const next = cloneState(state);
    const payload = {
      id: incomeEditId || uid("income"),
      source,
      amount,
      spaceId: resolveSpaceId(incomeForm.spaceId),
      accountId: resolveAccountIdValue(incomeForm.accountId, incomeForm.spaceId),
      date: incomeForm.date,
      plannedEntryId: incomeForm.plannedEntryId || undefined,
      plannedOccurrenceDate: incomeForm.plannedOccurrenceDate || undefined,
    };
    if (incomeEditId) {
      next.confirmedIncomes = next.confirmedIncomes.map((item) => (item.id === incomeEditId ? payload : item));
    } else {
      next.confirmedIncomes = [...next.confirmedIncomes, payload];
    }
    await persistState(next);
    setActiveModal(null);
  }

  async function handleDeleteIncome(id: string) {
    if (!state) return;
    const next = cloneState(state);
    next.confirmedIncomes = next.confirmedIncomes.filter((item) => item.id !== id);
    await persistState(next);
  }

  async function handleSaveOutcome() {
    if (!state) return;
    const name = outcomeForm.name.trim();
    const amount = toNumber(outcomeForm.amount);
    if (!name || amount <= 0) return;

    const next = cloneState(state);
    const payload = {
      id: outcomeEditId || uid("outcome"),
      name,
      amount,
      date: outcomeForm.date,
      type: resolveCostCenterType(outcomeForm.type),
      spaceId: resolveSpaceId(outcomeForm.spaceId),
      accountId: resolveAccountIdValue(outcomeForm.accountId, outcomeForm.spaceId),
    };
    if (outcomeEditId) {
      next.outcomes = next.outcomes.map((item) => (item.id === outcomeEditId ? payload : item));
    } else {
      next.outcomes = [...next.outcomes, payload];
    }
    await persistState(next);
    setActiveModal(null);
  }

  async function handleDeleteOutcome(id: string) {
    if (!state) return;
    const next = cloneState(state);
    next.outcomes = next.outcomes.filter((item) => item.id !== id);
    await persistState(next);
  }

  async function handleSaveRule() {
    if (!state) return;
    const item = ruleForm.item.trim();
    const value = toNumber(ruleForm.value);
    if (!item || value <= 0) return;

    const next = cloneState(state);
    if (ruleForm.mode === "mensal") {
      const payload = {
        id: ruleEditId || uid("monthly"),
        item,
        value,
        type: resolveCostCenterType(ruleForm.type),
        spaceId: resolveSpaceId(ruleForm.spaceId),
        accountId: resolveAccountIdValue(ruleForm.accountId, ruleForm.spaceId),
        priority: clampPriority(toNumber(ruleForm.priority)),
        maxDelayMonths: Math.max(0, Math.round(toNumber(ruleForm.maxDelayMonths))),
        lateFinePercent: Math.max(0, toNumber(ruleForm.lateFinePercent)),
        lateInterestMonthlyPercent: Math.max(0, toNumber(ruleForm.lateInterestMonthlyPercent)),
        day: Math.max(1, Math.min(31, Math.round(toNumber(ruleForm.day) || 10))),
        startDate: ruleForm.startDate || todayIso(),
        endDate: ruleForm.endDate,
      };
      const oneTimeIds = new Set(next.paymentEvents.oneTimeRules.map((rule) => rule.id));
      if (ruleEditId && oneTimeIds.has(ruleEditId)) {
        next.paymentEvents.oneTimeRules = next.paymentEvents.oneTimeRules.filter((rule) => rule.id !== ruleEditId);
      }
      if (ruleEditId) {
        const exists = next.paymentEvents.monthlyRules.some((rule) => rule.id === ruleEditId);
        next.paymentEvents.monthlyRules = exists
          ? next.paymentEvents.monthlyRules.map((rule) => (rule.id === ruleEditId ? payload : rule))
          : [...next.paymentEvents.monthlyRules, payload];
      } else {
        next.paymentEvents.monthlyRules = [...next.paymentEvents.monthlyRules, payload];
      }
    } else {
      const payload = {
        id: ruleEditId || uid("one-time"),
        item,
        value,
        type: resolveCostCenterType(ruleForm.type),
        spaceId: resolveSpaceId(ruleForm.spaceId),
        accountId: resolveAccountIdValue(ruleForm.accountId, ruleForm.spaceId),
        priority: clampPriority(toNumber(ruleForm.priority)),
        maxDelayMonths: Math.max(0, Math.round(toNumber(ruleForm.maxDelayMonths))),
        lateFinePercent: Math.max(0, toNumber(ruleForm.lateFinePercent)),
        lateInterestMonthlyPercent: Math.max(0, toNumber(ruleForm.lateInterestMonthlyPercent)),
        date: ruleForm.date || todayIso(),
      };
      const monthlyIds = new Set(next.paymentEvents.monthlyRules.map((rule) => rule.id));
      if (ruleEditId && monthlyIds.has(ruleEditId)) {
        next.paymentEvents.monthlyRules = next.paymentEvents.monthlyRules.filter((rule) => rule.id !== ruleEditId);
      }
      if (ruleEditId) {
        const exists = next.paymentEvents.oneTimeRules.some((rule) => rule.id === ruleEditId);
        next.paymentEvents.oneTimeRules = exists
          ? next.paymentEvents.oneTimeRules.map((rule) => (rule.id === ruleEditId ? payload : rule))
          : [...next.paymentEvents.oneTimeRules, payload];
      } else {
        next.paymentEvents.oneTimeRules = [...next.paymentEvents.oneTimeRules, payload];
      }
    }

    await persistState(next);
    setActiveModal(null);
  }

  async function handleDeleteRule(id: string) {
    if (!state) return;
    const next = cloneState(state);
    next.paymentEvents.monthlyRules = next.paymentEvents.monthlyRules.filter((rule) => rule.id !== id);
    next.paymentEvents.oneTimeRules = next.paymentEvents.oneTimeRules.filter((rule) => rule.id !== id);
    next.paymentStatus = next.paymentStatus.filter((item) => !item.obligationKey.startsWith(id));
    await persistState(next);
  }

  async function handleSaveFund() {
    if (!state) return;
    const name = fundForm.name.trim();
    const targetAmount = toNumber(fundForm.targetAmount);
    if (!name || targetAmount <= 0) return;

    const next = cloneState(state);
    const payload = {
      id: fundEditId || uid("fund"),
      name,
      targetAmount,
      savedAmount: Math.max(0, toNumber(fundForm.savedAmount)),
      startDate: fundForm.startDate || todayIso(),
      dueDate: fundForm.dueDate || todayIso(),
      type: resolveCostCenterType(fundForm.type),
      spaceId: resolveSpaceId(fundForm.spaceId),
      accountId: resolveAccountIdValue(fundForm.accountId, fundForm.spaceId),
      priority: clampPriority(toNumber(fundForm.priority)),
    };
    if (fundEditId) {
      next.sinkingFunds.items = next.sinkingFunds.items.map((fund) => (fund.id === fundEditId ? payload : fund));
    } else {
      next.sinkingFunds.items = [...next.sinkingFunds.items, payload];
    }
    await persistState(next);
    setActiveModal(null);
  }

  async function handleSaveTransfer() {
    if (!state) return;
    const fromAccountId = transferForm.fromAccountId;
    const toAccountId = transferForm.toAccountId;
    const amount = toNumber(transferForm.amount);
    const frequency: FinanceFrequency = transferForm.frequency === "mensal" ? "mensal" : "pontual";
    if (!fromAccountId || !toAccountId || fromAccountId === toAccountId || amount <= 0) return;

    const next = cloneState(state);
    const startDate = transferForm.startDate || transferForm.date || todayIso();
    const payloadDate = frequency === "mensal" ? startDate : (transferForm.date || todayIso());
    const payload: FinanceTransfer = {
      id: transferEditId || uid("transfer"),
      fromAccountId,
      toAccountId,
      frequency,
      date: payloadDate,
      day: Math.max(1, Math.min(31, Math.round(toNumber(transferForm.day) || Number.parseInt(startDate.slice(8, 10), 10) || 1))),
      startDate,
      endDate: frequency === "mensal" ? transferForm.endDate : "",
      amount,
      note: transferForm.note.trim(),
    };
    if (transferEditId) {
      next.transfers = next.transfers.map((item) => (item.id === transferEditId ? payload : item));
    } else {
      next.transfers = [...next.transfers, payload];
    }
    await persistState(next);
    setActiveModal(null);
  }

  function openTransferExecutionModal(input: {
    transfer: FinanceTransfer;
    occurrenceKey: string;
    scheduledDate: string;
    actualDate: string;
    actualAmount: number;
  }) {
    setTransferExecutionTarget({
      transferId: input.transfer.id,
      occurrenceKey: input.occurrenceKey,
      scheduledDate: input.scheduledDate,
      fromAccountId: input.transfer.fromAccountId,
      toAccountId: input.transfer.toAccountId,
      note: input.transfer.note,
    });
    setTransferExecutionDateInput(input.actualDate || input.scheduledDate || todayIso());
    setTransferExecutionAmountInput(String(input.actualAmount || input.transfer.amount || 0));
    setActiveModal("transferConfirm");
  }

  async function handleConfirmTransferExecution() {
    if (!state || !transferExecutionTarget) return;
    const actualAmount = Math.max(0, toNumber(transferExecutionAmountInput));
    const actualDate = transferExecutionDateInput || transferExecutionTarget.scheduledDate || todayIso();
    if (actualAmount <= 0) return;

    const next = cloneState(state);
    const payload: FinanceTransferExecution = {
      occurrenceKey: transferExecutionTarget.occurrenceKey,
      transferId: transferExecutionTarget.transferId,
      scheduledDate: transferExecutionTarget.scheduledDate,
      actualDate,
      actualAmount,
      fromAccountId: transferExecutionTarget.fromAccountId,
      toAccountId: transferExecutionTarget.toAccountId,
      note: transferExecutionTarget.note,
      updatedAt: nowIso(),
    };

    const current = (next.transferExecutions ?? []).find((item) => item.occurrenceKey === payload.occurrenceKey);
    next.transferExecutions = current
      ? (next.transferExecutions ?? []).map((item) => (item.occurrenceKey === payload.occurrenceKey ? payload : item))
      : [...(next.transferExecutions ?? []), payload];
    await persistState(next);
    setActiveModal(null);
    setTransferExecutionTarget(null);
    setNotice("Transfer confirmed.");
  }

  async function handleUndoTransferExecution(occurrenceKey: string) {
    if (!state) return;
    const next = cloneState(state);
    next.transferExecutions = (next.transferExecutions ?? []).filter((item) => item.occurrenceKey !== occurrenceKey);
    await persistState(next);
  }

  async function handleDeleteTransfer(id: string) {
    if (!state) return;
    const next = cloneState(state);
    next.transfers = next.transfers.filter((item) => item.id !== id);
    next.transferExecutions = (next.transferExecutions ?? []).filter((item) => item.transferId !== id);
    await persistState(next);
  }

  async function handleDeleteFund(id: string) {
    if (!state) return;
    const next = cloneState(state);
    next.sinkingFunds.items = next.sinkingFunds.items.filter((fund) => fund.id !== id);
    await persistState(next);
  }

  async function handleSaveAccount() {
    if (!state) return;
    const name = accountForm.name.trim();
    if (!name) return;

    const next = cloneState(state);
    const payload: FinanceAccount = {
      id: accountEditId || createFinanceAccountId(name, financeAccounts.map((item) => item.id)),
      name,
      spaceId: resolveSpaceId(accountForm.spaceId),
      openingBalance: toNumber(accountForm.openingBalance),
      balanceDate: accountForm.balanceDate || todayIso(),
      active: accountForm.active,
    };

    const existing = accountEditId
      ? financeAccounts.some((item) => item.id === accountEditId)
      : false;
    next.accounts = existing
      ? financeAccounts.map((item) => (item.id === accountEditId ? payload : item))
      : [...financeAccounts, payload];
    next.balanceBase = buildBalanceBaseFromAccounts(next.accounts, payload.balanceDate);
    await persistState(next);
    setActiveModal(null);
  }

  async function handleDeleteAccount(accountIdToDelete: string) {
    if (!state) return;
    if (financeAccounts.length <= 1) {
      setError("At least one account must remain.");
      return;
    }
    const replacement = financeAccounts.find((item) => item.id !== accountIdToDelete);
    if (!replacement) return;

    const next = cloneState(state);
    next.accounts = financeAccounts.filter((item) => item.id !== accountIdToDelete);
    next.entries.items = next.entries.items.map((item) =>
      item.accountId === accountIdToDelete ? { ...item, accountId: replacement.id, spaceId: replacement.spaceId } : item);
    next.confirmedIncomes = next.confirmedIncomes.map((item) =>
      item.accountId === accountIdToDelete ? { ...item, accountId: replacement.id, spaceId: replacement.spaceId } : item);
    next.outcomes = next.outcomes.map((item) =>
      item.accountId === accountIdToDelete ? { ...item, accountId: replacement.id, spaceId: replacement.spaceId } : item);
    next.transfers = next.transfers
      .map((item) => ({
        ...item,
        fromAccountId: item.fromAccountId === accountIdToDelete ? replacement.id : item.fromAccountId,
        toAccountId: item.toAccountId === accountIdToDelete ? replacement.id : item.toAccountId,
      }))
      .filter((item) => item.fromAccountId !== item.toAccountId);
    next.transferExecutions = (next.transferExecutions ?? [])
      .map((item) => ({
        ...item,
        fromAccountId: item.fromAccountId === accountIdToDelete ? replacement.id : item.fromAccountId,
        toAccountId: item.toAccountId === accountIdToDelete ? replacement.id : item.toAccountId,
      }))
      .filter((item) => item.fromAccountId !== item.toAccountId);
    next.paymentEvents.monthlyRules = next.paymentEvents.monthlyRules.map((item) =>
      item.accountId === accountIdToDelete ? { ...item, accountId: replacement.id, spaceId: replacement.spaceId } : item);
    next.paymentEvents.oneTimeRules = next.paymentEvents.oneTimeRules.map((item) =>
      item.accountId === accountIdToDelete ? { ...item, accountId: replacement.id, spaceId: replacement.spaceId } : item);
    next.sinkingFunds.items = next.sinkingFunds.items.map((item) =>
      item.accountId === accountIdToDelete ? { ...item, accountId: replacement.id, spaceId: replacement.spaceId } : item);
    next.paymentStatus = next.paymentStatus.map((item) =>
      item.accountId === accountIdToDelete ? { ...item, accountId: replacement.id } : item);
    next.balanceBase = buildBalanceBaseFromAccounts(next.accounts, replacement.balanceDate);
    await persistState(next);
    if (accountEditId === accountIdToDelete) {
      setAccountEditId("");
      setActiveModal(null);
    }
  }

  async function handleApplyBalance() {
    if (!state) return;
    const next = cloneState(state);
    const targetAccountId = resolveAccountIdValue(balanceForm.accountId, defaultSpaceId);
    next.accounts = financeAccounts.map((account) =>
      account.id === targetAccountId
        ? { ...account, openingBalance: toNumber(balanceForm.amount), balanceDate: balanceForm.date || todayIso() }
        : account);
    next.balanceBase = buildBalanceBaseFromAccounts(next.accounts, balanceForm.date || todayIso());
    await persistState(next);
    setActiveModal(null);
    setNotice("Account base snapshot updated.");
  }

  async function handleApplyReconciliation() {
    if (!state) return;
    const targetAccountId = resolveAccountIdValue(reconcileForm.accountId, defaultSpaceId);
    const reconciliationDate = reconcileForm.date || todayIso();
    const reconciledAmount = toNumber(reconcileForm.amount);
    const next = cloneState(state);
    next.accounts = financeAccounts.map((account) =>
      account.id === targetAccountId
        ? { ...account, openingBalance: reconciledAmount, balanceDate: reconciliationDate }
        : account);
    next.balanceBase = buildBalanceBaseFromAccounts(next.accounts, reconciliationDate);
    await persistState(next);
    setActiveModal(null);
    setNotice("Account reconciled. Base snapshot updated to the selected date.");
  }

  async function handleSwitchVersion(versionId: string) {
    if (!indexDoc || !accountId || versionId === indexDoc.payload.activeVersionId) return;
    if (storageMode === "local") {
      try {
        const nextIndex: FinanceVersionIndexV2 = {
          ...indexDoc.payload,
          activeVersionId: versionId,
          updatedAt: nowIso(),
        };
        writeLocalIndex(accountId, nextIndex);
        const kinds = buildFinanceKinds(accountId, versionId);
        const localState = readLocalState(accountId, versionId, cardsMonth);
        const projection = buildProjection(localState, {
          startMonth: cardsMonth,
          monthsCount: nextIndex.visualHorizonMonths,
        });
        const hydratedState: FinanceStateV2 = {
          ...localState,
          projection,
          diagnostics: projection.diagnostics,
          updatedAt: nowIso(),
        };
        writeLocalState(accountId, versionId, hydratedState);
        setIndexDoc({
          recordId: "__local_index__",
          kind: kinds.indexKind,
          payload: nextIndex,
        });
        setStateDoc({
          recordId: `__local_state__:${versionId}`,
          kind: kinds.stateKind,
          payload: hydratedState,
        });
        setNotice(`Active scenario: ${nextIndex.versions.find((item) => item.id === versionId)?.name ?? versionId}`);
      } catch {
        setError("Could not switch the local scenario.");
      }
      return;
    }
    try {
      setSaving(true);
      const ensured = await ensureFinanceVersion(accountId, indexDoc, versionId);
      const stateWithProjection = await saveFinanceState({
        ...ensured.stateDoc,
        payload: {
          ...ensured.stateDoc.payload,
          projection: buildProjection(ensured.stateDoc.payload, {
            startMonth: cardsMonth,
            monthsCount: ensured.indexDoc.payload.visualHorizonMonths,
          }),
          updatedAt: nowIso(),
        },
      });
      setIndexDoc(ensured.indexDoc);
      setStateDoc(stateWithProjection);
      setNotice(`Active scenario: ${ensured.indexDoc.payload.versions.find((item) => item.id === versionId)?.name ?? versionId}`);
    } catch (switchError) {
      setError(parseRecordError(switchError instanceof Error ? switchError.message : "core-unreachable"));
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateVersion() {
    if (!indexDoc || !stateDoc || !accountId) return;
    const label = versionNameInput.trim();
    if (!label) return;

    const candidateId = label
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || uid("version");

    if (indexDoc.payload.versions.some((version) => version.id === candidateId)) {
      setError("A scenario with this name already exists.");
      return;
    }

    const now = nowIso();
    const nextIndexPayload: FinanceVersionIndexV2 = {
      ...indexDoc.payload,
      versions: [
        ...indexDoc.payload.versions,
        {
          id: candidateId,
          name: label,
          createdAt: now,
          updatedAt: now,
        },
      ],
      activeVersionId: candidateId,
      updatedAt: now,
    };

    if (storageMode === "local") {
      const clonedState = cloneState(stateDoc.payload);
      const projection = buildProjection(clonedState, {
        startMonth: cardsMonth,
        monthsCount: nextIndexPayload.visualHorizonMonths,
      });
      const nextState: FinanceStateV2 = {
        ...clonedState,
        projection,
        diagnostics: projection.diagnostics,
        updatedAt: nowIso(),
      };
      writeLocalIndex(accountId, nextIndexPayload);
      writeLocalState(accountId, candidateId, nextState);
      const kinds = buildFinanceKinds(accountId, candidateId);
      setIndexDoc({
        recordId: "__local_index__",
        kind: kinds.indexKind,
        payload: nextIndexPayload,
      });
      setStateDoc({
        recordId: `__local_state__:${candidateId}`,
        kind: kinds.stateKind,
        payload: nextState,
      });
      setActiveModal(null);
      setVersionNameInput("");
      setNotice(`Scenario "${label}" created.`);
      return;
    }

    try {
      setSaving(true);
      const updatedIndex = await saveFinanceIndex({
        ...indexDoc,
        payload: nextIndexPayload,
      });
      const createdStateDoc = await loadFinanceState(accountId, candidateId);
      const clonedState = cloneState(stateDoc.payload);
      const projection = buildProjection(clonedState, {
        startMonth: cardsMonth,
        monthsCount: updatedIndex.payload.visualHorizonMonths,
      });
      const savedState = await saveFinanceState({
        ...createdStateDoc,
        payload: {
          ...clonedState,
          projection,
          diagnostics: projection.diagnostics,
          updatedAt: nowIso(),
        },
      });
      setIndexDoc(updatedIndex);
      setStateDoc(savedState);
      setActiveModal(null);
      setVersionNameInput("");
      setNotice(`Scenario "${label}" created.`);
    } catch (createError) {
      setError(parseRecordError(createError instanceof Error ? createError.message : "core-unreachable"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteVersion() {
    if (!indexDoc || !accountId || !activeVersion) return;
    if (activeVersion.id === indexDoc.payload.defaultVersionId) {
      setError("The default scenario cannot be removed.");
      return;
    }
    if (indexDoc.payload.versions.length <= 1) {
      setError("At least one scenario must remain.");
      return;
    }

    const fallbackVersion =
      indexDoc.payload.versions.find((version) => version.id === indexDoc.payload.defaultVersionId)
      ?? indexDoc.payload.versions.find((version) => version.id !== activeVersion.id)
      ?? null;
    if (!fallbackVersion) return;

    if (storageMode === "local") {
      removeLocalState(accountId, activeVersion.id);
      const nextIndex: FinanceVersionIndexV2 = {
        ...indexDoc.payload,
        versions: indexDoc.payload.versions.filter((version) => version.id !== activeVersion.id),
        activeVersionId: fallbackVersion.id,
        updatedAt: nowIso(),
      };
      writeLocalIndex(accountId, nextIndex);
      const kinds = buildFinanceKinds(accountId, fallbackVersion.id);
      const localState = readLocalState(accountId, fallbackVersion.id, cardsMonth);
      const projection = buildProjection(localState, {
        startMonth: cardsMonth,
        monthsCount: nextIndex.visualHorizonMonths,
      });
      const hydratedState: FinanceStateV2 = {
        ...localState,
        projection,
        diagnostics: projection.diagnostics,
        updatedAt: nowIso(),
      };
      writeLocalState(accountId, fallbackVersion.id, hydratedState);
      setIndexDoc({
        recordId: "__local_index__",
        kind: kinds.indexKind,
        payload: nextIndex,
      });
      setStateDoc({
        recordId: `__local_state__:${fallbackVersion.id}`,
        kind: kinds.stateKind,
        payload: hydratedState,
      });
      setNotice(`Scenario "${activeVersion.name}" removed.`);
      return;
    }

    try {
      setSaving(true);
      await deleteVersionStateRecord(accountId, activeVersion.id);
      const nextIndex: FinanceVersionIndexV2 = {
        ...indexDoc.payload,
        versions: indexDoc.payload.versions.filter((version) => version.id !== activeVersion.id),
        activeVersionId: fallbackVersion.id,
        updatedAt: nowIso(),
      };
      const updatedIndex = await saveFinanceIndex({
        ...indexDoc,
        payload: nextIndex,
      });
      const nextState = await loadFinanceState(accountId, fallbackVersion.id);
      const projection = buildProjection(nextState.payload, {
        startMonth: cardsMonth,
        monthsCount: updatedIndex.payload.visualHorizonMonths,
      });
      const savedState = await saveFinanceState({
        ...nextState,
        payload: {
          ...nextState.payload,
          projection,
          diagnostics: projection.diagnostics,
          updatedAt: nowIso(),
        },
      });
      setIndexDoc(updatedIndex);
      setStateDoc(savedState);
      setNotice(`Scenario "${activeVersion.name}" removed.`);
    } catch (removeError) {
      setError(parseRecordError(removeError instanceof Error ? removeError.message : "core-unreachable"));
    } finally {
      setSaving(false);
    }
  }

  async function handleApplyHorizon(visualHorizonMonths: number) {
    if (!indexDoc || !stateDoc) return;
    const nextIndex: FinanceVersionIndexV2 = {
      ...indexDoc.payload,
      cardsMonth,
      visualHorizonMonths,
      updatedAt: nowIso(),
    };
    await persistIndex(nextIndex);
    await persistState({
      ...stateDoc.payload,
      updatedAt: nowIso(),
    }, {
      startMonth: cardsMonth,
      monthsCount: visualHorizonMonths,
    });
  }

  async function handleImportReference() {
    if (!stateDoc || !importFile) return;
    try {
      const raw = await importFile.text();
      const parsed = JSON.parse(raw) as unknown;
      const imported = importReferenceFinance(parsed);
      if (!imported) {
        setError("Could not import this JSON.");
        return;
      }
      imported.balanceBase = {
        ...imported.balanceBase,
        amount: Number.isFinite(imported.balanceBase.amount) ? imported.balanceBase.amount : stateDoc.payload.balanceBase.amount,
      };
      await persistState(imported);
      setImportFile(null);
      setActiveModal(null);
      setNotice("Finance data imported successfully.");
    } catch {
      setError("Invalid file for import.");
    }
  }

  async function openPaymentModal(row: AgendaProjectionRow) {
    const rowSpaceId = resolveProjectionSpaceId(row);
    setPaymentTarget(row);
    setPaymentAmountInput(String(row.amount));
    setPaymentDateInput(row.scheduledDate || row.dueDate || todayIso());
    setPaymentAccountId(resolveAccountIdValue(row.accountId ?? "", rowSpaceId));
    setPaymentFile(null);
    setActiveModal("payment");
  }

  async function handleConfirmPayment() {
    if (!state || !indexDoc || !paymentTarget || !accountId) return;
    const paidAmount = Math.max(0, toNumber(paymentAmountInput));
    const paidDate = paymentDateInput || todayIso();
    if (paidAmount <= 0) return;

    if (storageMode === "local" && paymentFile) {
      setError("Receipt attachment requires an active Core.");
      return;
    }

    const next = cloneState(state);
    let attachmentId = "";
    let attachmentName = "";

    if (paymentFile) {
      const uploadResult = await uploadFinanceAttachment({
        accountId,
        versionId: indexDoc.payload.activeVersionId,
        obligationKey: paymentTarget.obligationKey,
        item: paymentTarget.item,
        amount: paidAmount,
        paidDate,
        plannedDate: paymentTarget.dueDate,
        file: paymentFile,
      });
      if (!uploadResult.ok) {
        setError(parseRecordError("error" in uploadResult ? uploadResult.error : "core-unreachable"));
        return;
      }
      attachmentId = uploadResult.data.record.meta.attachmentId;
      attachmentName = uploadResult.data.record.meta.fileName;
    }

    const currentStatus = next.paymentStatus.find((item) => item.obligationKey === paymentTarget.obligationKey);
    const paymentSpaceId = resolveProjectionSpaceId(paymentTarget);
    const payload = {
      obligationKey: paymentTarget.obligationKey,
      paid: true,
      paidAmount,
      paidDate,
      accountId: resolveAccountIdValue(paymentAccountId || paymentTarget.accountId || "", paymentSpaceId),
      attachmentId: attachmentId || currentStatus?.attachmentId || "",
      attachmentName: attachmentName || currentStatus?.attachmentName || "",
    };

    if (currentStatus) {
      next.paymentStatus = next.paymentStatus.map((item) =>
        item.obligationKey === paymentTarget.obligationKey ? payload : item);
    } else {
      next.paymentStatus = [...next.paymentStatus, payload];
    }

    await persistState(next);
    setActiveModal(null);
    setPaymentTarget(null);
    setNotice("Payment confirmed.");
  }

  async function handleMarkUnpaid(row: AgendaProjectionRow) {
    if (!state) return;
    const next = cloneState(state);
    next.paymentStatus = next.paymentStatus.filter((item) => item.obligationKey !== row.obligationKey);
    await persistState(next);
  }

  if (loading) {
    return (
      <div className={styles.c016}>
        <p className={styles.c017}>Loading finances module...</p>
      </div>
    );
  }

  if (!state || !indexDoc || !stateDoc || !financeKinds) {
    return (
      <div className={styles.c016}>
        <div className={styles.c018}>
          <p className={styles.c019}>Could not load finance data.</p>
          {error && <p className={styles.c020}>{error}</p>}
          <div className={styles.c021}>
            <Button type="button" onClick={() => setReloadToken((prev) => prev + 1)}>Try again</Button>
            <Button type="button" variant="outline" onClick={() => window.location.reload()}>Reload app</Button>
          </div>
        </div>
      </div>
    );
  }

  const activeState = viewState ?? state;
  const scopedPlanningState = planningState ?? activeState;
  const paymentStatusMap = new Map(activeState.paymentStatus.map((item) => [item.obligationKey, item]));
  const plannedIncomeMap = new Map(activeState.entries.items.map((item) => [item.id, item]));
  const confirmedIncomeMap = new Map(activeState.confirmedIncomes.map((item) => [item.id, item]));
  const outcomeMap = new Map(activeState.outcomes.map((item) => [item.id, item]));
  const monthlyRuleMap = new Map(activeState.paymentEvents.monthlyRules.map((item) => [item.id, item]));
  const oneTimeRuleMap = new Map(activeState.paymentEvents.oneTimeRules.map((item) => [item.id, item]));

  const monthlyBillRules = [...activeState.paymentEvents.monthlyRules].sort((a, b) => {
    if (a.day !== b.day) return a.day - b.day;
    return a.item.localeCompare(b.item);
  });
  const oneTimeBillRules = [...activeState.paymentEvents.oneTimeRules].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.item.localeCompare(b.item);
  });
  const openOneTimeBillRules = oneTimeBillRules.filter((rule) => {
    const obligationKey = `${rule.id}:${rule.date}`;
    return !paymentStatusMap.get(obligationKey)?.paid;
  });
  const reserveItems = [...activeState.sinkingFunds.items].sort((a, b) => {
    if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    return a.name.localeCompare(b.name);
  });
  const plannedIncomeItems = [...activeState.entries.items].sort((a, b) => a.name.localeCompare(b.name));
  const confirmedIncomeItems = [...activeState.confirmedIncomes].sort((a, b) => b.date.localeCompare(a.date));
  const outcomeItems = [...activeState.outcomes].sort((a, b) => b.date.localeCompare(a.date));
  const transferItems = [...(activeState.transfers ?? [])].sort((a, b) =>
    resolveFinanceTransferReferenceDate(b, activeState.balanceBase.date).localeCompare(resolveFinanceTransferReferenceDate(a, activeState.balanceBase.date)));
  const transferExecutionItems = [...(activeState.transferExecutions ?? [])].sort((a, b) => {
    if (a.actualDate !== b.actualDate) return b.actualDate.localeCompare(a.actualDate);
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  const billQuery = billSearch.trim().toLowerCase();
  const matchesBillSearch = (...values: Array<string | number>) =>
    !billQuery || values.some((value) => String(value).toLowerCase().includes(billQuery));
  const filteredMonthlyRules = monthlyBillRules.filter((rule) =>
    matchesBillSearch(
      rule.item,
      recordTypeLabel(rule.type),
      recordSpaceLabel(rule.spaceId ?? defaultSpaceId),
      recordAccountLabel(rule.accountId),
      `day ${rule.day}`,
      currency.format(rule.value),
      `priority ${rule.priority}`,
      `max delay ${rule.maxDelayMonths}`,
    ));
  const filteredOneTimeRules = openOneTimeBillRules.filter((rule) =>
    matchesBillSearch(
      rule.item,
      recordTypeLabel(rule.type),
      recordSpaceLabel(rule.spaceId ?? defaultSpaceId),
      recordAccountLabel(rule.accountId),
      rule.date,
      toDateLabel(rule.date),
      currency.format(rule.value),
      `priority ${rule.priority}`,
      `max delay ${rule.maxDelayMonths}`,
    ));
  const filteredReserveItems = reserveItems.filter((fund) =>
    matchesBillSearch(
      fund.name,
      recordTypeLabel(fund.type),
      recordSpaceLabel(fund.spaceId ?? defaultSpaceId),
      recordAccountLabel(fund.accountId),
      fund.startDate,
      fund.dueDate,
      currency.format(fund.targetAmount),
      currency.format(fund.savedAmount),
    ));
  const filteredRecurringPlannedIncomeItems = plannedIncomeItems.filter((entry) =>
    matchesBillSearch(
      entry.name,
      recordTypeLabel(entry.type),
      recordSpaceLabel(entry.spaceId ?? defaultSpaceId),
      recordAccountLabel(entry.accountId),
      entry.frequency === "mensal" ? `day ${entry.day}` : entry.date,
      entry.startDate,
      currency.format(entry.amount),
    ));
  const filteredRecurringTransferItems = transferItems.filter((transfer) =>
    matchesBillSearch(
      transfer.note || "Account transfer",
      transfer.frequency === "mensal" ? "monthly" : "one-time",
      transferScheduleLabel(transfer),
      recordAccountLabel(transfer.fromAccountId),
      recordAccountLabel(transfer.toAccountId),
      resolveFinanceTransferReferenceDate(transfer, activeState.balanceBase.date),
      toDateLabel(resolveFinanceTransferReferenceDate(transfer, activeState.balanceBase.date)),
      currency.format(transfer.amount),
    ));

  const transactionQuery = transactionSearch.trim().toLowerCase();
  const transactionHistoryStartDate = resolveTransactionHistoryStartDate(transactionHistoryRange);
  const matchesTransactionSearch = (...values: Array<string | number>) =>
    !transactionQuery || values.some((value) => String(value).toLowerCase().includes(transactionQuery));
  const filteredConfirmedIncomeItems = confirmedIncomeItems.filter((income) =>
    isOnOrAfterIsoDate(income.date, transactionHistoryStartDate) && matchesTransactionSearch(
      income.source,
      recordSpaceLabel(income.spaceId ?? defaultSpaceId),
      recordAccountLabel(income.accountId),
      income.date,
      toDateLabel(income.date),
      currency.format(income.amount),
    ));
  const filteredOutcomeItems = outcomeItems.filter((outcome) =>
    isOnOrAfterIsoDate(outcome.date, transactionHistoryStartDate) && matchesTransactionSearch(
      outcome.name,
      recordTypeLabel(outcome.type),
      recordSpaceLabel(outcome.spaceId ?? defaultSpaceId),
      recordAccountLabel(outcome.accountId),
      outcome.date,
      toDateLabel(outcome.date),
      currency.format(outcome.amount),
    ));
  const filteredTransferExecutionItems = transferExecutionItems.filter((execution) =>
    isOnOrAfterIsoDate(execution.actualDate, transactionHistoryStartDate) && matchesTransactionSearch(
      execution.note || "Account transfer",
      recordAccountLabel(execution.fromAccountId),
      recordAccountLabel(execution.toAccountId),
      execution.actualDate,
      toDateLabel(execution.actualDate),
      execution.scheduledDate,
      toDateLabel(execution.scheduledDate),
      currency.format(execution.actualAmount),
    ));
  const accountPostedLedgerRowsMap = (() => {
    const bucketMap = new Map<string, Array<Omit<AccountPostedLedgerRow, "balanceAfter">>>();
    for (const account of visibleScopeAccounts) {
      bucketMap.set(account.id, []);
    }

    const pushRow = (row: Omit<AccountPostedLedgerRow, "balanceAfter">) => {
      const account = financeAccountMap.get(row.accountId);
      if (!account) return;
      const bucket = bucketMap.get(row.accountId);
      if (!bucket) return;
      if (row.date < account.balanceDate) return;
      bucket.push(row);
    };

    for (const income of activeState.confirmedIncomes) {
      if (!income.accountId) continue;
      pushRow({
        id: `income:${income.id}`,
        accountId: income.accountId,
        group: "posted",
        kind: "income",
        date: income.date,
        label: income.source,
        detail: recordSpaceLabel(income.spaceId ?? defaultSpaceId),
        delta: income.amount,
      });
    }

    for (const outcome of activeState.outcomes) {
      if (!outcome.accountId) continue;
      pushRow({
        id: `expense:${outcome.id}`,
        accountId: outcome.accountId,
        group: "posted",
        kind: "expense",
        date: outcome.date,
        label: outcome.name,
        detail: `${recordTypeLabel(outcome.type)} · ${recordSpaceLabel(outcome.spaceId ?? defaultSpaceId)}`,
        delta: outcome.amount * -1,
      });
    }

    for (const payment of activeState.paymentStatus) {
      if (!payment.paid || !payment.accountId || !payment.paidDate) continue;
      const obligationId = payment.obligationKey.split(":")[0] ?? "";
      const monthlyRule = monthlyRuleMap.get(obligationId);
      const oneTimeRule = oneTimeRuleMap.get(obligationId);
      const rule = monthlyRule ?? oneTimeRule ?? null;
      pushRow({
        id: `payment:${payment.obligationKey}`,
        accountId: payment.accountId,
        group: "posted",
        kind: "bill-payment",
        date: payment.paidDate,
        label: rule?.item ?? "Bill payment",
        detail: `${rule ? recordTypeLabel(rule.type) : "Bill"} · paid`,
        delta: payment.paidAmount * -1,
      });
    }

    for (const execution of activeState.transferExecutions ?? []) {
      pushRow({
        id: `transfer-out:${execution.occurrenceKey}`,
        accountId: execution.fromAccountId,
        group: "posted",
        kind: "transfer-out",
        date: execution.actualDate,
        label: execution.note || "Account transfer",
        detail: `To ${recordAccountLabel(execution.toAccountId)}`,
        delta: execution.actualAmount * -1,
      });
      pushRow({
        id: `transfer-in:${execution.occurrenceKey}`,
        accountId: execution.toAccountId,
        group: "posted",
        kind: "transfer-in",
        date: execution.actualDate,
        label: execution.note || "Account transfer",
        detail: `From ${recordAccountLabel(execution.fromAccountId)}`,
        delta: execution.actualAmount,
      });
    }

    const next = new Map<string, AccountPostedLedgerRow[]>();
    for (const account of visibleScopeAccounts) {
      const sortedRows = (bucketMap.get(account.id) ?? []).sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return a.id.localeCompare(b.id);
      });
      let runningBalance = account.openingBalance;
      next.set(account.id, sortedRows.map((row) => {
        runningBalance += row.delta;
        return {
          ...row,
          balanceAfter: runningBalance,
        };
      }));
    }
    return next;
  })();
  const accountCurrentBalanceMap = new Map(visibleScopeAccounts.map((account) => {
      const ledgerRows = accountPostedLedgerRowsMap.get(account.id) ?? [];
      return [account.id, ledgerRows[ledgerRows.length - 1]?.balanceAfter ?? account.openingBalance];
    }));
  const selectedAccount = financeAccountMap.get(accountsDetailAccountId) ?? visibleScopeAccounts[0] ?? null;
  const selectedAccountLedgerRows = selectedAccount ? [...(accountPostedLedgerRowsMap.get(selectedAccount.id) ?? [])].reverse() : [];
  const recurringBillsPage = paginateRows(filteredMonthlyRules, tablePages["recurring-bills"]);
  const incomeSchedulesPage = paginateRows(filteredRecurringPlannedIncomeItems, tablePages["income-schedules"]);
  const oneTimeBillsPage = paginateRows(filteredOneTimeRules, tablePages["one-time-bills"]);
  const transferSchedulesPage = paginateRows(filteredRecurringTransferItems, tablePages["transfer-schedules"]);
  const reservesPage = paginateRows(filteredReserveItems, tablePages.reserves);
  const incomeHistoryPage = paginateRows(filteredConfirmedIncomeItems, tablePages["income-history"]);
  const transferHistoryPage = paginateRows(filteredTransferExecutionItems, tablePages["transfer-history"]);
  const expenseHistoryPage = paginateRows(filteredOutcomeItems, tablePages["expense-history"]);
  const accountBalancesPage = paginateRows(visibleScopeAccounts, tablePages["account-balances"]);
  const postedLedgerPage = paginateRows(selectedAccountLedgerRows, tablePages["posted-ledger"]);
  const plannedCashFlowPage = paginateRows(filteredPlannedTimelineRows, tablePages["planned-cash-flow"]);
  const spacesPage = paginateRows(financeSpaces, tablePages.spaces);
  const costCentersPage = paginateRows(financeCostCenters, tablePages["cost-centers"]);
  const reconciliationExpectedBalance = (() => {
    const targetAccount = financeAccountMap.get(reconcileForm.accountId);
    if (!targetAccount) return 0;
    if (reconcileForm.date < targetAccount.balanceDate) {
      return targetAccount.openingBalance;
    }
    const ledgerRows = accountPostedLedgerRowsMap.get(targetAccount.id) ?? [];
    let balance = targetAccount.openingBalance;
    for (const row of ledgerRows) {
      if (row.date > reconcileForm.date) break;
      balance = row.balanceAfter;
    }
    return balance;
  })();
  const reconciliationDelta = toNumber(reconcileForm.amount) - reconciliationExpectedBalance;

  const openFinancesContextMenu = (
    event: ReactMouseEvent,
    options: ContextMenuOption[],
    payload: FinancesContextPayload,
  ) => {
    openContextMenu(event, options, payload);
  };
  const handleTablePageChange = (tableId: FinanceTableId, page: number) => {
    setTablePages((previous) => ({
      ...previous,
      [tableId]: page,
    }));
  };
  const activeNavigationSection = financeNavigationSections.find((section) => section.value === activeTab) ?? financeNavigationSections[0];
  const activeNavigationScreen = activeNavigationSection.screens.find((screen) => screen.id === activeScreen) ?? activeNavigationSection.screens[0];
  const handleSelectFinanceScreen = (tab: FinanceTab, screenId: FinanceScreenId = financeDefaultScreenByTab[tab]) => {
    setActiveTab(tab);
    setActiveScreen(screenId);
  };

  const buildProjectionActions = (projection: AgendaProjectionRow): ContextMenuOption[] => ([
    { value: "confirm", label: "Confirm payment" },
    ...(projection.status === "pago"
      ? [{ value: "undo", label: "Mark as unpaid" }]
      : []),
  ]);

  const handleFinancesContextAction = (action: string, payload: FinancesContextPayload) => {
    if (payload.type === "planned-projection") {
      if (action === "confirm") {
        void openPaymentModal(payload.projection);
        return;
      }
      if (action === "undo") {
        void handleMarkUnpaid(payload.projection);
      }
      return;
    }

    if (payload.type === "schedule-rule") {
      if (action === "edit") {
        openRuleEdit(payload.rule);
        return;
      }
      if (action === "remove") {
        void handleDeleteRule(payload.rule.id);
      }
      return;
    }

    if (payload.type === "reserve") {
      const fund = state.sinkingFunds.items.find((item) => item.id === payload.reserveId);
      if (!fund) return;
      if (action === "edit") {
        openFundEdit(fund);
        return;
      }
      if (action === "remove") {
        void handleDeleteFund(fund.id);
      }
      return;
    }

    if (payload.type === "planned-income") {
      if (action === "edit") {
        openEntryEdit(payload.entry);
        return;
      }
      if (action === "remove") {
        void handleDeleteEntry(payload.entry.id);
      }
      return;
    }

    if (payload.type === "confirmed-income") {
      if (action === "edit") {
        openIncomeEdit(payload.income);
        return;
      }
      if (action === "remove") {
        void handleDeleteIncome(payload.income.id);
      }
      return;
    }

    if (payload.type === "expense") {
      if (action === "edit") {
        openOutcomeEdit(payload.outcome);
        return;
      }
      if (action === "remove") {
        void handleDeleteOutcome(payload.outcome.id);
      }
      return;
    }

    if (payload.type === "transfer") {
      if (action === "confirm") {
        if (!payload.occurrence) return;
        const currentTransfer = state.transfers.find((item) => item.id === payload.transfer.id);
        if (!currentTransfer) return;
        openTransferExecutionModal({
          transfer: currentTransfer,
          occurrenceKey: payload.occurrence.occurrenceKey,
          scheduledDate: payload.occurrence.scheduledDate,
          actualDate: payload.occurrence.actualDate,
          actualAmount: payload.occurrence.actualAmount,
        });
        return;
      }
      if (action === "undo") {
        if (!payload.occurrence) return;
        void handleUndoTransferExecution(payload.occurrence.occurrenceKey);
        return;
      }
      if (action === "edit") {
        openTransferEdit(payload.transfer);
        return;
      }
      if (action === "remove") {
        void handleDeleteTransfer(payload.transfer.id);
      }
      return;
    }

  };

  return (
    <>
      <div className={styles.c022}>
        <section className={styles.c023}>
          <div className={styles.c024}>
            <div className={styles.c025}>
              <h1 className={styles.c026}>Finances</h1>
              <p className={styles.c007}>
                One flow for decisions: transactions, recurring rules, accounts, planning, and settings.
              </p>
              <div className={styles.c027}>
                <Badge variant="secondary">Scenario: {activeVersion?.name ?? "Default"}</Badge>
                <Badge variant="secondary">Scope: {activeScopeId === "all" ? "All spaces" : recordSpaceLabel(activeScopeId)}</Badge>
                <span className={styles.c028}>Horizon {integer.format(visualHorizon)} months</span>
              </div>
            </div>

            <div className={styles.c029}>
              <div className={styles.c030}>
                <Dropdown
                  value={activeScopeId}
                  onChange={(value) => void handleSetActiveScope(String(value))}
                  options={scopeOptions}
                />
              </div>
            </div>
          </div>
        </section>

        {error && (
          <div className={styles.c031}>
            {error}
          </div>
        )}
        {notice && (
          <div className={styles.c032}>
            {notice}
          </div>
        )}
        {saving && (
          <div className={styles.c033}>
            Saving changes...
          </div>
        )}

        <div className={styles.c102}>
          <aside className={styles.c103}>
            <div className={styles.c104}>
              <div className={styles.c105}>
                <p className={styles.c106}>Views</p>
              </div>

              {financeNavigationSections.map((section) => {
                const isSectionActive = section.value === activeTab;

                return (
                  <div key={section.value} className={styles.c108}>
                    <button
                      type="button"
                      className={cn(styles.c109, isSectionActive && styles.c110)}
                      onClick={() => handleSelectFinanceScreen(section.value)}
                    >
                      <span className={styles.c111}>{section.label}</span>
                    </button>

                    {isSectionActive ? (
                      <div className={styles.c113}>
                        {section.screens.map((screen) => {
                          const isScreenActive = screen.id === activeScreen;

                          return (
                            <button
                              key={screen.id}
                              type="button"
                              className={cn(styles.c114, isScreenActive && styles.c115)}
                              onClick={() => handleSelectFinanceScreen(section.value, screen.id)}
                            >
                              <span className={styles.c112}>{screen.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </aside>

          <section className={styles.c116}>
            <div className={styles.c117}>
              <Badge variant="secondary">{activeNavigationSection.label}</Badge>
              <div className={styles.c118}>
                <h2 className={styles.c119}>{activeNavigationScreen.label}</h2>
                <p className={styles.c017}>{activeNavigationScreen.description}</p>
              </div>
            </div>

        {activeTab === "recurring" && (
          <section className={styles.c065}>
            <Input
              className={styles.c066}
              value={billSearch}
              onChange={(event) => setBillSearch(event.target.value)}
              placeholder="Search recurring rules, income, transfers, and reserves"
              aria-label="Search recurring rules, income, transfers, and reserves"
            />
          </section>
        )}

        {activeScreen === "recurring-bills" && (
          <Panel
            title="Recurring bills"
            subtitle="Monthly rules that drive the deterministic schedule"
            action={<Button type="button" onClick={openRuleCreate}>Add bill</Button>}
          >
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Bill</th>
                    <th className={styles.c009}>Rule</th>
                    <th className={styles.c009}>Priority</th>
                    <th className={styles.c009}>Max delay</th>
                    <th className={styles.c009}>Amount</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyBillRules.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={6}>No recurring bills yet.</td>
                    </tr>
                  )}
                  {monthlyBillRules.length > 0 && filteredMonthlyRules.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={6}>No recurring bill matches the current search.</td>
                    </tr>
                  )}
                  {recurringBillsPage.pageRows.map((rule) => (
                    <tr
                      key={rule.id}
                      className={styles.c067}
                      onContextMenu={(event) => openFinancesContextMenu(event, [
                        { value: "edit", label: "Edit" },
                        { value: "remove", label: "Remove" },
                      ], {
                        type: "schedule-rule",
                        rule: {
                          ...rule,
                          mode: "mensal",
                          sortDate: resolveDateFromMonthDay(cardsMonth, rule.day),
                        },
                      })}
                    >
                      <td className={styles.c009}>
                        <div className={styles.c025}>
                          <p className={styles.c061}>{rule.item}</p>
                          <div className={styles.c050}>
                            <Badge variant="secondary">{recordTypeLabel(rule.type)}</Badge>
                            <SpaceBadge
                              label={recordSpaceLabel(rule.spaceId ?? defaultSpaceId)}
                              color={financeSpaceColorMap.get(resolveSpaceId(rule.spaceId ?? defaultSpaceId)) ?? "var(--dark-60)"}
                            />
                            {rule.accountId ? (
                              <Badge variant="secondary">{recordAccountLabel(rule.accountId)}</Badge>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={styles.c009}>Every month on day {integer.format(rule.day)}</td>
                      <td className={styles.c009}><Badge variant="secondary">Level {rule.priority}</Badge></td>
                      <td className={styles.c009}>{rule.maxDelayMonths <= 0 ? "No delay" : `${integer.format(rule.maxDelayMonths)} month(s)`}</td>
                      <td className={styles.c009}>{currency.format(rule.value)}</td>
                      <td className={styles.c056}>
                        <Dropdown
                          className={styles.c063}
                          buttonClassName={styles.c064}
                          displayValue={<IconDots size={16} />}
                          ariaLabel="Recurring bill actions"
                          position="right"
                          hideCaret
                          showCheckIcon={false}
                          value={null}
                          options={[
                            { value: "edit", label: "Edit" },
                            { value: "remove", label: "Remove" },
                          ]}
                          onChange={(value) => {
                            const action = String(value);
                            if (action === "edit") {
                              openRuleEdit(rule);
                              return;
                            }
                            if (action === "remove") {
                              void handleDeleteRule(rule.id);
                            }
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={recurringBillsPage.currentPage}
              totalPages={recurringBillsPage.totalPages}
              totalItems={recurringBillsPage.totalItems}
              rangeStart={recurringBillsPage.rangeStart}
              rangeEnd={recurringBillsPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("recurring-bills", page)}
            />
          </Panel>
        )}

        {activeScreen === "income-schedules" && (
          <Panel
            title="Income schedules"
            subtitle="Expected income rules and one-off planned deposits"
            action={<Button type="button" onClick={openEntryCreate}>Add expected income</Button>}
          >
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Source</th>
                    <th className={styles.c009}>Rule</th>
                    <th className={styles.c009}>Amount</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {plannedIncomeItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No expected income yet.</td>
                    </tr>
                  )}
                  {plannedIncomeItems.length > 0 && filteredRecurringPlannedIncomeItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No income schedule matches the current search.</td>
                    </tr>
                  )}
                  {incomeSchedulesPage.pageRows.map((entry) => (
                    <tr
                      key={entry.id}
                      className={styles.c067}
                      onContextMenu={(event) => openFinancesContextMenu(event, [
                        { value: "edit", label: "Edit" },
                        { value: "remove", label: "Remove" },
                      ], {
                        type: "planned-income",
                        entry,
                      })}
                    >
                      <td className={styles.c009}>
                        <div className={styles.c025}>
                          <p className={styles.c061}>{entry.name}</p>
                          <div className={styles.c050}>
                            <Badge variant="secondary">{recordTypeLabel(entry.type)}</Badge>
                            <SpaceBadge
                              label={recordSpaceLabel(entry.spaceId ?? defaultSpaceId)}
                              color={financeSpaceColorMap.get(resolveSpaceId(entry.spaceId ?? defaultSpaceId)) ?? "var(--dark-60)"}
                            />
                            {entry.accountId ? (
                              <Badge variant="secondary">{recordAccountLabel(entry.accountId)}</Badge>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={styles.c009}>{entry.frequency === "mensal" ? `Every month on day ${integer.format(entry.day)}` : toDateLabel(entry.date)}</td>
                      <td className={styles.c009}>{currency.format(entry.amount)}</td>
                      <td className={styles.c056}>
                        <Dropdown
                          className={styles.c063}
                          buttonClassName={styles.c064}
                          displayValue={<IconDots size={16} />}
                          ariaLabel="Income schedule actions"
                          position="right"
                          hideCaret
                          showCheckIcon={false}
                          value={null}
                          options={[
                            { value: "edit", label: "Edit" },
                            { value: "remove", label: "Remove" },
                          ]}
                          onChange={(value) => {
                            const action = String(value);
                            if (action === "edit") {
                              openEntryEdit(entry);
                              return;
                            }
                            if (action === "remove") {
                              void handleDeleteEntry(entry.id);
                            }
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={incomeSchedulesPage.currentPage}
              totalPages={incomeSchedulesPage.totalPages}
              totalItems={incomeSchedulesPage.totalItems}
              rangeStart={incomeSchedulesPage.rangeStart}
              rangeEnd={incomeSchedulesPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("income-schedules", page)}
            />
          </Panel>
        )}

        {activeScreen === "one-time-bills" && (
          <Panel title="One-time bills" subtitle="Single due dates that should be considered in the plan">
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Bill</th>
                    <th className={styles.c009}>Due date</th>
                    <th className={styles.c009}>Priority</th>
                    <th className={styles.c009}>Max delay</th>
                    <th className={styles.c009}>Amount</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {oneTimeBillRules.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={6}>No one-time bills yet.</td>
                    </tr>
                  )}
                  {oneTimeBillRules.length > 0 && openOneTimeBillRules.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={6}>All one-time bills are paid. Check Transactions for history.</td>
                    </tr>
                  )}
                  {openOneTimeBillRules.length > 0 && filteredOneTimeRules.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={6}>No one-time bill matches the current search.</td>
                    </tr>
                  )}
                  {oneTimeBillsPage.pageRows.map((rule) => (
                    <tr
                      key={rule.id}
                      className={styles.c067}
                      onContextMenu={(event) => openFinancesContextMenu(event, [
                        { value: "edit", label: "Edit" },
                        { value: "remove", label: "Remove" },
                      ], {
                        type: "schedule-rule",
                        rule: {
                          ...rule,
                          mode: "pontual",
                          sortDate: rule.date,
                        },
                      })}
                    >
                      <td className={styles.c009}>
                        <div className={styles.c025}>
                          <p className={styles.c061}>{rule.item}</p>
                          <div className={styles.c050}>
                            <Badge variant="secondary">{recordTypeLabel(rule.type)}</Badge>
                            <SpaceBadge
                              label={recordSpaceLabel(rule.spaceId ?? defaultSpaceId)}
                              color={financeSpaceColorMap.get(resolveSpaceId(rule.spaceId ?? defaultSpaceId)) ?? "var(--dark-60)"}
                            />
                            {rule.accountId ? (
                              <Badge variant="secondary">{recordAccountLabel(rule.accountId)}</Badge>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={styles.c009}>{toDateLabel(rule.date)}</td>
                      <td className={styles.c009}><Badge variant="secondary">Level {rule.priority}</Badge></td>
                      <td className={styles.c009}>{rule.maxDelayMonths <= 0 ? "No delay" : `${integer.format(rule.maxDelayMonths)} month(s)`}</td>
                      <td className={styles.c009}>{currency.format(rule.value)}</td>
                      <td className={styles.c056}>
                        <Dropdown
                          className={styles.c063}
                          buttonClassName={styles.c064}
                          displayValue={<IconDots size={16} />}
                          ariaLabel="One-time bill actions"
                          position="right"
                          hideCaret
                          showCheckIcon={false}
                          value={null}
                          options={[
                            { value: "edit", label: "Edit" },
                            { value: "remove", label: "Remove" },
                          ]}
                          onChange={(value) => {
                            const action = String(value);
                            if (action === "edit") {
                              openRuleEdit(rule);
                              return;
                            }
                            if (action === "remove") {
                              void handleDeleteRule(rule.id);
                            }
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={oneTimeBillsPage.currentPage}
              totalPages={oneTimeBillsPage.totalPages}
              totalItems={oneTimeBillsPage.totalItems}
              rangeStart={oneTimeBillsPage.rangeStart}
              rangeEnd={oneTimeBillsPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("one-time-bills", page)}
            />
          </Panel>
        )}

        {activeScreen === "transfer-schedules" && (
          <Panel
            title="Transfer schedules"
            subtitle="Move money between accounts without changing the global balance"
            action={<Button type="button" onClick={openTransferCreate}>Add transfer</Button>}
          >
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Schedule</th>
                    <th className={styles.c009}>Route</th>
                    <th className={styles.c009}>Amount</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {transferItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No transfers yet.</td>
                    </tr>
                  )}
                  {transferItems.length > 0 && filteredRecurringTransferItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No transfer schedule matches the current search.</td>
                    </tr>
                  )}
                  {transferSchedulesPage.pageRows.map((transfer) => (
                    <tr
                      key={transfer.id}
                      className={styles.c067}
                      onContextMenu={(event) => openFinancesContextMenu(event, [
                        { value: "edit", label: "Edit" },
                        { value: "remove", label: "Remove" },
                      ], {
                        type: "transfer",
                        transfer,
                      })}
                    >
                      <td className={styles.c009}>
                        <div className={styles.c060}>
                          <p>{transfer.frequency === "mensal" ? "Monthly" : toDateLabel(resolveFinanceTransferReferenceDate(transfer, activeState.balanceBase.date))}</p>
                          <p className={styles.c028}>{transferScheduleLabel(transfer)}</p>
                        </div>
                      </td>
                      <td className={styles.c009}>
                        <div className={styles.c025}>
                          <p className={styles.c061}>{transfer.note || "Account transfer"}</p>
                          <div className={styles.c050}>
                            <Badge variant="secondary">{`${recordAccountLabel(transfer.fromAccountId)} -> ${recordAccountLabel(transfer.toAccountId)}`}</Badge>
                          </div>
                        </div>
                      </td>
                      <td className={styles.c009}>{currency.format(transfer.amount)}</td>
                      <td className={styles.c056}>
                        <Dropdown
                          className={styles.c063}
                          buttonClassName={styles.c064}
                          displayValue={<IconDots size={16} />}
                          ariaLabel="Transfer schedule actions"
                          position="right"
                          hideCaret
                          showCheckIcon={false}
                          value={null}
                          options={[
                            { value: "edit", label: "Edit" },
                            { value: "remove", label: "Remove" },
                          ]}
                          onChange={(value) => {
                            const action = String(value);
                            if (action === "edit") {
                              openTransferEdit(transfer);
                              return;
                            }
                            if (action === "remove") {
                              void handleDeleteTransfer(transfer.id);
                            }
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={transferSchedulesPage.currentPage}
              totalPages={transferSchedulesPage.totalPages}
              totalItems={transferSchedulesPage.totalItems}
              rangeStart={transferSchedulesPage.rangeStart}
              rangeEnd={transferSchedulesPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("transfer-schedules", page)}
            />
          </Panel>
        )}

        {activeScreen === "reserves" && (
          <Panel
            title="Reserves"
            subtitle="Save ahead for future large expenses"
            action={<Button type="button" onClick={openFundCreate}>Add reserve</Button>}
          >
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Reserve</th>
                    <th className={styles.c009}>Due date</th>
                    <th className={styles.c009}>Remaining</th>
                    <th className={styles.c009}>Save / month</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {reserveItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={5}>No reserves added yet.</td>
                    </tr>
                  )}
                  {reserveItems.length > 0 && filteredReserveItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={5}>No reserve matches the current search.</td>
                    </tr>
                  )}
                  {reservesPage.pageRows.map((fund) => {
                    const missing = Math.max(0, fund.targetAmount - fund.savedAmount);
                    const months = Math.max(1, activeState.projection.suggestedFunds.find((item) => item.id === fund.id) ? monthDistanceInclusive(monthKey(fund.startDate), monthKey(fund.dueDate)) : monthDistanceInclusive(monthKey(fund.startDate), monthKey(fund.dueDate)));
                    const monthly = missing / months;
                    return (
                      <tr
                        key={fund.id}
                        className={styles.c067}
                        onContextMenu={(event) => openFinancesContextMenu(event, [
                          { value: "edit", label: "Edit" },
                          { value: "remove", label: "Remove" },
                        ], {
                          type: "reserve",
                          reserveId: fund.id,
                        })}
                      >
                        <td className={styles.c009}>
                          <div className={styles.c025}>
                            <p className={styles.c061}>{fund.name}</p>
                            <div className={styles.c050}>
                              <Badge variant="secondary">{recordTypeLabel(fund.type)}</Badge>
                              <SpaceBadge
                                label={recordSpaceLabel(fund.spaceId ?? defaultSpaceId)}
                                color={financeSpaceColorMap.get(resolveSpaceId(fund.spaceId ?? defaultSpaceId)) ?? "var(--dark-60)"}
                              />
                              {fund.accountId ? (
                                <Badge variant="secondary">{recordAccountLabel(fund.accountId)}</Badge>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className={styles.c009}>{toDateLabel(fund.dueDate)}</td>
                        <td className={styles.c009}>{currency.format(missing)}</td>
                        <td className={styles.c009}>{currency.format(monthly)}</td>
                        <td className={styles.c056}>
                          <Dropdown
                            className={styles.c063}
                            buttonClassName={styles.c064}
                            displayValue={<IconDots size={16} />}
                            ariaLabel="Reserve actions"
                            position="right"
                            hideCaret
                            showCheckIcon={false}
                            value={null}
                            options={[
                              { value: "edit", label: "Edit" },
                              { value: "remove", label: "Remove" },
                            ]}
                            onChange={(value) => {
                              const action = String(value);
                              if (action === "edit") {
                                openFundEdit(fund);
                                return;
                              }
                              if (action === "remove") {
                                void handleDeleteFund(fund.id);
                              }
                            }}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={reservesPage.currentPage}
              totalPages={reservesPage.totalPages}
              totalItems={reservesPage.totalItems}
              rangeStart={reservesPage.rangeStart}
              rangeEnd={reservesPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("reserves", page)}
            />
          </Panel>
        )}

        {activeTab === "transactions" && (
          <section className={styles.c065}>
            <div className={cn(styles.c023, styles.c096)}>
              <div className={styles.c025}>
                <p className={styles.c012}>Transactions</p>
                <p className={styles.c028}>Manage posted income, expenses, confirmed transfers, and payment records inside the selected history window.</p>
              </div>
              <div className={styles.c097}>
                <Input
                  className={styles.c066}
                  value={transactionSearch}
                  onChange={(event) => setTransactionSearch(event.target.value)}
                  placeholder="Search transactions"
                  aria-label="Search transactions"
                />
                <Dropdown
                  className={styles.c066}
                  value={transactionHistoryRange}
                  onChange={(value) => setTransactionHistoryRange(String(value) as TransactionHistoryRange)}
                  options={transactionHistoryRangeOptions}
                />
              </div>
            </div>
          </section>
        )}

        {activeScreen === "income-history" && (
          <Panel
            title="Income history"
            subtitle="Money that already arrived inside the selected history window"
            action={<Button type="button" onClick={openIncomeCreate}>Add confirmed income</Button>}
          >
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Date</th>
                    <th className={styles.c009}>Source</th>
                    <th className={styles.c009}>Amount</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {confirmedIncomeItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No confirmed income yet.</td>
                    </tr>
                  )}
                  {confirmedIncomeItems.length > 0 && filteredConfirmedIncomeItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No confirmed income matches the current search.</td>
                    </tr>
                  )}
                  {incomeHistoryPage.pageRows.map((income) => (
                    <tr
                      key={income.id}
                      className={styles.c067}
                      onContextMenu={(event) => openFinancesContextMenu(event, [
                        { value: "edit", label: "Edit" },
                        { value: "remove", label: "Remove" },
                      ], {
                        type: "confirmed-income",
                        income,
                      })}
                    >
                      <td className={styles.c009}>{toDateLabel(income.date)}</td>
                      <td className={styles.c009}>
                        <div className={styles.c025}>
                          <p className={styles.c061}>{income.source}</p>
                          <div className={styles.c050}>
                            <SpaceBadge
                              label={recordSpaceLabel(income.spaceId ?? defaultSpaceId)}
                              color={financeSpaceColorMap.get(resolveSpaceId(income.spaceId ?? defaultSpaceId)) ?? "var(--dark-60)"}
                            />
                            {income.accountId ? (
                              <Badge variant="secondary">{recordAccountLabel(income.accountId)}</Badge>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={styles.c009}>{currency.format(income.amount)}</td>
                      <td className={styles.c056}>
                        <Dropdown
                          className={styles.c063}
                          buttonClassName={styles.c064}
                          displayValue={<IconDots size={16} />}
                          ariaLabel="Confirmed income actions"
                          position="right"
                          hideCaret
                          showCheckIcon={false}
                          value={null}
                          options={[
                            { value: "edit", label: "Edit" },
                            { value: "remove", label: "Remove" },
                          ]}
                          onChange={(value) => {
                            const action = String(value);
                            if (action === "edit") {
                              openIncomeEdit(income);
                              return;
                            }
                            if (action === "remove") {
                              void handleDeleteIncome(income.id);
                            }
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={incomeHistoryPage.currentPage}
              totalPages={incomeHistoryPage.totalPages}
              totalItems={incomeHistoryPage.totalItems}
              rangeStart={incomeHistoryPage.rangeStart}
              rangeEnd={incomeHistoryPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("income-history", page)}
            />
          </Panel>
        )}

        {activeScreen === "transfer-history" && (
          <Panel title="Transfer history" subtitle="Transfers already confirmed inside the selected history window">
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Date</th>
                    <th className={styles.c009}>Route</th>
                    <th className={styles.c009}>Amount</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {transferExecutionItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No confirmed transfers yet.</td>
                    </tr>
                  )}
                  {transferExecutionItems.length > 0 && filteredTransferExecutionItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No confirmed transfer matches the current search.</td>
                    </tr>
                  )}
                  {transferHistoryPage.pageRows.map((execution) => {
                    const transfer = activeState.transfers.find((item) => item.id === execution.transferId) ?? null;
                    const options: ContextMenuOption[] = transfer
                      ? [{ value: "undo", label: "Mark as pending" }]
                      : [];

                    return (
                      <tr
                        key={execution.occurrenceKey}
                        className={styles.c067}
                        onContextMenu={(event) => {
                          if (!transfer || options.length === 0) return;
                          openFinancesContextMenu(event, options, {
                            type: "transfer",
                            transfer,
                            occurrence: {
                              occurrenceKey: execution.occurrenceKey,
                              scheduledDate: execution.scheduledDate,
                              actualDate: execution.actualDate,
                              actualAmount: execution.actualAmount,
                              isCompleted: true,
                            },
                          });
                        }}
                      >
                        <td className={styles.c009}>
                          <div className={styles.c060}>
                            <p>{toDateLabel(execution.actualDate)}</p>
                            {execution.scheduledDate !== execution.actualDate ? (
                              <p className={styles.c028}>Scheduled {toDateLabel(execution.scheduledDate)}</p>
                            ) : null}
                          </div>
                        </td>
                        <td className={styles.c009}>
                          <div className={styles.c025}>
                            <p className={styles.c061}>{execution.note || "Account transfer"}</p>
                            <div className={styles.c050}>
                              <Badge variant="secondary">{`${recordAccountLabel(execution.fromAccountId)} -> ${recordAccountLabel(execution.toAccountId)}`}</Badge>
                            </div>
                          </div>
                        </td>
                        <td className={styles.c009}>{currency.format(execution.actualAmount)}</td>
                        <td className={styles.c056}>
                          {transfer ? (
                            <Dropdown
                              className={styles.c063}
                              buttonClassName={styles.c064}
                              displayValue={<IconDots size={16} />}
                              ariaLabel="Transfer history actions"
                              position="right"
                              hideCaret
                              showCheckIcon={false}
                              value={null}
                              options={options}
                              onChange={(value) => {
                                if (String(value) === "undo") {
                                  void handleUndoTransferExecution(execution.occurrenceKey);
                                }
                              }}
                            />
                          ) : (
                            <span className={styles.c007}>-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={transferHistoryPage.currentPage}
              totalPages={transferHistoryPage.totalPages}
              totalItems={transferHistoryPage.totalItems}
              rangeStart={transferHistoryPage.rangeStart}
              rangeEnd={transferHistoryPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("transfer-history", page)}
            />
          </Panel>
        )}

        {activeScreen === "expense-history" && (
          <Panel
            title="Expense history"
            subtitle="Real expenses that already happened inside the selected history window"
            action={<Button type="button" onClick={openOutcomeCreate}>Add expense</Button>}
          >
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Date</th>
                    <th className={styles.c009}>Description</th>
                    <th className={styles.c009}>Amount</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {outcomeItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No one-off expenses yet.</td>
                    </tr>
                  )}
                  {outcomeItems.length > 0 && filteredOutcomeItems.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={4}>No expense matches the current search.</td>
                    </tr>
                  )}
                  {expenseHistoryPage.pageRows.map((outcome) => (
                    <tr
                      key={outcome.id}
                      className={styles.c067}
                      onContextMenu={(event) => openFinancesContextMenu(event, [
                        { value: "edit", label: "Edit" },
                        { value: "remove", label: "Remove" },
                      ], {
                        type: "expense",
                        outcome,
                      })}
                    >
                      <td className={styles.c009}>{toDateLabel(outcome.date)}</td>
                      <td className={styles.c009}>
                        <div className={styles.c025}>
                          <p className={styles.c061}>{outcome.name}</p>
                          <div className={styles.c050}>
                            <Badge variant="secondary">{recordTypeLabel(outcome.type)}</Badge>
                            <SpaceBadge
                              label={recordSpaceLabel(outcome.spaceId ?? defaultSpaceId)}
                              color={financeSpaceColorMap.get(resolveSpaceId(outcome.spaceId ?? defaultSpaceId)) ?? "var(--dark-60)"}
                            />
                            {outcome.accountId ? (
                              <Badge variant="secondary">{recordAccountLabel(outcome.accountId)}</Badge>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={styles.c009}>{currency.format(outcome.amount)}</td>
                      <td className={styles.c056}>
                        <Dropdown
                          className={styles.c063}
                          buttonClassName={styles.c064}
                          displayValue={<IconDots size={16} />}
                          ariaLabel="Expense actions"
                          position="right"
                          hideCaret
                          showCheckIcon={false}
                          value={null}
                          options={[
                            { value: "edit", label: "Edit" },
                            { value: "remove", label: "Remove" },
                          ]}
                          onChange={(value) => {
                            const action = String(value);
                            if (action === "edit") {
                              openOutcomeEdit(outcome);
                              return;
                            }
                            if (action === "remove") {
                              void handleDeleteOutcome(outcome.id);
                            }
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={expenseHistoryPage.currentPage}
              totalPages={expenseHistoryPage.totalPages}
              totalItems={expenseHistoryPage.totalItems}
              rangeStart={expenseHistoryPage.rangeStart}
              rangeEnd={expenseHistoryPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("expense-history", page)}
            />
          </Panel>
        )}

        {activeTab === "accounts" && (
          <section className={styles.c065}>
            <div className={cn("grid grid-cols-1 xl:grid-cols-[minmax(0,320px)_auto]", styles.c052, styles.c096)}>
              <div className={styles.c066}>
                <Dropdown
                  value={selectedAccount?.id ?? ""}
                  onChange={(value) => setAccountsDetailAccountId(String(value))}
                  options={accountsDetailOptions}
                />
              </div>
              <div className={styles.c042}>
                <Button type="button" onClick={openAccountCreate}>New account</Button>
                <Button type="button" variant="outline" onClick={() => selectedAccount && openBalanceModal(selectedAccount.id)} disabled={!selectedAccount}>
                  Edit base snapshot
                </Button>
                <Button type="button" variant="outline" onClick={() => selectedAccount && openReconcileModal(selectedAccount.id)} disabled={!selectedAccount}>
                  Reconcile
                </Button>
              </div>
            </div>
          </section>
        )}

        {activeScreen === "account-balances" && (
          <Panel
            title="Account balances"
            subtitle="Base snapshots and running balances for the selected scope"
            action={<Button type="button" onClick={openAccountCreate}>New account</Button>}
          >
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Account</th>
                    <th className={styles.c009}>Space</th>
                    <th className={styles.c009}>Base snapshot</th>
                    <th className={styles.c009}>Current balance</th>
                    <th className={styles.c009}>Posted rows</th>
                    <th className={styles.c009}>Active</th>
                    <th className={styles.c056}></th>
                  </tr>
                </thead>
                <tbody>
                  {visibleScopeAccounts.length === 0 && (
                    <tr>
                      <td className={styles.c057} colSpan={7}>No account is available in the current scope.</td>
                    </tr>
                  )}
                  {accountBalancesPage.pageRows.map((account) => {
                    const postedRows = accountPostedLedgerRowsMap.get(account.id) ?? [];
                    const currentBalance = accountCurrentBalanceMap.get(account.id) ?? account.openingBalance;
                    return (
                      <tr key={account.id} className={styles.c067}>
                        <td className={styles.c009}>
                          <div className={styles.c060}>
                            <button
                              type="button"
                              className={styles.c095}
                              onClick={() => setAccountsDetailAccountId(account.id)}
                            >
                              {account.name}
                            </button>
                            <p className={styles.c028}>{account.id}</p>
                          </div>
                        </td>
                        <td className={styles.c009}>
                          <SpaceBadge
                            label={recordSpaceLabel(account.spaceId)}
                            color={financeSpaceColorMap.get(account.spaceId) ?? "var(--dark-60)"}
                          />
                        </td>
                        <td className={styles.c009}>
                          <div className={styles.c060}>
                            <p>{currency.format(account.openingBalance)}</p>
                            <p className={styles.c028}>{toDateLabel(account.balanceDate)}</p>
                          </div>
                        </td>
                        <td className={cn(styles.c009, currentBalance >= 0 ? styles.c005 : styles.c006)}>
                          {currency.format(currentBalance)}
                        </td>
                        <td className={styles.c009}>
                          <div className={styles.c060}>
                            <p>{integer.format(postedRows.length)} row(s)</p>
                            <p className={styles.c028}>{postedRows[postedRows.length - 1]?.date ? `Last ${toDateLabel(postedRows[postedRows.length - 1].date)}` : "No posted activity"}</p>
                          </div>
                        </td>
                        <td className={styles.c009}>{account.active ? "Yes" : "No"}</td>
                        <td className={styles.c056}>
                          <Dropdown
                            className={styles.c063}
                            buttonClassName={styles.c064}
                            displayValue={<IconDots size={16} />}
                            ariaLabel="Account actions"
                            position="right"
                            hideCaret
                            showCheckIcon={false}
                            value={null}
                            options={[
                              { value: "edit", label: "Edit" },
                              { value: "balance", label: "Edit base snapshot" },
                              { value: "reconcile", label: "Reconcile" },
                              { value: "remove", label: "Remove" },
                            ]}
                            onChange={(value) => {
                              const action = String(value);
                              if (action === "edit") {
                                openAccountEdit(account);
                                return;
                              }
                              if (action === "balance") {
                                openBalanceModal(account.id);
                                return;
                              }
                              if (action === "reconcile") {
                                openReconcileModal(account.id);
                                return;
                              }
                              if (action === "remove") {
                                void handleDeleteAccount(account.id);
                              }
                            }}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={accountBalancesPage.currentPage}
              totalPages={accountBalancesPage.totalPages}
              totalItems={accountBalancesPage.totalItems}
              rangeStart={accountBalancesPage.rangeStart}
              rangeEnd={accountBalancesPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("account-balances", page)}
            />
          </Panel>
        )}

        {activeScreen === "posted-ledger" && (
          <Panel title="Posted ledger" subtitle="Real transactions only. Running balance updates after each posted row.">
            {!selectedAccount ? (
              <p className={styles.c017}>Choose an account to inspect the ledger.</p>
            ) : (
              <div className={styles.c053}>
                <table className={styles.c054}>
                  <thead>
                    <tr className={styles.c055}>
                      <th className={styles.c009}>Date</th>
                      <th className={styles.c009}>Event</th>
                      <th className={styles.c009}>Model</th>
                      <th className={styles.c009}>Amount</th>
                      <th className={styles.c009}>Running balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedAccountLedgerRows.length === 0 && (
                      <tr>
                        <td className={styles.c057} colSpan={5}>No posted transaction after the current base snapshot.</td>
                      </tr>
                    )}
                    {postedLedgerPage.pageRows.map((row) => {
                      const kindLabel =
                        row.kind === "income"
                          ? "Income"
                          : row.kind === "expense"
                            ? "Expense"
                            : row.kind === "bill-payment"
                              ? "Bill payment"
                              : row.kind === "transfer-in"
                                ? "Transfer in"
                                : "Transfer out";
                      return (
                        <tr key={row.id} className={styles.c067}>
                          <td className={styles.c009}>{toDateLabel(row.date)}</td>
                          <td className={styles.c009}>
                            <div className={styles.c060}>
                              <p className={styles.c061}>{row.label}</p>
                              <p className={styles.c028}>{row.detail}</p>
                            </div>
                          </td>
                          <td className={styles.c009}>
                            <Badge variant="secondary">{kindLabel}</Badge>
                          </td>
                          <td className={cn(styles.c009, row.delta > 0 ? styles.c005 : row.delta < 0 ? styles.c006 : styles.c007)}>
                            {row.delta > 0 ? "+" : row.delta < 0 ? "-" : ""}
                            {currency.format(Math.abs(row.delta))}
                          </td>
                          <td className={styles.c009}>{currency.format(row.balanceAfter)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <TablePagination
              page={postedLedgerPage.currentPage}
              totalPages={postedLedgerPage.totalPages}
              totalItems={postedLedgerPage.totalItems}
              rangeStart={postedLedgerPage.rangeStart}
              rangeEnd={postedLedgerPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("posted-ledger", page)}
            />
          </Panel>
        )}

        {activeTab === "planning" && (
          <section className={styles.c065}>
            <div className={styles.c066}>
              <Dropdown
                value={planningAccountFilter}
                onChange={(value) => setPlanningAccountFilter(String(value))}
                options={accountFilterOptions}
              />
            </div>
          </section>
        )}

        {activeScreen === "planned-cash-flow" && (
          <Panel title="Planned cash flow" subtitle="Future cash movements from today onward inside the selected planning scope">
            <div className={styles.c036}>
              <div className={cn("grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5", styles.c052)}>
                <Input
                  value={timelineSearch}
                  onChange={(event) => setTimelineSearch(event.target.value)}
                  placeholder="Search planned cash flow"
                  aria-label="Search planned cash flow"
                />
                <Dropdown
                  value={timelineStatusFilter}
                  onChange={(value) => setTimelineStatusFilter(String(value) as TimelineStatusFilter)}
                  options={timelineStatusOptions}
                />
                <Dropdown
                  value={timelineKindFilter}
                  onChange={(value) => setTimelineKindFilter(String(value) as TimelineKindFilter)}
                  options={timelineKindOptions}
                />
                <Dropdown
                  value={timelineSpaceFilter}
                  onChange={(value) => setTimelineSpaceFilter(String(value))}
                  options={[
                    { value: "all", label: "All spaces" },
                    ...financeSpaceOptions,
                  ]}
                />
                <Dropdown
                  value={timelineMonthPreset}
                  onChange={(value) => setTimelineMonthPreset(String(value) as TimelineMonthPreset)}
                  options={timelineMonthPresetOptions}
                />
              </div>
              <div className={styles.c053}>
                <table className={styles.c054}>
                  <thead>
                    <tr className={styles.c055}>
                      <th className={styles.c009}>Date</th>
                      <th className={styles.c009}>Item</th>
                      <th className={styles.c009}>Amount</th>
                      <th className={styles.c009}>Status</th>
                      <th className={styles.c009}>Balance</th>
                      <th className={styles.c056}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {plannedTimelineDisplayRows.length === 0 && (
                      <tr>
                        <td className={styles.c057} colSpan={6}>No cash movement inside the current planning scope.</td>
                      </tr>
                    )}
                    {plannedTimelineDisplayRows.length > 0 && filteredPlannedTimelineRows.length === 0 && (
                      <tr>
                        <td className={styles.c057} colSpan={6}>No results for the current planning filters.</td>
                      </tr>
                    )}
                    {plannedCashFlowPage.pageRows.map((row) => {
                      const projection = row.projectionRow;
                      const paymentRecord = projection ? paymentStatusMap.get(projection.obligationKey) : null;
                      const plannedIncome = row.type === "income" && row.incomeOrigin === "planned"
                        ? plannedIncomeMap.get(row.entityId)
                        : null;
                      const confirmedIncome = row.type === "income" && row.incomeOrigin === "confirmed"
                        ? confirmedIncomeMap.get(row.entityId)
                        : null;
                      const outcome = row.type === "outcome" ? outcomeMap.get(row.entityId) : null;
                      const transfer = row.type === "transfer"
                        ? activeState.transfers.find((item) => item.id === row.entityId) ?? null
                        : null;
                      const options: ContextMenuOption[] =
                        projection
                          ? buildProjectionActions(projection)
                          : transfer
                            ? [
                              { value: row.transferCompleted ? "undo" : "confirm", label: row.transferCompleted ? "Mark as pending" : "Confirm transfer" },
                              { value: "edit", label: "Edit" },
                              { value: "remove", label: "Remove" },
                            ]
                            : plannedIncome || confirmedIncome || outcome
                              ? [
                                { value: "edit", label: "Edit" },
                                { value: "remove", label: "Remove" },
                              ]
                              : [];
                      const amountTone =
                        row.displayDirection === "positive"
                          ? styles.c005
                          : row.displayDirection === "negative"
                            ? row.displayStatus === "remanejado" ? styles.c010 : styles.c006
                            : styles.c007;
                      const inlineAction =
                        projection
                          ? {
                            label: projection.status === "pago" ? "Mark unpaid" : "Confirm payment",
                            onClick: () => {
                              if (projection.status === "pago") {
                                void handleMarkUnpaid(projection);
                                return;
                              }
                              void openPaymentModal(projection);
                            },
                          }
                          : plannedIncome
                            ? {
                              label: "Confirm income",
                              onClick: () => openIncomeConfirmFromEntry(plannedIncome, row.displayDate),
                            }
                            : null;

                      return (
                        <tr
                          key={`planning-flow:${row.displayId}`}
                          className={styles.c058}
                          onContextMenu={(event) => {
                            if (projection) {
                              openFinancesContextMenu(event, options, { type: "planned-projection", projection });
                              return;
                            }
                            if (plannedIncome) {
                              openFinancesContextMenu(event, options, { type: "planned-income", entry: plannedIncome });
                              return;
                            }
                            if (confirmedIncome) {
                              openFinancesContextMenu(event, options, { type: "confirmed-income", income: confirmedIncome });
                              return;
                            }
                            if (outcome) {
                              openFinancesContextMenu(event, options, { type: "expense", outcome });
                              return;
                            }
                            if (transfer) {
                              openFinancesContextMenu(event, options, {
                                type: "transfer",
                                transfer,
                                occurrence: {
                                  occurrenceKey: row.transferOccurrenceKey || buildFinanceTransferOccurrenceKey(transfer.id, row.transferScheduledDate || row.displayDate),
                                  scheduledDate: row.transferScheduledDate || row.displayDate,
                                  actualDate: row.displayDate,
                                  actualAmount: row.displayAmount,
                                  isCompleted: Boolean(row.transferCompleted),
                                },
                              });
                            }
                          }}
                        >
                          <td className={styles.c059}>
                            <div className={styles.c060}>
                              <p>{toDateLabel(row.displayDate)}</p>
                              {projection && projection.scheduledDate && projection.scheduledDate !== projection.dueDate && (
                                <p className={styles.c028}>
                                  Due {toDateLabel(projection.dueDate)} · Planned {toDateLabel(projection.scheduledDate)}
                                </p>
                              )}
                              {transfer && row.transferCompleted && row.transferScheduledDate && row.transferScheduledDate !== row.displayDate && (
                                <p className={styles.c028}>
                                  Scheduled {toDateLabel(row.transferScheduledDate)}
                                </p>
                              )}
                            </div>
                          </td>
                          <td className={styles.c059}>
                            <div className={styles.c025}>
                              <p className={styles.c061}>{row.item}</p>
                              <div className={styles.c050}>
                                <TimelineKindBadge kind={row.itemKind} />
                                <SpaceBadge
                                  label={recordSpaceLabel(row.spaceId)}
                                  color={financeSpaceColorMap.get(row.spaceId) ?? "var(--dark-60)"}
                                />
                                {projection ? (
                                  <Badge variant="secondary">
                                    {projection.source === "fund" ? "Reserve" : recordTypeLabel(projection.type)}
                                  </Badge>
                                ) : outcome ? (
                                  <Badge variant="secondary">{recordTypeLabel(outcome.type)}</Badge>
                                ) : transfer ? (
                                  <Badge variant="secondary">{`${recordAccountLabel(row.accountId)} -> ${recordAccountLabel(row.counterpartyAccountId)}`}</Badge>
                                ) : plannedIncome ? (
                                  <Badge variant="secondary">{recordTypeLabel(plannedIncome.type)}</Badge>
                                ) : null}
                                {projection?.accountId ? (
                                  <Badge variant="secondary">{recordAccountLabel(projection.accountId)}</Badge>
                                ) : null}
                                {plannedIncome?.accountId ? (
                                  <Badge variant="secondary">{recordAccountLabel(plannedIncome.accountId)}</Badge>
                                ) : null}
                                {confirmedIncome?.accountId ? (
                                  <Badge variant="secondary">{recordAccountLabel(confirmedIncome.accountId)}</Badge>
                                ) : null}
                                {outcome?.accountId ? (
                                  <Badge variant="secondary">{recordAccountLabel(outcome.accountId)}</Badge>
                                ) : null}
                                {paymentRecord?.accountId ? (
                                  <Badge variant="secondary">{recordAccountLabel(paymentRecord.accountId)}</Badge>
                                ) : null}
                              </div>
                              {transfer ? (
                                <p className={styles.c028}>
                                  {transferScheduleLabel(transfer)}
                                  {row.transferCompleted ? ` · confirmed ${toDateLabel(row.displayDate)}` : ""}
                                </p>
                              ) : projection?.reason ? (
                                <p className={styles.c028}>{projection.reason}</p>
                              ) : null}
                            </div>
                          </td>
                          <td className={cn(styles.c008, amountTone)}>
                            {row.displayDirection === "positive" ? "+" : row.displayDirection === "negative" ? "-" : ""}
                            {currency.format(row.displayAmount)}
                          </td>
                          <td className={styles.c059}>
                            <StatusBadge status={row.displayStatus} />
                          </td>
                          <td className={styles.c059}>
                            {typeof row.displayBalance === "number" ? currency.format(row.displayBalance) : <span className={styles.c007}>-</span>}
                          </td>
                          <td className={styles.c062}>
                            {inlineAction || options.length > 0 ? (
                              <div className={styles.c098}>
                                {inlineAction ? (
                                  <Button type="button" size="sm" variant="outline" onClick={inlineAction.onClick}>
                                    {inlineAction.label}
                                  </Button>
                                ) : null}
                                {options.length > 0 ? (
                                  <Dropdown
                                    className={styles.c063}
                                    buttonClassName={styles.c064}
                                    displayValue={<IconDots size={16} />}
                                    ariaLabel="Planning cash flow actions"
                                    position="right"
                                    hideCaret
                                    showCheckIcon={false}
                                    value={null}
                                    options={options}
                                    onChange={(value) => {
                                      const action = String(value);
                                      if (projection) {
                                        if (action === "confirm") {
                                          void openPaymentModal(projection);
                                          return;
                                        }
                                        if (action === "undo") {
                                          void handleMarkUnpaid(projection);
                                        }
                                        return;
                                      }
                                      if (plannedIncome) {
                                        if (action === "edit") {
                                          openEntryEdit(plannedIncome);
                                          return;
                                        }
                                        if (action === "remove") {
                                          void handleDeleteEntry(plannedIncome.id);
                                        }
                                        return;
                                      }
                                      if (confirmedIncome) {
                                        if (action === "edit") {
                                          openIncomeEdit(confirmedIncome);
                                          return;
                                        }
                                        if (action === "remove") {
                                          void handleDeleteIncome(confirmedIncome.id);
                                        }
                                        return;
                                      }
                                      if (outcome) {
                                        if (action === "edit") {
                                          openOutcomeEdit(outcome);
                                          return;
                                        }
                                        if (action === "remove") {
                                          void handleDeleteOutcome(outcome.id);
                                        }
                                        return;
                                      }
                                      if (transfer) {
                                        if (action === "confirm") {
                                          openTransferExecutionModal({
                                            transfer,
                                            occurrenceKey: row.transferOccurrenceKey || buildFinanceTransferOccurrenceKey(transfer.id, row.transferScheduledDate || row.displayDate),
                                            scheduledDate: row.transferScheduledDate || row.displayDate,
                                            actualDate: row.displayDate,
                                            actualAmount: row.displayAmount,
                                          });
                                          return;
                                        }
                                        if (action === "undo") {
                                          void handleUndoTransferExecution(row.transferOccurrenceKey || buildFinanceTransferOccurrenceKey(transfer.id, row.transferScheduledDate || row.displayDate));
                                          return;
                                        }
                                        if (action === "edit") {
                                          openTransferEdit(transfer);
                                          return;
                                        }
                                        if (action === "remove") {
                                          void handleDeleteTransfer(transfer.id);
                                        }
                                      }
                                    }}
                                  />
                                ) : null}
                              </div>
                            ) : (
                              <span className={styles.c007}>-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            <TablePagination
              page={plannedCashFlowPage.currentPage}
              totalPages={plannedCashFlowPage.totalPages}
              totalItems={plannedCashFlowPage.totalItems}
              rangeStart={plannedCashFlowPage.rangeStart}
              rangeEnd={plannedCashFlowPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("planned-cash-flow", page)}
            />
          </Panel>
        )}

        {activeScreen === "scenario-horizon" && (
          <Panel title="Scenario and horizon" subtitle="Advanced controls for the active planning scenario">
            <div className={cn("grid grid-cols-1 md:grid-cols-2", styles.c043)}>
              <Field label="Active scenario">
                <Dropdown
                  value={indexDoc.payload.activeVersionId}
                  onChange={(value) => void handleSwitchVersion(String(value))}
                  options={indexDoc.payload.versions.map((version) => ({
                    value: version.id,
                    label: version.name,
                  }))}
                />
              </Field>
              <Field label="Planning horizon">
                <Dropdown
                  value={indexDoc.payload.visualHorizonMonths}
                  onChange={(value) => void handleApplyHorizon(Number.parseInt(String(value), 10))}
                  options={[3, 6, 12, 24, 36, 48, 60].map((option) => ({
                    value: option,
                    label: `${option} months`,
                  }))}
                />
              </Field>
            </div>
            <div className={styles.c042}>
              <Button type="button" variant="outline" onClick={() => { setVersionNameInput(""); setActiveModal("versionCreate"); }}>
                New scenario
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleDeleteVersion()}
                disabled={activeVersion?.id === indexDoc.payload.defaultVersionId}
              >
                Delete scenario
              </Button>
            </div>
          </Panel>
        )}

        {activeScreen === "spaces" && (
          <Panel title="Spaces" subtitle="Use spaces as a light classification layer without splitting cash yet">
            <div className={styles.c053}>
              <table className={styles.c054}>
                <thead>
                  <tr className={styles.c055}>
                    <th className={styles.c009}>Space</th>
                    <th className={styles.c009}>Default</th>
                    <th className={styles.c009}>Active</th>
                  </tr>
                </thead>
                <tbody>
                  {spacesPage.pageRows.map((space) => (
                    <tr key={space.id} className={styles.c067}>
                      <td className={styles.c009}>
                        <div className={styles.c070}>
                          <span className={styles.c071} style={{ backgroundColor: space.color }} />
                          <div className={styles.c060}>
                            <p className={styles.c061}>{space.name}</p>
                            <p className={styles.c028}>{space.id}</p>
                          </div>
                        </div>
                      </td>
                      <td className={styles.c009}>
                        <Button
                          type="button"
                          size="sm"
                          variant={defaultSpaceId === space.id ? "default" : "outline"}
                          onClick={() => void handleSetDefaultSpace(space.id)}
                        >
                          {defaultSpaceId === space.id ? "Default" : "Set default"}
                        </Button>
                      </td>
                      <td className={styles.c009}>
                        <Switch
                          checked={space.active}
                          onCheckedChange={(checked) => void handleToggleSpace(space.id, checked)}
                          aria-label={`Toggle ${space.name} space`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={spacesPage.currentPage}
              totalPages={spacesPage.totalPages}
              totalItems={spacesPage.totalItems}
              rangeStart={spacesPage.rangeStart}
              rangeEnd={spacesPage.rangeEnd}
              onPageChange={(page) => handleTablePageChange("spaces", page)}
            />
          </Panel>
        )}

        {activeScreen === "cost-centers" && (
          <Panel title="Cost centers" subtitle="Operational categories used across income, bills, expenses, and reserves">
            <div className={styles.c023}>
              <div className={cn("grid grid-cols-1 sm:grid-cols-[1fr_auto]", styles.c052)}>
                <Input
                  placeholder="New cost center name"
                  value={newCostCenterName}
                  onChange={(event) => setNewCostCenterName(event.target.value)}
                />
                <Button type="button" onClick={() => void handleCreateCostCenter()}>Add center</Button>
              </div>
              <div className={styles.c053}>
                <table className={styles.c054}>
                  <thead>
                    <tr className={styles.c055}>
                      <th className={styles.c009}>Center</th>
                      <th className={styles.c009}>Used in</th>
                      <th className={styles.c056}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {costCentersPage.pageRows.map((center) => (
                      <tr key={center.id} className={styles.c067}>
                        <td className={styles.c009}>
                          {editingCostCenterId === center.id ? (
                            <Input
                              value={editingCostCenterName}
                              onChange={(event) => setEditingCostCenterName(event.target.value)}
                              placeholder="Cost center name"
                            />
                          ) : (
                            <div className={styles.c025}>
                              <p className={styles.c011}>{center.name}</p>
                            </div>
                          )}
                        </td>
                        <td className={styles.c009}>{integer.format(financeCostCenterUsage.get(center.id) ?? 0)} item(s)</td>
                        <td className={styles.c009}>
                          <div className={styles.c072}>
                            {editingCostCenterId === center.id ? (
                              <>
                                <Button type="button" size="sm" onClick={() => void handleApplyCostCenterRename()}>Save</Button>
                                <Button type="button" size="sm" variant="outline" onClick={() => { setEditingCostCenterId(""); setEditingCostCenterName(""); }}>
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button type="button" size="sm" variant="outline" onClick={() => handleStartCostCenterRename(center)}>Rename</Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void handleDeleteCostCenter(center.id)}
                                  disabled={financeCostCenters.length <= 1}
                                >
                                  Delete
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <TablePagination
                page={costCentersPage.currentPage}
                totalPages={costCentersPage.totalPages}
                totalItems={costCentersPage.totalItems}
                rangeStart={costCentersPage.rangeStart}
                rangeEnd={costCentersPage.rangeEnd}
                onPageChange={(page) => handleTablePageChange("cost-centers", page)}
              />
            </div>
          </Panel>
        )}

        {activeScreen === "import" && (
          <Panel title="Import" subtitle="Bring data from the legacy JSON reference when needed">
            <div className={styles.c042}>
              <Button type="button" onClick={() => setActiveModal("importJson")}>Import reference JSON</Button>
            </div>
          </Panel>
        )}
          </section>
        </div>
      </div>

      <ContextMenu
        state={contextMenuState}
        onClose={closeContextMenu}
        onSelect={handleFinancesContextAction}
      />

      <AddonModal open={activeModal === "balance"} title="Account base snapshot" onClose={() => setActiveModal(null)} size="sm">
        <div className={cn("grid grid-cols-1", styles.c052)}>
          <Field label="Account">
            <Dropdown
              value={balanceForm.accountId}
              onChange={(value) => {
                const nextAccountId = String(value);
                const nextAccount = financeAccountMap.get(nextAccountId);
                setBalanceForm((prev) => ({
                  ...prev,
                  accountId: nextAccountId,
                  amount: String(nextAccount?.openingBalance ?? prev.amount),
                  date: nextAccount?.balanceDate ?? prev.date,
                }));
              }}
              options={financeAccountOptions}
            />
          </Field>
          <Field label="Snapshot date">
            <Input
              type="date"
              value={balanceForm.date}
              onChange={(event) => setBalanceForm((prev) => ({ ...prev, date: event.target.value }))}
            />
          </Field>
          <Field label="Snapshot amount">
            <Input
              type="number"
              step="0.01"
              placeholder="Snapshot amount"
              value={balanceForm.amount}
              onChange={(event) => setBalanceForm((prev) => ({ ...prev, amount: event.target.value }))}
            />
          </Field>
        </div>
        <ModalActions
          onCancel={() => setActiveModal(null)}
          onConfirm={() => void handleApplyBalance()}
          confirmLabel="Apply"
        />
      </AddonModal>

      <AddonModal open={activeModal === "reconcile"} title="Reconcile account" onClose={() => setActiveModal(null)} size="sm">
        <div className={cn("grid grid-cols-1", styles.c052)}>
          <Field label="Account">
            <Dropdown
              value={reconcileForm.accountId}
              onChange={(value) => {
                const nextAccountId = String(value);
                setReconcileForm((prev) => ({
                  ...prev,
                  accountId: nextAccountId,
                  amount: String(accountCurrentBalanceMap.get(nextAccountId) ?? financeAccountMap.get(nextAccountId)?.openingBalance ?? 0),
                }));
              }}
              options={financeAccountOptions}
            />
          </Field>
          <Field label="Expected balance">
            <div className={styles.c073}>{currency.format(reconciliationExpectedBalance)}</div>
          </Field>
          <Field label="Reconciliation date">
            <Input
              type="date"
              value={reconcileForm.date}
              onChange={(event) => setReconcileForm((prev) => ({ ...prev, date: event.target.value }))}
            />
          </Field>
          <Field label="Actual balance">
            <Input
              type="number"
              step="0.01"
              placeholder="Actual balance"
              value={reconcileForm.amount}
              onChange={(event) => setReconcileForm((prev) => ({ ...prev, amount: event.target.value }))}
            />
          </Field>
          <Field label="Difference">
            <div className={cn(styles.c073, reconciliationDelta > 0 ? styles.c005 : reconciliationDelta < 0 ? styles.c006 : styles.c007)}>
              {reconciliationDelta > 0 ? "+" : reconciliationDelta < 0 ? "-" : ""}
              {currency.format(Math.abs(reconciliationDelta))}
            </div>
          </Field>
          <p className={styles.c017}>
            Reconciliation resets the account base snapshot to the selected date. Posted rows before that date stop affecting the running balance.
          </p>
        </div>
        <ModalActions
          onCancel={() => setActiveModal(null)}
          onConfirm={() => void handleApplyReconciliation()}
          confirmLabel="Apply reconciliation"
        />
      </AddonModal>

      <AddonModal open={activeModal === "entry"} title={entryEditId ? "Edit expected income" : "New expected income"} onClose={() => setActiveModal(null)}>
        <div className={cn("grid grid-cols-1 sm:grid-cols-2", styles.c052)}>
          <Field label="Source" className="sm:col-span-2">
            <Input className="sm:col-span-2" placeholder="Income source" value={entryForm.name} onChange={(event) => setEntryForm((prev) => ({ ...prev, name: event.target.value }))} />
          </Field>
          <Field label="Amount">
            <Input type="number" step="0.01" placeholder="Amount" value={entryForm.amount} onChange={(event) => setEntryForm((prev) => ({ ...prev, amount: event.target.value }))} />
          </Field>
          <Field label="Cost center">
            <Dropdown
              value={entryForm.type}
              onChange={(value) => setEntryForm((prev) => ({ ...prev, type: String(value) as FinanceEntryItem["type"] }))}
              options={financeCostCenterOptions}
            />
          </Field>
          <Field label="Space">
            <Dropdown
              value={entryForm.spaceId}
              onChange={(value) => {
                const nextSpaceId = String(value);
                setEntryForm((prev) => ({
                  ...prev,
                  spaceId: nextSpaceId,
                  accountId: resolveAccountForSpace(nextSpaceId),
                }));
              }}
              options={financeSpaceOptions}
            />
          </Field>
          <Field label="Account">
            <Dropdown
              value={entryForm.accountId}
              onChange={(value) => setEntryForm((prev) => ({ ...prev, accountId: String(value) }))}
              options={accountOptionsForSpace(entryForm.spaceId)}
            />
          </Field>
          <Field label="Frequency">
            <Dropdown
              value={entryForm.frequency}
              onChange={(value) => setEntryForm((prev) => ({ ...prev, frequency: String(value) as FinanceFrequency }))}
              options={[
                { value: "mensal", label: "Monthly" },
                { value: "pontual", label: "One-time" },
              ]}
            />
          </Field>
          {entryForm.frequency === "mensal" ? (
            <>
              <Field label="Day of month">
                <Input type="number" min={1} max={31} placeholder="Day of month" value={entryForm.day} onChange={(event) => setEntryForm((prev) => ({ ...prev, day: event.target.value }))} />
              </Field>
              <Field label="Start date">
                <Input type="date" value={entryForm.startDate} onChange={(event) => setEntryForm((prev) => ({ ...prev, startDate: event.target.value }))} />
              </Field>
            </>
          ) : (
            <Field label="Date" className="sm:col-span-2">
              <Input className="sm:col-span-2" type="date" value={entryForm.date} onChange={(event) => setEntryForm((prev) => ({ ...prev, date: event.target.value }))} />
            </Field>
          )}
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleSaveEntry()} confirmLabel={entryEditId ? "Update" : "Save"} />
      </AddonModal>

      <AddonModal
        open={activeModal === "income"}
        title={incomeEditId ? "Edit confirmed income" : incomeForm.plannedEntryId ? "Confirm planned income" : "New confirmed income"}
        onClose={() => setActiveModal(null)}
        size="sm"
      >
        <div className={cn("grid grid-cols-1", styles.c052)}>
          <Field label="Source">
            <Input placeholder="Source" value={incomeForm.source} onChange={(event) => setIncomeForm((prev) => ({ ...prev, source: event.target.value }))} />
          </Field>
          <Field label="Space">
            <Dropdown
              value={incomeForm.spaceId}
              onChange={(value) => {
                const nextSpaceId = String(value);
                setIncomeForm((prev) => ({
                  ...prev,
                  spaceId: nextSpaceId,
                  accountId: resolveAccountForSpace(nextSpaceId),
                }));
              }}
              options={financeSpaceOptions}
            />
          </Field>
          <Field label="Account">
            <Dropdown
              value={incomeForm.accountId}
              onChange={(value) => setIncomeForm((prev) => ({ ...prev, accountId: String(value) }))}
              options={accountOptionsForSpace(incomeForm.spaceId)}
            />
          </Field>
          <Field label="Date">
            <Input type="date" value={incomeForm.date} onChange={(event) => setIncomeForm((prev) => ({ ...prev, date: event.target.value }))} />
          </Field>
          <Field label="Amount">
            <Input type="number" step="0.01" placeholder="Amount" value={incomeForm.amount} onChange={(event) => setIncomeForm((prev) => ({ ...prev, amount: event.target.value }))} />
          </Field>
        </div>
        <ModalActions
          onCancel={() => setActiveModal(null)}
          onConfirm={() => void handleSaveIncome()}
          confirmLabel={incomeEditId ? "Update" : incomeForm.plannedEntryId ? "Confirm income" : "Save"}
        />
      </AddonModal>

      <AddonModal open={activeModal === "outcome"} title={outcomeEditId ? "Edit expense" : "New expense"} onClose={() => setActiveModal(null)} size="sm">
        <div className={cn("grid grid-cols-1", styles.c052)}>
          <Field label="Description">
            <Input placeholder="Description" value={outcomeForm.name} onChange={(event) => setOutcomeForm((prev) => ({ ...prev, name: event.target.value }))} />
          </Field>
          <Field label="Date">
            <Input type="date" value={outcomeForm.date} onChange={(event) => setOutcomeForm((prev) => ({ ...prev, date: event.target.value }))} />
          </Field>
          <Field label="Cost center">
            <Dropdown
              value={outcomeForm.type}
              onChange={(value) => setOutcomeForm((prev) => ({ ...prev, type: String(value) }))}
              options={financeCostCenterOptions}
            />
          </Field>
          <Field label="Space">
            <Dropdown
              value={outcomeForm.spaceId}
              onChange={(value) => {
                const nextSpaceId = String(value);
                setOutcomeForm((prev) => ({
                  ...prev,
                  spaceId: nextSpaceId,
                  accountId: resolveAccountForSpace(nextSpaceId),
                }));
              }}
              options={financeSpaceOptions}
            />
          </Field>
          <Field label="Account">
            <Dropdown
              value={outcomeForm.accountId}
              onChange={(value) => setOutcomeForm((prev) => ({ ...prev, accountId: String(value) }))}
              options={accountOptionsForSpace(outcomeForm.spaceId)}
            />
          </Field>
          <Field label="Amount">
            <Input type="number" step="0.01" placeholder="Amount" value={outcomeForm.amount} onChange={(event) => setOutcomeForm((prev) => ({ ...prev, amount: event.target.value }))} />
          </Field>
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleSaveOutcome()} confirmLabel={outcomeEditId ? "Update" : "Save"} />
      </AddonModal>

      <AddonModal open={activeModal === "rule"} title={ruleEditId ? "Edit bill rule" : "New bill rule"} onClose={() => setActiveModal(null)}>
        <div className={cn("grid grid-cols-1 sm:grid-cols-2", styles.c052)}>
          <Field label="Rule mode">
            <Dropdown
              value={ruleForm.mode}
              onChange={(value) => setRuleForm((prev) => ({ ...prev, mode: String(value) as FinanceFrequency }))}
              options={[
                { value: "mensal", label: "Monthly" },
                { value: "pontual", label: "One-time" },
              ]}
            />
          </Field>
          <Field label="Cost center">
            <Dropdown
              value={ruleForm.type}
              onChange={(value) => setRuleForm((prev) => ({ ...prev, type: String(value) }))}
              options={financeCostCenterOptions}
            />
          </Field>
          <Field label="Space">
            <Dropdown
              value={ruleForm.spaceId}
              onChange={(value) => {
                const nextSpaceId = String(value);
                setRuleForm((prev) => ({
                  ...prev,
                  spaceId: nextSpaceId,
                  accountId: resolveAccountForSpace(nextSpaceId),
                }));
              }}
              options={financeSpaceOptions}
            />
          </Field>
          <Field label="Account">
            <Dropdown
              value={ruleForm.accountId}
              onChange={(value) => setRuleForm((prev) => ({ ...prev, accountId: String(value) }))}
              options={accountOptionsForSpace(ruleForm.spaceId)}
            />
          </Field>
          <Field label="Bill / description" className="sm:col-span-2">
            <Input
              placeholder="Bill / description"
              value={ruleForm.item}
              onChange={(event) => setRuleForm((prev) => ({ ...prev, item: event.target.value }))}
            />
          </Field>
          <Field label="Amount">
            <Input
              type="number"
              step="0.01"
              placeholder="Amount"
              value={ruleForm.value}
              onChange={(event) => setRuleForm((prev) => ({ ...prev, value: event.target.value }))}
            />
          </Field>
          <Field label="Priority (1-10)">
            <Input
              type="number"
              min={1}
              max={10}
              placeholder="Priority (1-10)"
              value={ruleForm.priority}
              onChange={(event) => setRuleForm((prev) => ({ ...prev, priority: event.target.value }))}
            />
          </Field>
          <Field label="Max delay (months)">
            <Input
              type="number"
              min={0}
              max={24}
              placeholder="Max delay (months)"
              value={ruleForm.maxDelayMonths}
              onChange={(event) => setRuleForm((prev) => ({ ...prev, maxDelayMonths: event.target.value }))}
            />
          </Field>
          <Field label="Late fee (%)">
            <Input
              type="number"
              step="0.01"
              min={0}
              placeholder="Late fee (%)"
              value={ruleForm.lateFinePercent}
              onChange={(event) => setRuleForm((prev) => ({ ...prev, lateFinePercent: event.target.value }))}
            />
          </Field>
          <Field label="Late interest (% month)">
            <Input
              type="number"
              step="0.01"
              min={0}
              placeholder="Late interest (% month)"
              value={ruleForm.lateInterestMonthlyPercent}
              onChange={(event) => setRuleForm((prev) => ({ ...prev, lateInterestMonthlyPercent: event.target.value }))}
            />
          </Field>
          {ruleForm.mode === "mensal" ? (
            <>
              <Field label="Day of month">
                <Input
                  type="number"
                  min={1}
                  max={31}
                  placeholder="Day of month"
                  value={ruleForm.day}
                  onChange={(event) => setRuleForm((prev) => ({ ...prev, day: event.target.value }))}
                />
              </Field>
              <Field label="Start date">
                <Input
                  type="date"
                  value={ruleForm.startDate}
                  onChange={(event) => setRuleForm((prev) => ({ ...prev, startDate: event.target.value }))}
                />
              </Field>
              <Field label="End date (optional)" className="sm:col-span-2">
                <Input
                  type="date"
                  value={ruleForm.endDate}
                  onChange={(event) => setRuleForm((prev) => ({ ...prev, endDate: event.target.value }))}
                />
              </Field>
            </>
          ) : (
            <Field label="Due date" className="sm:col-span-2">
              <Input
                type="date"
                value={ruleForm.date}
                onChange={(event) => setRuleForm((prev) => ({ ...prev, date: event.target.value }))}
              />
            </Field>
          )}
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleSaveRule()} confirmLabel={ruleEditId ? "Update" : "Save"} />
      </AddonModal>

      <AddonModal open={activeModal === "fund"} title={fundEditId ? "Edit reserve" : "New reserve"} onClose={() => setActiveModal(null)}>
        <div className={cn("grid grid-cols-1 sm:grid-cols-2", styles.c052)}>
          <Field label="Reserve name" className="sm:col-span-2">
            <Input className="sm:col-span-2" placeholder="Reserve description" value={fundForm.name} onChange={(event) => setFundForm((prev) => ({ ...prev, name: event.target.value }))} />
          </Field>
          <Field label="Target amount">
            <Input type="number" step="0.01" placeholder="Target amount" value={fundForm.targetAmount} onChange={(event) => setFundForm((prev) => ({ ...prev, targetAmount: event.target.value }))} />
          </Field>
          <Field label="Already saved">
            <Input type="number" step="0.01" placeholder="Already saved" value={fundForm.savedAmount} onChange={(event) => setFundForm((prev) => ({ ...prev, savedAmount: event.target.value }))} />
          </Field>
          <Field label="Start date">
            <Input type="date" value={fundForm.startDate} onChange={(event) => setFundForm((prev) => ({ ...prev, startDate: event.target.value }))} />
          </Field>
          <Field label="Due date">
            <Input type="date" value={fundForm.dueDate} onChange={(event) => setFundForm((prev) => ({ ...prev, dueDate: event.target.value }))} />
          </Field>
          <Field label="Cost center">
            <Dropdown
              value={fundForm.type}
              onChange={(value) => setFundForm((prev) => ({ ...prev, type: String(value) }))}
              options={financeCostCenterOptions}
            />
          </Field>
          <Field label="Space">
            <Dropdown
              value={fundForm.spaceId}
              onChange={(value) => {
                const nextSpaceId = String(value);
                setFundForm((prev) => ({
                  ...prev,
                  spaceId: nextSpaceId,
                  accountId: resolveAccountForSpace(nextSpaceId),
                }));
              }}
              options={financeSpaceOptions}
            />
          </Field>
          <Field label="Account">
            <Dropdown
              value={fundForm.accountId}
              onChange={(value) => setFundForm((prev) => ({ ...prev, accountId: String(value) }))}
              options={accountOptionsForSpace(fundForm.spaceId)}
            />
          </Field>
          <Field label="Priority">
            <Input type="number" min={1} max={10} placeholder="Priority" value={fundForm.priority} onChange={(event) => setFundForm((prev) => ({ ...prev, priority: event.target.value }))} />
          </Field>
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleSaveFund()} confirmLabel={fundEditId ? "Update" : "Save"} />
      </AddonModal>

      <AddonModal open={activeModal === "transfer"} title={transferEditId ? "Edit transfer" : "New transfer"} onClose={() => setActiveModal(null)} size="sm">
        <div className={cn("grid grid-cols-1", styles.c052)}>
          <Field label="From account">
            <Dropdown
              value={transferForm.fromAccountId}
              onChange={(value) => {
                const nextFromAccountId = String(value);
                setTransferForm((prev) => ({
                  ...prev,
                  fromAccountId: nextFromAccountId,
                  toAccountId: prev.toAccountId === nextFromAccountId
                    ? financeAccounts.find((item) => item.id !== nextFromAccountId)?.id ?? prev.toAccountId
                    : prev.toAccountId,
                }));
              }}
              options={financeAccountOptions}
            />
          </Field>
          <Field label="To account">
            <Dropdown
              value={transferForm.toAccountId}
              onChange={(value) => setTransferForm((prev) => ({ ...prev, toAccountId: String(value) }))}
              options={financeAccountOptions.filter((item) => item.value !== transferForm.fromAccountId)}
            />
          </Field>
          <Field label="Transfer type">
            <Dropdown
              value={transferForm.frequency}
              onChange={(value) => {
                const nextFrequency = String(value) === "mensal" ? "mensal" : "pontual";
                setTransferForm((prev) => ({
                  ...prev,
                  frequency: nextFrequency,
                  startDate: prev.startDate || prev.date || todayIso(),
                  date: prev.date || prev.startDate || todayIso(),
                  endDate: nextFrequency === "mensal" ? prev.endDate : "",
                }));
              }}
              options={transferFrequencyOptions}
            />
          </Field>
          {transferForm.frequency === "mensal" ? (
            <>
              <Field label="Day of month">
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={transferForm.day}
                  onChange={(event) => setTransferForm((prev) => ({ ...prev, day: event.target.value }))}
                />
              </Field>
              <Field label="Starts on">
                <Input
                  type="date"
                  value={transferForm.startDate}
                  onChange={(event) => setTransferForm((prev) => ({ ...prev, startDate: event.target.value }))}
                />
              </Field>
              <Field label="Ends on">
                <Input
                  type="date"
                  value={transferForm.endDate}
                  onChange={(event) => setTransferForm((prev) => ({ ...prev, endDate: event.target.value }))}
                />
              </Field>
            </>
          ) : (
            <Field label="Date">
              <Input
                type="date"
                value={transferForm.date}
                onChange={(event) => setTransferForm((prev) => ({ ...prev, date: event.target.value }))}
              />
            </Field>
          )}
          <Field label="Amount">
            <Input
              type="number"
              step="0.01"
              placeholder="Amount"
              value={transferForm.amount}
              onChange={(event) => setTransferForm((prev) => ({ ...prev, amount: event.target.value }))}
            />
          </Field>
          <Field label="Note">
            <Input
              placeholder="Optional note"
              value={transferForm.note}
              onChange={(event) => setTransferForm((prev) => ({ ...prev, note: event.target.value }))}
            />
          </Field>
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleSaveTransfer()} confirmLabel={transferEditId ? "Update" : "Save"} />
      </AddonModal>

      <AddonModal
        open={activeModal === "transferConfirm"}
        title="Confirm transfer"
        onClose={() => {
          setActiveModal(null);
          setTransferExecutionTarget(null);
        }}
        size="sm"
      >
        <div className={cn("grid grid-cols-1", styles.c052)}>
          <Field label="Route">
            <div className={styles.c073}>
              {transferExecutionTarget
                ? `${recordAccountLabel(transferExecutionTarget.fromAccountId)} -> ${recordAccountLabel(transferExecutionTarget.toAccountId)}`
                : "-"}
            </div>
          </Field>
          <Field label="Scheduled date">
            <div className={styles.c073}>
              {transferExecutionTarget ? toDateLabel(transferExecutionTarget.scheduledDate) : "-"}
            </div>
          </Field>
          <Field label="Actual date">
            <Input
              type="date"
              value={transferExecutionDateInput}
              onChange={(event) => setTransferExecutionDateInput(event.target.value)}
            />
          </Field>
          <Field label="Actual amount">
            <Input
              type="number"
              step="0.01"
              value={transferExecutionAmountInput}
              onChange={(event) => setTransferExecutionAmountInput(event.target.value)}
            />
          </Field>
        </div>
        <ModalActions
          onCancel={() => {
            setActiveModal(null);
            setTransferExecutionTarget(null);
          }}
          onConfirm={() => void handleConfirmTransferExecution()}
          confirmLabel="Confirm transfer"
        />
      </AddonModal>

      <AddonModal open={activeModal === "account"} title={accountEditId ? "Edit account" : "New account"} onClose={() => setActiveModal(null)} size="sm">
        <div className={cn("grid grid-cols-1", styles.c052)}>
          <Field label="Account name">
            <Input
              placeholder="Account name"
              value={accountForm.name}
              onChange={(event) => setAccountForm((prev) => ({ ...prev, name: event.target.value }))}
            />
          </Field>
          <Field label="Space">
            <Dropdown
              value={accountForm.spaceId}
              onChange={(value) => setAccountForm((prev) => ({ ...prev, spaceId: String(value) }))}
              options={financeSpaceOptions}
            />
          </Field>
          <Field label="Base snapshot amount">
            <Input
              type="number"
              step="0.01"
              placeholder="Base snapshot amount"
              value={accountForm.openingBalance}
              onChange={(event) => setAccountForm((prev) => ({ ...prev, openingBalance: event.target.value }))}
            />
          </Field>
          <Field label="Snapshot date">
            <Input
              type="date"
              value={accountForm.balanceDate}
              onChange={(event) => setAccountForm((prev) => ({ ...prev, balanceDate: event.target.value }))}
            />
          </Field>
          <Field label="Active">
            <Switch
              checked={accountForm.active}
              onCheckedChange={(checked) => setAccountForm((prev) => ({ ...prev, active: checked }))}
              aria-label="Toggle account active status"
            />
          </Field>
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleSaveAccount()} confirmLabel={accountEditId ? "Update" : "Create"} />
      </AddonModal>

      <AddonModal open={activeModal === "versionCreate"} title="New scenario" onClose={() => setActiveModal(null)} size="sm">
        <div className={cn("grid grid-cols-1", styles.c052)}>
          <Field label="Scenario name">
            <Input
              placeholder="Example: April scenario"
              value={versionNameInput}
              onChange={(event) => setVersionNameInput(event.target.value)}
            />
          </Field>
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleCreateVersion()} confirmLabel="Create scenario" />
      </AddonModal>

      <AddonModal open={activeModal === "importJson"} title="Import reference JSON" onClose={() => setActiveModal(null)} size="md">
        <div className={styles.c023}>
          <p className={styles.c017}>
            Select a JSON file compatible with `paymentEvents`, `entries`, `sinkingFunds`, and `projection` blocks.
          </p>
          <Input
            className={styles.c074}
            type="file"
            accept=".json,application/json"
            onChange={(event: ChangeEvent<HTMLInputElement>) => setImportFile(event.target.files?.[0] ?? null)}
          />
          {importFile && (
            <p className={styles.c028}>
              Selected file: {importFile.name}
            </p>
          )}
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleImportReference()} confirmLabel="Import" />
      </AddonModal>

      <AddonModal open={activeModal === "payment"} title="Confirm payment" onClose={() => setActiveModal(null)}>
        <div className={styles.c023}>
          {paymentTarget && (
            <div className={styles.c075}>
              <p className={styles.c011}>{paymentTarget.item}</p>
              <p className={styles.c007}>Due date: {toDateLabel(paymentTarget.dueDate)} · Planned amount: {currency.format(paymentTarget.amount)}</p>
            </div>
          )}
          <div className={cn("grid grid-cols-1 sm:grid-cols-2", styles.c052)}>
            <Field label="Actual paid amount">
              <Input
                type="number"
                step="0.01"
                value={paymentAmountInput}
                onChange={(event) => setPaymentAmountInput(event.target.value)}
                placeholder="Actual paid amount"
              />
            </Field>
            <Field label="Payment date">
              <Input
                type="date"
                value={paymentDateInput}
                onChange={(event) => setPaymentDateInput(event.target.value)}
              />
            </Field>
            <Field label="Account">
              <Dropdown
                value={paymentAccountId}
                onChange={(value) => setPaymentAccountId(String(value))}
                options={accountOptionsForSpace(paymentTarget ? resolveProjectionSpaceId(paymentTarget) : defaultSpaceId)}
              />
            </Field>
            <Field label="Receipt attachment (optional)" className="sm:col-span-2">
              <Input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(event) => setPaymentFile(event.target.files?.[0] ?? null)}
              />
            </Field>
          </div>
        </div>
        <ModalActions onCancel={() => setActiveModal(null)} onConfirm={() => void handleConfirmPayment()} confirmLabel="Confirm payment" />
      </AddonModal>
    </>
  );
}

function Panel({ title, subtitle, action, children }: { title: string; subtitle: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.c076}>
      <div className={styles.c077}>
        <div className={styles.c025}>
          <h3 className={styles.c078}>{title}</h3>
          <p className={styles.c017}>{subtitle}</p>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function TablePagination({
  page,
  totalPages,
  totalItems,
  rangeStart,
  rangeEnd,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  rangeStart: number;
  rangeEnd: number;
  onPageChange: (page: number) => void;
}) {
  if (totalItems <= FINANCE_TABLE_PAGE_SIZE) return null;

  return (
    <div className={styles.c099}>
      <p className={styles.c100}>
        Showing {integer.format(rangeStart)}-{integer.format(rangeEnd)} of {integer.format(totalItems)}
      </p>
      <div className={styles.c101}>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
        >
          Previous
        </Button>
        <span className={styles.c100}>
          Page {integer.format(page)} of {integer.format(totalPages)}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

function Field({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn(styles.c013, className).trim()}>
      <span>{label}</span>
      {children}
    </div>
  );
}

function TimelineKindBadge({ kind }: { kind: PlannedTimelineRow["itemKind"] }) {
  const config =
    kind === "income"
      ? { label: "Income", className: styles.c082 }
    : kind === "expense"
        ? { label: "Expense", className: styles.c083 }
      : kind === "transfer"
        ? { label: "Transfer", className: styles.c084 }
      : kind === "reserve"
          ? { label: "Reserve", className: styles.c084 }
          : { label: "Bill", className: styles.c085 };

  return (
    <span className={cn(styles.c014, config.className)}>
      {config.label}
    </span>
  );
}

function SpaceBadge({ label, color }: { label: string; color: string }) {
  return (
    <span className={styles.c086}>
      <span className={styles.c087} style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}

function StatusBadge({ status }: { status: FinanceStatusBadge }) {
  const className =
    status === "income-confirmed" || status === "pago"
      ? styles.c082
    : status === "income-planned"
        ? styles.c082
      : status === "transfer"
        ? styles.c084
      : status === "scheduled"
        ? styles.c084
      : status === "pendente"
        ? styles.c088
      : status === "remanejado"
        ? styles.c088
      : status === "nao-resolvido"
        ? styles.c083
        : styles.c084;

  return (
    <span className={cn(styles.c015, className)}>
      {projectionStatusLabel(status)}
    </span>
  );
}

function ModalActions({ onCancel, onConfirm, confirmLabel }: { onCancel: () => void; onConfirm: () => void; confirmLabel: string }) {
  return (
    <div className={styles.c089}>
      <Button type="button" onClick={onConfirm}>{confirmLabel}</Button>
      <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
    </div>
  );
}
