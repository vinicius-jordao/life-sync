import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { IconMenu2 } from "@tabler/icons-react";

import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

type SidebarState = "expanded" | "collapsed";

type SidebarContextValue = {
  open: boolean;
  state: SidebarState;
  isMobile: boolean;
  openMobile: boolean;
  setOpenMobile: React.Dispatch<React.SetStateAction<boolean>>;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  toggleSidebar: () => void;
};

const SidebarContext = React.createContext<SidebarContextValue | null>(null);

export function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }

  return context;
}

export function SidebarProvider({
  children,
  defaultOpen = true,
}: {
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(defaultOpen);
  const [openMobile, setOpenMobile] = React.useState(false);

  const toggleSidebar = React.useCallback(() => {
    if (isMobile) {
      setOpenMobile((value) => !value);
      return;
    }
    setOpen((value) => !value);
  }, [isMobile]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "b" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        toggleSidebar();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleSidebar]);

  const value = React.useMemo<SidebarContextValue>(
    () => ({
      open,
      state: open ? "expanded" : "collapsed",
      isMobile,
      openMobile,
      setOpen,
      setOpenMobile,
      toggleSidebar,
    }),
    [open, isMobile, openMobile, toggleSidebar],
  );

  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

export function Sidebar({
  className,
  collapsible = "offcanvas",
  children,
  ...props
}: React.ComponentProps<"aside"> & {
  collapsible?: "offcanvas" | "icon" | "none";
}) {
  const { isMobile, open, openMobile, setOpenMobile } = useSidebar();

  if (isMobile) {
    if (!openMobile) {
      return null;
    }

    return (
      <>
        <button
          type="button"
          aria-label="Close menu"
          className={styles.mobileOverlay}
          onClick={() => setOpenMobile(false)}
        />
        <aside
          className={cn(
            styles.mobileSidebar,
            className,
          )}
          {...props}
        >
          <div className={styles.mobileContent}>{children}</div>
        </aside>
      </>
    );
  }

  if (collapsible === "none") {
    return (
      <aside
        className={cn(
          styles.desktopStatic,
          className,
        )}
        {...props}
      >
        {children}
      </aside>
    );
  }

  return (
    <aside
      className={cn(
        styles.desktopBase,
        collapsible === "icon" ? (open ? styles.iconExpanded : styles.iconCollapsed) : open ? styles.offcanvasExpanded : styles.offcanvasCollapsed,
        className,
      )}
      data-state={open ? "expanded" : "collapsed"}
      {...props}
    >
      {children}
    </aside>
  );
}

export function SidebarTrigger({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { toggleSidebar } = useSidebar();

  return (
    <button
      type="button"
      className={cn(
        styles.trigger,
        className,
      )}
      onClick={toggleSidebar}
      aria-label="Toggle sidebar"
      {...props}
    >
      <IconMenu2 className={styles.triggerIcon} />
    </button>
  );
}

export function SidebarContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(styles.content, className)} {...props} />;
}

export function SidebarGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <section className={cn(styles.group, className)} {...props} />;
}

export function SidebarGroupLabel({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(styles.groupLabel, className)} {...props} />;
}

export function SidebarGroupContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(styles.groupContent, className)} {...props} />;
}

export function SidebarMenu({ className, ...props }: React.HTMLAttributes<HTMLUListElement>) {
  return <ul className={cn(styles.menu, className)} {...props} />;
}

export function SidebarMenuItem({ className, ...props }: React.HTMLAttributes<HTMLLIElement>) {
  return <li className={cn(styles.menuItem, className)} {...props} />;
}

export function SidebarMenuButton({
  asChild,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      className={cn(
        styles.menuButton,
        className,
      )}
      {...props}
    />
  );
}

export function SidebarFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(styles.footer, className)} {...props} />;
}
