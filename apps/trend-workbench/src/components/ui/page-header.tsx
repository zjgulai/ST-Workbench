import type { ReactNode } from "react";

export type PageHeaderProps = Readonly<{
  title: string;
  subtitle?: string;
  meta?: ReactNode;
  actions?: ReactNode;
}>;

/**
 * 页面唯一主标题容器：每页 #main 内必须且仅有一个 PageHeader。
 */
export function PageHeader({ title, subtitle, meta, actions }: PageHeaderProps) {
  const subtitleText = subtitle?.trim() ?? "";

  return (
    <header className="flex flex-col gap-2 border-b border-[var(--border-hairline)] pb-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h1>{title}</h1>
        {subtitleText.length > 0 ? (
          <p className="mt-0.5 max-w-3xl truncate text-[13px] leading-[20px] text-[var(--text-secondary)] line-clamp-1">
            {subtitleText}
          </p>
        ) : null}
        {meta ? (
          <div className="mt-1.5 flex items-center gap-2">{meta}</div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
