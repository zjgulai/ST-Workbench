import { Suspense } from "react";
import { DraftsWorkbench } from "@/components/drafts/drafts-workbench";

export default function DraftsPage() {
  return (
    <Suspense
      fallback={
        <section
          aria-busy="true"
          aria-live="polite"
          className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-4"
        >
          <p className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
            正在加载多身份草稿工作台
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            正在准备双身份草稿列表与 1:1 并排对照编辑器。
          </p>
        </section>
      }
    >
      <DraftsWorkbench />
    </Suspense>
  );
}
