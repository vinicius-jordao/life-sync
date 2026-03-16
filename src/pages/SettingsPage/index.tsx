import { useEffect, useState } from "react";
import {
  IconKey,
  IconCloudCheck,
  IconDeviceDesktop,
  IconMoon,
  IconPuzzle,
  IconRefresh,
  IconTrash,
  IconSun,
} from "@tabler/icons-react";
import { useTheme } from "@/hooks/use-theme";
import { useAddons } from "@/hooks/use-addons";
import { useAuth } from "@/hooks/use-auth";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import {
  checkForAppUpdates,
  getCoreSyncConfig,
  getAppUpdateStatus,
  getCoreSyncStatus,
  openAppUpdateDownload,
  runCoreSync,
  updateCoreSyncConfig,
  type AppUpdateStatus,
  type CoreSyncConfig,
  type CoreSyncMode,
  type CoreSyncStatus,
} from "@/lib/core-client";
import styles from "./index.module.css";

type SettingsTab = "appearance" | "vault" | "sync" | "modules";

const settingsTabOptions: Array<{ value: SettingsTab; label: string }> = [
  { value: "appearance", label: "Appearance" },
  { value: "vault", label: "Vault" },
  { value: "sync", label: "Device Sync" },
  { value: "modules", label: "Modules" },
];

const syncModeOptions: Array<{ value: CoreSyncMode; label: string }> = [
  { value: "peer-http", label: "Peer HTTP" },
  { value: "relay", label: "Relay" },
];

const defaultSyncConfig: CoreSyncConfig = {
  syncMode: "peer-http",
  enabled: false,
  peerUrl: "",
  relayUrl: "",
  deviceId: "",
  token: "",
  intervalSeconds: 60,
  updatedAt: "",
};

const defaultSyncStatus: CoreSyncStatus = {
  running: false,
  lastRunAt: "",
  lastSuccessAt: "",
  lastError: "",
  lastTrigger: "",
  lastImportedInserted: 0,
  lastImportedUpdated: 0,
  lastImportedSkipped: 0,
  lastImportedFailed: 0,
  lastImportedAttachments: 0,
  lastPushedRecords: 0,
  lastPushedAttachments: 0,
  lastPulledMessages: 0,
  lastAckedMessages: 0,
};

const defaultAppUpdateStatus: AppUpdateStatus = {
  state: "idle",
  configured: false,
  currentVersion: "",
  latestVersion: "",
  downloadUrl: "",
  notes: "",
  publishedAt: "",
  checkedAt: "",
  channel: "stable",
  manifestUrl: "",
  error: "",
};

