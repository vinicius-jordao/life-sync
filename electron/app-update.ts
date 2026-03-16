import { app, shell } from "electron";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type DesktopUpdateState = "idle" | "checking" | "available" | "unavailable" | "error" | "disabled";

export type DesktopUpdateStatus = {
  state: DesktopUpdateState;
  configured: boolean;
  currentVersion: string;
  latestVersion: string;
  downloadUrl: string;
  notes: string;
  publishedAt: string;
  checkedAt: string;
  channel: string;
  manifestUrl: string;
  error: string;
};

type DesktopUpdateConfig = {
  manifestUrl: string;
  channel: string;
};

type DesktopUpdateManifest = {
  version: string;
  downloadUrl: string;
  notes: string;
  publishedAt: string;
};

type PackageConfig = {
  lifesync?: {
    updates?: {
      manifestUrl?: unknown;
      channel?: unknown;
    };
  };
};

type ParsedVersion = {
  core: number[];
  prerelease: Array<string | number> | null;
};

function nowIso() {
  return new Date().toISOString();
}

function asText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function buildDefaultStatus(): DesktopUpdateStatus {
  return {
    state: "idle",
    configured: false,
    currentVersion: app.getVersion(),
    latestVersion: "",
    downloadUrl: "",
    notes: "",
    publishedAt: "",
    checkedAt: "",
    channel: "stable",
    manifestUrl: "",
    error: "",
  };
}

function parseVersion(value: string): ParsedVersion | null {
  const normalized = value.trim().replace(/^v/i, "");
  if (!normalized) return null;

  const [withoutBuild] = normalized.split("+", 1);
  const [corePart, prereleasePart] = withoutBuild.split("-", 2);
  if (!/^\d+(?:\.\d+)*$/.test(corePart)) {
    return null;
  }

  const core = corePart.split(".").map((segment) => Number(segment));
  const prerelease = prereleasePart
    ? prereleasePart
        .split(".")
        .filter(Boolean)
        .map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment.toLowerCase()))
    : null;

  return {
    core,
    prerelease: prerelease && prerelease.length > 0 ? prerelease : null,
  };
}

function comparePrereleaseIdentifier(a: string | number, b: string | number) {
  const aIsNumber = typeof a === "number";
  const bIsNumber = typeof b === "number";
  if (aIsNumber && bIsNumber) {
    return a - b;
  }
  if (aIsNumber) return -1;
  if (bIsNumber) return 1;
  return String(a).localeCompare(String(b));
}

// Implements the SemVer precedence rules needed for update checks.
function compareVersions(a: string, b: string) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) {
    throw new Error("app-update-invalid-version");
  }

  const maxCoreLength = Math.max(left.core.length, right.core.length);
  for (let index = 0; index < maxCoreLength; index += 1) {
    const delta = (left.core[index] ?? 0) - (right.core[index] ?? 0);
    if (delta !== 0) {
      return delta;
    }
  }

  if (!left.prerelease && !right.prerelease) {
    return 0;
  }
  if (!left.prerelease) return 1;
  if (!right.prerelease) return -1;

  const maxPrereleaseLength = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < maxPrereleaseLength; index += 1) {
    const leftIdentifier = left.prerelease[index];
    const rightIdentifier = right.prerelease[index];
    if (leftIdentifier === undefined) return -1;
    if (rightIdentifier === undefined) return 1;

    const delta = comparePrereleaseIdentifier(leftIdentifier, rightIdentifier);
    if (delta !== 0) {
      return delta;
    }
  }

  return 0;
}

async function readPackageUpdateConfig(isDev: boolean): Promise<DesktopUpdateConfig> {
  const envManifestUrl = asText(process.env.LIFESYNC_UPDATE_MANIFEST_URL);
  const envChannel = asText(process.env.LIFESYNC_UPDATE_CHANNEL);

  let packageManifestUrl = "";
  let packageChannel = "";

  try {
    const packagePath = isDev
      ? path.join(process.cwd(), "package.json")
      : path.join(app.getAppPath(), "package.json");
    const raw = await readFile(packagePath, "utf8");
    const parsed = JSON.parse(raw) as PackageConfig;
    packageManifestUrl = asText(parsed.lifesync?.updates?.manifestUrl);
    packageChannel = asText(parsed.lifesync?.updates?.channel);
  } catch {
    // Ignore package metadata lookup errors and fall back to env/default values.
  }

  return {
    manifestUrl: envManifestUrl || packageManifestUrl,
    channel: envChannel || packageChannel || "stable",
  };
}

async function fetchUpdateManifest(manifestUrl: string): Promise<DesktopUpdateManifest> {
  const response = await fetch(manifestUrl, {
    headers: {
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    throw new Error(`app-update-manifest-fetch-failed:${response.status}`);
  }

  const payload: unknown = await response.json().catch(() => null);
  const source = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};

  const version = asText(source.version);
  if (!version) {
    throw new Error("app-update-manifest-version-required");
  }

  const downloadUrl = asText(source.downloadUrl);
  if (!downloadUrl) {
    throw new Error("app-update-manifest-download-url-required");
  }

  const parsedDownloadUrl = new URL(downloadUrl);
  if (parsedDownloadUrl.protocol !== "https:" && parsedDownloadUrl.protocol !== "http:") {
    throw new Error("app-update-manifest-download-url-invalid");
  }

  return {
    version,
    downloadUrl: parsedDownloadUrl.toString(),
    notes: asText(source.notes),
    publishedAt: asText(source.publishedAt),
  };
}

export function createDesktopUpdateService(input: { isDev: boolean }) {
  let status = buildDefaultStatus();

  async function getStatus() {
    const config = await readPackageUpdateConfig(input.isDev);
    status = {
      ...status,
      currentVersion: app.getVersion(),
      configured: Boolean(config.manifestUrl),
      manifestUrl: config.manifestUrl,
      channel: config.channel,
    };
    return { ...status };
  }

  async function checkForUpdates() {
    const config = await readPackageUpdateConfig(input.isDev);
    status = {
      ...buildDefaultStatus(),
      state: "checking",
      configured: Boolean(config.manifestUrl),
      manifestUrl: config.manifestUrl,
      channel: config.channel,
    };

    if (!config.manifestUrl) {
      status = {
        ...status,
        state: "disabled",
        checkedAt: nowIso(),
      };
      return { ...status };
    }

    try {
      const manifest = await fetchUpdateManifest(config.manifestUrl);
      const hasUpdate = compareVersions(manifest.version, app.getVersion()) > 0;

      status = {
        ...status,
        state: hasUpdate ? "available" : "unavailable",
        latestVersion: manifest.version,
        downloadUrl: manifest.downloadUrl,
        notes: manifest.notes,
        publishedAt: manifest.publishedAt,
        checkedAt: nowIso(),
        error: "",
      };
      return { ...status };
    } catch (error) {
      status = {
        ...status,
        state: "error",
        checkedAt: nowIso(),
        error: error instanceof Error ? error.message : "app-update-check-failed",
      };
      return { ...status };
    }
  }

  async function openDownload() {
    const current = await getStatus();
    const rawUrl = current.downloadUrl.trim();
    if (!rawUrl) {
      return { ok: false as const, error: "app-update-download-unavailable" };
    }

    try {
      const parsedUrl = new URL(rawUrl);
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
        return { ok: false as const, error: "app-update-download-url-invalid" };
      }
      await shell.openExternal(parsedUrl.toString());
      return { ok: true as const, data: { opened: true } };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : "app-update-download-open-failed",
      };
    }
  }

  return {
    getStatus,
    checkForUpdates,
    openDownload,
  };
}
