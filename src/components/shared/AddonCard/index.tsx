import { useAddons } from "@/hooks/use-addons";
import { Switch } from "@/components/ui/Switch";
import { Badge } from "@/components/ui/Badge";
import type { LifeSyncModuleCatalogItem } from "@/module-sdk/registry";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

interface AddonCardProps {
  addon: LifeSyncModuleCatalogItem;
}

export function AddonCard({ addon }: AddonCardProps) {
  const { isInstalled, toggle } = useAddons();
  const installed = isInstalled(addon.id);
  const available = addon.availability === "available";

  return (
    <div
      className={cn(styles.card, installed ? styles.cardInstalled : styles.cardDefault, !available && styles.cardDisabled)}
    >
      <div className={styles.header}>
        <div className={cn(styles.iconWrap, installed ? styles.iconWrapInstalled : styles.iconWrapIdle)}>
          <addon.icon className={styles.icon} style={installed ? undefined : { color: addon.color }} />
        </div>
        <div className={styles.controls}>
          {!available && (
            <Badge variant="secondary" className={styles.soonBadge}>
              Coming soon
            </Badge>
          )}
          {available && (
            <Switch
              checked={installed}
              onCheckedChange={() => toggle(addon.id)}
              aria-label={`${installed ? "Uninstall" : "Install"} ${addon.name}`}
            />
          )}
        </div>
      </div>

      <div className={styles.content}>
        <h3 className={styles.title}>
          {addon.name}
        </h3>
        <p className={styles.description}>
          {addon.description}
        </p>
      </div>
    </div>
  );
}
