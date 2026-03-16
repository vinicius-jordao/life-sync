import { IconBrandAws } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const awsManifest = defineModuleManifest({
  id: "aws",
  version: "1.0.0",
  displayName: "AWS",
  description: "Accounts, services, budgets, and operational structure for your AWS stack",
  owner: "core",
  status: "beta",
  route: "/aws",
  icon: IconBrandAws,
  accentColor: "var(--orange-100)",
  capabilities: ["core.records.read", "core.records.write", "desktop.aws", "offline.local"],
  dataKinds: ["aws.connections.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "available",
});
