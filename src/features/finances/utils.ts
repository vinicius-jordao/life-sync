import type {
  FinanceAccount,
  FinanceCostCenter,
  FinanceExpenseType,
  FinanceFrequency,
  FinanceSpace,
  FinanceTransfer,
  FinanceTransferExecution,
} from "@/features/finances/types";

export function uid(prefix: string) {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${random}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function monthKey(dateIso: string) {
  if (!dateIso) return "";
  return dateIso.slice(0, 7);
}

export function parseMonth(month: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const monthZero = Number.parseInt(match[2], 10) - 1;
  if (!Number.isInteger(year) || !Number.isInteger(monthZero) || monthZero < 0 || monthZero > 11) {
    return null;
  }
  return { year, monthZero };
}

export function startOfMonthFromKey(month: string) {
  const parsed = parseMonth(month);
  if (!parsed) return null;
  return new Date(parsed.year, parsed.monthZero, 1);
}

export function monthFromDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function toDateIso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function isIsoDateValue(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function daysInMonth(year: number, monthZero: number) {
  return new Date(year, monthZero + 1, 0).getDate();
}

export function addMonths(base: string, offset: number) {
  const parsed = parseMonth(base);
  if (!parsed) return base;
  const date = new Date(parsed.year, parsed.monthZero, 1);
  date.setMonth(date.getMonth() + offset);
  return monthFromDate(date);
}

export function monthDistanceInclusive(fromMonth: string, toMonth: string) {
  const from = parseMonth(fromMonth);
  const to = parseMonth(toMonth);
  if (!from || !to) return 1;
  const diffYears = to.year - from.year;
  const diffMonths = to.monthZero - from.monthZero;
  return Math.max(1, diffYears * 12 + diffMonths + 1);
}

export function compareIsoDate(a: string, b: string) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function resolveDateFromMonthDay(month: string, day: number) {
  const parsed = parseMonth(month);
  if (!parsed) return `${month}-01`;
  const safeDay = Math.min(Math.max(1, Math.round(day || 1)), daysInMonth(parsed.year, parsed.monthZero));
  return `${month}-${String(safeDay).padStart(2, "0")}`;
}

function resolveTransferFrequency(rawFrequency: unknown): FinanceFrequency {
  return rawFrequency === "mensal" ? "mensal" : "pontual";
}

function resolveTransferDay(rawDay: unknown, fallbackDate: string) {
  const parsedDay = typeof rawDay === "number" ? rawDay : Number.parseInt(String(rawDay ?? ""), 10);
  if (Number.isFinite(parsedDay) && parsedDay >= 1 && parsedDay <= 31) {
    return Math.round(parsedDay);
  }

  if (isIsoDateValue(fallbackDate)) {
    return Math.max(1, Math.min(31, Number.parseInt(fallbackDate.slice(8, 10), 10) || 1));
  }

  return 1;
}

export function resolveFinanceTransferReferenceDate(
  transfer: Pick<FinanceTransfer, "frequency" | "date" | "startDate">,
  fallbackDate = todayIso(),
) {
  const directDate = typeof transfer.date === "string" && isIsoDateValue(transfer.date) ? transfer.date : "";
  const startDate = typeof transfer.startDate === "string" && isIsoDateValue(transfer.startDate) ? transfer.startDate : "";
  if (resolveTransferFrequency(transfer.frequency) === "mensal") {
    return startDate || directDate || fallbackDate;
  }
  return directDate || startDate || fallbackDate;
}

export function buildFinanceTransferOccurrenceKey(transferId: string, scheduledDate: string) {
  return `${transferId}:${scheduledDate}`;
}

export type FinanceTransferOccurrence = {
  occurrenceKey: string;
  transferId: string;
  fromAccountId: string;
  toAccountId: string;
  date: string;
  month: string;
  amount: number;
  note: string;
  frequency: FinanceFrequency;
};

export type FinanceResolvedTransferOccurrence = FinanceTransferOccurrence & {
  scheduledDate: string;
  scheduledMonth: string;
  isCompleted: boolean;
  execution: FinanceTransferExecution | null;
};

export function materializeFinanceTransferOccurrences(
  transfers: FinanceTransfer[],
  startMonth: string,
  monthsCount: number,
  options?: {
    minDate?: string;
  },
): FinanceTransferOccurrence[] {
  const safeMonthsCount = Math.max(1, Math.round(monthsCount || 1));
  const months = Array.from({ length: safeMonthsCount }, (_, index) => addMonths(startMonth, index));
  const monthSet = new Set(months);
  const minDate = typeof options?.minDate === "string" && isIsoDateValue(options.minDate) ? options.minDate : "";
  const occurrences: FinanceTransferOccurrence[] = [];

  for (const transfer of transfers) {
    const frequency = resolveTransferFrequency(transfer.frequency);
    const referenceDate = resolveFinanceTransferReferenceDate(transfer);
    if (frequency === "mensal") {
      const firstMonth = monthKey(referenceDate) || startMonth;
      const endDate = typeof transfer.endDate === "string" && isIsoDateValue(transfer.endDate) ? transfer.endDate : "";
      const lastMonth = monthKey(endDate);
      const day = resolveTransferDay(transfer.day, referenceDate);
      for (const month of months) {
        if (month < firstMonth) continue;
        if (lastMonth && month > lastMonth) continue;
        const date = resolveDateFromMonthDay(month, day);
        if (minDate && compareIsoDate(date, minDate) < 0) continue;
        if (!monthSet.has(monthKey(date))) continue;
        occurrences.push({
          occurrenceKey: buildFinanceTransferOccurrenceKey(transfer.id, date),
          transferId: transfer.id,
          fromAccountId: transfer.fromAccountId,
          toAccountId: transfer.toAccountId,
          date,
          month,
          amount: toNumber(transfer.amount),
          note: transfer.note,
          frequency,
        });
      }
      continue;
    }

    if (!monthSet.has(monthKey(referenceDate))) continue;
    if (minDate && compareIsoDate(referenceDate, minDate) < 0) continue;
    occurrences.push({
      occurrenceKey: buildFinanceTransferOccurrenceKey(transfer.id, referenceDate),
      transferId: transfer.id,
      fromAccountId: transfer.fromAccountId,
      toAccountId: transfer.toAccountId,
      date: referenceDate,
      month: monthKey(referenceDate),
      amount: toNumber(transfer.amount),
      note: transfer.note,
      frequency,
    });
  }

  return occurrences
    .filter((item) => item.amount > 0)
    .sort((a, b) => {
      if (a.date !== b.date) return compareIsoDate(a.date, b.date);
      if (a.amount !== b.amount) return a.amount - b.amount;
      return a.transferId.localeCompare(b.transferId);
    });
}

export function materializeResolvedFinanceTransferOccurrences(
  transfers: FinanceTransfer[],
  executions: FinanceTransferExecution[],
  startMonth: string,
  monthsCount: number,
  options?: {
    minDate?: string;
  },
): FinanceResolvedTransferOccurrence[] {
  const baseOccurrences = materializeFinanceTransferOccurrences(transfers, startMonth, monthsCount);
  const executionMap = new Map<string, FinanceTransferExecution>();
  for (const execution of executions) {
    if (!execution?.occurrenceKey) continue;
    executionMap.set(execution.occurrenceKey, execution);
  }
  const minDate = typeof options?.minDate === "string" && isIsoDateValue(options.minDate) ? options.minDate : "";

  return baseOccurrences
    .map((occurrence) => {
      const execution = executionMap.get(occurrence.occurrenceKey) ?? null;
      const effectiveDate = execution?.actualDate || occurrence.date;
      const effectiveAmount = execution?.actualAmount ?? occurrence.amount;
      return {
        ...occurrence,
        fromAccountId: execution?.fromAccountId || occurrence.fromAccountId,
        toAccountId: execution?.toAccountId || occurrence.toAccountId,
        note: execution?.note || occurrence.note,
        scheduledDate: occurrence.date,
        scheduledMonth: occurrence.month,
        date: effectiveDate,
        month: monthKey(effectiveDate),
        amount: toNumber(effectiveAmount),
        isCompleted: Boolean(execution),
        execution,
      } satisfies FinanceResolvedTransferOccurrence;
    })
    .filter((occurrence) => {
      if (!occurrence.amount || occurrence.amount <= 0) return false;
      if (minDate && compareIsoDate(occurrence.date, minDate) < 0) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.date !== b.date) return compareIsoDate(a.date, b.date);
      if (a.scheduledDate !== b.scheduledDate) return compareIsoDate(a.scheduledDate, b.scheduledDate);
      return a.occurrenceKey.localeCompare(b.occurrenceKey);
    });
}

export function clampPriority(value: number) {
  if (!Number.isFinite(value)) return 5;
  return Math.min(10, Math.max(1, Math.round(value)));
}

export function clampNonNegative(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, value);
}

