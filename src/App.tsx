import { BrowserRouter, HashRouter, Routes, Route, Navigate } from "react-router-dom";
import { ThemeProvider } from "@/hooks/use-theme";
import { AddonsProvider } from "@/hooks/use-addons";
import { AuthProvider } from "@/hooks/use-auth";
import { AppLayout } from "@/components/layout/AppLayout";
import { SyncLifecycleRunner } from "@/components/shared/SyncLifecycleRunner";
import { RequireAuth } from "@/components/auth/RequireAuth";
import AddonPage from "./pages/AddonPage";
import SettingsPage from "./pages/SettingsPage";
import DatabasePage from "./pages/DatabasePage";
import AuthPage from "./pages/AuthPage";
import NotFound from "./pages/NotFound";

const Router = typeof window !== "undefined" && window.location.protocol === "file:" ? HashRouter : BrowserRouter;

const App = () => (
  <ThemeProvider>
    <AuthProvider>
      <AddonsProvider>
        <SyncLifecycleRunner />
        <Router>
          <Routes>
            <Route path="/auth" element={<AuthPage />} />
            <Route
              element={(
                <RequireAuth>
                  <AppLayout />
                </RequireAuth>
              )}
            >
              <Route path="/" element={<Navigate to="/database" replace />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/database" element={<DatabasePage />} />
              <Route path="/:addonId" element={<AddonPage />} />
            </Route>
            <Route
              path="*"
              element={(
                <RequireAuth>
                  <NotFound />
                </RequireAuth>
              )}
            />
          </Routes>
        </Router>
      </AddonsProvider>
    </AuthProvider>
  </ThemeProvider>
);

export default App;
