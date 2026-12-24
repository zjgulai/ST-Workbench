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
            正在加载脚本草稿
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            正在准备两份脚本与定稿核对区。
          </p>
        </section>
      }
    >
      <DraftsWorkbench />
    </Suspense>
  );
}
