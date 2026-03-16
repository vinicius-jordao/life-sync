import type { TablerIcon } from "@tabler/icons-react";

export type LifeSyncModuleOwner = "core" | "community";
export type LifeSyncModuleStatus = "experimental" | "beta" | "stable" | "internal";
export type LifeSyncModuleAvailability = "available" | "coming_soon";

export type LifeSyncModuleCapability =
  | "core.records.read"
  | "core.records.write"
  | "core.files.read"
  | "core.files.write"
  | "sync.participate"
  | "desktop.aws"
  | "desktop.macos"
  | "offline.local";

export type LifeSyncModuleManifest = {
  id: string;
  version: string;
  displayName: string;
  description: string;
  owner: LifeSyncModuleOwner;
  status: LifeSyncModuleStatus;
  route: string;
  icon: TablerIcon;
  accentColor: string;
  capabilities: LifeSyncModuleCapability[];
  dataKinds: string[];
  defaultEnabled: boolean;
  minAppVersion: string;
  dependsOn: string[];
  availability: LifeSyncModuleAvailability;
};

export function defineModuleManifest(manifest: LifeSyncModuleManifest) {
  return manifest;
}
