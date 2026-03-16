import { IconListCheck } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const remindersManifest = defineModuleManifest({
  id: "reminders",
  version: "1.0.0",
  displayName: "Reminders",
  description: "Apple-style reminders with Kanban status workflow",
  owner: "core",
  status: "beta",
  route: "/reminders",
  icon: IconListCheck,
  accentColor: "var(--primary-100)",
  capabilities: ["core.records.read", "core.records.write", "offline.local"],
  dataKinds: ["reminders.kanban.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "available",
});
