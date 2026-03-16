import { useAddons } from "@/hooks/use-addons";
import { AddonCard } from "@/components/shared/AddonCard";
import styles from "./index.module.css";

const Index = () => {
  const { installedAddons, allAddons } = useAddons();

  return (
    <div className={styles.page}>
      <div className={styles.hero}>
        <h1 className={styles.title}>
          Your digital life hub
        </h1>
        <p className={styles.subtitle}>
          {installedAddons.length === 0
            ? "Start by installing the modules you need."
            : `${installedAddons.length} active module${installedAddons.length > 1 ? "s" : ""}`}
        </p>
        <div className={styles.tags}>
          <span className={styles.tag}>
            Offline-first
          </span>
          <span className={styles.tag}>
            Local Go core
          </span>
          <span className={styles.tag}>
            Secure by design
          </span>
        </div>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          All modules
        </h2>
        <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${styles.allModulesGrid}`}>
          {allAddons.map((addon) => (
            <AddonCard key={addon.id} addon={addon} />
          ))}
        </div>
      </div>
    </div>
  );
};

export default Index;
