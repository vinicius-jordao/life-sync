import { IconCurrencyDollar } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const financesManifest = defineModuleManifest({
  id: "finances",
  version: "1.0.0",
  displayName: "Finances",
  description: "Complete control of income, expenses, goals, and financial simulations",
  owner: "core",
  status: "beta",
  route: "/finances",
  icon: IconCurrencyDollar,
  accentColor: "var(--green-100)",
  capabilities: ["core.records.read", "core.records.write", "core.files.read", "core.files.write", "sync.participate", "offline.local"],
  dataKinds: ["finances.planner.v1", "finances.attachments.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "available",
});
