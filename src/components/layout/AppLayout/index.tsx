import { Outlet } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/Sidebar";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { AppHeader } from "@/components/layout/AppHeader";
import styles from "./index.module.css";

export function AppLayout() {
  return (
    <SidebarProvider>
      <div className={styles.shell}>
        <AppSidebar />
        <div className={styles.content}>
          <AppHeader />
          <main className={styles.main}>
            <Outlet />
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
