import type { D10State } from "@/lib/d10";
import type { MetricTileProps } from "@/lib/metric-display";
import { PageHeader } from "@/components/ui/page-header";
import {
  BoundaryStrip,
  type BoundaryStripItem,
} from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";

export type ContractSkeletonPageProps = Readonly<{
  title: string;
  subtitle: string;
  boundaryItems: readonly BoundaryStripItem[];
  boundaryNote?: string;
  tiles: readonly MetricTileProps[];
  state: D10State;
  stateTitle: string;
  stateDescription: string;
  stateSampleN?: number | null;
  stateMinN?: number | null;
  stateReason?: string | null;
  stateObservedAt?: string | null;
  stateDetails?: string | null;
  footnote?: string;
}>;

/**
 * Wave 2 页面骨架：唯一 <h1> + 证据边界条带 + 7 要素指标占位 + 诚实 D10 说明卡。
 * 严禁回退为破折号占位；Wave 3 / 4 / 5 在此基础上填入完整交互。
 */
export function ContractSkeletonPage({
  title,
  subtitle,
  boundaryItems,
  boundaryNote,
  tiles,
  state,
  stateTitle,
  stateDescription,
  stateSampleN,
  stateMinN,
  stateReason,
  stateObservedAt,
  stateDetails,
  footnote,
}: ContractSkeletonPageProps) {
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <BoundaryStrip items={boundaryItems} note={boundaryNote} />
      <section aria-label="指标口径占位" className="flex flex-col gap-2">
        <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
          指标契约占位
        </h2>
        <InlineMetricSummary items={tiles} />
      </section>
      <section aria-label="当前接入状态" className="flex flex-col gap-2">
        <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
          当前接入状态与证据边界
        </h2>
        <D10StateBoundary
          state={state}
          title={stateTitle}
          description={stateDescription}
          sampleN={stateSampleN}
          minN={stateMinN}
          reason={stateReason}
          observedAt={stateObservedAt}
          details={stateDetails}
        />
      </section>
      {footnote ? (
        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
          {footnote}
        </p>
      ) : null}
    </>
  );
}
