import { describe, expect, it } from "vitest";
import { migrateLegacyState } from "@/features/finances/migration";

describe("finance migration", () => {
  it("converts legacy v1 shape to state v3", () => {
    const legacy = {
      baseBalance: 1500,
      incomeRules: [
        {
          id: "inc-1",
          name: "Salario",
          amount: 3200,
          type: "pessoal",
          frequency: "mensal",
          day: 5,
          startDate: "2026-03-01",
        },
      ],
      records: [
        {
          id: "rec-1",
          item: "Aluguel",
          amount: 1800,
          type: "pessoal",
          mode: "mensal",
          priority: 10,
          maxDelayMonths: 1,
          day: 10,
          startDate: "2026-03-01",
        },
      ],
      funds: [
        {
          id: "fund-1",
          name: "IPVA",
          target: 1200,
          saved: 200,
          startDate: "2026-03-01",
          dueDate: "2026-12-10",
          type: "pessoal",
          priority: 7,
        },
      ],
    };

    const migrated = migrateLegacyState(legacy);

    expect(migrated).not.toBeNull();
    expect(migrated?.schemaVersion).toBe(3);
    expect(migrated?.balanceBase.amount).toBe(1500);
    expect(migrated?.entries.items).toHaveLength(1);
    expect(migrated?.paymentEvents.monthlyRules).toHaveLength(1);
    expect(migrated?.sinkingFunds.items).toHaveLength(1);
  });
});
