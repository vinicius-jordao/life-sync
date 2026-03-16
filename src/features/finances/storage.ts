import {
  createCoreRecord,
  deleteCoreRecord,
  getLatestCoreRecord,
  updateCoreRecord,
  type CoreRecord,
} from "@/lib/core-client";
import {
  createDefaultFinanceState,
  createDefaultVersionIndex,
  LEGACY_STORAGE_KEY,
  migrateLegacyState,
} from "@/features/finances/migration";
import type {
  FinanceAccount,
  FinanceFrequency,
  FinanceKinds,
  FinanceRecordDocument,
  FinanceStateV2,
  FinanceVersionIndexV2,
} from "@/features/finances/types";
import {
  buildBalanceBaseFromAccounts,
  createDefaultFinanceAccounts,
  ensureFinanceAccounts,
  ensureFinanceCostCenters,
  ensureFinanceSpaces,
  hashAccountId,
  isIsoDateValue,
  normalizeExpenseType,
  normalizeSpaceId,
  nowIso,
  resolveFinanceTransferReferenceDate,
  toNumber,
} from "@/features/finances/utils";

function isNotFoundError(error: string) {
  return error.includes("record-not-found");
}

function toDocument<TPayload>(record: CoreRecord<TPayload>): FinanceRecordDocument<TPayload> {
  return {
    recordId: record.id,
    kind: record.kind,
    payload: record.payload,
  };
}

function isValidMonthKey(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}$/.test(value);
}

function isLegacyFinanceShape(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const raw = value as Record<string, unknown>;
  return (
    "incomeRules" in raw ||
    "records" in raw ||
    "funds" in raw ||
    "baseBalance" in raw
  );
}

