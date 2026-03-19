import {
  buildModuleCatalog,
  buildModuleMaps,
  createModuleRegistry,
  getDefaultEnabledModuleIds,
  type LifeSyncModuleCatalogItem,
  type LifeSyncModuleDefinition,
} from "@/module-sdk/registry";
import { financesManifest } from "@/modules/core/finances/manifest";
import { habitsManifest } from "@/modules/core/habits/manifest";
import { notesManifest } from "@/modules/core/notes/manifest";
import { remindersManifest } from "@/modules/core/reminders/manifest";

export const MODULE_REGISTRY: LifeSyncModuleDefinition[] = createModuleRegistry([
  {
    manifest: financesManifest,
    load: () => import("@/modules/core/finances"),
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
]);

export const MODULE_CATALOG: LifeSyncModuleCatalogItem[] = buildModuleCatalog(MODULE_REGISTRY);
export const MODULE_MANIFESTS = MODULE_REGISTRY.map((definition) => definition.manifest);
export const DEFAULT_ENABLED_MODULE_IDS = getDefaultEnabledModuleIds(MODULE_REGISTRY);

const moduleMaps = buildModuleMaps(MODULE_REGISTRY);

export const MODULE_REGISTRY_BY_ID = moduleMaps.byId;
export const MODULE_REGISTRY_BY_ROUTE = moduleMaps.byRoute;
