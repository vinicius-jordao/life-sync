import { buildProjection } from "@/features/finances/planner";
import type {
  FinanceAccount,
  FinanceCostCenter,
  FinanceEntryItem,
  FinanceExpenseType,
  FinanceOneTimeRule,
  FinanceRecordType,
  FinanceSpace,
  FinanceStateV2,
  FinanceVersionIndexV2,
} from "@/features/finances/types";
import {
  buildBalanceBaseFromAccounts,
  clampPriority,
  createDefaultFinanceAccounts,
  createDefaultFinanceCostCenters,
  createDefaultFinanceSpaces,
  ensureFinanceCostCenters,
  ensureFinanceSpaces,
  monthFromDate,
  monthKey,
  normalizeExpenseType,
  normalizeSpaceId,
  nowIso,
  todayIso,
  toNumber,
  uid,
} from "@/features/finances/utils";

export const LEGACY_STORAGE_KEY = "lifehub-finances-v1";
const DEFAULT_SPACE_ID = "personal";

function normalizeType(raw: unknown): FinanceRecordType {
  return normalizeExpenseType(String(raw ?? ""));
}

function normalizeExpense(raw: unknown): FinanceExpenseType {
  return normalizeExpenseType(String(raw ?? ""));
}

function ensureIsoDate(raw: unknown, fallback: string) {
  const value = String(raw ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return fallback;
}

export function createDefaultFinanceState(startMonth = monthFromDate(new Date())): FinanceStateV2 {
  const today = todayIso();
  const spaces = createDefaultFinanceSpaces();
  const accounts = createDefaultFinanceAccounts(spaces, today);
  const balanceBase = buildBalanceBaseFromAccounts(accounts, today);
  const skeleton: FinanceStateV2 = {
    schemaVersion: 3,
    financeCostCenters: createDefaultFinanceCostCenters(),
    spaces,
    defaultSpaceId: spaces[0]?.id ?? DEFAULT_SPACE_ID,
    accounts,
    activeScopeId: "all",
    balanceBase,
    entries: {
      items: [],
    },
    confirmedIncomes: [],
    outcomes: [],
    transfers: [],
    transferExecutions: [],
    paymentEvents: {
      monthlyRules: [],
      oneTimeRules: [],
    },
    sinkingFunds: {
      items: [],
    },
    paymentStatus: [],
    projection: {
      startMonth,
      monthsCount: 12,
      minAccumulated: 0,
      capitalNeeded: 0,
      rows: [],
      monthlySeries: [],
      unresolvedItems: [],
      suggestedFunds: [],
      diagnostics: {
        summary: "No planning data available.",
        recurringIncomeMonthly: 0,
        unresolvedCount: 0,
        unresolvedValue: 0,
        capitalNeeded: 0,
        extraMonthlyNeeded: 0,
        minimumMonthlyIncome: 0,
        delayedCount: 0,
        paidCount: 0,
      },
    },
    diagnostics: {
      summary: "No planning data available.",
      recurringIncomeMonthly: 0,
      unresolvedCount: 0,
      unresolvedValue: 0,
      capitalNeeded: 0,
      extraMonthlyNeeded: 0,
      minimumMonthlyIncome: 0,
      delayedCount: 0,
      paidCount: 0,
    },
    updatedAt: nowIso(),
  };

  const projection = buildProjection(skeleton, { startMonth, monthsCount: 12 });
  return {
    ...skeleton,
    projection,
    diagnostics: projection.diagnostics,
  };
}

export function createDefaultVersionIndex(): FinanceVersionIndexV2 {
  const now = nowIso();
  const currentMonth = monthFromDate(new Date());
  return {
    schemaVersion: 2,
    defaultVersionId: "default",
    activeVersionId: "default",
    cardsMonth: currentMonth,
    visualHorizonMonths: 12,
    versions: [
      {
        id: "default",
        name: "Default",
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

type LegacyState = {
  baseBalance?: number;
  incomeRules?: Array<{
    id?: string;
    name?: string;
    amount?: number;
    type?: string;
    frequency?: "mensal" | "pontual";
    day?: number;
    date?: string;
    startDate?: string;
  }>;
  confirmedIncomes?: Array<{
    id?: string;
    source?: string;
    date?: string;
    amount?: number;
  }>;
  outcomes?: Array<{
    id?: string;
    name?: string;
    date?: string;
    type?: string;
    amount?: number;
  }>;
  records?: Array<{
    id?: string;
    item?: string;
    amount?: number;
    type?: string;
    mode?: "mensal" | "pontual";
    priority?: number;
    maxDelayMonths?: number;
    day?: number;
    startDate?: string;
    date?: string;
    paid?: boolean;
  }>;
  funds?: Array<{
    id?: string;
    name?: string;
    target?: number;
    saved?: number;
    startDate?: string;
    dueDate?: string;
    type?: string;
    priority?: number;
  }>;
};

export function migrateLegacyState(raw: unknown): FinanceStateV2 | null {
  if (!raw || typeof raw !== "object") return null;
  const legacy = raw as LegacyState;
  const today = todayIso();
  const startMonth = monthFromDate(new Date());
  const base = createDefaultFinanceState(startMonth);
  const accounts = createDefaultFinanceAccounts(base.spaces ?? createDefaultFinanceSpaces(), today);
  const defaultAccountId = accounts.find((item) => item.spaceId === DEFAULT_SPACE_ID)?.id ?? accounts[0]?.id ?? "";

  const entries: FinanceEntryItem[] = Array.isArray(legacy.incomeRules)
    ? legacy.incomeRules.map((rule) => ({
      id: String(rule.id || uid("entry")),
      name: String(rule.name || "Income"),
      amount: toNumber(rule.amount ?? 0),
      type: normalizeType(rule.type),
      spaceId: DEFAULT_SPACE_ID,
      accountId: defaultAccountId,
      frequency: rule.frequency === "pontual" ? "pontual" : "mensal",
      day: Number.isFinite(rule.day) ? Math.max(1, Math.min(31, Math.round(rule.day as number))) : 10,
      date: ensureIsoDate(rule.date, today),
      startDate: ensureIsoDate(rule.startDate, today),
    }))
    : [];

  const monthlyRules = Array.isArray(legacy.records)
    ? legacy.records
      .filter((record) => record.mode !== "pontual")
      .map((record) => ({
        id: String(record.id || uid("monthly")),
        item: String(record.item || "Bill"),
        value: toNumber(record.amount ?? 0),
        type: normalizeExpense(record.type),
        spaceId: DEFAULT_SPACE_ID,
        accountId: defaultAccountId,
        priority: clampPriority(Number(record.priority ?? 5)),
        maxDelayMonths: Math.max(0, Math.round(Number(record.maxDelayMonths ?? 0))),
        lateFinePercent: 0,
        lateInterestMonthlyPercent: 0,
        day: Number.isFinite(record.day) ? Math.max(1, Math.min(31, Math.round(record.day as number))) : 10,
        startDate: ensureIsoDate(record.startDate, today),
        endDate: "",
      }))
    : [];

  const oneTimeRules: FinanceOneTimeRule[] = Array.isArray(legacy.records)
    ? legacy.records
      .filter((record) => record.mode === "pontual")
      .map((record) => ({
        id: String(record.id || uid("onetime")),
        item: String(record.item || "Bill"),
        value: toNumber(record.amount ?? 0),
        type: normalizeExpense(record.type),
        spaceId: DEFAULT_SPACE_ID,
        accountId: defaultAccountId,
        priority: clampPriority(Number(record.priority ?? 5)),
        maxDelayMonths: Math.max(0, Math.round(Number(record.maxDelayMonths ?? 0))),
        lateFinePercent: 0,
        lateInterestMonthlyPercent: 0,
        date: ensureIsoDate(record.date, today),
      }))
    : [];

  const paymentStatus = Array.isArray(legacy.records)
    ? legacy.records
      .filter((record) => Boolean(record.paid))
      .map((record) => ({
        obligationKey: String(record.id || uid("legacy-obligation")),
        paid: true,
        paidAmount: toNumber(record.amount ?? 0),
        paidDate: ensureIsoDate(record.date || record.startDate, today),
        accountId: defaultAccountId,
        attachmentId: "",
        attachmentName: "",
      }))
    : [];
  const outcomes = Array.isArray(legacy.outcomes)
    ? legacy.outcomes.map((item) => ({
      id: String(item.id || uid("outcome")),
      name: String(item.name || "Expense"),
      date: ensureIsoDate(item.date, today),
      type: normalizeExpense(item.type),
      spaceId: DEFAULT_SPACE_ID,
      accountId: defaultAccountId,
      amount: toNumber(item.amount ?? 0),
    }))
    : [];
  const funds = Array.isArray(legacy.funds)
    ? legacy.funds.map((fund) => ({
      id: String(fund.id || uid("fund")),
      name: String(fund.name || "Reserva"),
      targetAmount: toNumber(fund.target ?? 0),
      savedAmount: toNumber(fund.saved ?? 0),
      startDate: ensureIsoDate(fund.startDate, today),
      dueDate: ensureIsoDate(fund.dueDate, today),
      type: normalizeExpense(fund.type),
      spaceId: DEFAULT_SPACE_ID,
      accountId: defaultAccountId,
      priority: clampPriority(Number(fund.priority ?? 5)),
    }))
    : [];
  const confirmedIncomes = Array.isArray(legacy.confirmedIncomes)
    ? legacy.confirmedIncomes.map((item) => ({
      id: String(item.id || uid("income")),
      source: String(item.source || "Income"),
      spaceId: DEFAULT_SPACE_ID,
      accountId: defaultAccountId,
      date: ensureIsoDate(item.date, today),
      amount: toNumber(item.amount ?? 0),
    }))
    : [];
  const financeCostCenters: FinanceCostCenter[] = ensureFinanceCostCenters(
    base.financeCostCenters,
    [
      ...entries.map((item) => item.type),
      ...monthlyRules.map((item) => item.type),
      ...oneTimeRules.map((item) => item.type),
      ...outcomes.map((item) => item.type),
      ...funds.map((item) => item.type),
    ],
  );
  const spaces: FinanceSpace[] = createDefaultFinanceSpaces();

  const next: FinanceStateV2 = {
    ...base,
    schemaVersion: 3,
    financeCostCenters,
    spaces,
    defaultSpaceId: spaces[0]?.id ?? DEFAULT_SPACE_ID,
    accounts: accounts.map((account) =>
      account.id === defaultAccountId
        ? { ...account, openingBalance: toNumber(legacy.baseBalance ?? 0), balanceDate: today }
        : account),
    activeScopeId: "all",
    balanceBase: {
      amount: toNumber(legacy.baseBalance ?? 0),
      date: today,
    },
    entries: {
      items: entries,
    },
    confirmedIncomes,
    outcomes,
    transfers: [],
    transferExecutions: [],
    paymentEvents: {
      monthlyRules,
      oneTimeRules,
    },
    sinkingFunds: {
      items: funds,
    },
    paymentStatus,
    updatedAt: nowIso(),
  };

  const projection = buildProjection(next, { startMonth, monthsCount: 12 });
  return {
    ...next,
    projection,
    diagnostics: projection.diagnostics,
  };
}

function safeArray(raw: unknown) {
  return Array.isArray(raw) ? raw : [];
}

function resolveReferenceDate(
  startYear: number,
  startMonthZeroBased: number,
  date: unknown,
  monthIndex: unknown,
  day: unknown,
) {
  const candidateDate = String(date ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidateDate)) return candidateDate;
  const monthOffset = Number.parseInt(String(monthIndex ?? "0"), 10);
  const dueDay = Number.parseInt(String(day ?? "1"), 10);
  const base = new Date(startYear, startMonthZeroBased, 1);
  if (Number.isFinite(monthOffset)) {
    base.setMonth(base.getMonth() + monthOffset);
  }
  const boundedDay = Number.isFinite(dueDay) ? Math.max(1, Math.min(31, dueDay)) : 1;
  base.setDate(boundedDay);
  return todayIso().slice(0, 7) === monthKey(toDateIso(base)) ? toDateIso(base) : toDateIso(base);
}

function toDateIso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function importReferenceFinance(raw: unknown): FinanceStateV2 | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const today = todayIso();
  const startMonth = monthFromDate(new Date());
  const base = createDefaultFinanceState(startMonth);
  const defaultAccounts = createDefaultFinanceAccounts(base.spaces ?? createDefaultFinanceSpaces(), today);
  const defaultAccountId = defaultAccounts.find((item) => item.spaceId === DEFAULT_SPACE_ID)?.id ?? defaultAccounts[0]?.id ?? "";

  const paymentEvents = (source.paymentEvents ?? {}) as Record<string, unknown>;
  const startYear = Number.parseInt(String(paymentEvents.startYear ?? new Date().getFullYear()), 10);
  const startMonthZeroBased = Number.parseInt(String(paymentEvents.startMonthZeroBased ?? new Date().getMonth()), 10);

  const entriesItems = safeArray((source.entries as Record<string, unknown> | undefined)?.items).map((itemRaw) => {
    const item = (itemRaw ?? {}) as Record<string, unknown>;
    const frequency = String(item.frequency ?? "mensal") === "pontual" ? "pontual" : "mensal";
    return {
      id: String(item.id ?? uid("entry")),
      name: String(item.name ?? item.source ?? "Income"),
      amount: toNumber(item.amount ?? item.value ?? 0),
      type: normalizeType(item.type),
      spaceId: normalizeSpaceId(String(item.spaceId ?? item.space ?? DEFAULT_SPACE_ID)) || DEFAULT_SPACE_ID,
      accountId: String(item.accountId ?? defaultAccountId),
      frequency,
      day: Math.max(1, Math.min(31, Number.parseInt(String(item.day ?? "10"), 10) || 10)),
      date: ensureIsoDate(item.date, today),
      startDate: ensureIsoDate(item.startDate, today),
    } satisfies FinanceEntryItem;
  });

  const monthlyRules = safeArray(paymentEvents.monthlyRules).map((ruleRaw) => {
    const rule = (ruleRaw ?? {}) as Record<string, unknown>;
    return {
      id: String(rule.id ?? uid("monthly")),
      item: String(rule.item ?? "Bill"),
      value: toNumber(rule.value ?? 0),
      type: normalizeExpense(rule.type),
      spaceId: normalizeSpaceId(String(rule.spaceId ?? rule.space ?? DEFAULT_SPACE_ID)) || DEFAULT_SPACE_ID,
      accountId: String(rule.accountId ?? defaultAccountId),
      priority: clampPriority(Number(rule.priority ?? 5)),
      maxDelayMonths: Math.max(0, Math.round(Number(rule.maxDelayMonths ?? 0))),
      lateFinePercent: toNumber(rule.lateFinePercent ?? 0),
      lateInterestMonthlyPercent: toNumber(rule.lateInterestMonthlyPercent ?? 0),
      day: Math.max(1, Math.min(31, Number.parseInt(String(rule.day ?? "10"), 10) || 10)),
      startDate: ensureIsoDate(rule.startDate, today),
      endDate: ensureIsoDate(rule.endDate, ""),
    };
  });

  const oneTimeRules = safeArray(paymentEvents.oneTimeRules).map((ruleRaw) => {
    const rule = (ruleRaw ?? {}) as Record<string, unknown>;
    return {
      id: String(rule.id ?? uid("one-time")),
      item: String(rule.item ?? "Bill"),
      value: toNumber(rule.value ?? 0),
      type: normalizeExpense(rule.type),
      spaceId: normalizeSpaceId(String(rule.spaceId ?? rule.space ?? DEFAULT_SPACE_ID)) || DEFAULT_SPACE_ID,
      accountId: String(rule.accountId ?? defaultAccountId),
      priority: clampPriority(Number(rule.priority ?? 5)),
      maxDelayMonths: Math.max(0, Math.round(Number(rule.maxDelayMonths ?? 0))),
      lateFinePercent: toNumber(rule.lateFinePercent ?? 0),
      lateInterestMonthlyPercent: toNumber(rule.lateInterestMonthlyPercent ?? 0),
      date: resolveReferenceDate(startYear, startMonthZeroBased, rule.date, rule.monthIndex, rule.day),
    };
  });

  const funds = safeArray((source.sinkingFunds as Record<string, unknown> | undefined)?.items).map((fundRaw) => {
    const fund = (fundRaw ?? {}) as Record<string, unknown>;
    return {
      id: String(fund.id ?? uid("fund")),
      name: String(fund.name ?? "Reserva"),
      targetAmount: toNumber(fund.targetAmount ?? fund.target ?? 0),
      savedAmount: toNumber(fund.savedAmount ?? fund.saved ?? 0),
      startDate: ensureIsoDate(fund.startDate, today),
      dueDate: ensureIsoDate(fund.dueDate, today),
      type: normalizeExpense(fund.type),
      spaceId: normalizeSpaceId(String(fund.spaceId ?? fund.space ?? DEFAULT_SPACE_ID)) || DEFAULT_SPACE_ID,
      accountId: String(fund.accountId ?? defaultAccountId),
      priority: clampPriority(Number(fund.priority ?? 5)),
    };
  });

  const incomes = safeArray((source.incomes as Record<string, unknown> | undefined)?.items).map((incomeRaw) => {
    const income = (incomeRaw ?? {}) as Record<string, unknown>;
    return {
      id: String(income.id ?? uid("income")),
      source: String(income.source ?? income.name ?? "Income"),
      spaceId: normalizeSpaceId(String(income.spaceId ?? income.space ?? DEFAULT_SPACE_ID)) || DEFAULT_SPACE_ID,
      accountId: String(income.accountId ?? defaultAccountId),
      date: ensureIsoDate(income.date, today),
      amount: toNumber(income.amount ?? income.value ?? 0),
    };
  });

  const outcomes = safeArray((source.outcomes as Record<string, unknown> | undefined)?.items).map((outcomeRaw) => {
    const outcome = (outcomeRaw ?? {}) as Record<string, unknown>;
    return {
      id: String(outcome.id ?? uid("outcome")),
      name: String(outcome.name ?? "Expense"),
      date: ensureIsoDate(outcome.date, today),
      type: normalizeExpense(outcome.type),
      spaceId: normalizeSpaceId(String(outcome.spaceId ?? outcome.space ?? DEFAULT_SPACE_ID)) || DEFAULT_SPACE_ID,
      accountId: String(outcome.accountId ?? defaultAccountId),
      amount: toNumber(outcome.amount ?? outcome.value ?? 0),
    };
  });
  const spaces = ensureFinanceSpaces(
    (source.spaces as Record<string, unknown> | undefined)?.items ?? source.spaces,
    [
      ...entriesItems.map((item) => item.spaceId),
      ...monthlyRules.map((item) => item.spaceId),
      ...oneTimeRules.map((item) => item.spaceId),
      ...incomes.map((item) => item.spaceId),
      ...outcomes.map((item) => item.spaceId),
      ...funds.map((item) => item.spaceId),
    ],
  );
  const financeCostCenters = ensureFinanceCostCenters(
    (source.financeCostCenters as Record<string, unknown> | undefined)?.items ?? source.financeCostCenters,
    [
      ...entriesItems.map((item) => item.type),
      ...monthlyRules.map((item) => item.type),
      ...oneTimeRules.map((item) => item.type),
      ...outcomes.map((item) => item.type),
      ...funds.map((item) => item.type),
    ],
  );
  const accountsRaw = (source.accounts as Record<string, unknown> | undefined)?.items ?? source.accounts;
  const accounts: FinanceAccount[] = Array.isArray(accountsRaw)
    ? accountsRaw.map((itemRaw) => {
      const item = (itemRaw ?? {}) as Record<string, unknown>;
      return {
        id: String(item.id ?? uid("account")),
        name: String(item.name ?? "Account"),
        spaceId: normalizeSpaceId(String(item.spaceId ?? DEFAULT_SPACE_ID)) || DEFAULT_SPACE_ID,
        openingBalance: toNumber(item.openingBalance ?? item.balance ?? 0),
        balanceDate: ensureIsoDate(item.balanceDate ?? item.date, today),
        active: typeof item.active === "boolean" ? item.active : true,
      };
    })
    : defaultAccounts;
  const transfersRaw = (source.transfers as Record<string, unknown> | undefined)?.items ?? source.transfers;
  const transfers = Array.isArray(transfersRaw)
    ? transfersRaw
      .map((itemRaw) => {
        const item = (itemRaw ?? {}) as Record<string, unknown>;
        const fromAccountId = String(item.fromAccountId ?? item.from ?? "");
        const toAccountId = String(item.toAccountId ?? item.to ?? "");
        if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return null;
        const frequency: FinanceEntryItem["frequency"] = String(item.frequency ?? item.mode ?? "pontual") === "mensal" ? "mensal" : "pontual";
        const transferDate = ensureIsoDate(item.date, today);
        const startDate = ensureIsoDate(item.startDate, transferDate);
        const fallbackDay = Number.parseInt(startDate.slice(8, 10), 10) || 1;
        return {
          id: String(item.id ?? uid("transfer")),
          fromAccountId,
          toAccountId,
          frequency,
          date: frequency === "mensal" ? startDate : transferDate,
          day: Math.max(1, Math.min(31, Number.parseInt(String(item.day ?? fallbackDay), 10) || fallbackDay)),
          startDate,
          endDate: ensureIsoDate(item.endDate, ""),
          amount: toNumber(item.amount ?? item.value ?? 0),
          note: String(item.note ?? item.description ?? ""),
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item) && item.amount > 0)
    : [];
  const resolvedBalanceBase = buildBalanceBaseFromAccounts(accounts, today);

  const next: FinanceStateV2 = {
    ...base,
    schemaVersion: 3,
    financeCostCenters,
    spaces,
    defaultSpaceId: spaces.find((item) => item.active)?.id ?? spaces[0]?.id ?? DEFAULT_SPACE_ID,
    accounts,
    activeScopeId: "all",
    balanceBase: {
      amount: toNumber((source.balanceBase as Record<string, unknown> | undefined)?.amount ?? resolvedBalanceBase.amount ?? source.currentBalance ?? 0),
      date: ensureIsoDate((source.balanceBase as Record<string, unknown> | undefined)?.date, resolvedBalanceBase.date),
    },
    entries: {
      items: entriesItems,
    },
    confirmedIncomes: incomes,
    outcomes,
    transfers,
    transferExecutions: [],
    paymentEvents: {
      monthlyRules,
      oneTimeRules,
    },
    sinkingFunds: {
      items: funds,
    },
    paymentStatus: [],
    updatedAt: nowIso(),
  };

  const projection = buildProjection(next, { startMonth, monthsCount: 12 });
  return {
    ...next,
    projection,
    diagnostics: projection.diagnostics,
  };
}
