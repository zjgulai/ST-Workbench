import type { ReactNode } from "react";

export type PageHeaderProps = Readonly<{
  title: string;
  subtitle: string;
  meta?: ReactNode;
  actions?: ReactNode;
}>;

/**
 * 页面唯一 <h1> 容器：每页 #main 内必须且仅有一个 PageHeader。
 */
export function PageHeader({ title, subtitle, meta, actions }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1>{title}</h1>
        <p className="mt-1 max-w-3xl text-[14px] leading-[22px] text-[var(--text-secondary)]">
          {subtitle}
        </p>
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
