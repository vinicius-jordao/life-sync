import { IconPuzzle } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const communityTemplateManifest = defineModuleManifest({
  id: "community-template",
  version: "0.1.0",
  displayName: "Community Template",
  description: "Starter template for community-contributed LifeSync modules.",
  owner: "community",
  status: "experimental",
  route: "/community-template",
  icon: IconPuzzle,
  accentColor: "var(--primary-100)",
  capabilities: ["core.records.read", "core.records.write", "offline.local"],
  dataKinds: ["community.template.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "coming_soon",
});
