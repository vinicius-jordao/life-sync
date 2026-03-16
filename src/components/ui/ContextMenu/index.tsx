import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

const VIEWPORT_MARGIN = 8;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function findNextEnabledIndex(options: ContextMenuOption[], start: number, step: 1 | -1) {
  if (options.length === 0) return -1;
  let cursor = start;
  for (let index = 0; index < options.length; index += 1) {
    const safeIndex = (cursor + options.length) % options.length;
    if (!options[safeIndex].disabled) return safeIndex;
    cursor += step;
  }
  return -1;
}

export type ContextMenuOption = {
  value: string;
  label: ReactNode;
  disabled?: boolean;
  destructive?: boolean;
};

export type ContextMenuState<TPayload> = {
  open: boolean;
  x: number;
  y: number;
  options: ContextMenuOption[];
  payload: TPayload | null;
};

function createInitialState<TPayload>(): ContextMenuState<TPayload> {
  return {
    open: false,
    x: 0,
    y: 0,
    options: [],
    payload: null,
  };
}

export function useContextMenu<TPayload>() {
  const [state, setState] = useState<ContextMenuState<TPayload>>(() => createInitialState<TPayload>());

  const openContextMenu = useCallback(
    (event: ReactMouseEvent | MouseEvent, options: ContextMenuOption[], payload: TPayload) => {
      if (options.length === 0) return;
      event.preventDefault();
      if ("stopPropagation" in event) {
        event.stopPropagation();
      }
      setState({
        open: true,
        x: event.clientX,
        y: event.clientY,
        options,
        payload,
      });
    },
    [],
  );

  const closeContextMenu = useCallback(() => {
    setState((previous) => (previous.open ? { ...previous, open: false } : previous));
  }, []);

  return {
    state,
    openContextMenu,
    closeContextMenu,
  };
}

type ContextMenuProps<TPayload> = {
  state: ContextMenuState<TPayload>;
  onSelect: (value: string, payload: TPayload) => void;
  onClose: () => void;
  className?: string;
};

export function ContextMenu<TPayload>({ state, onSelect, onClose, className }: ContextMenuProps<TPayload>) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const [menuLeft, setMenuLeft] = useState(0);
  const [menuTop, setMenuTop] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!state.open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current) return;
      const target = event.target as Node | null;
      if (!target || menuRef.current.contains(target)) return;
      onClose();
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [state.open, onClose]);

  useEffect(() => {
    if (!state.open || !menuRef.current) return;
    const menuRect = menuRef.current.getBoundingClientRect();
    const leftLimit = Math.max(VIEWPORT_MARGIN, window.innerWidth - menuRect.width - VIEWPORT_MARGIN);
    const topLimit = Math.max(VIEWPORT_MARGIN, window.innerHeight - menuRect.height - VIEWPORT_MARGIN);
    setMenuLeft(clamp(state.x, VIEWPORT_MARGIN, leftLimit));
    setMenuTop(clamp(state.y, VIEWPORT_MARGIN, topLimit));
    setActiveIndex(findNextEnabledIndex(state.options, 0, 1));
    menuRef.current.focus();
  }, [state.open, state.x, state.y, state.options]);

  const handleSelect = useCallback(
    (option: ContextMenuOption) => {
      if (option.disabled || !state.payload) return;
      onSelect(option.value, state.payload);
      onClose();
    },
    [onClose, onSelect, state.payload],
  );

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (state.options.length === 0) return;
      const nextStart = activeIndex < 0 ? 0 : activeIndex + 1;
      const next = findNextEnabledIndex(state.options, nextStart, 1);
      setActiveIndex(next);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (state.options.length === 0) return;
      const nextStart = activeIndex < 0 ? state.options.length - 1 : activeIndex - 1;
      const next = findNextEnabledIndex(state.options, nextStart, -1);
      setActiveIndex(next);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (activeIndex < 0 || activeIndex >= state.options.length) return;
      const option = state.options[activeIndex];
      handleSelect(option);
      return;
    }

    if (event.key === "Tab") {
      onClose();
    }
  };

  if (!mounted || !state.open || !state.payload) {
    return null;
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      className={cn(styles.menu, className)}
      style={{ left: `${menuLeft}px`, top: `${menuTop}px` }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={handleKeyDown}
    >
      {state.options.map((option, index) => (
        <button
          key={`${option.value}-${index}`}
          type="button"
          role="menuitem"
          className={cn(
            styles.option,
            activeIndex === index && styles.optionActive,
            option.destructive && styles.optionDestructive,
          )}
          disabled={option.disabled}
          onClick={() => handleSelect(option)}
          onMouseEnter={() => setActiveIndex(option.disabled ? activeIndex : index)}
        >
          <span className={styles.optionLabel}>{option.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

