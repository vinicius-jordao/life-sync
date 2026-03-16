import type { ComponentType } from "react";
import type { LifeSyncModuleManifest } from "@/module-sdk/manifest";

export type LifeSyncModuleLoadResult = {
  default: ComponentType;
};

export type LifeSyncModuleLoadFn = () => Promise<LifeSyncModuleLoadResult>;

export type LifeSyncModuleDefinition = {
  manifest: LifeSyncModuleManifest;
  load: LifeSyncModuleLoadFn;
};

export type LifeSyncModuleCatalogItem = {
  id: string;
  name: string;
  description: string;
  icon: LifeSyncModuleManifest["icon"];
  color: string;
  route: string;
  owner: LifeSyncModuleManifest["owner"];
  status: LifeSyncModuleManifest["status"];
  availability: LifeSyncModuleManifest["availability"];
  version: string;
  capabilities: string[];
  dataKinds: string[];
  defaultEnabled: boolean;
  minAppVersion: string;
  dependsOn: string[];
};

function normalizeStringList(values: string[]) {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }

  return normalized;
}

function normalizeRoute(route: string) {
  const trimmed = route.trim();
  if (!trimmed) {
    throw new Error("module-registry-route-required");
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function createModuleRegistry(definitions: LifeSyncModuleDefinition[]) {
  const seenIds = new Set<string>();
  const seenRoutes = new Set<string>();

  const registry = definitions.map((definition) => {
    const id = definition.manifest.id.trim();
    const route = normalizeRoute(definition.manifest.route);
    const version = definition.manifest.version.trim();
    const displayName = definition.manifest.displayName.trim();
    const description = definition.manifest.description.trim();
    const minAppVersion = definition.manifest.minAppVersion.trim();

    if (!id) {
      throw new Error("module-registry-id-required");
    }
    if (!version) {
      throw new Error(`module-registry-version-required:${id}`);
    }
    if (!displayName) {
      throw new Error(`module-registry-display-name-required:${id}`);
    }
    if (!description) {
      throw new Error(`module-registry-description-required:${id}`);
    }
    if (!minAppVersion) {
      throw new Error(`module-registry-min-app-version-required:${id}`);
    }
    if (seenIds.has(id)) {
      throw new Error(`module-registry-duplicate-id:${id}`);
    }
    if (seenRoutes.has(route)) {
      throw new Error(`module-registry-duplicate-route:${route}`);
    }

    seenIds.add(id);
    seenRoutes.add(route);

    return {
      ...definition,
      manifest: {
        ...definition.manifest,
        id,
        route,
        version,
        displayName,
        description,
        minAppVersion,
        capabilities: normalizeStringList(definition.manifest.capabilities),
        dataKinds: normalizeStringList(definition.manifest.dataKinds),
        dependsOn: normalizeStringList(definition.manifest.dependsOn),
      },
    };
  });

  const registryIds = new Set(registry.map((definition) => definition.manifest.id));
  for (const definition of registry) {
    for (const dependencyId of definition.manifest.dependsOn) {
      if (dependencyId === definition.manifest.id) {
        throw new Error(`module-registry-self-dependency:${definition.manifest.id}`);
      }
      if (!registryIds.has(dependencyId)) {
        throw new Error(`module-registry-missing-dependency:${definition.manifest.id}:${dependencyId}`);
      }
    }
  }

  return registry;
}

export function toModuleCatalogItem(manifest: LifeSyncModuleManifest): LifeSyncModuleCatalogItem {
  return {
    id: manifest.id,
    name: manifest.displayName,
    description: manifest.description,
    icon: manifest.icon,
    color: manifest.accentColor,
    route: manifest.route,
    owner: manifest.owner,
    status: manifest.status,
    availability: manifest.availability,
    version: manifest.version,
    capabilities: [...manifest.capabilities],
    dataKinds: [...manifest.dataKinds],
    defaultEnabled: manifest.defaultEnabled,
    minAppVersion: manifest.minAppVersion,
    dependsOn: [...manifest.dependsOn],
  };
}

export function buildModuleCatalog(definitions: LifeSyncModuleDefinition[]) {
  return definitions.map((definition) => toModuleCatalogItem(definition.manifest));
}

export function buildModuleMaps(definitions: LifeSyncModuleDefinition[]) {
  return {
    byId: new Map(definitions.map((definition) => [definition.manifest.id, definition] as const)),
    byRoute: new Map(definitions.map((definition) => [definition.manifest.route, definition] as const)),
  };
}

export function getDefaultEnabledModuleIds(definitions: LifeSyncModuleDefinition[]) {
  return definitions
    .filter((definition) => definition.manifest.defaultEnabled && definition.manifest.availability === "available")
    .map((definition) => definition.manifest.id);
}
