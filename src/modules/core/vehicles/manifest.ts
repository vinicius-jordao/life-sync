import { IconCar } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const vehiclesManifest = defineModuleManifest({
  id: "vehicles",
  version: "1.0.0",
  displayName: "Vehicles",
  description: "Maintenance history, fuel logs, and preventive alerts",
  owner: "core",
  status: "beta",
  route: "/vehicles",
  icon: IconCar,
  accentColor: "var(--blue-100)",
  capabilities: ["core.records.read", "core.records.write", "offline.local"],
  dataKinds: ["vehicles.state.v2"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "available",
});
