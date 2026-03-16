import { IconTool } from "@tabler/icons-react";
import type { LifeSyncModuleManifest } from "@/module-sdk/manifest";
import styles from "@/pages/AddonPage/index.module.css";

type ModulePlaceholderProps = {
  manifest: LifeSyncModuleManifest;
};

export function ModulePlaceholder({ manifest }: ModulePlaceholderProps) {
  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.iconWrap} style={{ background: manifest.accentColor }}>
          <manifest.icon className={styles.icon} />
        </div>
        <div className={styles.headText}>
          <h1 className={styles.title}>{manifest.displayName}</h1>
          <p className={styles.subtitle}>{manifest.description}</p>
        </div>
      </div>

      <div className={styles.placeholder}>
        <IconTool className={styles.placeholderIcon} />
        <h2 className={styles.placeholderTitle}>Under construction</h2>
        <p className={styles.placeholderText}>
          The {manifest.displayName} module is registered in the module registry, but the full surface is still under construction.
        </p>
      </div>
    </div>
  );
}
