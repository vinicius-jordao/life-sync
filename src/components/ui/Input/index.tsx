import * as React from "react";
import { IconEye, IconEyeOff } from "@tabler/icons-react";

import { cn } from "@/lib/utils";
import styles from "./index.module.css";

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "style"> {
  label?: string;
  icon?: React.ReactNode;
  showPasswordToggle?: boolean;
  error?: React.ReactNode;
  helperText?: React.ReactNode;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      type,
      label,
      icon,
      showPasswordToggle = false,
      error,
      helperText,
      id,
      disabled,
      className,
      ...props
    },
    ref,
  ) => {
    const autoId = React.useId();
    const inputId = id ?? autoId;
    const errorId = error ? `${inputId}-error` : undefined;
    const helperId = helperText ? `${inputId}-helper` : undefined;
    const describedBy = [helperId, errorId].filter(Boolean).join(" ") || undefined;

    const [isPasswordVisible, setIsPasswordVisible] = React.useState(false);
    const isPasswordType = type === "password";
    const shouldShowToggle = Boolean(showPasswordToggle && isPasswordType);
    const resolvedType =
      isPasswordType && showPasswordToggle ? (isPasswordVisible ? "text" : "password") : type;

    if (!label && !icon && !shouldShowToggle && !error && !helperText) {
      return (
        <input
          type={type}
          className={cn(styles.input, className)}
          ref={ref}
          id={inputId}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          {...props}
        />
      );
    }

    return (
      <div className={styles.root}>
        {label ? (
          <span className={styles.label}>
            {label}
          </span>
        ) : null}

        <div className={styles.inputShell}>
          {icon ? <span className={styles.icon}>{icon}</span> : null}

          <input
            type={resolvedType}
            className={cn(
              styles.input,
              error ? styles.inputError : undefined,
              icon ? styles.inputWithIcon : undefined,
              shouldShowToggle ? styles.inputWithToggle : undefined,
              className,
            )}
            ref={ref}
            id={inputId}
            disabled={disabled}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            {...props}
          />

          {shouldShowToggle ? (
            <button
              type="button"
              className={styles.toggleButton}
              onClick={() => setIsPasswordVisible((previous) => !previous)}
              aria-label={isPasswordVisible ? "Hide password" : "Show password"}
              disabled={disabled}
            >
              {isPasswordVisible ? (
                <IconEyeOff className={styles.toggleIcon} />
              ) : (
                <IconEye className={styles.toggleIcon} />
              )}
            </button>
          ) : null}
        </div>

        {helperText ? (
          <p id={helperId} className={styles.helperText}>
            {helperText}
          </p>
        ) : null}

        {error ? (
          <p id={errorId} className={styles.errorText} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
  },
);

Input.displayName = "Input";

export { Input };
