export type FinanceRecordType = string;
export type FinanceExpenseType = string;
export type FinanceFrequency = "mensal" | "pontual";
export type FinanceTab = "transactions" | "recurring" | "accounts" | "planning" | "settings";

export interface FinanceCostCenter {
  id: string;
  name: string;
}

export interface FinanceSpace {
  id: string;
  name: string;
  color: string;
  active: boolean;
}

export interface FinanceAccount {
  id: string;
  name: string;
  spaceId: string;
  openingBalance: number;
  balanceDate: string;
  active: boolean;
}

export interface FinanceVersionItem {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceVersionIndexV2 {
  schemaVersion: 2;
  defaultVersionId: string;
  activeVersionId: string;
  cardsMonth: string;
  visualHorizonMonths: number;
  versions: FinanceVersionItem[];
  createdAt: string;
  updatedAt: string;
}

export interface FinanceEntryItem {
  id: string;
  name: string;
  amount: number;
  type: FinanceRecordType;
  spaceId?: string;
  accountId?: string;
  frequency: FinanceFrequency;
  day: number;
  date: string;
  startDate: string;
}

export interface FinanceConfirmedIncome {
  id: string;
  source: string;
  spaceId?: string;
  accountId?: string;
  date: string;
  amount: number;
  plannedEntryId?: string;
  plannedOccurrenceDate?: string;
}

export interface FinanceOutcome {
  id: string;
  name: string;
  date: string;
  type: FinanceExpenseType;
  spaceId?: string;
  accountId?: string;
  amount: number;
}

export interface FinanceRuleBase {
  id: string;
  item: string;
  value: number;
  type: FinanceExpenseType;
  priority: number;
  maxDelayMonths: number;
  lateFinePercent: number;
  lateInterestMonthlyPercent: number;
}

export interface FinanceMonthlyRule extends FinanceRuleBase {
  spaceId?: string;
  accountId?: string;
  day: number;
  startDate: string;
  endDate: string;
}

export interface FinanceOneTimeRule extends FinanceRuleBase {
  spaceId?: string;
  accountId?: string;
  date: string;
}

export interface FinanceSinkingFund {
  id: string;
  name: string;
  targetAmount: number;
  savedAmount: number;
  startDate: string;
  dueDate: string;
  type: FinanceExpenseType;
  spaceId?: string;
  accountId?: string;
  priority: number;
}

export interface FinanceTransfer {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  frequency: FinanceFrequency;
  date: string;
  day: number;
  startDate: string;
  endDate: string;
  amount: number;
  note: string;
}

export interface FinanceTransferExecution {
  occurrenceKey: string;
  transferId: string;
  scheduledDate: string;
  actualDate: string;
  actualAmount: number;
  fromAccountId: string;
  toAccountId: string;
  note: string;
  updatedAt: string;
}

export interface FinancePaymentStatus {
  obligationKey: string;
  paid: boolean;
  paidAmount: number;
  paidDate: string;
  accountId?: string;
  attachmentId: string;
  attachmentName: string;
}

export interface AgendaProjectionRow {
  id: string;
  obligationKey: string;
  month: string;
  item: string;
  type: FinanceExpenseType;
  source: "agenda" | "fund";
  accountId?: string;
  dueDate: string;
  scheduledDate: string;
  amount: number;
  priority: number;
  maxDelayMonths: number;
  status: "pago" | "pendente" | "remanejado" | "nao-resolvido";
  projectedBalance: number;
  realBalance: number;
  savedBalance: number;
  paidAmount: number;
  paidDate: string;
  reason: string;
}

export interface ProjectionMonthSeries {
  month: string;
  incomes: number;
  outcomes: number;
  obligations: number;
  projectedBalance: number;
  paidCount: number;
  delayedCount: number;
  unresolvedCount: number;
}

export interface PlanningDiagnostics {
  summary: string;
  recurringIncomeMonthly: number;
  unresolvedCount: number;
  unresolvedValue: number;
  capitalNeeded: number;
  extraMonthlyNeeded: number;
  minimumMonthlyIncome: number;
  delayedCount: number;
  paidCount: number;
}

export interface ProjectionResult {
  startMonth: string;
  monthsCount: number;
  minAccumulated: number;
  capitalNeeded: number;
  rows: AgendaProjectionRow[];
  monthlySeries: ProjectionMonthSeries[];
  unresolvedItems: Array<{
    obligationKey: string;
    item: string;
    amount: number;
    dueDate: string;
    priority: number;
  }>;
  suggestedFunds: FinanceSinkingFund[];
  diagnostics: PlanningDiagnostics;
}

export interface FinanceStateV2 {
  schemaVersion: 2 | 3;
  financeCostCenters: FinanceCostCenter[];
  spaces?: FinanceSpace[];
  defaultSpaceId?: string;
  accounts?: FinanceAccount[];
  activeScopeId?: string;
  balanceBase: {
    amount: number;
    date: string;
  };
  entries: {
    items: FinanceEntryItem[];
  };
  confirmedIncomes: FinanceConfirmedIncome[];
  outcomes: FinanceOutcome[];
  transfers: FinanceTransfer[];
  transferExecutions: FinanceTransferExecution[];
  paymentEvents: {
    monthlyRules: FinanceMonthlyRule[];
    oneTimeRules: FinanceOneTimeRule[];
  };
  sinkingFunds: {
    items: FinanceSinkingFund[];
  };
  paymentStatus: FinancePaymentStatus[];
  projection: ProjectionResult;
  diagnostics: PlanningDiagnostics;
  updatedAt: string;
}

export interface FinanceStateV3 extends FinanceStateV2 {
  schemaVersion: 3;
  accounts: FinanceAccount[];
}

export interface FinanceKinds {
  indexKind: string;
  stateKind: string;
  attachmentKind: string;
}

export interface FinanceRecordDocument<TPayload> {
  recordId: string;
  kind: string;
  payload: TPayload;
}