const LEGACY_COST_CENTER_LABELS: Record<string, string> = {
  personal: "Personal",
  business: "Business",
  other: "Other",
  pessoal: "Personal",
  empresarial: "Business",
  outros: "Other",
};

const DEFAULT_SPACE_COLORS: Record<string, string> = {
  personal: "var(--blue-100)",
  business: "var(--orange-100)",
  other: "var(--purple-100)",
};

const FALLBACK_SPACE_COLOR = "var(--dark-60)";

const SPACE_COLOR_PATTERN = /^var\(--(?:primary|dark|white|red|green|blue|purple|orange|yellow)-(?:0[5]|[1-9][05]|100)\)$/;

function sanitizeSpaceColor(raw: unknown, fallback = FALLBACK_SPACE_COLOR) {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (!value) return fallback;
  if (SPACE_COLOR_PATTERN.test(value)) return value;
  return fallback;
}

function slugifyCostCenterId(raw: string) {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

function normalizeLegacyCostCenterAlias(raw: string) {
  const value = raw.trim();
  if (!value) return "";
  const lower = value.toLowerCase();
  if (lower === "pessoal" || lower === "personal") return "personal";
  if (lower === "empresarial" || lower === "business") return "business";
  if (lower === "outros" || lower === "other") return "other";
  return slugifyCostCenterId(value);
}

export function normalizeSpaceId(raw: string) {
  const value = raw.trim();
  if (!value) return "";
  const lower = value.toLowerCase();
  if (lower === "pessoal" || lower === "personal") return "personal";
  if (lower === "empresarial" || lower === "business") return "business";
  if (lower === "outros" || lower === "other") return "other";
  return slugifyCostCenterId(value);
}

function resolveCostCenterLabel(id: string, rawName: unknown) {
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (name) return name;
  return LEGACY_COST_CENTER_LABELS[id] ?? id;
}

export function createDefaultFinanceCostCenters(): FinanceCostCenter[] {
  return [
    { id: "personal", name: LEGACY_COST_CENTER_LABELS.personal },
    { id: "business", name: LEGACY_COST_CENTER_LABELS.business },
    { id: "other", name: LEGACY_COST_CENTER_LABELS.other },
  ];
}

export function createDefaultFinanceSpaces(): FinanceSpace[] {
  return [
    { id: "personal", name: "Personal", color: DEFAULT_SPACE_COLORS.personal, active: true },
    { id: "business", name: "Business", color: DEFAULT_SPACE_COLORS.business, active: true },
    { id: "other", name: "Other", color: DEFAULT_SPACE_COLORS.other, active: true },
  ];
}

export function createDefaultFinanceAccounts(spaces: FinanceSpace[], balanceDate = todayIso()): FinanceAccount[] {
  const sourceSpaces = spaces.length > 0 ? spaces : createDefaultFinanceSpaces();
  return sourceSpaces.map((space) => ({
    id: `${space.id}-main`,
    name: `${space.name} account`,
    spaceId: space.id,
    openingBalance: 0,
    balanceDate,
    active: true,
  }));
}

export function ensureFinanceSpaces(raw: unknown, referencedIds: unknown[] = []): FinanceSpace[] {
  const defaults = createDefaultFinanceSpaces();
  const next: FinanceSpace[] = [];
  const usedIds = new Set<string>();

  const rawList = Array.isArray(raw) ? raw : [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const record = item as { id?: unknown; name?: unknown; color?: unknown; active?: unknown };
    const id = normalizeSpaceId(String(record.id ?? ""));
    if (!id || usedIds.has(id)) continue;
    const fallback = defaults.find((space) => space.id === id);
    next.push({
      id,
      name: typeof record.name === "string" && record.name.trim() ? record.name.trim() : fallback?.name ?? resolveCostCenterLabel(id, ""),
      color: sanitizeSpaceColor(record.color, fallback?.color ?? FALLBACK_SPACE_COLOR),
      active: typeof record.active === "boolean" ? record.active : true,
    });
    usedIds.add(id);
  }

  for (const rawId of referencedIds) {
    const id = normalizeSpaceId(String(rawId ?? ""));
    if (!id || usedIds.has(id)) continue;
    const fallback = defaults.find((space) => space.id === id);
    next.push({
      id,
      name: fallback?.name ?? resolveCostCenterLabel(id, ""),
      color: sanitizeSpaceColor(fallback?.color, FALLBACK_SPACE_COLOR),
      active: true,
    });
    usedIds.add(id);
  }

  if (next.length > 0) return next;
  return defaults;
}

export function createSpaceId(label: string, existingIds: Iterable<string>) {
  const normalized = normalizeSpaceId(label);
  const base = normalized || "space";
  const used = new Set(Array.from(existingIds, (id) => normalizeSpaceId(String(id))));
  if (!used.has(base)) return base;

  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function ensureFinanceAccounts(raw: unknown, spaces: FinanceSpace[], fallbackDate = todayIso()): FinanceAccount[] {
  const defaults = createDefaultFinanceAccounts(spaces, fallbackDate);
  const next: FinanceAccount[] = [];
  const usedIds = new Set<string>();
  const validSpaceIds = new Set(spaces.map((item) => item.id));

  const rawList = Array.isArray(raw) ? raw : [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const record = item as {
      id?: unknown;
      name?: unknown;
      spaceId?: unknown;
      openingBalance?: unknown;
      balanceDate?: unknown;
      active?: unknown;
    };
    const id = slugifyCostCenterId(String(record.id ?? ""));
    if (!id || usedIds.has(id)) continue;
    const normalizedSpaceId = normalizeSpaceId(String(record.spaceId ?? ""));
    const spaceId = validSpaceIds.has(normalizedSpaceId) ? normalizedSpaceId : spaces[0]?.id ?? "personal";
    const fallback = defaults.find((account) => account.id === id) ?? defaults.find((account) => account.spaceId === spaceId);
    next.push({
      id,
      name: typeof record.name === "string" && record.name.trim() ? record.name.trim() : fallback?.name ?? "Account",
      spaceId,
      openingBalance: toNumber(record.openingBalance ?? 0),
      balanceDate:
        typeof record.balanceDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.balanceDate)
          ? record.balanceDate
          : fallback?.balanceDate ?? fallbackDate,
      active: typeof record.active === "boolean" ? record.active : true,
    });
    usedIds.add(id);
  }

  if (next.length > 0) return next;
  return defaults;
}

export function createFinanceAccountId(label: string, existingIds: Iterable<string>) {
  const normalized = slugifyCostCenterId(label);
  const base = normalized || "account";
  const used = new Set(Array.from(existingIds, (id) => slugifyCostCenterId(String(id))));
  if (!used.has(base)) return base;

  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function buildBalanceBaseFromAccounts(accounts: FinanceAccount[], fallbackDate = todayIso()) {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    return {
      amount: 0,
      date: fallbackDate,
    };
  }

  const total = accounts.reduce((sum, account) => sum + toNumber(account.openingBalance), 0);
  const dates = accounts
    .map((account) => account.balanceDate)
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .sort();

  return {
    amount: total,
    date: dates[0] ?? fallbackDate,
  };
}

export function resolveDefaultFinanceAccountId(accounts: FinanceAccount[], defaultSpaceId: string) {
  return accounts.find((item) => item.spaceId === defaultSpaceId && item.active)?.id
    ?? accounts.find((item) => item.active)?.id
    ?? accounts[0]?.id
    ?? "";
}

export function ensureFinanceCostCenters(raw: unknown, referencedTypes: unknown[] = []): FinanceCostCenter[] {
  const next: FinanceCostCenter[] = [];
  const usedIds = new Set<string>();

  const rawList = Array.isArray(raw) ? raw : [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const record = item as { id?: unknown; name?: unknown };
    const id = normalizeLegacyCostCenterAlias(String(record.id ?? ""));
    if (!id || usedIds.has(id)) continue;
    next.push({
      id,
      name: resolveCostCenterLabel(id, record.name),
    });
    usedIds.add(id);
  }

  for (const rawType of referencedTypes) {
    const id = normalizeLegacyCostCenterAlias(String(rawType ?? ""));
    if (!id || usedIds.has(id)) continue;
    next.push({
      id,
      name: resolveCostCenterLabel(id, ""),
    });
    usedIds.add(id);
  }

  if (next.length > 0) return next;
  return createDefaultFinanceCostCenters();
}

export function normalizeExpenseType(raw: string): FinanceExpenseType {
  const normalized = normalizeLegacyCostCenterAlias(raw);
  if (normalized) return normalized;
  return "personal";
}

export function createCostCenterId(label: string, existingIds: Iterable<string>) {
  const normalized = slugifyCostCenterId(label);
  const base = normalized || "center";
  const used = new Set(Array.from(existingIds, (id) => normalizeLegacyCostCenterAlias(String(id))));
  if (!used.has(base)) return base;

  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function toNumber(raw: unknown) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (typeof raw !== "string") {
    return 0;
  }
  const normalized = raw.replace(",", ".").trim();
  if (!normalized) return 0;
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function bytesToHex(bytes: Uint8Array) {
  let out = "";
  for (let index = 0; index < bytes.length; index += 1) {
    out += bytes[index].toString(16).padStart(2, "0");
  }
  return out;
}

export async function hashAccountId(email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    return "anon";
  }

  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
    return bytesToHex(new Uint8Array(digest)).slice(0, 32);
  }

  // Fallback deterministic hash for environments without SubtleCrypto.
  let hash = 0;
  for (let index = 0; index < normalized.length; index += 1) {
    hash = (hash * 31 + normalized.charCodeAt(index)) >>> 0;
  }
  return `legacy-${hash.toString(16)}`;
}
