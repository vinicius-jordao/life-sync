import { useEffect, type ReactNode } from "react";
import { IconX } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

type AddonModalSize = "sm" | "md" | "lg" | "xl";

interface AddonModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: AddonModalSize;
}

export function AddonModal({
  open,
  title,
  onClose,
  children,
  size = "lg",
}: AddonModalProps) {
  useEffect(() => {
    if (!open) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const sizeClass =
    size === "sm"
      ? styles.dialogSm
      : size === "md"
        ? styles.dialogMd
        : size === "xl"
          ? styles.dialogXl
          : styles.dialogLg;

  return (
    <div
      className={styles.overlay}
      role="presentation"
      onClick={onClose}
    >
      <div
        className={cn(styles.dialog, sizeClass)}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.header}>
          <h2 className={styles.title}>{title}</h2>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close"
          >
            <IconX className={styles.closeIcon} />
          </button>
        </div>

        <div className={styles.body}>{children}</div>
      </div>
    </div>
  );
}
