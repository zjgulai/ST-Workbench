"use client";

import { useId, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type SelectOption = Readonly<{
  value: string;
  label: string;
}>;

export type SelectFieldProps = Readonly<{
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  containerClassName?: string;
  id?: string;
  hint?: string;
}>;

export function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
  disabled,
  containerClassName,
  id,
  hint,
}: SelectFieldProps) {
  const autoId = useId();
  const selectId = id ?? autoId;
  const hintId = hint ? `${selectId}-hint` : undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", containerClassName)}>
      {label ? (
        <label
          htmlFor={selectId}
          className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]"
        >
          {label}
        </label>
      ) : null}
      <select
        id={selectId}
        value={value}
        disabled={disabled}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-[36px] w-full rounded-[6px] border border-[var(--border-control)] bg-[var(--canvas)] px-2.5 py-1.5 text-[13px] leading-[18px] text-[var(--text-primary)] focus:border-[var(--brand-primary)] disabled:cursor-not-allowed disabled:border-[var(--border-hairline)] disabled:bg-[var(--neutral-bg)] disabled:text-[var(--text-muted)]"
      >
        {placeholder !== undefined ? (
          <option value="">{placeholder}</option>
        ) : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint ? (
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

export type TextareaFieldProps = TextareaHTMLAttributes<HTMLTextAreaElement> &
  Readonly<{
    label?: string;
    hint?: string;
    error?: string | null;
    containerClassName?: string;
  }>;

export function TextareaField({
  label,
  hint,
  error,
  id,
  containerClassName,
  className,
  ...rest
}: TextareaFieldProps) {
  const autoId = useId();
  const textareaId = id ?? autoId;
  const hintId = hint ? `${textareaId}-hint` : undefined;
  const errorId = error ? `${textareaId}-error` : undefined;
  const describedBy = errorId ?? hintId;
  return (
    <div className={cn("flex flex-col gap-1.5", containerClassName)}>
      {label ? (
        <label
          htmlFor={textareaId}
          className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]"
        >
          {label}
        </label>
      ) : null}
      <textarea
        id={textareaId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(
          "min-h-[84px] w-full rounded-[6px] border border-[var(--border-control)] bg-[var(--canvas)] px-3 py-2 text-[13px] leading-[20px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand-primary)] disabled:cursor-not-allowed disabled:border-[var(--border-hairline)] disabled:bg-[var(--neutral-bg)] disabled:text-[var(--text-muted)]",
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

export type CheckboxChipProps = Readonly<{
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: string;
}>;

export function CheckboxChip({
  label,
  checked,
  onChange,
  disabled,
  title,
}: CheckboxChipProps) {
  return (
    <label
      title={title}
      className={cn(
        "inline-flex min-h-[32px] cursor-pointer select-none items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px] leading-[18px] font-medium transition-colors duration-[120ms]",
        checked
          ? "border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)] text-[var(--brand-primary)]"
          : "border-[var(--border-hairline)] bg-[var(--canvas)] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]",
        disabled
          ? "cursor-not-allowed border-[var(--border-hairline)] bg-[var(--neutral-bg)] text-[var(--text-muted)] hover:bg-[var(--neutral-bg)]"
          : undefined,
      )}
    >
      <input
        type="checkbox"
        className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
