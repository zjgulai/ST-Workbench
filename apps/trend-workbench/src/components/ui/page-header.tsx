import type { ReactNode } from "react";

export type PageHeaderProps = Readonly<{
  title: string;
  subtitle?: string;
  meta?: ReactNode;
  actions?: ReactNode;
}>;

/**
 * 页面唯一主标题容器：每页 #main 内必须且仅有一个 PageHeader。
 * v4.0 Powertools Craft: 轻盈底线收边，零嵌套边框。
 */
export function PageHeader({ title, subtitle, meta, actions }: PageHeaderProps) {
  const subtitleText = subtitle?.trim() ?? "";

  return (
    <header className="flex flex-col gap-2.5 border-b border-[var(--border-subtle)] pb-3.5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[var(--text-primary)]">{title}</h1>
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
