import { type ReactNode } from "react";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

type SegmentedTabsOption<TValue extends string | number> = {
  value: TValue;
  label: ReactNode;
  disabled?: boolean;
};

type SegmentedTabsProps<TValue extends string | number> = {
  value: TValue;
  options: Array<SegmentedTabsOption<TValue>>;
  onChange: (value: TValue) => void;
  ariaLabel?: string;
  className?: string;
  tabClassName?: string;
  size?: "sm" | "md";
};

export function SegmentedTabs<TValue extends string | number>({
  value,
  options,
  onChange,
  ariaLabel = "Segmented tabs",
  className,
  tabClassName,
  size = "sm",
}: SegmentedTabsProps<TValue>) {
  return (
    <div className={cn(styles.root, size === "md" ? styles.sizeMd : styles.sizeSm, className)} role="tablist" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="tab"
            aria-selected={active}
            className={cn(styles.tab, active ? styles.tabActive : "", tabClassName)}
            onClick={() => onChange(option.value)}
            disabled={option.disabled}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export type { SegmentedTabsOption };
