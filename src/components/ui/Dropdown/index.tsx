import { IconCheck, IconChevronDown, IconPlus } from "@tabler/icons-react";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

const MENU_GAP = 8;
const VIEWPORT_MARGIN = 8;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export type DropdownOption = {
  value: string | number;
  label: ReactNode;
  searchText?: string;
  disabled?: boolean;
  action?: boolean;
};

export type DropdownOptionGroup = {
  label: ReactNode;
  options: DropdownOption[];
};

type DropdownValue = string | number | Array<string | number> | null;

type DropdownProps = {
  options?: DropdownOption[];
  groups?: DropdownOptionGroup[];
  value?: DropdownValue;
  multiple?: boolean;
  onChange?: (value: string | number | Array<string | number>) => void;
  onAction?: (option: DropdownOption) => void;
  buttonId?: string;
  ariaLabel?: string;
  position?: "left" | "right" | "fixed";
  displayValue?: ReactNode;
  placeholder?: string;
  editable?: boolean;
  inputValue?: string | number;
  onInputChange?: (value: string | number) => void;
  inputPlaceholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyMessage?: string;
  allowCreate?: boolean;
  createLabel?: (search: string) => ReactNode;
  onCreateOption?: (search: string) => void | Promise<void>;
  canCreateOption?: (search: string, options: DropdownOption[]) => boolean;
  creating?: boolean;
  clearSearchOnSelect?: boolean;
  clearSearchOnClose?: boolean;
  disabled?: boolean;
  showCheckIcon?: boolean;
  hideCaret?: boolean;
  onOpen?: () => void;
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
};

const normalizeValues = (value: DropdownValue | undefined, multiple: boolean): Array<string | number> | string | number | null | undefined => {
  if (multiple) {
    if (Array.isArray(value)) return value;
    if (value == null) return [];
    return [value];
  }
  return value ?? null;
};

const buildSelection = (selectedValues: Array<string | number>, options: DropdownOption[]) => {
  const selectedSet = new Set(selectedValues.map((item) => String(item)));
  return options.filter((option) => selectedSet.has(String(option.value)));
};

const toSearchLabel = (label: ReactNode) => {
  if (typeof label === "string" || typeof label === "number") {
    return String(label).toLowerCase();
  }
  return "";
};

const getOptionSearchText = (option: DropdownOption) => {
  if (typeof option.searchText === "string" && option.searchText.trim()) {
    return option.searchText.toLowerCase();
  }
  return toSearchLabel(option.label);
};

const defaultCanCreateOption = (searchValue: string, options: DropdownOption[]) => {
  const normalizedSearch = searchValue.trim().toLowerCase();
  if (!normalizedSearch) return false;

  return !options.some((option) => {
    const optionValue = String(option.value).trim().toLowerCase();
    const labelText = toSearchLabel(option.label).trim().toLowerCase();
    const searchText = getOptionSearchText(option).trim().toLowerCase();
    return optionValue === normalizedSearch || (labelText && labelText === normalizedSearch) || (searchText && searchText === normalizedSearch);
  });
};

