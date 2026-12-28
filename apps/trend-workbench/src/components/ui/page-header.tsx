import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type PageHeaderProps = Readonly<{
  title: string;
  subtitle?: string;
  meta?: ReactNode;
  inlineTabs?: ReactNode;
  compact?: boolean;
  actions?: ReactNode;
  className?: string;
}>;

/**
 * 页面唯一主标题容器：每页 #main 内必须且仅有一个 PageHeader。
 * v4.2 Powertools Craft: 支持单行紧凑模式与内联胶囊切换，零嵌套边框。
 */
export function PageHeader({
  title,
  subtitle,
  meta,
  inlineTabs,
  compact = false,
  actions,
  className,
}: PageHeaderProps) {
  const subtitleText = subtitle?.trim() ?? "";

  if (compact) {
    return (
      <header
        className={cn(
          "flex min-h-[40px] flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] pb-2",
          className,
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-3 [&_h1]:text-[20px] [&_h1]:leading-[28px]">
          <h1 className="text-[var(--text-primary)]">{title}</h1>
          {inlineTabs}
          {meta}
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        ) : null}
      </header>
    );
  }

  return (
    <header
      className={cn(
        "flex flex-col gap-2.5 border-b border-[var(--border-subtle)] pb-3.5 sm:flex-row sm:items-end sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[var(--text-primary)]">{title}</h1>
          {inlineTabs}
        </div>
        {subtitleText.length > 0 ? (
          <p className="mt-1 max-w-3xl text-[13px] leading-[20px] text-[var(--text-secondary)]">
            {subtitleText}
          </p>
        ) : null}
        {meta ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