function normalizeFinanceIndexPayload(value: unknown): FinanceVersionIndexV2 {
  const fallback = createDefaultVersionIndex();
  if (!value || typeof value !== "object") {
    return fallback;
  }

  const parsed = value as Partial<FinanceVersionIndexV2>;
  const rawVersions = Array.isArray(parsed.versions) ? parsed.versions : [];
  const versions = rawVersions
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const version = item as { id?: unknown; name?: unknown; createdAt?: unknown; updatedAt?: unknown };
      const id = typeof version.id === "string" && version.id.trim() ? version.id : "";
      if (!id) return null;
      return {
        id,
        name: typeof version.name === "string" && version.name.trim() ? version.name : "Version",
        createdAt: typeof version.createdAt === "string" && version.createdAt ? version.createdAt : nowIso(),
        updatedAt: typeof version.updatedAt === "string" && version.updatedAt ? version.updatedAt : nowIso(),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const visualHorizonValue = Number(parsed.visualHorizonMonths);
  const visualHorizonMonths = Number.isFinite(visualHorizonValue)
    ? Math.max(3, Math.min(60, Math.round(visualHorizonValue)))
    : fallback.visualHorizonMonths;

  return ensureVersionConsistency({
    ...fallback,
    ...parsed,
    schemaVersion: 2,
    versions: versions.length > 0 ? versions : fallback.versions,
    cardsMonth: isValidMonthKey(parsed.cardsMonth) ? parsed.cardsMonth : fallback.cardsMonth,
    visualHorizonMonths,
    createdAt: typeof parsed.createdAt === "string" && parsed.createdAt ? parsed.createdAt : fallback.createdAt,
    updatedAt: typeof parsed.updatedAt === "string" && parsed.updatedAt ? parsed.updatedAt : fallback.updatedAt,
  });
}

function normalizeFinanceStatePayload(value: unknown): FinanceStateV2 {
  if (isLegacyFinanceShape(value)) {
    const migrated = migrateLegacyState(value);
    if (migrated) {
      return migrated;
    }
  }

  const fallback = createDefaultFinanceState();
  if (!value || typeof value !== "object") {
    return fallback;
  }

  const parsed = value as Partial<FinanceStateV2>;
  const rawProjection = parsed.projection && typeof parsed.projection === "object" ? parsed.projection : null;
  const rawDiagnostics = parsed.diagnostics && typeof parsed.diagnostics === "object" ? parsed.diagnostics : null;
  const rawBalance = parsed.balanceBase && typeof parsed.balanceBase === "object" ? parsed.balanceBase : null;
  const rawEntries = parsed.entries && typeof parsed.entries === "object" ? parsed.entries : null;
  const rawPaymentEvents = parsed.paymentEvents && typeof parsed.paymentEvents === "object" ? parsed.paymentEvents : null;
  const rawSinkingFunds = parsed.sinkingFunds && typeof parsed.sinkingFunds === "object" ? parsed.sinkingFunds : null;
  const entryItems = rawEntries && Array.isArray(rawEntries.items) ? rawEntries.items : [];
  const transfers = Array.isArray(parsed.transfers) ? parsed.transfers : [];
  const transferExecutions = Array.isArray((parsed as { transferExecutions?: unknown[] }).transferExecutions)
    ? (parsed as { transferExecutions: unknown[] }).transferExecutions
    : [];
  const outcomes = Array.isArray(parsed.outcomes) ? parsed.outcomes : [];
  const monthlyRules = rawPaymentEvents && Array.isArray(rawPaymentEvents.monthlyRules) ? rawPaymentEvents.monthlyRules : [];
  const oneTimeRules = rawPaymentEvents && Array.isArray(rawPaymentEvents.oneTimeRules) ? rawPaymentEvents.oneTimeRules : [];
  const sinkingFundsItems = rawSinkingFunds && Array.isArray(rawSinkingFunds.items) ? rawSinkingFunds.items : [];
  const defaultSpaceId = normalizeSpaceId(String(parsed.defaultSpaceId ?? "personal")) || "personal";
  const spaces = ensureFinanceSpaces(parsed.spaces, [
    ...entryItems.map((item) => (item as { spaceId?: unknown })?.spaceId),
    ...outcomes.map((item) => (item as { spaceId?: unknown })?.spaceId),
    ...monthlyRules.map((item) => (item as { spaceId?: unknown })?.spaceId),
    ...oneTimeRules.map((item) => (item as { spaceId?: unknown })?.spaceId),
    ...sinkingFundsItems.map((item) => (item as { spaceId?: unknown })?.spaceId),
    ...(Array.isArray(parsed.confirmedIncomes) ? parsed.confirmedIncomes.map((item) => (item as { spaceId?: unknown })?.spaceId) : []),
    defaultSpaceId,
  ]);
  const spaceIdSet = new Set(spaces.map((item) => item.id));
  const resolvedDefaultSpaceId = spaceIdSet.has(defaultSpaceId)
    ? defaultSpaceId
    : spaces.find((item) => item.active)?.id ?? spaces[0]?.id ?? fallback.defaultSpaceId ?? "personal";
  const normalizeSpace = (rawSpaceId: unknown) => {
    const normalized = normalizeSpaceId(String(rawSpaceId ?? ""));
    if (spaceIdSet.has(normalized)) return normalized;
    return resolvedDefaultSpaceId;
  };
  const accounts = ensureFinanceAccounts(parsed.accounts, spaces, rawBalance && typeof rawBalance.date === "string" ? rawBalance.date : fallback.balanceBase.date);
  const activeAccounts = accounts.filter((item) => item.active);
  const defaultAccountIdBySpace = new Map<string, string>();
  for (const space of spaces) {
    const match = activeAccounts.find((item) => item.spaceId === space.id) ?? accounts.find((item) => item.spaceId === space.id);
    if (match) {
      defaultAccountIdBySpace.set(space.id, match.id);
    }
  }
  const fallbackAccountId =
    defaultAccountIdBySpace.get(resolvedDefaultSpaceId)
    ?? activeAccounts[0]?.id
    ?? accounts[0]?.id
    ?? createDefaultFinanceAccounts(spaces, fallback.balanceBase.date)[0]?.id
    ?? "";
  const accountIdSet = new Set(accounts.map((item) => item.id));
  const normalizeAccount = (rawAccountId: unknown, rawSpaceId: unknown) => {
    const candidateId = String(rawAccountId ?? "").trim();
    if (candidateId && accountIdSet.has(candidateId)) return candidateId;
    const normalizedSpaceId = normalizeSpace(rawSpaceId);
    return defaultAccountIdBySpace.get(normalizedSpaceId) ?? fallbackAccountId;
  };
  const balanceBase = buildBalanceBaseFromAccounts(accounts, fallback.balanceBase.date);

  const financeCostCenters = ensureFinanceCostCenters(parsed.financeCostCenters, [
    ...entryItems.map((item) => (item as { type?: unknown })?.type),
    ...outcomes.map((item) => (item as { type?: unknown })?.type),
    ...monthlyRules.map((item) => (item as { type?: unknown })?.type),
    ...oneTimeRules.map((item) => (item as { type?: unknown })?.type),
    ...sinkingFundsItems.map((item) => (item as { type?: unknown })?.type),
  ]);
  const costCenterIds = new Set(financeCostCenters.map((item) => item.id));
  const fallbackCostCenterId = financeCostCenters[0]?.id ?? fallback.financeCostCenters[0].id;
  const normalizeCostCenterType = (rawType: unknown) => {
    const normalized = normalizeExpenseType(String(rawType ?? ""));
    if (costCenterIds.has(normalized)) return normalized;
    return fallbackCostCenterId;
  };

  const next: FinanceStateV2 = {
    ...fallback,
    ...parsed,
    schemaVersion: parsed.schemaVersion === 3 ? 3 : (parsed.accounts ? 3 : 2),
    financeCostCenters,
    spaces,
    defaultSpaceId: resolvedDefaultSpaceId,
    accounts,
    activeScopeId: typeof parsed.activeScopeId === "string" && parsed.activeScopeId ? parsed.activeScopeId : "all",
    balanceBase: {
      amount: balanceBase.amount,
      date: balanceBase.date,
    },
    entries: {
      items: entryItems.map((item) => {
        if (!item || typeof item !== "object") return item;
        return {
          ...item,
          type: normalizeCostCenterType((item as { type?: unknown }).type),
          spaceId: normalizeSpace((item as { spaceId?: unknown }).spaceId),
          accountId: normalizeAccount(
            (item as { accountId?: unknown }).accountId,
            (item as { spaceId?: unknown }).spaceId,
          ),
        };
      }),
    },
    confirmedIncomes: Array.isArray(parsed.confirmedIncomes)
      ? parsed.confirmedIncomes.map((item) => {
        if (!item || typeof item !== "object") return item;
        return {
          ...item,
          spaceId: normalizeSpace((item as { spaceId?: unknown }).spaceId),
          accountId: normalizeAccount(
            (item as { accountId?: unknown }).accountId,
            (item as { spaceId?: unknown }).spaceId,
          ),
        };
      })
      : [],
    outcomes: outcomes.map((item) => {
      if (!item || typeof item !== "object") return item;
      return {
        ...item,
        type: normalizeCostCenterType((item as { type?: unknown }).type),
        spaceId: normalizeSpace((item as { spaceId?: unknown }).spaceId),
        accountId: normalizeAccount(
          (item as { accountId?: unknown }).accountId,
          (item as { spaceId?: unknown }).spaceId,
        ),
      };
    }),
    transfers: transfers
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const rawTransfer = item as {
          id?: unknown;
          fromAccountId?: unknown;
          toAccountId?: unknown;
          frequency?: unknown;
          date?: unknown;
          day?: unknown;
          startDate?: unknown;
          endDate?: unknown;
          amount?: unknown;
          note?: unknown;
        };
        const fromAccountId = normalizeAccount(rawTransfer.fromAccountId, resolvedDefaultSpaceId);
        const toAccountId = normalizeAccount(rawTransfer.toAccountId, resolvedDefaultSpaceId);
        if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return null;
        const frequency: FinanceFrequency = rawTransfer.frequency === "mensal" ? "mensal" : "pontual";
        const fallbackDate = fallback.balanceBase.date;
        const directDate = typeof rawTransfer.date === "string" && isIsoDateValue(rawTransfer.date) ? rawTransfer.date : "";
        const rawStartDate = typeof rawTransfer.startDate === "string" && isIsoDateValue(rawTransfer.startDate) ? rawTransfer.startDate : "";
        const startDate = rawStartDate || directDate || fallbackDate;
        const day = Math.max(
          1,
          Math.min(
            31,
            Number.parseInt(
              String(rawTransfer.day ?? (isIsoDateValue(startDate) ? startDate.slice(8, 10) : "1")),
              10,
            ) || 1,
          ),
        );
        return {
          id: String(rawTransfer.id ?? ""),
          fromAccountId,
          toAccountId,
          frequency,
          date: resolveFinanceTransferReferenceDate({
            frequency,
            date: directDate,
            startDate,
          }, fallbackDate),
          day,
          startDate,
          endDate: typeof rawTransfer.endDate === "string" && isIsoDateValue(rawTransfer.endDate) ? rawTransfer.endDate : "",
          amount: Math.max(0, toNumber(rawTransfer.amount)),
          note: typeof rawTransfer.note === "string" ? rawTransfer.note : "",
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item) && item.amount > 0),
    transferExecutions: transferExecutions
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const rawExecution = item as {
          occurrenceKey?: unknown;
          transferId?: unknown;
          scheduledDate?: unknown;
          actualDate?: unknown;
          actualAmount?: unknown;
          fromAccountId?: unknown;
          toAccountId?: unknown;
          note?: unknown;
          updatedAt?: unknown;
        };
        const scheduledDate = typeof rawExecution.scheduledDate === "string" && isIsoDateValue(rawExecution.scheduledDate)
          ? rawExecution.scheduledDate
          : fallback.balanceBase.date;
        const actualDate = typeof rawExecution.actualDate === "string" && isIsoDateValue(rawExecution.actualDate)
          ? rawExecution.actualDate
          : scheduledDate;
        const fromAccountId = normalizeAccount(rawExecution.fromAccountId, resolvedDefaultSpaceId);
        const toAccountId = normalizeAccount(rawExecution.toAccountId, resolvedDefaultSpaceId);
        if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return null;
        return {
          occurrenceKey: typeof rawExecution.occurrenceKey === "string" && rawExecution.occurrenceKey
            ? rawExecution.occurrenceKey
            : `${String(rawExecution.transferId ?? "")}:${scheduledDate}`,
          transferId: typeof rawExecution.transferId === "string" ? rawExecution.transferId : "",
          scheduledDate,
          actualDate,
          actualAmount: Math.max(0, toNumber(rawExecution.actualAmount)),
          fromAccountId,
          toAccountId,
          note: typeof rawExecution.note === "string" ? rawExecution.note : "",
          updatedAt: typeof rawExecution.updatedAt === "string" && rawExecution.updatedAt ? rawExecution.updatedAt : nowIso(),
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item) && item.transferId && item.actualAmount > 0),
    paymentEvents: {
      monthlyRules: monthlyRules.map((item) => {
        if (!item || typeof item !== "object") return item;
        return {
          ...item,
          type: normalizeCostCenterType((item as { type?: unknown }).type),
          spaceId: normalizeSpace((item as { spaceId?: unknown }).spaceId),
          accountId: normalizeAccount(
            (item as { accountId?: unknown }).accountId,
            (item as { spaceId?: unknown }).spaceId,
          ),
        };
      }),
      oneTimeRules: oneTimeRules.map((item) => {
        if (!item || typeof item !== "object") return item;
        return {
          ...item,
          type: normalizeCostCenterType((item as { type?: unknown }).type),
          spaceId: normalizeSpace((item as { spaceId?: unknown }).spaceId),
          accountId: normalizeAccount(
            (item as { accountId?: unknown }).accountId,
            (item as { spaceId?: unknown }).spaceId,
          ),
        };
      }),
    },
    sinkingFunds: {
      items: sinkingFundsItems.map((item) => {
        if (!item || typeof item !== "object") return item;
        return {
          ...item,
          type: normalizeCostCenterType((item as { type?: unknown }).type),
          spaceId: normalizeSpace((item as { spaceId?: unknown }).spaceId),
          accountId: normalizeAccount(
            (item as { accountId?: unknown }).accountId,
            (item as { spaceId?: unknown }).spaceId,
          ),
        };
      }),
    },
    paymentStatus: Array.isArray(parsed.paymentStatus)
      ? parsed.paymentStatus.map((item) => {
        if (!item || typeof item !== "object") return item;
        return {
          ...item,
          accountId: normalizeAccount((item as { accountId?: unknown }).accountId, resolvedDefaultSpaceId),
        };
      })
      : [],
    projection: rawProjection
      ? {
        ...fallback.projection,
        ...rawProjection,
        startMonth: isValidMonthKey(rawProjection.startMonth) ? rawProjection.startMonth : fallback.projection.startMonth,
        monthsCount:
          typeof rawProjection.monthsCount === "number" && Number.isFinite(rawProjection.monthsCount)
            ? Math.max(3, Math.min(60, Math.round(rawProjection.monthsCount)))
            : fallback.projection.monthsCount,
        rows: Array.isArray(rawProjection.rows) ? rawProjection.rows : [],
        monthlySeries: Array.isArray(rawProjection.monthlySeries) ? rawProjection.monthlySeries : [],
        unresolvedItems: Array.isArray(rawProjection.unresolvedItems) ? rawProjection.unresolvedItems : [],
        suggestedFunds: Array.isArray(rawProjection.suggestedFunds) ? rawProjection.suggestedFunds : [],
        diagnostics:
          rawProjection.diagnostics && typeof rawProjection.diagnostics === "object"
            ? { ...fallback.projection.diagnostics, ...rawProjection.diagnostics }
            : fallback.projection.diagnostics,
      }
      : fallback.projection,
    diagnostics: rawDiagnostics ? { ...fallback.diagnostics, ...rawDiagnostics } : fallback.diagnostics,
    updatedAt: typeof parsed.updatedAt === "string" && parsed.updatedAt ? parsed.updatedAt : fallback.updatedAt,
  };

  return next;
}

