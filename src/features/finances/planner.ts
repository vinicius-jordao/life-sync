import type {
  AgendaProjectionRow,
  FinanceExpenseType,
  FinancePaymentStatus,
  FinanceSinkingFund,
  FinanceStateV2,
  PlanningDiagnostics,
  ProjectionMonthSeries,
  ProjectionResult,
} from "@/features/finances/types";
import {
  addMonths,
  buildBalanceBaseFromAccounts,
  clampNonNegative,
  clampPriority,
  compareIsoDate,
  daysInMonth,
  ensureFinanceAccounts,
  ensureFinanceSpaces,
  materializeResolvedFinanceTransferOccurrences,
  monthDistanceInclusive,
  monthFromDate,
  monthKey,
  normalizeSpaceId,
  parseMonth,
  toDateIso,
} from "@/features/finances/utils";

type ObligationCandidate = {
  id: string;
  obligationKey: string;
  source: "agenda" | "fund";
  item: string;
  type: FinanceExpenseType;
  accountId: string;
  dueDate: string;
  planningDueDate: string;
  latestDate: string;
  month: string;
  amount: number;
  priority: number;
  maxDelayMonths: number;
  lateFinePercent: number;
  lateInterestMonthlyPercent: number;
};

type ProjectionInput = {
  startMonth: string;
  monthsCount: number;
};

export type FinanceScopeValue = "all" | string;

type CashBucket = {
  incomes: number;
  outcomes: number;
};

type PlannedPayment = {
  paidDate: string;
  paidAmount: number;
  lateChargeValue: number;
  balanceAfter: number;
};

type ManualPayment = {
  paidDate: string;
  paidAmount: number;
  attachmentId: string;
};

const EPSILON = 0.000001;

function buildMonthList(startMonth: string, monthsCount: number) {
  const list: string[] = [];
  for (let index = 0; index < monthsCount; index += 1) {
    list.push(addMonths(startMonth, index));
  }
  return list;
}

