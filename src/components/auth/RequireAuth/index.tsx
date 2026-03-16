import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/use-auth";
import styles from "./index.module.css";

export function RequireAuth({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { isReady, isAuthenticated } = useAuth();

  if (!isReady) {
    return (
      <div className={styles.loadingWrap}>
        <p className={styles.loadingText}>Loading session...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    const redirectTo = location.pathname + location.search;
    return <Navigate to="/auth" replace state={{ from: redirectTo }} />;
  }

  return <>{children}</>;
}
