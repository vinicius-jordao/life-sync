import { IconLoader2, IconLogout, IconMoon, IconShieldCheck, IconShieldX, IconSun } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { SidebarTrigger } from "@/components/ui/Sidebar";
import { Button } from "@/components/ui/Button";
import { Dropdown, type DropdownOption } from "@/components/ui/Dropdown";
import { Input } from "@/components/ui/Input";
import { useTheme } from "@/hooks/use-theme";
import { useCoreHealth } from "@/hooks/use-core-health";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

function displayIdentity(value: string) {
  if (value.startsWith("vault-")) {
    return `Vault ${value.slice(6).toUpperCase()}`;
  }
  return value;
}

export function AppHeader() {
  const { theme, toggleTheme } = useTheme();
  const { userEmail, vaults, switchVault, createLoginKey, logout } = useAuth();
  const { connection, health } = useCoreHealth();
  const connectionLabel =
    connection === "online" ? "online" : connection === "offline" ? "offline" : "connecting";
  const [isSwitchingVault, setIsSwitchingVault] = useState(false);
  const [vaultError, setVaultError] = useState("");
  const [newVaultKey, setNewVaultKey] = useState("");
  const [copiedNewVaultKey, setCopiedNewVaultKey] = useState(false);

  const statusChipClass =
    connection === "online"
      ? styles.statusOnline
      : connection === "offline"
        ? styles.statusOffline
        : styles.statusLoading;

  const vaultOptions = useMemo<DropdownOption[]>(() => {
    const options: DropdownOption[] = vaults.map((vault) => ({
      value: vault.id,
      label: displayIdentity(vault.id),
    }));
    options.push({
      value: "__create_vault__",
      label: "Create new vault",
    });
    return options;
  }, [vaults]);

  const handleSwitchVault = async (nextVaultId: string) => {
    if (!nextVaultId || nextVaultId === userEmail || nextVaultId === "__create_vault__") return;
    setVaultError("");
    setIsSwitchingVault(true);
    const result = await switchVault(nextVaultId);
    setIsSwitchingVault(false);
    if (!result.ok) {
      setVaultError(result.message);
    }
  };

  const handleCreateVault = async () => {
    setVaultError("");
    setIsSwitchingVault(true);
    const created = await createLoginKey();
    if (!created.ok) {
      setIsSwitchingVault(false);
      setVaultError(created.message);
      return;
    }

    const switched = await switchVault(created.accountId);
    setIsSwitchingVault(false);
    if (!switched.ok) {
      setVaultError(switched.message);
      return;
    }

    setCopiedNewVaultKey(false);
    setNewVaultKey(created.key);
  };

  const handleCopyNewVaultKey = async () => {
    if (!newVaultKey) return;
    try {
      await navigator.clipboard.writeText(newVaultKey);
      setCopiedNewVaultKey(true);
    } catch {
      setCopiedNewVaultKey(false);
    }
  };

  return (
    <>
      <header className={styles.header}>
        <div className={styles.left}>
          <SidebarTrigger />
        </div>
        <div className={styles.right}>
          {userEmail && (
            <Dropdown
              ariaLabel="Switch vault"
              value={userEmail}
              options={vaultOptions}
              className={styles.vaultSwitcher}
              buttonClassName={styles.vaultSwitcherButton}
              menuClassName={styles.vaultSwitcherMenu}
              displayValue={displayIdentity(userEmail)}
              disabled={isSwitchingVault}
              onChange={(value) => {
                const selectedValue = String(value);
                if (selectedValue === "__create_vault__") {
                  void handleCreateVault();
                  return;
                }
                void handleSwitchVault(selectedValue);
              }}
            />
          )}
          {vaultError ? <span className={styles.vaultError}>{vaultError}</span> : null}
          <Button variant="ghost" size="icon" onClick={logout} aria-label="Sign out">
            <IconLogout className={styles.iconMedium} />
          </Button>
          <div className={cn(styles.statusChip, statusChipClass)}>
            {connection === "online" && <IconShieldCheck className={styles.iconSmall} />}
            {connection === "offline" && <IconShieldX className={styles.iconSmall} />}
            {connection === "loading" && <IconLoader2 className={cn(styles.iconSmall, styles.spin)} />}
            <span className={styles.statusText}>Core {connectionLabel}</span>
            {health?.coreVersion ? <span className={styles.statusVersion}>v{health.coreVersion}</span> : null}
          </div>
          <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === "dark" ? <IconSun className={styles.iconMedium} /> : <IconMoon className={styles.iconMedium} />}
          </Button>
        </div>
      </header>

      <AddonModal
        open={Boolean(newVaultKey)}
        title="New vault created"
        onClose={() => setNewVaultKey("")}
        size="md"
      >
        <div className={styles.vaultModalBody}>
          <p className={styles.vaultModalText}>
            This is your only recovery key for this vault. Save it before closing.
          </p>
          <Input value={newVaultKey} readOnly className={styles.vaultKeyInput} />
          <div className={styles.vaultModalActions}>
            <Button type="button" variant="outline" onClick={handleCopyNewVaultKey}>
              {copiedNewVaultKey ? "Copied" : "Copy key"}
            </Button>
            <Button type="button" onClick={() => setNewVaultKey("")}>
              Done
            </Button>
          </div>
          <p className={styles.vaultModalHint}>
            Tip: keep each vault for a different context, like Personal, Company, or Clients.
          </p>
        </div>
      </AddonModal>
    </>
  );
}
