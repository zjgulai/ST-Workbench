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
            正在加载选题单
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            正在读取选题单列表与编辑内容，请稍候。
          </p>
        </section>
      }
    >
      <BriefsWorkbench />
    </Suspense>
  );
}