export function buildFinanceKinds(accountId: string, versionId: string): FinanceKinds {
  return {
    indexKind: `finance.index.v2:${accountId}`,
    stateKind: `finance.state.v2:${accountId}:${versionId}`,
    attachmentKind: `finance.attach.meta.v1:${accountId}:${versionId}`,
  };
}

export async function resolveAccountId(userEmail: string) {
  return hashAccountId(userEmail);
}

export async function loadFinanceIndex(accountId: string): Promise<FinanceRecordDocument<FinanceVersionIndexV2>> {
  const kind = `finance.index.v2:${accountId}`;
  const latest = await getLatestCoreRecord<FinanceVersionIndexV2>(kind);
  if (latest.ok) {
    return {
      recordId: latest.data.record.id,
      kind: latest.data.record.kind,
      payload: normalizeFinanceIndexPayload(latest.data.record.payload),
    };
  }
  const latestError = "error" in latest ? latest.error : "core-request-failed";
  if (!isNotFoundError(latestError)) {
    throw new Error(latestError);
  }

  const payload = createDefaultVersionIndex();
  const created = await createCoreRecord({ kind, payload });
  if (!created.ok) {
    throw new Error("error" in created ? created.error : "core-request-failed");
  }
  return toDocument(created.data.record);
}

function ensureVersionConsistency(index: FinanceVersionIndexV2): FinanceVersionIndexV2 {
  const now = nowIso();
  const nextVersions = Array.isArray(index.versions) && index.versions.length > 0
    ? index.versions
    : [{ id: "default", name: "Default", createdAt: now, updatedAt: now }];
  const activeVersionId = nextVersions.some((version) => version.id === index.activeVersionId)
    ? index.activeVersionId
    : nextVersions[0].id;
  const defaultVersionId = nextVersions.some((version) => version.id === index.defaultVersionId)
    ? index.defaultVersionId
    : nextVersions[0].id;

  return {
    ...index,
    schemaVersion: 2,
    versions: nextVersions,
    activeVersionId,
    defaultVersionId,
  };
}

