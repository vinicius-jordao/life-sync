import {
  buildModuleCatalog,
  buildModuleMaps,
  createModuleRegistry,
  getDefaultEnabledModuleIds,
  type LifeSyncModuleCatalogItem,
  type LifeSyncModuleDefinition,
} from "@/module-sdk/registry";
import { awsManifest } from "@/modules/core/aws/manifest";
import { emailsManifest } from "@/modules/core/emails/manifest";
import { filesManifest } from "@/modules/core/files/manifest";
import { financesManifest } from "@/modules/core/finances/manifest";
import { habitsManifest } from "@/modules/core/habits/manifest";
import { macosManifest } from "@/modules/core/macos/manifest";
import { notesManifest } from "@/modules/core/notes/manifest";
import { remindersManifest } from "@/modules/core/reminders/manifest";
import { vehiclesManifest } from "@/modules/core/vehicles/manifest";

export const MODULE_REGISTRY: LifeSyncModuleDefinition[] = createModuleRegistry([
  {
    manifest: macosManifest,
    load: () => import("@/modules/core/macos"),
  },
  {
    manifest: awsManifest,
    load: () => import("@/modules/core/aws"),
  },
  {
    manifest: financesManifest,
    load: () => import("@/modules/core/finances"),
  },
  {
    manifest: vehiclesManifest,
    load: () => import("@/modules/core/vehicles"),
  },
  {
    manifest: remindersManifest,
    load: () => import("@/modules/core/reminders"),
  },
  {
    manifest: habitsManifest,
    load: () => import("@/modules/core/habits"),
  },
  {
    manifest: notesManifest,
    load: () => import("@/modules/core/notes"),
  },
  {
    manifest: filesManifest,
    load: () => import("@/modules/core/files"),
  },
  {
    manifest: emailsManifest,
    load: () => import("@/modules/core/emails"),
  },
]);

export const MODULE_CATALOG: LifeSyncModuleCatalogItem[] = buildModuleCatalog(MODULE_REGISTRY);
export const MODULE_MANIFESTS = MODULE_REGISTRY.map((definition) => definition.manifest);
export const DEFAULT_ENABLED_MODULE_IDS = getDefaultEnabledModuleIds(MODULE_REGISTRY);

const moduleMaps = buildModuleMaps(MODULE_REGISTRY);

export const MODULE_REGISTRY_BY_ID = moduleMaps.byId;
export const MODULE_REGISTRY_BY_ROUTE = moduleMaps.byRoute;
