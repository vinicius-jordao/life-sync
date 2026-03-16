import { Suspense, lazy, useMemo } from "react";
import { useParams, Navigate } from "react-router-dom";
import { useAddons } from "@/hooks/use-addons";
import { MODULE_REGISTRY_BY_ROUTE } from "@/modules/registry";
import styles from "./index.module.css";

export default function AddonPage() {
  const { addonId } = useParams<{ addonId: string }>();
  const { isReady, isInstalled } = useAddons();
  const route = addonId ? `/${addonId}` : "";
  const definition = MODULE_REGISTRY_BY_ROUTE.get(route);
  const ModuleComponent = useMemo(
    () => (definition ? lazy(definition.load) : null),
    [definition],
  );

  if (!definition || !ModuleComponent) return <Navigate to="/" replace />;
  if (!isReady) {
    return (
      <div className={styles.page}>
        <p className={styles.loading}>Loading module data...</p>
      </div>
    );
  }
  if (!isInstalled(definition.manifest.id)) return <Navigate to="/" replace />;

  return (
    <Suspense
      fallback={(
        <div className={styles.page}>
          <p className={styles.loading}>Loading {definition.manifest.displayName}...</p>
        </div>
      )}
    >
      <ModuleComponent />
    </Suspense>
  );
}
