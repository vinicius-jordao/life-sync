import { IconMail } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const emailsManifest = defineModuleManifest({
  id: "emails",
  version: "1.0.0",
  displayName: "Emails",
  description: "Centralized view and organization for all your emails",
  owner: "core",
  status: "experimental",
  route: "/emails",
  icon: IconMail,
  accentColor: "var(--purple-15)",
  capabilities: ["core.records.read", "core.records.write", "offline.local"],
  dataKinds: ["emails.state.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "coming_soon",
});
