import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "secondary" | "tertiary" | "icon";
export type ButtonSize = "sm" | "md";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  Readonly<{
    variant?: ButtonVariant;
    size?: ButtonSize;
  }>;

const BASE_CLASSES =
  "inline-flex items-center justify-center gap-1.5 rounded-[6px] text-[13px] leading-[18px] font-medium transition-colors duration-[120ms] disabled:cursor-not-allowed disabled:border-[var(--border-hairline)] disabled:bg-[var(--neutral-bg)] disabled:text-[var(--text-muted)] disabled:hover:bg-[var(--neutral-bg)] [&_svg]:shrink-0";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border border-transparent bg-[var(--brand-primary)] text-[var(--text-inverse)] hover:bg-[var(--brand-hover)]",
  secondary:
    "border border-[var(--border-control)] bg-[var(--canvas)] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]",
  tertiary:
    "border border-transparent bg-transparent text-[var(--brand-primary)] hover:bg-[var(--surface-secondary)]",
  icon: "h-9 w-9 min-h-[36px] min-w-[36px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-0 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "min-h-[32px] px-2.5 py-1",
  md: "min-h-[36px] px-3 py-1.5",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    { variant = "primary", size = "md", type = "button", className, ...rest },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          BASE_CLASSES,
          VARIANT_CLASSES[variant],
          variant === "icon" ? undefined : SIZE_CLASSES[size],
          className,
        )}
        {...rest}
      />
    );
  },
);
