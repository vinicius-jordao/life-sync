import { describe, expect, it } from "vitest";
import { buildProjection } from "@/features/finances/planner";
import { createDefaultFinanceState } from "@/features/finances/migration";

describe("finance planner", () => {
  it("delays a bill within allowed max delay", () => {
    const state = createDefaultFinanceState("2026-03");
    state.balanceBase.amount = 0;
    state.entries.items.push({
      id: "entry-1",
      name: "Salario",
      amount: 500,
      type: "pessoal",
      frequency: "mensal",
      day: 5,
      date: "",
      startDate: "2026-03-01",
    });
    state.paymentEvents.monthlyRules.push({
      id: "bill-1",
      item: "Aluguel",
      value: 900,
      type: "pessoal",
      priority: 10,
      maxDelayMonths: 1,
      lateFinePercent: 0,
      lateInterestMonthlyPercent: 0,
      day: 10,
      startDate: "2026-03-01",
      endDate: "",
    });

    const projection = buildProjection(state, { startMonth: "2026-03", monthsCount: 2 });

    expect(projection.diagnostics.delayedCount).toBeGreaterThan(0);
    expect(projection.rows.some((row) => row.status === "remanejado")).toBe(true);
  });

  it("marks as unresolved when there is no cash in horizon", () => {
    const state = createDefaultFinanceState("2026-03");
    state.balanceBase.amount = 0;
    state.entries.items.push({
      id: "entry-1",
      name: "Salario",
      amount: 200,
      type: "pessoal",
      frequency: "mensal",
      day: 5,
      date: "",
      startDate: "2026-03-01",
    });
    state.paymentEvents.oneTimeRules.push({
      id: "bill-1",
      item: "Aluguel",
      value: 900,
      type: "pessoal",
      priority: 10,
      maxDelayMonths: 0,
      lateFinePercent: 0,
      lateInterestMonthlyPercent: 0,
      date: "2026-03-10",
    });

    const projection = buildProjection(state, { startMonth: "2026-03", monthsCount: 1 });

    expect(projection.diagnostics.unresolvedCount).toBeGreaterThan(0);
    expect(projection.unresolvedItems.length).toBeGreaterThan(0);
  });

  it("keeps scheduling after delay limit when cash appears later in the horizon", () => {
    const state = createDefaultFinanceState("2026-03");
    state.balanceBase.amount = 0;
    state.entries.items.push({
      id: "entry-1",
      name: "Salario",
      amount: 500,
      type: "pessoal",
      frequency: "mensal",
      day: 5,
      date: "",
      startDate: "2026-03-01",
    });
    state.paymentEvents.oneTimeRules.push({
      id: "bill-1",
      item: "Aluguel",
      value: 900,
      type: "pessoal",
      priority: 10,
      maxDelayMonths: 0,
      lateFinePercent: 0,
      lateInterestMonthlyPercent: 0,
      date: "2026-03-10",
    });

    const projection = buildProjection(state, { startMonth: "2026-03", monthsCount: 2 });
    const billRow = projection.rows.find((row) => row.obligationKey === "bill-1:2026-03-10");

    expect(billRow).toBeTruthy();
    expect(billRow?.status).toBe("remanejado");
    expect(billRow?.scheduledDate).toBe("2026-04-05");
    expect(projection.diagnostics.unresolvedCount).toBe(0);
  });

  it("accounts for unplanned expenses in the payment feasibility timeline", () => {
    const state = createDefaultFinanceState("2026-03");
    state.balanceBase.amount = 0;
    state.balanceBase.date = "2026-03-01";

    state.entries.items.push({
      id: "entry-1",
      name: "One-time income",
      amount: 1000,
      type: "pessoal",
      frequency: "pontual",
      day: 1,
      date: "2026-03-10",
      startDate: "2026-03-10",
    });

    state.outcomes.push({
      id: "outcome-1",
      name: "Unplanned expense",
      amount: 200,
      date: "2026-03-09",
      type: "pessoal",
    });

    state.paymentEvents.oneTimeRules.push({
      id: "bill-1",
      item: "Bill due",
      value: 1000,
      type: "pessoal",
      priority: 10,
      maxDelayMonths: 0,
      lateFinePercent: 0,
      lateInterestMonthlyPercent: 0,
      date: "2026-03-10",
    });

    const projection = buildProjection(state, { startMonth: "2026-03", monthsCount: 1 });
    const billRow = projection.rows.find((row) => row.obligationKey === "bill-1:2026-03-10");

    expect(billRow).toBeTruthy();
    expect(billRow?.status).toBe("nao-resolvido");
    expect(projection.diagnostics.unresolvedCount).toBe(1);
  });

  it("finds the first viable payment date automatically within delay policy", () => {
    const state = createDefaultFinanceState("2026-03");
    state.balanceBase.amount = 0;
    state.balanceBase.date = "2026-03-01";

    state.paymentEvents.oneTimeRules.push({
      id: "bill-1",
      item: "Conta única",
      value: 1000,
      type: "pessoal",
      priority: 10,
      maxDelayMonths: 1,
      lateFinePercent: 0,
      lateInterestMonthlyPercent: 0,
      date: "2026-03-05",
    });

    state.confirmedIncomes.push({
      id: "income-1",
      source: "Entrada pontual",
      amount: 1000,
      date: "2026-03-20",
    });

    const projection = buildProjection(state, { startMonth: "2026-03", monthsCount: 3 });
    const billRow = projection.rows.find((row) => row.obligationKey === "bill-1:2026-03-05");

    expect(billRow).toBeTruthy();
    expect(billRow?.status).toBe("remanejado");
    expect(billRow?.scheduledDate).toBe("2026-03-20");
  });
});