function toDateTimeLabel(value: string) {
  if (!value) return "Never";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function peerCoreUrlLooksLikeWebApp(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return false;

  try {
    const parsed = new URL(trimmed);
    return parsed.port === "8080" || parsed.port === "5173";
  } catch {
    return false;
  }
}

function humanizeSyncError(value: string) {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "";

  const knownPrefixes = [
    "Could not load sync config: ",
    "Could not load sync status: ",
    "Could not save sync config: ",
    "Could not run sync: ",
  ];

  let prefix = "";
  let detail = normalized;
  for (const candidate of knownPrefixes) {
    if (normalized.startsWith(candidate)) {
      prefix = candidate;
      detail = normalized.slice(candidate.length).trim();
      break;
    }
  }

  let friendly = detail;
  const mentionsSyncPeerRoute = detail.includes("/sync/export") || detail.includes("/sync/import");
  if (mentionsSyncPeerRoute && detail.includes("network is unreachable")) {
    friendly = "Peer Core URL is unreachable from this device. Use the remote core address and port (usually http://<peer-ip>:43123, not :8080) and make sure both devices are on the same network or VPN.";
  } else if (detail.includes("remote-export-failed:404")) {
    friendly = "The remote URL did not expose /sync/export. Point Device Sync to the peer core endpoint, usually on port 43123, not the web app.";
  } else if (detail.includes("remote-import-failed:404")) {
    friendly = "The remote URL did not expose /sync/import. Point Device Sync to the peer core endpoint, usually on port 43123, not the web app.";
  }

  return `${prefix}${friendly}`;
}

export default function SettingsPage() {
  const { themeMode, setThemeMode } = useTheme();
  const { allAddons, isInstalled, toggle } = useAddons();
  const { userEmail, currentVaultKey, createCurrentVaultKey, deleteVault } = useAuth();

  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");
  const [vaultKeyCopied, setVaultKeyCopied] = useState(false);
  const [vaultSecretWordsVisible, setVaultSecretWordsVisible] = useState(false);
  const [vaultSecretWordsError, setVaultSecretWordsError] = useState("");
  const [vaultSecretWordsInfo, setVaultSecretWordsInfo] = useState("");
  const [isCreatingVaultSecretWords, setIsCreatingVaultSecretWords] = useState(false);
  const [vaultDeleteOpen, setVaultDeleteOpen] = useState(false);
  const [vaultDeleteConfirmValue, setVaultDeleteConfirmValue] = useState("");
  const [vaultDeleteError, setVaultDeleteError] = useState("");
  const [vaultDeleteInfo, setVaultDeleteInfo] = useState("");
  const [isDeletingVault, setIsDeletingVault] = useState(false);

  const [syncConfig, setSyncConfig] = useState<CoreSyncConfig>(defaultSyncConfig);
  const [syncStatus, setSyncStatus] = useState<CoreSyncStatus>(defaultSyncStatus);
  const [syncError, setSyncError] = useState("");
  const [syncInfo, setSyncInfo] = useState("");
  const [syncLoaded, setSyncLoaded] = useState(false);
  const [isSavingSync, setIsSavingSync] = useState(false);
  const [isRunningSync, setIsRunningSync] = useState(false);
  const [appUpdateStatus, setAppUpdateStatus] = useState<AppUpdateStatus>(defaultAppUpdateStatus);
  const [appUpdateMessage, setAppUpdateMessage] = useState("");
  const [appUpdateError, setAppUpdateError] = useState("");
  const [isCheckingAppUpdate, setIsCheckingAppUpdate] = useState(false);
  const [isOpeningAppUpdate, setIsOpeningAppUpdate] = useState(false);
  const peerUrlLooksWrong = syncConfig.syncMode === "peer-http" && peerCoreUrlLooksLikeWebApp(syncConfig.peerUrl);

  useEffect(() => {
    let cancelled = false;

    async function loadSyncData() {
      const [configResult, statusResult] = await Promise.all([
        getCoreSyncConfig(),
        getCoreSyncStatus(),
      ]);

      if (cancelled) return;

      if (configResult.ok) {
        setSyncConfig(configResult.data);
      } else {
        setSyncError(`Could not load sync config: ${configResult.error}`);
      }

      if (statusResult.ok) {
        setSyncStatus(statusResult.data);
      } else if (!configResult.ok) {
        setSyncError(`Could not load sync status: ${statusResult.error}`);
      }

      setSyncLoaded(true);
    }

    async function loadAppUpdateData() {
      const statusResult = await getAppUpdateStatus();
      if (cancelled) return;

      if (statusResult.ok) {
        setAppUpdateStatus(statusResult.data);
      } else {
        setAppUpdateError(`Could not load app update status: ${statusResult.error}`);
      }

      const checkResult = await checkForAppUpdates();
      if (cancelled) return;

      if (checkResult.ok) {
        setAppUpdateStatus(checkResult.data);
      } else {
        setAppUpdateError(`Could not check app updates: ${checkResult.error}`);
      }
    }

    void loadSyncData();
    void loadAppUpdateData();
    const timer = window.setInterval(() => {
      void getCoreSyncStatus().then((result) => {
        if (cancelled || !result.ok) return;
        setSyncStatus(result.data);
      });
    }, 10_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setVaultKeyCopied(false);
    setVaultSecretWordsVisible(false);
    setVaultSecretWordsError("");
    setVaultSecretWordsInfo("");
    setVaultDeleteConfirmValue("");
    setVaultDeleteOpen(false);
    setVaultDeleteError("");
    setVaultDeleteInfo("");
  }, [currentVaultKey, userEmail]);

  const checkAppUpdatesNow = async () => {
    setAppUpdateError("");
    setAppUpdateMessage("");
    setIsCheckingAppUpdate(true);
    const result = await checkForAppUpdates();
    setIsCheckingAppUpdate(false);

    if (!result.ok) {
      setAppUpdateError(`Could not check app updates: ${result.error}`);
      return;
    }

    setAppUpdateStatus(result.data);
    switch (result.data.state) {
      case "available":
        setAppUpdateMessage(`Version ${result.data.latestVersion} is available.`);
        break;
      case "unavailable":
        setAppUpdateMessage("You are already on the latest version.");
        break;
      case "disabled":
        setAppUpdateMessage("Updates are not configured for this build yet.");
        break;
      default:
        setAppUpdateMessage("");
        break;
    }
  };

  const openAppUpdateDownloadNow = async () => {
    setAppUpdateError("");
    setAppUpdateMessage("");
    setIsOpeningAppUpdate(true);
    const result = await openAppUpdateDownload();
    setIsOpeningAppUpdate(false);

    if (!result.ok) {
      setAppUpdateError(`Could not open update download: ${result.error}`);
      return;
    }

    setAppUpdateMessage("Update download page opened.");
  };

  const saveSyncConfig = async () => {
    setSyncError("");
    setSyncInfo("");
    setIsSavingSync(true);
    const result = await updateCoreSyncConfig(syncConfig);
    setIsSavingSync(false);

    if (!result.ok) {
      setSyncError(`Could not save sync config: ${result.error}`);
      return;
    }

    setSyncConfig(result.data);
    setSyncInfo("Sync settings saved.");
  };

  const runSyncNow = async () => {
    setSyncError("");
    setSyncInfo("");
    setIsRunningSync(true);
    const result = await runCoreSync();
    setIsRunningSync(false);

    if (!result.ok) {
      setSyncError(`Could not run sync: ${result.error}`);
      return;
    }

    const statusResult = await getCoreSyncStatus();
    if (statusResult.ok) {
      setSyncStatus(statusResult.data);
    }
    setSyncInfo("Sync completed.");
  };

  const copyVaultKey = async () => {
    if (!currentVaultKey) return;
    try {
      await navigator.clipboard.writeText(currentVaultKey);
      setVaultKeyCopied(true);
    } catch {
      setVaultKeyCopied(false);
    }
  };

  const createVaultSecretWords = async () => {
    setVaultSecretWordsError("");
    setVaultSecretWordsInfo("");
    setIsCreatingVaultSecretWords(true);
    const result = await createCurrentVaultKey();
    setIsCreatingVaultSecretWords(false);

    if (!result.ok) {
      setVaultSecretWordsError(result.message);
      return;
    }

    setVaultSecretWordsVisible(true);
    setVaultSecretWordsInfo("Secret words created for this vault.");
  };

  const confirmDeleteVault = async () => {
    if (!userEmail) {
      setVaultDeleteError("No active vault selected.");
      return;
    }

    if (vaultDeleteConfirmValue.trim().toLowerCase() !== userEmail.toLowerCase()) {
      setVaultDeleteError("Type the exact current vault id to continue.");
      return;
    }

    setVaultDeleteError("");
    setVaultDeleteInfo("");
    setIsDeletingVault(true);
    const result = await deleteVault(userEmail);
    setIsDeletingVault(false);

    if (!result.ok) {
      setVaultDeleteError(result.message);
      return;
    }

    setVaultDeleteOpen(false);
    setVaultDeleteConfirmValue("");
    setVaultDeleteInfo("Vault deleted.");
  };

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Settings</h1>

      <div className={styles.tabsWrap}>
        <SegmentedTabs
          ariaLabel="Settings sections"
          value={activeTab}
          options={settingsTabOptions}
          onChange={(value) => setActiveTab(value)}
          size="md"
          className={styles.tabs}
        />
      </div>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>App updates</h2>
        <div className={styles.card}>
          <div className={styles.block}>
            <div className={styles.rowBetween}>
              <div className={styles.textStack}>
                <p className={styles.label}>Current version</p>
                <p className={styles.description}>
                  {appUpdateStatus.currentVersion || "Unknown"} · Channel {appUpdateStatus.channel || "stable"}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={checkAppUpdatesNow}
                disabled={isCheckingAppUpdate}
                className={styles.buttonStart}
              >
                <IconRefresh className={styles.iconSmall} />
                {isCheckingAppUpdate ? "Checking..." : "Check for updates"}
              </Button>
            </div>

            {appUpdateStatus.state === "available" && (
              <>
                <p className={styles.infoText}>New version available: {appUpdateStatus.latestVersion}</p>
                {appUpdateStatus.notes && (
                  <p className={styles.description}>{appUpdateStatus.notes}</p>
                )}
                <div className={styles.actionsRow}>
                  <Button
                    type="button"
                    onClick={openAppUpdateDownloadNow}
                    disabled={isOpeningAppUpdate}
                    className={styles.buttonStart}
                  >
                    {isOpeningAppUpdate ? "Opening..." : "Open download"}
                  </Button>
                </div>
              </>
            )}

            {appUpdateStatus.state === "unavailable" && (
              <p className={styles.infoText}>You are on the latest version.</p>
            )}

            {appUpdateStatus.state === "disabled" && (
              <p className={styles.description}>Updates are not configured for this build yet.</p>
            )}

            {appUpdateStatus.publishedAt && (
              <p className={styles.description}>Published: {toDateTimeLabel(appUpdateStatus.publishedAt)}</p>
            )}
            {appUpdateStatus.checkedAt && (
              <p className={styles.description}>Last check: {toDateTimeLabel(appUpdateStatus.checkedAt)}</p>
            )}
            {appUpdateStatus.error && (
              <p className={styles.errorText}>Last update check error: {appUpdateStatus.error}</p>
            )}
            {appUpdateError && (
              <p className={styles.errorText}>{appUpdateError}</p>
            )}
            {appUpdateMessage && (
              <p className={styles.infoText}>{appUpdateMessage}</p>
            )}
          </div>
        </div>
      </section>

      {activeTab === "appearance" && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Appearance</h2>
          <div className={styles.card}>
            <div className={styles.block}>
              <div className={styles.textStack}>
                <p className={styles.label}>Theme</p>
                <p className={styles.description}>Choose between light, dark, or automatic (system).</p>
              </div>
              <div className={`grid grid-cols-1 sm:grid-cols-3 ${styles.themeGrid}`}>
                <Button
                  type="button"
                  variant={themeMode === "light" ? "default" : "outline"}
                  className={styles.buttonStart}
                  onClick={() => setThemeMode("light")}
                >
                  <IconSun className={styles.iconSmall} />
                  Light
                </Button>
                <Button
                  type="button"
                  variant={themeMode === "dark" ? "default" : "outline"}
                  className={styles.buttonStart}
                  onClick={() => setThemeMode("dark")}
                >
                  <IconMoon className={styles.iconSmall} />
                  Dark
                </Button>
                <Button
                  type="button"
                  variant={themeMode === "system" ? "default" : "outline"}
                  className={styles.buttonStart}
                  onClick={() => setThemeMode("system")}
                >
                  <IconDeviceDesktop className={styles.iconSmall} />
                  Automatic
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}

      {activeTab === "vault" && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitleRow}>
            <IconKey className={styles.iconMedium} />
            Vault secret words
          </h2>
          <div className={styles.card}>
            <div className={styles.block}>
              <div className={styles.textStack}>
                <p className={styles.label}>Current vault</p>
                <p className={styles.description}>{userEmail || "No active vault"}</p>
              </div>

              {currentVaultKey ? (
                <>
                  <div className={styles.field}>
                    Secret words
                    <Input
                      type={vaultSecretWordsVisible ? "text" : "password"}
                      value={currentVaultKey}
                      readOnly
                      className={styles.vaultKeyInput}
                      helperText="Spaces or hyphens both work when entering this key."
                    />
                  </div>
                  <div className={styles.actionsRow}>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setVaultSecretWordsVisible((previous) => !previous)}
                      className={styles.buttonStart}
                    >
                      {vaultSecretWordsVisible ? "Hide secret words" : "Show secret words"}
                    </Button>
                    <Button type="button" variant="outline" onClick={copyVaultKey} className={styles.buttonStart}>
                      {vaultKeyCopied ? "Copied" : "Copy secret words"}
                    </Button>
                  </div>
                  <p className={styles.description}>
                    Keep these secret words in a safe place. Whoever has them can access this vault.
                  </p>
                </>
              ) : (
                <>
                  <p className={styles.description}>
                    No secret words are stored for this vault on this device yet.
                  </p>
                  <p className={styles.description}>
                    Create them now to add a login key for this vault and keep a copy on this device.
                  </p>
                  <div className={styles.actionsRow}>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={createVaultSecretWords}
                      disabled={isCreatingVaultSecretWords || !userEmail}
                      className={styles.buttonStart}
                    >
                      {isCreatingVaultSecretWords ? "Creating..." : "Create secret words"}
                    </Button>
                  </div>
                </>
              )}

              {vaultSecretWordsError ? (
                <p className={styles.errorText}>{vaultSecretWordsError}</p>
              ) : null}

              {vaultSecretWordsInfo ? (
                <p className={styles.infoText}>{vaultSecretWordsInfo}</p>
              ) : null}

              {vaultDeleteInfo ? (
                <p className={styles.infoText}>{vaultDeleteInfo}</p>
              ) : null}

              <div className={styles.vaultDangerBox}>
                <div className={styles.textStack}>
                  <p className={styles.vaultDangerTitle}>Delete vault</p>
                  <p className={styles.vaultDangerDescription}>
                    This removes the vault and access key from this device and attempts to remove scoped records.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  className={styles.buttonStart}
                  iconLeft={<IconTrash className={styles.iconSmall} />}
                  onClick={() => {
                    setVaultDeleteError("");
                    setVaultDeleteInfo("");
                    setVaultDeleteConfirmValue("");
                    setVaultDeleteOpen(true);
                  }}
                  disabled={!userEmail}
                >
                  Delete this vault
                </Button>
              </div>

              {vaultDeleteError ? (
                <p className={styles.errorText}>{vaultDeleteError}</p>
              ) : null}
            </div>
          </div>
        </section>
      )}

      {activeTab === "sync" && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitleRow}>
            <IconCloudCheck className={styles.iconMedium} />
            Device Sync
          </h2>
          <div className={styles.card}>
            <div className={styles.block}>
              <div className={styles.rowBetween}>
                <div className={styles.textStack}>
                  <p className={styles.label}>Automatic sync</p>
                  <p className={styles.description}>
                    Keep this device synchronized using direct peer mode or relay mode.
                  </p>
                </div>
                <Switch
                  checked={syncConfig.enabled}
                  onCheckedChange={(value) => setSyncConfig((previous) => ({ ...previous, enabled: value }))}
                />
              </div>

              <div className={styles.field}>
                Sync mode
                <SegmentedTabs
                  ariaLabel="Sync mode"
                  value={syncConfig.syncMode}
                  options={syncModeOptions}
                  onChange={(value) => setSyncConfig((previous) => ({ ...previous, syncMode: value }))}
                  size="sm"
                />
              </div>

              <div className={styles.formGrid}>
                {syncConfig.syncMode === "peer-http" ? (
                  <div className={styles.field}>
                    Peer Core URL
                    <Input
                      value={syncConfig.peerUrl}
                      onChange={(event) => setSyncConfig((previous) => ({ ...previous, peerUrl: event.target.value }))}
                      placeholder="http://192.168.1.50:43123"
                      helperText={peerUrlLooksWrong
                        ? "This looks like the web app port. Device Sync should target the peer core, usually on :43123."
                        : "Point this to the other device's LifeSync core URL, not the web UI."}
                    />
                  </div>
                ) : (
                  <>
                    <div className={styles.field}>
                      Relay URL
                      <Input
                        value={syncConfig.relayUrl}
                        onChange={(event) => setSyncConfig((previous) => ({ ...previous, relayUrl: event.target.value }))}
                        placeholder="https://relay.example.com"
                      />
                    </div>
                    <div className={styles.field}>
                      Device ID
                      <Input
                        value={syncConfig.deviceId}
                        onChange={(event) => setSyncConfig((previous) => ({ ...previous, deviceId: event.target.value }))}
                        placeholder="device-this-core"
                      />
                    </div>
                  </>
                )}

                <div className={styles.field}>
                  {syncConfig.syncMode === "relay" ? "Sync token (required)" : "Sync token"}
                  <Input
                    type="password"
                    showPasswordToggle
                    value={syncConfig.token}
                    onChange={(event) => setSyncConfig((previous) => ({ ...previous, token: event.target.value }))}
                    placeholder={syncConfig.syncMode === "relay" ? "Shared relay token" : "Optional shared token"}
                  />
                </div>

                <div className={styles.field}>
                  Interval (seconds)
                  <Input
                    type="number"
                    min={15}
                    max={3600}
                    step={5}
                    value={syncConfig.intervalSeconds}
                    onChange={(event) =>
                      setSyncConfig((previous) => ({
                        ...previous,
                        intervalSeconds: Number(event.target.value || 60),
                      }))}
                  />
                </div>
              </div>

              <div className={styles.syncMeta}>
                <span>Last run: {toDateTimeLabel(syncStatus.lastRunAt)}</span>
                <span>Last success: {toDateTimeLabel(syncStatus.lastSuccessAt)}</span>
                <span>Trigger: {syncStatus.lastTrigger || "None"}</span>
                <span>Imported: +{syncStatus.lastImportedInserted} / ~{syncStatus.lastImportedUpdated} / ={syncStatus.lastImportedSkipped}</span>
                <span>Pushed records: {syncStatus.lastPushedRecords}</span>
                <span>Pushed attachments: {syncStatus.lastPushedAttachments}</span>
                <span>Pulled messages: {syncStatus.lastPulledMessages}</span>
                <span>Acked messages: {syncStatus.lastAckedMessages}</span>
              </div>

              {syncStatus.lastError && (
                <p className={styles.errorText}>Last sync error: {humanizeSyncError(syncStatus.lastError)}</p>
              )}
              {syncError && (
                <p className={styles.errorText}>{humanizeSyncError(syncError)}</p>
              )}
              {syncInfo && (
                <p className={styles.infoText}>{syncInfo}</p>
              )}

              <div className={styles.actionsRow}>
                <Button
                  type="button"
                  variant="outline"
                  onClick={runSyncNow}
                  disabled={!syncLoaded || isRunningSync}
                  className={styles.buttonStart}
                >
                  <IconRefresh className={styles.iconSmall} />
                  {isRunningSync ? "Syncing..." : "Sync now"}
                </Button>
                <Button
                  type="button"
                  onClick={saveSyncConfig}
                  disabled={!syncLoaded || isSavingSync}
                  className={styles.buttonStart}
                >
                  {isSavingSync ? "Saving..." : "Save sync settings"}
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}

      {activeTab === "modules" && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitleRow}>
            <IconPuzzle className={styles.iconMedium} />
            Modules
          </h2>
            <div className={styles.cardList}>
            {allAddons.map((addon) => {
              const available = addon.availability === "available";
              return (
                <div key={addon.id} className={styles.listRow}>
                  <div className={styles.listInfo}>
                    <addon.icon className={styles.iconMedium} style={{ color: addon.color }} />
                    <div className={styles.textStack}>
                      <p className={styles.itemName}>{addon.name}</p>
                      <p className={styles.itemDescription}>{addon.description}</p>
                    </div>
                  </div>
                  {available ? (
                    <Switch
                      checked={isInstalled(addon.id)}
                      onCheckedChange={() => toggle(addon.id)}
                    />
                  ) : (
                    <span className={styles.soon}>Coming soon</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <AddonModal
        open={vaultDeleteOpen}
        onClose={() => {
          if (isDeletingVault) return;
          setVaultDeleteOpen(false);
        }}
        title="Delete vault"
        size="md"
      >
        <div className={styles.vaultDeleteModal}>
          <p className={styles.description}>
            This action is permanent for this device. Type the current vault id to confirm.
          </p>
          <div className={styles.field}>
            Current vault id
            <Input value={userEmail ?? ""} readOnly />
          </div>
          <div className={styles.field}>
            Confirm vault id
            <Input
              value={vaultDeleteConfirmValue}
              onChange={(event) => setVaultDeleteConfirmValue(event.target.value)}
              placeholder={userEmail ?? "vault-id"}
              autoComplete="off"
              autoFocus
            />
          </div>
          {vaultDeleteError ? (
            <p className={styles.errorText}>{vaultDeleteError}</p>
          ) : null}
          <div className={styles.actionsRow}>
            <Button
              type="button"
              variant="outline"
              onClick={() => setVaultDeleteOpen(false)}
              disabled={isDeletingVault}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={confirmDeleteVault}
              disabled={isDeletingVault || !userEmail}
            >
              {isDeletingVault ? "Deleting..." : "Delete vault"}
            </Button>
          </div>
        </div>
      </AddonModal>
    </div>
  );
}
