import { useState } from "react";
import {
  IconChartBar,
  IconDatabase,
  IconGripVertical,
  IconLayoutDashboard,
  IconPencil,
  IconSettings,
} from "@tabler/icons-react";
import { NavLink } from "@/components/shared/NavLink";
import { useAddons } from "@/hooks/use-addons";
import styles from "./index.module.css";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  useSidebar,
} from "@/components/ui/Sidebar";

export function AppSidebar() {
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const { installedAddons, installedIds, reorderInstalledAddons } = useAddons();
  const [modulesEditEnabled, setModulesEditEnabled] = useState(false);
  const [draggingAddonId, setDraggingAddonId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: "before" | "after" } | null>(null);

  const canReorderWithDrag = !collapsed && modulesEditEnabled && installedAddons.length > 1;

  const clearDragState = () => {
    setDraggingAddonId(null);
    setDropTarget(null);
  };

  const handleDragStart = (addonId: string, event: React.DragEvent<HTMLButtonElement>) => {
    if (!canReorderWithDrag) return;
    setDraggingAddonId(addonId);
    setDropTarget(null);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", addonId);
  };

  const handleDragOverRow = (targetId: string, event: React.DragEvent<HTMLDivElement>) => {
    if (!canReorderWithDrag) return;

    const sourceId = draggingAddonId ?? event.dataTransfer.getData("text/plain");
    if (!sourceId || sourceId === targetId) return;

    event.preventDefault();
    event.dataTransfer.dropEffect = "move";

    const rowRect = event.currentTarget.getBoundingClientRect();
    const position = event.clientY < rowRect.top + rowRect.height / 2 ? "before" : "after";
    setDropTarget((prev) => (prev?.id === targetId && prev.position === position ? prev : { id: targetId, position }));
  };

  const handleDropRow = (targetId: string, event: React.DragEvent<HTMLDivElement>) => {
    if (!canReorderWithDrag) return;

    event.preventDefault();
    const sourceId = draggingAddonId ?? event.dataTransfer.getData("text/plain");
    if (!sourceId || sourceId === targetId) {
      clearDragState();
      return;
    }

    const nextInstalled = installedIds.filter((id) => id !== sourceId);
    const targetIndex = nextInstalled.indexOf(targetId);
    if (targetIndex < 0) {
      clearDragState();
      return;
    }

    const position = dropTarget?.id === targetId ? dropTarget.position : "before";
    const insertIndex = position === "before" ? targetIndex : targetIndex + 1;
    nextInstalled.splice(insertIndex, 0, sourceId);
    reorderInstalledAddons(nextInstalled);
    clearDragState();
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarContent>
        <div className={styles.logoRow}>
          <div className={styles.logoMark}>
            <span className={styles.logoLetter}>L</span>
          </div>
          {!collapsed && (
            <span className={styles.logoText}>
              LifeSync
            </span>
          )}
        </div>

        <SidebarGroup>
          <SidebarGroupLabel>Main</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild>
                  <NavLink
                    to="/"
                    end
                    className={styles.link}
                    activeClassName={styles.linkActive}
                  >
                    <IconLayoutDashboard className={styles.linkIcon} />
                    {!collapsed && <span>Dashboard</span>}
                  </NavLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild>
                  <NavLink
                    to="/database"
                    className={styles.link}
                    activeClassName={styles.linkActive}
                  >
                    <IconDatabase className={styles.linkIcon} />
                    {!collapsed && <span>Database</span>}
                  </NavLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild>
                  <NavLink
                    to="/usage"
                    className={styles.link}
                    activeClassName={styles.linkActive}
                  >
                    <IconChartBar className={styles.linkIcon} />
                    {!collapsed && <span>Usage</span>}
                  </NavLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {installedAddons.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>
              <div className={styles.modulesGroupLabelRow}>
                <span>Modules</span>
                {!collapsed && installedAddons.length > 1 && (
                  <button
                    type="button"
                    className={`${styles.modulesEditToggle} ${modulesEditEnabled ? styles.modulesEditToggleActive : ""}`}
                    aria-label={modulesEditEnabled ? "Disable module reorder mode" : "Enable module reorder mode"}
                    aria-pressed={modulesEditEnabled}
                    title={modulesEditEnabled ? "Disable module reorder mode" : "Enable module reorder mode"}
                    onClick={() => {
                      setModulesEditEnabled((prev) => !prev);
                      clearDragState();
                    }}
                  >
                    <IconPencil size={12} />
                  </button>
                )}
              </div>
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {installedAddons.map((addon) => (
                  <SidebarMenuItem key={addon.id}>
                    <div
                      className={[
                        styles.moduleRow,
                        draggingAddonId === addon.id ? styles.moduleRowDragging : "",
                        dropTarget?.id === addon.id && dropTarget.position === "before" ? styles.moduleRowDropBefore : "",
                        dropTarget?.id === addon.id && dropTarget.position === "after" ? styles.moduleRowDropAfter : "",
                      ].filter(Boolean).join(" ")}
                      onDragOver={(event) => handleDragOverRow(addon.id, event)}
                      onDrop={(event) => handleDropRow(addon.id, event)}
                    >
                      <SidebarMenuButton asChild className={styles.moduleLinkButton}>
                        <NavLink
                          to={addon.route}
                          className={styles.link}
                          activeClassName={styles.linkActive}
                        >
                          <addon.icon className={styles.linkIcon} style={{ color: addon.color }} />
                          {!collapsed && <span>{addon.name}</span>}
                        </NavLink>
                      </SidebarMenuButton>

                      {!collapsed && installedAddons.length > 1 && (
                        <button
                          type="button"
                          className={`${styles.dragHandleButton} ${canReorderWithDrag ? styles.dragHandleButtonActive : ""}`}
                          aria-label={`Drag to reorder ${addon.name}`}
                          title={canReorderWithDrag ? "Drag to reorder" : "Enable module reorder mode"}
                          disabled={!canReorderWithDrag}
                          draggable={canReorderWithDrag}
                          onDragStart={(event) => handleDragStart(addon.id, event)}
                          onDragEnd={clearDragState}
                        >
                          <IconGripVertical size={13} />
                        </button>
                      )}
                    </div>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild>
              <NavLink
                to="/settings"
                className={styles.link}
                activeClassName={styles.linkActive}
              >
                <IconSettings className={styles.linkIcon} />
                {!collapsed && <span>Settings</span>}
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
