"use client";

import { useId, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type InputFieldProps = InputHTMLAttributes<HTMLInputElement> &
  Readonly<{
    label?: string;
    hint?: string;
    error?: string | null;
    containerClassName?: string;
  }>;

export function InputField({
  label,
  hint,
  error,
  id,
  containerClassName,
  className,
  ...rest
}: InputFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = errorId ?? hintId;

  return (
    <div className={cn("flex flex-col gap-1.5", containerClassName)}>
      {label ? (
        <label
          htmlFor={inputId}
          className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]"
        >
          {label}
        </label>
      ) : null}
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(
          "min-h-[36px] w-full rounded-[6px] border border-[var(--border-control)] bg-[var(--canvas)] px-3 py-2 text-[14px] leading-[22px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-[120ms] focus:border-[var(--border-control-focus)] disabled:cursor-not-allowed disabled:border-[var(--border-hairline)] disabled:bg-[var(--neutral-bg)] disabled:text-[var(--text-muted)]",
          error ? "border-[var(--danger-fg)]" : undefined,
          className,
        )}
        {...rest}
      />
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          {error}
        </p>
      ) : hint ? (
        <p
          id={hintId}
          className="text-[12px] leading-[18px] text-[var(--text-muted)]"
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}
