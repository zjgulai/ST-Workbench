import { Suspense } from "react";
import { BriefsWorkbench } from "@/components/briefs/briefs-workbench";

export default function BriefsPage() {
  return (
    <Suspense
      fallback={
        <section
          aria-busy="true"
          aria-live="polite"
          className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-4"
        >
          <p className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
            正在加载选题简报工作台
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            正在准备简报队列、三源证据表单与人工拍板队列。
          </p>
        </section>
      }
    >
      <BriefsWorkbench />
    </Suspense>
  );
}
