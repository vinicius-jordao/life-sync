import { describe, expect, it } from "vitest";
import { MODULE_CATALOG, MODULE_REGISTRY, MODULE_REGISTRY_BY_ID, MODULE_REGISTRY_BY_ROUTE } from "@/modules/registry";

describe("module registry", () => {
  it("keeps ids and routes unique across the app", () => {
    const ids = MODULE_CATALOG.map((module) => module.id);
    const routes = MODULE_CATALOG.map((module) => module.route);

    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it("exposes route and id lookups for every registered module", () => {
    expect(MODULE_REGISTRY.length).toBe(MODULE_CATALOG.length);

    for (const definition of MODULE_REGISTRY) {
      expect(MODULE_REGISTRY_BY_ID.get(definition.manifest.id)).toBe(definition);
      expect(MODULE_REGISTRY_BY_ROUTE.get(definition.manifest.route)).toBe(definition);
      expect(typeof definition.load).toBe("function");
    }
  });

  it("keeps a coming-soon placeholder module in the shared registry", () => {
    const emails = MODULE_CATALOG.find((module) => module.id === "emails");

    expect(emails).toBeDefined();
    expect(emails?.availability).toBe("coming_soon");
    expect(emails?.route).toBe("/emails");
  });

  it("registers the habits module in the shared registry", () => {
    const habits = MODULE_CATALOG.find((module) => module.id === "habits");

    expect(habits).toBeDefined();
    expect(habits?.route).toBe("/habits");
    expect(habits?.availability).toBe("available");
  });
});