export async function saveFinanceIndex(doc: FinanceRecordDocument<FinanceVersionIndexV2>): Promise<FinanceRecordDocument<FinanceVersionIndexV2>> {
  const payload: FinanceVersionIndexV2 = {
    ...ensureVersionConsistency(doc.payload),
    updatedAt: nowIso(),
  };

  const updated = await updateCoreRecord({
    id: doc.recordId,
    kind: doc.kind,
    payload,
  });
  if (updated.ok) {
    return toDocument(updated.data.record);
  }
  const updatedError = "error" in updated ? updated.error : "core-request-failed";
  if (!isNotFoundError(updatedError)) {
    throw new Error(updatedError);
  }

  const created = await createCoreRecord({ kind: doc.kind, payload });
  if (!created.ok) {
    throw new Error("error" in created ? created.error : "core-request-failed");
  }
  return toDocument(created.data.record);
}

export async function loadFinanceState(accountId: string, versionId: string): Promise<FinanceRecordDocument<FinanceStateV2>> {
  const kind = `finance.state.v2:${accountId}:${versionId}`;
  const latest = await getLatestCoreRecord<FinanceStateV2>(kind);
  if (latest.ok) {
    return {
      recordId: latest.data.record.id,
      kind: latest.data.record.kind,
      payload: normalizeFinanceStatePayload(latest.data.record.payload),
    };
  }
  const latestError = "error" in latest ? latest.error : "core-request-failed";
  if (!isNotFoundError(latestError)) {
    throw new Error(latestError);
  }

  const payload = createDefaultFinanceState();
  const created = await createCoreRecord({ kind, payload });
  if (!created.ok) {
    throw new Error("error" in created ? created.error : "core-request-failed");
  }
  return toDocument(created.data.record);
}

