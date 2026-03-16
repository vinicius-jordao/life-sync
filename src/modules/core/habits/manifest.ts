import { IconCalendarCheck } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const habitsManifest = defineModuleManifest({
  id: "habits",
  version: "1.0.0",
  displayName: "Habits",
  description: "Track binary daily habits in a weekly view with streaks and backfill.",
  owner: "core",
  status: "experimental",
  route: "/habits",
  icon: IconCalendarCheck,
  accentColor: "var(--green-100)",
  capabilities: ["core.records.read", "core.records.write", "offline.local"],
  dataKinds: ["habits.state.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "available",
});