export function Dropdown({
  options = [],
  groups,
  value,
  multiple = false,
  onChange,
  onAction,
  buttonId = "",
  ariaLabel = "",
  position = "left",
  displayValue,
  placeholder = "Select...",
  editable = false,
  inputValue,
  onInputChange,
  inputPlaceholder,
  searchable = false,
  searchPlaceholder = "Search...",
  emptyMessage = "No options.",
  allowCreate = false,
  createLabel,
  onCreateOption,
  canCreateOption,
  creating = false,
  clearSearchOnSelect = true,
  clearSearchOnClose = true,
  disabled = false,
  showCheckIcon = true,
  hideCaret = false,
  onOpen,
  className,
  buttonClassName,
  menuClassName,
}: DropdownProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const normalizedValue = normalizeValues(value, multiple);
  const effectiveInputValue = typeof inputValue !== "undefined" ? inputValue : (value ?? "");
  const allowFiltering = searchable || editable;
  const usePortal = mounted;

  const allOptions = useMemo(() => {
    if (Array.isArray(groups) && groups.length > 0) {
      return groups.flatMap((group) => group.options ?? []);
    }
    return options;
  }, [groups, options]);

  const filteredOptions = useMemo(() => {
    if (!allowFiltering || !search.trim()) return allOptions;
    const term = search.trim().toLowerCase();
    return allOptions.filter((option) => getOptionSearchText(option).includes(term));
  }, [allOptions, search, allowFiltering]);

  const filteredGroupSections = useMemo(() => {
    if (!Array.isArray(groups) || groups.length === 0) return null;

    const term = allowFiltering ? search.trim().toLowerCase() : "";
    let flatIndex = 0;

    return groups
      .map((group) => {
        const sourceOptions = group.options ?? [];
        const nextOptions = term ? sourceOptions.filter((option) => getOptionSearchText(option).includes(term)) : sourceOptions;
        if (!nextOptions.length) return null;

        const optionsWithIndex = nextOptions.map((option) => ({
          option,
          flatIndex: flatIndex++,
        }));

        return {
          label: group.label,
          options: optionsWithIndex,
        };
      })
      .filter((group): group is { label: ReactNode; options: Array<{ option: DropdownOption; flatIndex: number }> } => Boolean(group));
  }, [groups, allowFiltering, search]);

  const shouldShowCreateOption = useMemo(() => {
    if (!searchable || editable || !allowCreate || !onCreateOption) return false;
    const nextValue = search.trim();
    if (!nextValue) return false;

    if (typeof canCreateOption === "function") {
      return canCreateOption(nextValue, allOptions);
    }

    return defaultCanCreateOption(nextValue, allOptions);
  }, [searchable, editable, allowCreate, onCreateOption, canCreateOption, search, allOptions]);

  const createOptionText = useMemo(() => search.trim(), [search]);

  const selectedOptions = useMemo(() => {
    if (multiple) {
      return buildSelection(Array.isArray(normalizedValue) ? normalizedValue : [], allOptions);
    }
    if (value == null) return [];
    return allOptions.filter((option) => String(option.value) === String(value));
  }, [multiple, normalizedValue, allOptions, value]);

  const computedDisplayValue = useMemo<ReactNode>(() => {
    if (editable) return "";
    if (displayValue) return displayValue;
    if (selectedOptions.length) {
      return multiple ? selectedOptions.map((option) => option.label).join(", ") : selectedOptions[0].label;
    }
    return placeholder;
  }, [displayValue, editable, multiple, placeholder, selectedOptions]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!editable) return;
    setSearch(String(effectiveInputValue ?? ""));
  }, [editable, effectiveInputValue]);

  useEffect(() => {
    if (open) return;
    if (!clearSearchOnClose || editable) return;
    setSearch("");
  }, [open, clearSearchOnClose, editable]);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current || !menuRef.current) return;

    const triggerRect = triggerRef.current.getBoundingClientRect();
    const menu = menuRef.current;
    const isFixed = position === "fixed";

    if (isFixed) {
      menu.style.width = `${triggerRect.width}px`;
      menu.style.minWidth = `${triggerRect.width}px`;
      menu.style.maxWidth = `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`;
    } else {
      menu.style.width = "";
      menu.style.minWidth = "";
      menu.style.maxWidth = "";
    }

    const menuRect = menu.getBoundingClientRect();
    const availableBelow = Math.max(0, window.innerHeight - triggerRect.bottom - VIEWPORT_MARGIN - MENU_GAP);
    const availableAbove = Math.max(0, triggerRect.top - VIEWPORT_MARGIN - MENU_GAP);

    let left = position === "right" ? triggerRect.right - menuRect.width : triggerRect.left;
    let top = triggerRect.bottom + MENU_GAP;
    let placement = "bottom";

    if (top + menuRect.height > window.innerHeight - VIEWPORT_MARGIN) {
      const topCandidate = triggerRect.top - menuRect.height - MENU_GAP;
      if (topCandidate >= VIEWPORT_MARGIN || topCandidate > window.innerHeight - top) {
        top = topCandidate;
        placement = "top";
      }
    }

    if (usePortal) {
      left = clamp(left, VIEWPORT_MARGIN, window.innerWidth - menuRect.width - VIEWPORT_MARGIN);
      top = clamp(top, VIEWPORT_MARGIN, window.innerHeight - menuRect.height - VIEWPORT_MARGIN);
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
      menu.style.maxHeight = `${Math.max(140, placement === "top" ? availableAbove : availableBelow)}px`;
    } else {
      menu.style.left = "";
      menu.style.top = "";
      menu.style.maxHeight = `${Math.max(140, placement === "top" ? availableAbove : availableBelow)}px`;
    }

    menu.dataset.placement = placement;
  }, [position, usePortal]);

  useEffect(() => {
    if (!open) return undefined;

    const raf = requestAnimationFrame(updatePosition);
    const handleWindowChange = () => updatePosition();

    window.addEventListener("resize", handleWindowChange);
    window.addEventListener("scroll", handleWindowChange, true);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", handleWindowChange);
      window.removeEventListener("scroll", handleWindowChange, true);
    };
  }, [open, updatePosition, searchable, filteredOptions.length, search]);

  useEffect(() => {
    if (!open) return undefined;

    const handleClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (rootRef.current && rootRef.current.contains(target)) return;
      if (menuRef.current && menuRef.current.contains(target)) return;
      setOpen(false);
    };

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);

    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!searchable || editable) return;
    if (!searchInputRef.current) return;

    requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
      if (document.activeElement !== searchInputRef.current) {
        setTimeout(() => {
          searchInputRef.current?.focus({ preventScroll: true });
        }, 0);
      }
    });
  }, [open, searchable, editable]);

  useEffect(() => {
    if (activeIndex == null) return;
    if (filteredOptions.length === 0) {
      setActiveIndex(null);
      return;
    }
    if (activeIndex >= filteredOptions.length || filteredOptions[activeIndex]?.disabled) {
      setActiveIndex(null);
    }
  }, [activeIndex, filteredOptions]);

  const openMenu = () => {
    if (disabled) return;
    setActiveIndex(null);
    setOpen((prev) => {
      if (!prev && typeof onOpen === "function") {
        onOpen();
      }
      return true;
    });
  };

  const closeMenu = useCallback(() => {
    setOpen(false);
    setActiveIndex(null);
    if (clearSearchOnClose && !editable) {
      setSearch("");
    }
  }, [clearSearchOnClose, editable]);

  const handleToggle = () => {
    if (disabled) return;
    setActiveIndex(null);
    setOpen((prev) => {
      const next = !prev;
      if (next && typeof onOpen === "function") {
        onOpen();
      }
      return next;
    });
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    setSearch(nextValue);
    if (typeof onInputChange === "function") {
      onInputChange(nextValue);
    }
    if (typeof onChange === "function") {
      onChange(nextValue);
    }
    if (!open) openMenu();
  };

  const handleSelectOption = (option: DropdownOption) => {
    if (!option || option.disabled) return;

    if (option.action) {
      if (typeof onAction === "function") {
        onAction(option);
      }
      if (clearSearchOnSelect && !editable) {
        setSearch("");
      }
      return;
    }

    if (multiple) {
      const current = Array.isArray(normalizedValue) ? normalizedValue : [];
      const exists = current.some((item) => String(item) === String(option.value));
      const next = exists ? current.filter((item) => String(item) !== String(option.value)) : [...current, option.value];
      if (typeof onChange === "function") {
        onChange(next);
      }
      if (clearSearchOnSelect && !editable) {
        setSearch("");
      }
      return;
    }

    if (editable) {
      const nextValue = option.value;
      setSearch(String(nextValue ?? ""));
      if (typeof onInputChange === "function") {
        onInputChange(nextValue);
      }
    }

    if (typeof onChange === "function") {
      onChange(option.value);
    }

    if (clearSearchOnSelect && !editable) {
      setSearch("");
    }
    closeMenu();
  };

  const handleCreateOption = useCallback(async () => {
    if (!onCreateOption || !shouldShowCreateOption || creating) return;

    try {
      await onCreateOption(createOptionText);
      if (clearSearchOnSelect && !editable) {
        setSearch("");
      }
      closeMenu();
    } catch {
      // Parent handles errors.
    }
  }, [onCreateOption, shouldShowCreateOption, creating, createOptionText, clearSearchOnSelect, editable, closeMenu]);

  const isTypingTarget = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement)) return false;
    return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
  };

  const handleKeyDown = (event: ReactKeyboardEvent) => {
    if (isTypingTarget(event.target)) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
      }
      return;
    }

    if (!open && (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openMenu();
      return;
    }

    if (!open) return;

    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && filteredOptions.length > 0) {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      let nextIndex = activeIndex ?? (direction > 0 ? -1 : filteredOptions.length);
      for (let i = 0; i < filteredOptions.length; i += 1) {
        nextIndex = (nextIndex + direction + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[nextIndex]?.disabled) break;
      }
      setActiveIndex(nextIndex);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const option = activeIndex == null ? null : filteredOptions[activeIndex];
      if (option) {
        handleSelectOption(option);
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    }
  };

  const selectedSet = useMemo(() => {
    if (!multiple) {
      if (value == null) return new Set<string>();
      return new Set([String(value)]);
    }
    return new Set((Array.isArray(normalizedValue) ? normalizedValue : []).map((item) => String(item)));
  }, [multiple, normalizedValue, value]);

  const isPlaceholderVisible = !editable && !displayValue && selectedOptions.length === 0;

  const menuElement = (
    <aside
      ref={menuRef}
      className={cn(styles.menu, open && styles.menuOpen, !usePortal && styles.menuInPlace, menuClassName)}
      role="listbox"
      aria-multiselectable={multiple}
      data-position={position}
      onKeyDown={handleKeyDown}
    >
      {searchable && !editable && (
        <div className={styles.search}>
          <input
            ref={searchInputRef}
            type="search"
            className={styles.searchInput}
            placeholder={searchPlaceholder}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeMenu();
                return;
              }

              if (event.key === "Enter" && shouldShowCreateOption) {
                event.preventDefault();
                event.stopPropagation();
                void handleCreateOption();
                return;
              }

              event.stopPropagation();
            }}
          />
        </div>
      )}

      <ul
        className={styles.list}
        onMouseLeave={() => setActiveIndex(null)}
      >
        {filteredOptions.length || shouldShowCreateOption ? (
          <>
            {filteredGroupSections
              ? filteredGroupSections.map((group, groupIndex) => (
                <li key={`group-${groupIndex}`} className={styles.groupSectionItem}>
                  <div className={styles.groupSection}>
                    <div className={styles.groupHeading}>{group.label}</div>
                    <div className={styles.groupOptionList}>
                      {group.options.map(({ option, flatIndex }) => {
                        const isSelected = selectedSet.has(String(option.value));
                        const isActive = flatIndex === activeIndex;
                        return (
                          <button
                            key={`${option.value}-${flatIndex}`}
                            type="button"
                            className={cn(styles.option, isSelected && styles.optionSelected, isActive && styles.optionActive)}
                            onClick={() => handleSelectOption(option)}
                            onMouseEnter={() => setActiveIndex(flatIndex)}
                            role="option"
                            aria-selected={isSelected}
                            disabled={option.disabled}
                          >
                            <span className={styles.optionLabel}>{option.label}</span>
                            {showCheckIcon && !option.action && isSelected && (
                                <span className={styles.check} aria-hidden="true">
                                <IconCheck size={14} />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </li>
              ))
              : filteredOptions.map((option, index) => {
                const isSelected = selectedSet.has(String(option.value));
                const isActive = index === activeIndex;
                return (
                  <li key={`${option.value}-${index}`}>
                    <button
                      type="button"
                      className={cn(styles.option, isSelected && styles.optionSelected, isActive && styles.optionActive)}
                      onClick={() => handleSelectOption(option)}
                      onMouseEnter={() => setActiveIndex(index)}
                      role="option"
                      aria-selected={isSelected}
                      disabled={option.disabled}
                    >
                      <span className={styles.optionLabel}>{option.label}</span>
                      {showCheckIcon && !option.action && isSelected && (
                        <span className={styles.check} aria-hidden="true">
                          <IconCheck size={14} />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}

            {shouldShowCreateOption ? (
              <li>
                <button
                  type="button"
                  className={cn(styles.option, styles.optionCreate)}
                  onClick={() => void handleCreateOption()}
                  disabled={creating}
                >
                  <span className={styles.optionLabel}>
                    {typeof createLabel === "function" ? (
                      createLabel(createOptionText)
                    ) : (
                      <span className={styles.createInlineLabel}>
                        <IconPlus size={14} />
                        Criar "{createOptionText}"
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ) : null}
          </>
        ) : (
          <li className={styles.empty}>{emptyMessage}</li>
        )}
      </ul>
    </aside>
  );

  return (
    <div
      className={cn(styles.root, open && styles.open, className)}
      ref={rootRef}
      data-open={open ? "true" : "false"}
      data-position={position}
    >
      {editable ? (
        <div
          className={cn(styles.button, styles.inputWrapper, buttonClassName)}
          data-disabled={disabled ? "true" : "false"}
          ref={triggerRef as React.RefObject<HTMLDivElement>}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
        >
          <input
            id={buttonId || undefined}
            className={styles.input}
            type="text"
            value={String(effectiveInputValue ?? "")}
            placeholder={inputPlaceholder || placeholder}
            onChange={handleInputChange}
            onFocus={() => {
              if (!disabled) openMenu();
            }}
            onKeyDown={handleKeyDown}
            aria-label={ariaLabel || undefined}
            aria-autocomplete="list"
            disabled={disabled}
          />

          <button
            type="button"
            className={styles.caretButton}
            onClick={handleToggle}
            onKeyDown={handleKeyDown}
            aria-label={ariaLabel || undefined}
            disabled={disabled}
          >
            {!hideCaret && (
              <span className={styles.caret} aria-hidden="true">
                <IconChevronDown size={14} />
              </span>
            )}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={cn(styles.button, hideCaret && styles.buttonNoCaret, buttonClassName)}
          onClick={handleToggle}
          onKeyDown={handleKeyDown}
          aria-expanded={open}
          aria-haspopup="listbox"
          id={buttonId || undefined}
          aria-label={ariaLabel || undefined}
          disabled={disabled}
          ref={triggerRef as React.RefObject<HTMLButtonElement>}
        >
          <span
            className={cn(styles.buttonLabel, isPlaceholderVisible && styles.placeholder)}
            title={typeof computedDisplayValue === "string" || typeof computedDisplayValue === "number" ? String(computedDisplayValue) : undefined}
          >
            {computedDisplayValue}
          </span>
          {!hideCaret && (
            <span className={styles.caret} aria-hidden="true">
              <IconChevronDown size={14} />
            </span>
          )}
        </button>
      )}

      {mounted ? (usePortal ? createPortal(menuElement, document.body) : menuElement) : null}
    </div>
  );
}

export default Dropdown;