export async function saveFinanceState(doc: FinanceRecordDocument<FinanceStateV2>): Promise<FinanceRecordDocument<FinanceStateV2>> {
  const payload: FinanceStateV2 = {
    ...doc.payload,
    schemaVersion: doc.payload.accounts ? 3 : (doc.payload.schemaVersion === 3 ? 3 : 2),
    updatedAt: nowIso(),
  };
  const updated = await updateCoreRecord({
    id: doc.recordId,
    kind: doc.kind,
    payload,
  });
  if (updated.ok) {
    return toDocument(updated.data.record);
  }
  const updatedError = "error" in updated ? updated.error : "core-request-failed";
  if (!isNotFoundError(updatedError)) {
    throw new Error(updatedError);
  }

  const created = await createCoreRecord({ kind: doc.kind, payload });
  if (!created.ok) {
    throw new Error("error" in created ? created.error : "core-request-failed");
  }
  return toDocument(created.data.record);
}

function hasMeaningfulData(state: FinanceStateV2) {
  return (
    state.entries.items.length > 0 ||
    state.confirmedIncomes.length > 0 ||
    state.outcomes.length > 0 ||
    state.transfers.length > 0 ||
    state.paymentEvents.monthlyRules.length > 0 ||
    state.paymentEvents.oneTimeRules.length > 0 ||
    state.sinkingFunds.items.length > 0
  );
}

