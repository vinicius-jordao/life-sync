export type MacOSContentControlCategory = {
  id: string;
  name: string;
  slug: string;
  description: string;
  createdAt: string;
  updatedAt: string;
};

export type MacOSContentControlRule = {
  id: string;
  host: string;
  normalizedHost: string;
  categoryId: string;
  enabled: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type MacOSContentControlState = {
  schemaVersion: 1;
  accountId: string;
  categories: MacOSContentControlCategory[];
  rules: MacOSContentControlRule[];
  updatedAt: string;
};

type NormalizedStateResult = {
  state: MacOSContentControlState;
  migrated: boolean;
};

const DEFAULT_CATEGORY_SEEDS = [
  {
    name: "Videos",
    description: "Streaming sites, short videos, and entertainment media hosts.",
  },
  {
    name: "Games",
    description: "Gaming platforms, launchers, and time-draining game websites.",
  },
  {
    name: "Adult",
    description: "Adult-content hosts and any site you want out of reach.",
  },
  {
    name: "Social",
    description: "Feeds, messaging sites, and social networks you want to limit.",
  },
];

function nowIso() {
  return new Date().toISOString();
}

function uid(prefix: string) {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${random}`;
}

export function normalizeContentControlSlug(raw: string) {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "category";
}

export function uniqueContentControlSlug(name: string, categories: MacOSContentControlCategory[], currentId = "") {
  const base = normalizeContentControlSlug(name);
  const used = new Set(
    categories
      .filter((category) => category.id !== currentId)
      .map((category) => category.slug),
  );

  if (!used.has(base)) return base;

  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }

  return `${base}-${suffix}`;
}

export function normalizeBlockedHost(raw: string) {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";

  let candidate = trimmed;
  if (!candidate.startsWith("http://") && !candidate.startsWith("https://")) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.trim().toLowerCase();
    if (!host) return "";
    return host.replace(/\.$/, "");
  } catch {
    const fallback = trimmed
      .replace(/^https?:\/\//, "")
      .split(/[/?#]/, 1)[0]
      .trim()
      .toLowerCase()
      .replace(/\.$/, "");
    return fallback;
  }
}

function createDefaultCategory(seed: (typeof DEFAULT_CATEGORY_SEEDS)[number]): MacOSContentControlCategory {
  const createdAt = nowIso();
  return {
    id: uid("macos-category"),
    name: seed.name,
    slug: normalizeContentControlSlug(seed.name),
    description: seed.description,
    createdAt,
    updatedAt: createdAt,
  };
}

export function createDefaultContentControlState(accountId: string): MacOSContentControlState {
  return {
    schemaVersion: 1,
    accountId,
    categories: DEFAULT_CATEGORY_SEEDS.map((seed) => createDefaultCategory(seed)),
    rules: [],
    updatedAt: nowIso(),
  };
}

function normalizeCategory(raw: unknown, fallbackTime: string): MacOSContentControlCategory | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<MacOSContentControlCategory>;
  const id = String(value.id ?? "").trim();
  const name = String(value.name ?? "").trim();
  if (!id || !name) return null;

  return {
    id,
    name,
    slug: normalizeContentControlSlug(String(value.slug ?? name)),
    description: String(value.description ?? "").trim(),
    createdAt: String(value.createdAt ?? "").trim() || fallbackTime,
    updatedAt: String(value.updatedAt ?? "").trim() || fallbackTime,
  };
}

function normalizeRule(raw: unknown, fallbackTime: string, fallbackCategoryId: string): MacOSContentControlRule | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<MacOSContentControlRule>;
  const id = String(value.id ?? "").trim();
  if (!id) return null;

  const originalHost = String(value.host ?? value.normalizedHost ?? "").trim();
  const normalizedHost = normalizeBlockedHost(String(value.normalizedHost ?? originalHost));
  if (!normalizedHost) return null;

  return {
    id,
    host: originalHost || normalizedHost,
    normalizedHost,
    categoryId: String(value.categoryId ?? "").trim() || fallbackCategoryId,
    enabled: Boolean(value.enabled),
    notes: String(value.notes ?? "").trim(),
    createdAt: String(value.createdAt ?? "").trim() || fallbackTime,
    updatedAt: String(value.updatedAt ?? "").trim() || fallbackTime,
  };
}

export function normalizeContentControlState(raw: unknown, accountId: string): NormalizedStateResult {
  const fallback = createDefaultContentControlState(accountId);
  if (!raw || typeof raw !== "object") {
    return { state: fallback, migrated: true };
  }

  const value = raw as Partial<MacOSContentControlState>;
  const fallbackTime = nowIso();
  const categories = Array.isArray(value.categories)
    ? value.categories
      .map((entry) => normalizeCategory(entry, fallbackTime))
      .filter((entry): entry is MacOSContentControlCategory => Boolean(entry))
    : [];

  const safeCategories = categories.length > 0 ? categories : fallback.categories;
  const safeCategoryIds = new Set(safeCategories.map((category) => category.id));
  const fallbackCategoryId = safeCategories[0]?.id ?? fallback.categories[0].id;

  const rules = Array.isArray(value.rules)
    ? value.rules
      .map((entry) => normalizeRule(entry, fallbackTime, fallbackCategoryId))
      .filter((entry): entry is MacOSContentControlRule => Boolean(entry))
      .map((rule) => ({
        ...rule,
        categoryId: safeCategoryIds.has(rule.categoryId) ? rule.categoryId : fallbackCategoryId,
      }))
    : [];

  return {
    state: {
      schemaVersion: 1,
      accountId,
      categories: safeCategories,
      rules,
      updatedAt: String(value.updatedAt ?? "").trim() || fallbackTime,
    },
    migrated: categories.length === 0,
  };
}