function roundCurrency(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function parseIsoDate(dateIso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const monthZero = Number.parseInt(match[2], 10) - 1;
  const day = Number.parseInt(match[3], 10);
  if (!Number.isInteger(year) || !Number.isInteger(monthZero) || !Number.isInteger(day)) return null;
  if (monthZero < 0 || monthZero > 11) return null;
  const maxDay = daysInMonth(year, monthZero);
  if (day < 1 || day > maxDay) return null;
  return new Date(year, monthZero, day);
}

function addDaysIso(dateIso: string, offsetDays: number) {
  const parsed = parseIsoDate(dateIso);
  if (!parsed) return dateIso;
  parsed.setDate(parsed.getDate() + offsetDays);
  return toDateIso(parsed);
}

function addMonthsKeepingDay(dateIso: string, offsetMonths: number) {
  const parsed = parseIsoDate(dateIso);
  if (!parsed) return dateIso;
  const year = parsed.getFullYear();
  const monthZero = parsed.getMonth();
  const day = parsed.getDate();
  const target = new Date(year, monthZero + offsetMonths, 1);
  const cappedDay = Math.min(day, daysInMonth(target.getFullYear(), target.getMonth()));
  target.setDate(cappedDay);
  return toDateIso(target);
}

function minIsoDate(a: string, b: string) {
  return compareIsoDate(a, b) <= 0 ? a : b;
}

function toMonthlyRuleDueDate(month: string, day: number) {
  const parsed = parseMonth(month);
  if (!parsed) return `${month}-01`;
  const cappedDay = Math.min(Math.max(1, day), daysInMonth(parsed.year, parsed.monthZero));
  return toDateIso(new Date(parsed.year, parsed.monthZero, cappedDay));
}

function normalizeStatusMap(statusList: FinancePaymentStatus[]) {
  const map = new Map<string, FinancePaymentStatus>();
  for (const item of statusList) {
    if (!item || !item.obligationKey) continue;
    map.set(item.obligationKey, item);
  }
  return map;
}

function normalizeStartDate(startMonth: string, rawBaseDate: string) {
  const monthStartDate = `${startMonth}-01`;
  const baseDate = parseIsoDate(rawBaseDate) ? rawBaseDate : monthStartDate;
  if (compareIsoDate(baseDate, monthStartDate) > 0) {
    return monthStartDate;
  }
  return baseDate;
}

function resolveHorizonEndDate(months: string[]) {
  const lastMonth = months[months.length - 1] ?? monthFromDate(new Date());
  const parsed = parseMonth(lastMonth);
  if (!parsed) return `${lastMonth}-28`;
  const day = daysInMonth(parsed.year, parsed.monthZero);
  return toDateIso(new Date(parsed.year, parsed.monthZero, day));
}

function buildCashBuckets(state: FinanceStateV2, months: string[], cutoffDate: string) {
  const monthSet = new Set(months);
  const buckets = new Map<string, CashBucket>();
  const scopedAccountIds = new Set((state.accounts ?? []).map((item) => item.id));

  function ensure(dateIso: string) {
    const current = buckets.get(dateIso);
    if (current) return current;
    const created: CashBucket = { incomes: 0, outcomes: 0 };
    buckets.set(dateIso, created);
    return created;
  }

  function addIncome(dateIso: string, amount: number) {
    if (!monthSet.has(monthKey(dateIso))) return;
    if (compareIsoDate(dateIso, cutoffDate) <= 0) return;
    const bucket = ensure(dateIso);
    bucket.incomes += clampNonNegative(amount);
  }

  function addOutcome(dateIso: string, amount: number) {
    if (!monthSet.has(monthKey(dateIso))) return;
    if (compareIsoDate(dateIso, cutoffDate) <= 0) return;
    const bucket = ensure(dateIso);
    bucket.outcomes += clampNonNegative(amount);
  }

  for (const entry of state.entries.items) {
    if (entry.frequency === "mensal") {
      const start = monthKey(entry.startDate) || months[0];
      for (const month of months) {
        if (compareIsoDate(`${month}-01`, `${start}-01`) < 0) continue;
        addIncome(toMonthlyRuleDueDate(month, entry.day), entry.amount);
      }
      continue;
    }

    if (!entry.date) continue;
    addIncome(entry.date, entry.amount);
  }

  for (const income of state.confirmedIncomes) {
    if (!income.date) continue;
    addIncome(income.date, income.amount);
  }

  for (const outcome of state.outcomes) {
    if (!outcome.date) continue;
    addOutcome(outcome.date, outcome.amount);
  }

  for (const transfer of materializeResolvedFinanceTransferOccurrences(
    state.transfers ?? [],
    state.transferExecutions ?? [],
    months[0] ?? monthFromDate(new Date()),
    months.length,
  )) {
    const outgoing = scopedAccountIds.has(transfer.fromAccountId);
    const incoming = scopedAccountIds.has(transfer.toAccountId);
    if (incoming && !outgoing) {
      addIncome(transfer.date, transfer.amount);
      continue;
    }
    if (outgoing && !incoming) {
      addOutcome(transfer.date, transfer.amount);
    }
  }

  return buckets;
}

function calculatePayableAmount(obligation: Pick<ObligationCandidate, "amount" | "dueDate" | "lateFinePercent" | "lateInterestMonthlyPercent">, paidDate: string) {
  const baseValue = clampNonNegative(obligation.amount);
  if (baseValue <= 0) {
    return {
      paidAmount: 0,
      lateChargeValue: 0,
    };
  }

  if (compareIsoDate(paidDate, obligation.dueDate) <= 0) {
    return {
      paidAmount: roundCurrency(baseValue),
      lateChargeValue: 0,
    };
  }

  const due = parseIsoDate(obligation.dueDate);
  const paid = parseIsoDate(paidDate);
  if (!due || !paid) {
    return {
      paidAmount: roundCurrency(baseValue),
      lateChargeValue: 0,
    };
  }

  const millisPerDay = 24 * 60 * 60 * 1000;
  const lateDays = Math.max(0, Math.ceil((paid.getTime() - due.getTime()) / millisPerDay));
  const lateMonths = lateDays / 30;
  const finePercent = clampNonNegative(obligation.lateFinePercent);
  const interestPercent = clampNonNegative(obligation.lateInterestMonthlyPercent);
  const fineAmount = baseValue * (finePercent / 100);
  const interestAmount = baseValue * (interestPercent / 100) * lateMonths;
  const lateChargeValue = roundCurrency(fineAmount + interestAmount);
  return {
    paidAmount: roundCurrency(baseValue + lateChargeValue),
    lateChargeValue,
  };
}

function buildAgendaObligations(
  state: FinanceStateV2,
  months: string[],
  cutoffDate: string,
  horizonEndDate: string,
) {
  const monthSet = new Set(months);
  const obligations: ObligationCandidate[] = [];
  const directUnresolved: ObligationCandidate[] = [];
  const suggestions: FinanceSinkingFund[] = [];

  function resolvePlanningDueDate(dueDate: string) {
    if (compareIsoDate(dueDate, cutoffDate) <= 0) {
      return addDaysIso(cutoffDate, 1);
    }
    return dueDate;
  }

  function pushObligation(candidate: Omit<ObligationCandidate, "planningDueDate" | "latestDate">) {
    const planningDueDate = resolvePlanningDueDate(candidate.dueDate);
    const latestByPolicy = addMonthsKeepingDay(candidate.dueDate, candidate.maxDelayMonths);
    const latestDate = minIsoDate(latestByPolicy, horizonEndDate);

    const normalized: ObligationCandidate = {
      ...candidate,
      planningDueDate,
      latestDate,
    };

    if (compareIsoDate(planningDueDate, horizonEndDate) > 0) {
      directUnresolved.push(normalized);
      return;
    }

    obligations.push(normalized);
  }

  for (const rule of state.paymentEvents.monthlyRules) {
    const start = monthKey(rule.startDate || "") || months[0];
    const end = monthKey(rule.endDate || "");
    for (const month of months) {
      if (compareIsoDate(`${month}-01`, `${start}-01`) < 0) continue;
      if (end && compareIsoDate(`${month}-01`, `${end}-01`) > 0) continue;
      const dueDate = toMonthlyRuleDueDate(month, rule.day);
      if (!monthSet.has(monthKey(dueDate))) continue;
      pushObligation({
        id: rule.id,
        obligationKey: `${rule.id}:${dueDate}`,
        source: "agenda",
        item: rule.item,
        type: rule.type,
        accountId: rule.accountId || "",
        dueDate,
        month,
        amount: clampNonNegative(rule.value),
        priority: clampPriority(rule.priority),
        maxDelayMonths: Math.max(0, Math.round(rule.maxDelayMonths)),
        lateFinePercent: clampNonNegative(rule.lateFinePercent),
        lateInterestMonthlyPercent: clampNonNegative(rule.lateInterestMonthlyPercent),
      });
    }
  }

  for (const rule of state.paymentEvents.oneTimeRules) {
    const month = monthKey(rule.date);
    if (!monthSet.has(month)) continue;
    const dueDate = rule.date;
    pushObligation({
      id: rule.id,
      obligationKey: `${rule.id}:${dueDate}`,
      source: "agenda",
      item: rule.item,
      type: rule.type,
      accountId: rule.accountId || "",
      dueDate,
      month,
      amount: clampNonNegative(rule.value),
      priority: clampPriority(rule.priority),
      maxDelayMonths: Math.max(0, Math.round(rule.maxDelayMonths)),
      lateFinePercent: clampNonNegative(rule.lateFinePercent),
      lateInterestMonthlyPercent: clampNonNegative(rule.lateInterestMonthlyPercent),
    });
  }

  for (const fund of state.sinkingFunds.items) {
    const start = monthKey(fund.startDate);
    const due = monthKey(fund.dueDate);
    if (!start || !due) continue;
    const monthsToSave = monthDistanceInclusive(start, due);
    const missing = Math.max(0, fund.targetAmount - fund.savedAmount);
    if (missing <= 0) continue;
    const monthlyAmount = missing / monthsToSave;

    suggestions.push({
      ...fund,
      targetAmount: fund.targetAmount,
      savedAmount: fund.savedAmount,
    });

    for (const month of months) {
      if (compareIsoDate(`${month}-01`, `${start}-01`) < 0) continue;
      if (compareIsoDate(`${month}-01`, `${due}-01`) > 0) continue;
      const dueDate = toMonthlyRuleDueDate(month, 5);
      if (!monthSet.has(monthKey(dueDate))) continue;
      pushObligation({
        id: fund.id,
        obligationKey: `fund:${fund.id}:${month}`,
        source: "fund",
        item: `Reserva: ${fund.name}`,
        type: fund.type,
        accountId: fund.accountId || "",
        dueDate,
        month,
        amount: clampNonNegative(monthlyAmount),
        priority: clampPriority(fund.priority),
        maxDelayMonths: 0,
        lateFinePercent: 0,
        lateInterestMonthlyPercent: 0,
      });
    }
  }

  const sortByDueAndPriority = (a: ObligationCandidate, b: ObligationCandidate) => {
    if (a.dueDate !== b.dueDate) return compareIsoDate(a.dueDate, b.dueDate);
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.item.localeCompare(b.item);
  };

  obligations.sort(sortByDueAndPriority);
  directUnresolved.sort(sortByDueAndPriority);

  return {
    obligations,
    directUnresolved,
    suggestedFunds: suggestions,
  };
}

function buildIncomeByMonth(state: FinanceStateV2, months: string[]) {
  const map = new Map<string, number>();
  const validMonths = new Set(months);
  const scopedAccountIds = new Set((state.accounts ?? []).map((item) => item.id));

  for (const month of months) {
    map.set(month, 0);
  }

  for (const entry of state.entries.items) {
    if (entry.frequency === "mensal") {
      const start = monthKey(entry.startDate) || months[0];
      for (const month of months) {
        if (compareIsoDate(`${month}-01`, `${start}-01`) < 0) continue;
        map.set(month, (map.get(month) ?? 0) + entry.amount);
      }
      continue;
    }

    const month = monthKey(entry.date);
    if (!validMonths.has(month)) continue;
    map.set(month, (map.get(month) ?? 0) + entry.amount);
  }

  for (const income of state.confirmedIncomes) {
    const month = monthKey(income.date);
    if (!validMonths.has(month)) continue;
    map.set(month, (map.get(month) ?? 0) + income.amount);
  }

  for (const transfer of materializeResolvedFinanceTransferOccurrences(
    state.transfers ?? [],
    state.transferExecutions ?? [],
    months[0] ?? monthFromDate(new Date()),
    months.length,
  )) {
    const month = transfer.month;
    if (!validMonths.has(month)) continue;
    const outgoing = scopedAccountIds.has(transfer.fromAccountId);
    const incoming = scopedAccountIds.has(transfer.toAccountId);
    if (incoming && !outgoing) {
      map.set(month, (map.get(month) ?? 0) + transfer.amount);
    }
  }

  return map;
}

function buildOutcomesByMonth(state: FinanceStateV2, months: string[]) {
  const map = new Map<string, number>();
  const validMonths = new Set(months);
  const scopedAccountIds = new Set((state.accounts ?? []).map((item) => item.id));
  for (const month of months) {
    map.set(month, 0);
  }
  for (const outcome of state.outcomes) {
    const month = monthKey(outcome.date);
    if (!validMonths.has(month)) continue;
    map.set(month, (map.get(month) ?? 0) + outcome.amount);
  }
  for (const transfer of materializeResolvedFinanceTransferOccurrences(
    state.transfers ?? [],
    state.transferExecutions ?? [],
    months[0] ?? monthFromDate(new Date()),
    months.length,
  )) {
    const month = transfer.month;
    if (!validMonths.has(month)) continue;
    const outgoing = scopedAccountIds.has(transfer.fromAccountId);
    const incoming = scopedAccountIds.has(transfer.toAccountId);
    if (outgoing && !incoming) {
      map.set(month, (map.get(month) ?? 0) + transfer.amount);
    }
  }
  return map;
}

function buildDiagnostics(input: {
  recurringIncomeMonthly: number;
  unresolvedValue: number;
  unresolvedCount: number;
  capitalNeeded: number;
  delayedCount: number;
  paidCount: number;
  monthsCount: number;
}): PlanningDiagnostics {
  const extraMonthlyNeeded =
    input.unresolvedValue > 0
      ? Math.ceil((input.unresolvedValue / Math.max(1, input.monthsCount)) * 100) / 100
      : 0;
  const minimumMonthlyIncome = input.recurringIncomeMonthly + extraMonthlyNeeded;

  let summary = "Optimized plan: bills are covered within the horizon.";
  if (input.unresolvedCount > 0) {
    summary = `Plan has pending items: ${input.unresolvedCount} bill(s) without cash coverage in the horizon.`;
  } else if (input.delayedCount > 0) {
    summary = `Optimized plan with rescheduling: ${input.delayedCount} bill(s) shifted to settle in the shortest possible time.`;
  }

  return {
    summary,
    recurringIncomeMonthly: input.recurringIncomeMonthly,
    unresolvedCount: input.unresolvedCount,
    unresolvedValue: input.unresolvedValue,
    capitalNeeded: input.capitalNeeded,
    extraMonthlyNeeded,
    minimumMonthlyIncome,
    delayedCount: input.delayedCount,
    paidCount: input.paidCount,
  };
}

export function createScopedFinanceState(state: FinanceStateV2, scopeId: FinanceScopeValue, accountId?: string): FinanceStateV2 {
  const spaces = ensureFinanceSpaces(state.spaces, [state.defaultSpaceId]);
  const accounts = ensureFinanceAccounts(state.accounts, spaces, state.balanceBase.date);
  const normalizedScopeId = scopeId === "all" ? "all" : normalizeSpaceId(String(scopeId ?? "")) || "all";
  const activeAccounts = accounts.filter((item) => item.active);
  const scopeAccounts = normalizedScopeId === "all"
    ? activeAccounts
    : activeAccounts.filter((item) => item.spaceId === normalizedScopeId);
  const normalizedAccountId = String(accountId ?? "").trim();
  const scopedAccounts =
    normalizedAccountId && scopeAccounts.some((item) => item.id === normalizedAccountId)
      ? scopeAccounts.filter((item) => item.id === normalizedAccountId)
      : scopeAccounts;
  const accountIds = new Set(scopedAccounts.map((item) => item.id));
  const matchesSpace = (spaceId?: string) => {
    if (normalizedScopeId === "all") return true;
    return normalizeSpaceId(String(spaceId ?? state.defaultSpaceId ?? "personal")) === normalizedScopeId;
  };
  const matchesAccount = (value?: string) => {
    if (accountIds.size === 0) return false;
    if (!normalizedAccountId) return true;
    return Boolean(value) && accountIds.has(String(value));
  };

  const scopedState: FinanceStateV2 = {
    ...state,
    spaces,
    accounts: scopedAccounts,
    activeScopeId: normalizedScopeId,
    balanceBase: buildBalanceBaseFromAccounts(scopedAccounts, state.balanceBase.date),
    entries: {
      items: state.entries.items.filter((item) => matchesSpace(item.spaceId) && matchesAccount(item.accountId)),
    },
    confirmedIncomes: state.confirmedIncomes.filter((item) =>
      matchesSpace(item.spaceId) && matchesAccount(item.accountId)),
    outcomes: state.outcomes.filter((item) =>
      matchesSpace(item.spaceId) && matchesAccount(item.accountId)),
    transfers: normalizedScopeId === "all"
      ? state.transfers.filter((item) => !normalizedAccountId || accountIds.has(item.fromAccountId) || accountIds.has(item.toAccountId))
      : state.transfers.filter((item) => accountIds.has(item.fromAccountId) || accountIds.has(item.toAccountId)),
    transferExecutions: normalizedScopeId === "all"
      ? (state.transferExecutions ?? []).filter((item) => {
        if (!normalizedAccountId) return true;
        return accountIds.has(item.fromAccountId) || accountIds.has(item.toAccountId);
      })
      : (state.transferExecutions ?? []).filter((item) => accountIds.has(item.fromAccountId) || accountIds.has(item.toAccountId)),
    paymentEvents: {
      monthlyRules: state.paymentEvents.monthlyRules.filter((item) =>
        matchesSpace(item.spaceId) && matchesAccount(item.accountId)),
      oneTimeRules: state.paymentEvents.oneTimeRules.filter((item) =>
        matchesSpace(item.spaceId) && matchesAccount(item.accountId)),
    },
    sinkingFunds: {
      items: state.sinkingFunds.items.filter((item) =>
        matchesSpace(item.spaceId) && matchesAccount(item.accountId)),
    },
    paymentStatus: normalizedScopeId === "all"
      ? state.paymentStatus.filter((item) => !normalizedAccountId || accountIds.has(String(item.accountId ?? "")))
      : state.paymentStatus.filter((item) => !normalizedAccountId || accountIds.has(String(item.accountId ?? ""))),
  };

  return scopedState;
}

export function buildProjectionForScope(
  state: FinanceStateV2,
  input: ProjectionInput,
  scopeId: FinanceScopeValue,
  accountId?: string,
): FinanceStateV2 {
  const scopedState = createScopedFinanceState(state, scopeId, accountId);
  const projection = buildProjection(scopedState, input);
  return {
    ...scopedState,
    projection,
    diagnostics: projection.diagnostics,
  };
}

export function buildProjection(state: FinanceStateV2, input: ProjectionInput): ProjectionResult {
  const startMonth = input.startMonth || monthFromDate(new Date());
  const monthsCount = Math.max(3, Math.min(60, Math.round(input.monthsCount || 12)));
  const months = buildMonthList(startMonth, monthsCount);
  const monthSet = new Set(months);
  const horizonEndDate = resolveHorizonEndDate(months);
  const cutoffDate = normalizeStartDate(startMonth, state.balanceBase.date);

  const statusMap = normalizeStatusMap(state.paymentStatus);
  const cashBuckets = buildCashBuckets(state, months, cutoffDate);
  const { obligations, directUnresolved, suggestedFunds } = buildAgendaObligations(state, months, cutoffDate, horizonEndDate);

  const manualPayments = new Map<string, ManualPayment>();
  const pendingObligationsByDate = new Map<string, ObligationCandidate[]>();

  for (const obligation of obligations) {
    const status = statusMap.get(obligation.obligationKey);
    if (status?.paid) {
      const paidDate = status.paidDate || obligation.dueDate;
      const fallbackLate = calculatePayableAmount(obligation, paidDate);
      const paidAmount = status.paidAmount > 0 ? status.paidAmount : fallbackLate.paidAmount;
      manualPayments.set(obligation.obligationKey, {
        paidDate,
        paidAmount,
        attachmentId: status.attachmentId || "",
      });
      if (monthSet.has(monthKey(paidDate)) && compareIsoDate(paidDate, cutoffDate) > 0) {
        const bucket = cashBuckets.get(paidDate) ?? { incomes: 0, outcomes: 0 };
        bucket.outcomes += clampNonNegative(paidAmount);
        cashBuckets.set(paidDate, bucket);
      }
      continue;
    }

    const current = pendingObligationsByDate.get(obligation.planningDueDate) ?? [];
    current.push(obligation);
    pendingObligationsByDate.set(obligation.planningDueDate, current);
  }

  const timeline = new Set<string>();
  for (const dateIso of cashBuckets.keys()) {
    if (compareIsoDate(dateIso, cutoffDate) > 0 && compareIsoDate(dateIso, horizonEndDate) <= 0) {
      timeline.add(dateIso);
    }
  }
  for (const [dateIso] of pendingObligationsByDate) {
    if (compareIsoDate(dateIso, horizonEndDate) <= 0) {
      timeline.add(dateIso);
    }
  }
  for (const obligation of obligations) {
    if (manualPayments.has(obligation.obligationKey)) continue;
    timeline.add(minIsoDate(obligation.latestDate, horizonEndDate));
  }

  const timelineDates = [...timeline]
    .filter((dateIso) => compareIsoDate(dateIso, cutoffDate) > 0)
    .sort(compareIsoDate);

  const paidPlanned = new Map<string, PlannedPayment>();
  const balanceByDate = new Map<string, number>();
  const monthEndBalance = new Map<string, number>();

  const unresolvedItems: ProjectionResult["unresolvedItems"] = [];

  let balance = Number.isFinite(state.balanceBase.amount) ? state.balanceBase.amount : 0;
  let minAccumulated = balance;

  let pending: ObligationCandidate[] = [];

  for (const dateIso of timelineDates) {
    const dueToday = pendingObligationsByDate.get(dateIso) ?? [];
    if (dueToday.length > 0) {
      pending = [...pending, ...dueToday];
    }

    const cash = cashBuckets.get(dateIso);
    if (cash) {
      balance += clampNonNegative(cash.incomes);
      balance -= clampNonNegative(cash.outcomes);
      minAccumulated = Math.min(minAccumulated, balance);
    }

    pending.sort((a, b) => {
      const mustPayA = compareIsoDate(a.latestDate, dateIso) <= 0 ? 0 : 1;
      const mustPayB = compareIsoDate(b.latestDate, dateIso) <= 0 ? 0 : 1;
      if (mustPayA !== mustPayB) return mustPayA - mustPayB;
      if (a.priority !== b.priority) return b.priority - a.priority;
      if (a.latestDate !== b.latestDate) return compareIsoDate(a.latestDate, b.latestDate);
      if (a.dueDate !== b.dueDate) return compareIsoDate(a.dueDate, b.dueDate);
      return a.amount - b.amount;
    });

    const nextPending: ObligationCandidate[] = [];
    for (const obligation of pending) {
      const payable = calculatePayableAmount(obligation, dateIso);
      if (balance + EPSILON >= payable.paidAmount) {
        balance -= payable.paidAmount;
        minAccumulated = Math.min(minAccumulated, balance);
        paidPlanned.set(obligation.obligationKey, {
          paidDate: dateIso,
          paidAmount: payable.paidAmount,
          lateChargeValue: payable.lateChargeValue,
          balanceAfter: balance,
        });
      } else {
        nextPending.push(obligation);
      }
    }
    pending = nextPending;

    balanceByDate.set(dateIso, balance);
    const month = monthKey(dateIso);
    if (monthSet.has(month)) {
      monthEndBalance.set(month, balance);
    }
  }

  const unresolvedByKey = new Map<string, ObligationCandidate>();
  for (const obligation of [...pending, ...directUnresolved]) {
    unresolvedByKey.set(obligation.obligationKey, obligation);
    unresolvedItems.push({
      obligationKey: obligation.obligationKey,
      item: obligation.item,
      amount: obligation.amount,
      dueDate: obligation.dueDate,
      priority: obligation.priority,
    });
  }

  const rows: AgendaProjectionRow[] = [];

  for (const obligation of obligations) {
    const manual = manualPayments.get(obligation.obligationKey);
    const planned = paidPlanned.get(obligation.obligationKey);

    if (manual) {
      const projectedBalance = balanceByDate.get(manual.paidDate) ?? balance;
      rows.push({
        id: `${obligation.obligationKey}:paid`,
        obligationKey: obligation.obligationKey,
        month: obligation.month,
        item: obligation.item,
        type: obligation.type,
        source: obligation.source,
        accountId: obligation.accountId,
        dueDate: obligation.dueDate,
        scheduledDate: manual.paidDate,
        amount: manual.paidAmount,
        priority: obligation.priority,
        maxDelayMonths: obligation.maxDelayMonths,
        status: "pago",
        projectedBalance,
        realBalance: projectedBalance,
        savedBalance: Math.max(0, projectedBalance),
        paidAmount: manual.paidAmount,
        paidDate: manual.paidDate,
        reason: manual.attachmentId ? "Paid with attached receipt." : "Paid manually.",
      });
      continue;
    }

    if (planned) {
      const delayed = compareIsoDate(planned.paidDate, obligation.dueDate) > 0;
      const outOfPolicy = compareIsoDate(planned.paidDate, obligation.latestDate) > 0;
      const baseReason = outOfPolicy
        ? "No cash coverage within the delay policy. Bill was scheduled for the first feasible date in the horizon (out of policy)."
        : delayed
          ? "No cash available on due date. Bill moved to the first feasible date within the delay limit."
          : "Bill covered on due date.";
      const lateReason = planned.lateChargeValue > 0
        ? ` Estimated penalty/interest: BRL ${planned.lateChargeValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`
        : "";
      rows.push({
        id: `${obligation.obligationKey}:${delayed ? "delayed" : "due"}`,
        obligationKey: obligation.obligationKey,
        month: obligation.month,
        item: obligation.item,
        type: obligation.type,
        source: obligation.source,
        accountId: obligation.accountId,
        dueDate: obligation.dueDate,
        scheduledDate: planned.paidDate,
        amount: planned.paidAmount,
        priority: obligation.priority,
        maxDelayMonths: obligation.maxDelayMonths,
        status: delayed ? "remanejado" : "pendente",
        projectedBalance: planned.balanceAfter,
        realBalance: planned.balanceAfter,
        savedBalance: Math.max(0, planned.balanceAfter),
        paidAmount: 0,
        paidDate: "",
        reason: `${baseReason}${lateReason}`.trim(),
      });
      continue;
    }

    if (unresolvedByKey.has(obligation.obligationKey)) {
      const referenceDate = compareIsoDate(obligation.latestDate, horizonEndDate) <= 0 ? obligation.latestDate : obligation.dueDate;
      const projectedBalance = balanceByDate.get(referenceDate) ?? balance;
      rows.push({
        id: `${obligation.obligationKey}:unresolved`,
        obligationKey: obligation.obligationKey,
        month: obligation.month,
        item: obligation.item,
        type: obligation.type,
        source: obligation.source,
        accountId: obligation.accountId,
        dueDate: obligation.dueDate,
        scheduledDate: "",
        amount: obligation.amount,
        priority: obligation.priority,
        maxDelayMonths: obligation.maxDelayMonths,
        status: "nao-resolvido",
        projectedBalance,
        realBalance: projectedBalance,
        savedBalance: Math.max(0, projectedBalance),
        paidAmount: 0,
        paidDate: "",
        reason: "Bill has no cash coverage in the current planning horizon.",
      });
    }
  }

  for (const obligation of directUnresolved) {
    if (rows.some((row) => row.obligationKey === obligation.obligationKey)) continue;
    rows.push({
      id: `${obligation.obligationKey}:unresolved-outside`,
      obligationKey: obligation.obligationKey,
      month: obligation.month,
      item: obligation.item,
      type: obligation.type,
      source: obligation.source,
      accountId: obligation.accountId,
      dueDate: obligation.dueDate,
      scheduledDate: "",
      amount: obligation.amount,
      priority: obligation.priority,
      maxDelayMonths: obligation.maxDelayMonths,
      status: "nao-resolvido",
      projectedBalance: balance,
      realBalance: balance,
      savedBalance: Math.max(0, balance),
      paidAmount: 0,
      paidDate: "",
      reason: "Bill is outside the available horizon after the base date and could not be planned.",
    });
  }

  rows.sort((a, b) => {
    if (a.dueDate !== b.dueDate) return compareIsoDate(a.dueDate, b.dueDate);
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.item.localeCompare(b.item);
  });

  const incomeByMonth = buildIncomeByMonth(state, months);
  const outcomesByMonth = buildOutcomesByMonth(state, months);

  const obligationsByScheduledMonth = new Map<string, number>();
  const paidCountByMonth = new Map<string, number>();
  const delayedCountByMonth = new Map<string, number>();
  const unresolvedCountByMonth = new Map<string, number>();

  let delayedCount = 0;
  let paidCount = 0;
  let unresolvedValue = 0;
  let unresolvedCount = 0;

  for (const row of rows) {
    if (row.status !== "nao-resolvido") {
      paidCount += 1;
      const paymentMonth = monthKey(row.scheduledDate || row.dueDate);
      obligationsByScheduledMonth.set(paymentMonth, (obligationsByScheduledMonth.get(paymentMonth) ?? 0) + clampNonNegative(row.amount));
      paidCountByMonth.set(paymentMonth, (paidCountByMonth.get(paymentMonth) ?? 0) + 1);
    }

    if (row.status === "remanejado") {
      delayedCount += 1;
      delayedCountByMonth.set(row.month, (delayedCountByMonth.get(row.month) ?? 0) + 1);
    }

    if (row.status === "nao-resolvido") {
      unresolvedCount += 1;
      unresolvedValue += row.amount;
      unresolvedCountByMonth.set(row.month, (unresolvedCountByMonth.get(row.month) ?? 0) + 1);
    }
  }

  let carriedBalance = Number.isFinite(state.balanceBase.amount) ? state.balanceBase.amount : 0;
  const monthlySeries: ProjectionMonthSeries[] = [];
  for (const month of months) {
    if (monthEndBalance.has(month)) {
      carriedBalance = monthEndBalance.get(month) ?? carriedBalance;
    }
    monthlySeries.push({
      month,
      incomes: clampNonNegative(incomeByMonth.get(month) ?? 0),
      outcomes: clampNonNegative(outcomesByMonth.get(month) ?? 0),
      obligations: clampNonNegative(obligationsByScheduledMonth.get(month) ?? 0),
      projectedBalance: carriedBalance,
      paidCount: paidCountByMonth.get(month) ?? 0,
      delayedCount: delayedCountByMonth.get(month) ?? 0,
      unresolvedCount: unresolvedCountByMonth.get(month) ?? 0,
    });
  }

  const capitalNeeded = Math.max(0, -minAccumulated);
  const recurringIncomeMonthly = state.entries.items
    .filter((item) => item.frequency === "mensal")
    .reduce((sum, item) => sum + item.amount, 0);

  const diagnostics = buildDiagnostics({
    recurringIncomeMonthly,
    unresolvedValue,
    unresolvedCount,
    capitalNeeded,
    delayedCount,
    paidCount,
    monthsCount,
  });

  return {
    startMonth,
    monthsCount,
    minAccumulated,
    capitalNeeded,
    rows,
    monthlySeries,
    unresolvedItems,
    suggestedFunds,
    diagnostics,
  };
}