export async function migrateLegacyIfNeeded(stateDoc: FinanceRecordDocument<FinanceStateV2>) {
  if (hasMeaningfulData(stateDoc.payload)) {
    return stateDoc;
  }

  let rawLegacy = "";
  try {
    rawLegacy = localStorage.getItem(LEGACY_STORAGE_KEY) ?? "";
  } catch {
    rawLegacy = "";
  }
  if (!rawLegacy) {
    return stateDoc;
  }

  try {
    const parsed = JSON.parse(rawLegacy) as unknown;
    const migrated = migrateLegacyState(parsed);
    if (!migrated) {
      return stateDoc;
    }

    const nextDoc = await saveFinanceState({
      ...stateDoc,
      payload: migrated,
    });
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    return nextDoc;
  } catch {
    return stateDoc;
  }
}

export async function ensureFinanceVersion(
  accountId: string,
  indexDoc: FinanceRecordDocument<FinanceVersionIndexV2>,
  targetVersionId?: string,
) {
  const index = ensureVersionConsistency(indexDoc.payload);
  const versionId = targetVersionId && index.versions.some((version) => version.id === targetVersionId)
    ? targetVersionId
    : index.activeVersionId;
  const nextIndexDoc = await saveFinanceIndex({
    ...indexDoc,
    payload: {
      ...index,
      activeVersionId: versionId,
    },
  });
  const stateDoc = await loadFinanceState(accountId, versionId);
  return { indexDoc: nextIndexDoc, stateDoc, versionId };
}

export async function deleteVersionStateRecord(accountId: string, versionId: string) {
  const kind = `finance.state.v2:${accountId}:${versionId}`;
  const latest = await getLatestCoreRecord<FinanceStateV2>(kind);
  if (!latest.ok) {
    const latestError = "error" in latest ? latest.error : "core-request-failed";
    if (isNotFoundError(latestError)) return;
    throw new Error(latestError);
  }

  const deleted = await deleteCoreRecord(latest.data.record.id);
  if (!deleted.ok) {
    const deletedError = "error" in deleted ? deleted.error : "core-request-failed";
    if (isNotFoundError(deletedError)) return;
    throw new Error(deletedError);
  }
}
