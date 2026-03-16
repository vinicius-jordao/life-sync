import { IconBrandApple } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const macosManifest = defineModuleManifest({
  id: "macos",
  version: "1.0.0",
  displayName: "macOS",
  description: "Hub for macOS modules, addons, and integrations",
  owner: "core",
  status: "beta",
  route: "/macos",
  icon: IconBrandApple,
  accentColor: "var(--dark-95)",
  capabilities: ["core.records.read", "core.records.write", "desktop.macos", "offline.local"],
  dataKinds: ["macos.hosts.v1", "macos.categories.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "available",
});
