import { IconFolderOpen } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const filesManifest = defineModuleManifest({
  id: "files",
  version: "1.0.0",
  displayName: "Files",
  description: "Central manager for documents, photos, and media",
  owner: "core",
  status: "beta",
  route: "/files",
  icon: IconFolderOpen,
  accentColor: "var(--primary-100)",
  capabilities: ["core.records.read", "core.records.write", "core.files.read", "core.files.write", "offline.local"],
  dataKinds: ["files.config.v1", "files.items.v1", "files.folders.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "available",
});
