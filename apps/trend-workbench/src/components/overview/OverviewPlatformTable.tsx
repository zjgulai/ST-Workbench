"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { countryDisplay, trendBadgeVariant } from "@/lib/topic-radar";
import { formatMetricNumber } from "@/lib/metric-display";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  formatOverviewCount,
  type OverviewPlatformRow,
  type OverviewRisingItem,
} from "./overview-model";

export type OverviewPlatformTableProps = Readonly<{
  platformRows: readonly OverviewPlatformRow[];
  risingTop: readonly OverviewRisingItem[];
  isLoading: boolean;
  isError: boolean;
}>;

const PLATFORM_DOT_COLORS: Readonly<Record<string, string>> = {
  IG: "--cat-1",
  TT: "--cat-2",
  YT: "--cat-3",
  FB: "--cat-6",
};

function formatNativePrimaryMetric(row: OverviewPlatformRow): {
  top: string;
  bottom: string;
} {
  if (row.isManual) {
    return {
      top:
        row.manualCount === null
          ? "待采集"
          : `${formatOverviewCount(row.manualCount)} 条手工`,
      bottom: "不参与自动更新",
    };
  }
  const medianText =
    row.median === null
      ? "待采集"
      : `${formatMetricNumber(Math.round(row.median))} ${row.nativeUnit}`;
  if (row.platformCode === "YT") {
    const viewsText =
      row.sampleViewsMedian === null
        ? "播放中位待采集"
        : `播放中位 ${formatMetricNumber(Math.round(row.sampleViewsMedian))}`;
    return { top: medianText, bottom: viewsText };
  }
  return {
    top: medianText,
    bottom: `原生口径：${row.nativeCaliberLabel}`,
  };
}

export function OverviewPlatformTable({
  platformRows,
  risingTop,
  isLoading,
  isError,
}: OverviewPlatformTableProps) {
  return (
    <section
      aria-label="各社媒平台原生口径与高热上升标签"
      className="powertools-card flex min-w-0 flex-col gap-5 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[16px] leading-[24px] font-semibold text-[var(--text-primary)]">
            各社媒平台原生口径与高热上升标签
          </h2>
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
            按各平台原生单位独立呈现，不跨平台混加帖子量、视频量与播放量
          </p>
        </div>
        <span className="rounded-full bg-[var(--bg-subtle)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
          4 大社媒口径独立
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] border-collapse text-[13px] leading-[18px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
              <th scope="col" className="py-2.5 pr-4 text-left font-medium">
                平台与统计口径
              </th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">
                词条与验量
              </th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">
                原生量级中位数
              </th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">
                高热上升与必带
              </th>
              <th scope="col" className="py-2.5 pl-4 text-right font-medium">
                进入筛选
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {platformRows.map((row) => {
              const dotVar = PLATFORM_DOT_COLORS[row.platformCode] ?? "--dot-neutral";
              const metric = formatNativePrimaryMetric(row);
              return (
                <tr
                  key={row.platformCode}
                  className="transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)]"
                >
                  <td className="py-3 pr-4 align-middle">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="status-dot"
                        style={{ backgroundColor: `var(${dotVar})` }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {row.displayName}
                          </span>
                          <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] leading-[16px] font-medium text-[var(--text-secondary)]">
                            {row.nativeCaliberLabel}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                          {row.collectionModeLabel}
                        </p>
                      </div>
                    </div>
                  </td>

                  <td className="px-4 py-3 text-right align-middle">
                    <div className="num-stacked-cell">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {row.count === null
                          ? "待采集"
                          : `${formatOverviewCount(row.count)} 条`}
                      </span>
                      <span className="text-[12px] text-[var(--text-muted)]">
                        {row.isManual
                          ? "人工核对录入"
                          : row.measuredCount === null
                            ? "已验量待统计"
                            : `已验量 ${formatOverviewCount(row.measuredCount)} 条`}
                      </span>
                    </div>
                  </td>

                  <td className="px-4 py-3 text-right align-middle">
                    <div className="num-stacked-cell">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {metric.top}
                      </span>
                      <span className="text-[12px] text-[var(--text-muted)]">
                        {metric.bottom}
                      </span>
                    </div>
                  </td>

                  <td className="px-4 py-3 text-right align-middle">
                    <div className="num-stacked-cell">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {row.risingTrendCount === null
                          ? "待采集"
                          : `${formatOverviewCount(row.risingTrendCount)} 条上升`}
                      </span>
                      <span className="text-[12px] text-[var(--text-muted)]">
                        {row.p0p1Count === null
                          ? "重点词待统计"
                          : `P0/P1 必带 ${formatOverviewCount(row.p0p1Count)} 条`}
                      </span>
                    </div>
                  </td>

                  <td className="py-3 pl-4 text-right align-middle">
                    <Link
                      href={row.href}
                      className="inline-flex items-center justify-end gap-1 rounded-[8px] px-2.5 py-1.5 text-[12px] leading-[18px] font-medium whitespace-nowrap text-[var(--brand-primary)] transition-colors duration-[120ms] hover:bg-[var(--bg-icon-soft)]"
                    >
                      <span>查看词库</span>
                      <Icon icon={ArrowUpRight} size={14} />
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-3 border-t border-[var(--border-hairline)] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] leading-[20px] font-semibold text-[var(--text-primary)]">
              近期高热上升标签
            </h3>
            <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
              筛选快速上升与稳定上升词条，可直接带入选题单展开创作
            </p>
          </div>
          <Link
            href="/topic-radar?preset=trending"
            className="inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1.5 text-[12px] leading-[18px] font-medium text-[var(--brand-primary)] transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)]"
          >
            <span>全部上升词</span>
            <Icon icon={ArrowUpRight} size={14} />
          </Link>
        </div>

        {isLoading ? (
          <p className="rounded-[12px] bg-[var(--bg-subtle)] px-4 py-4 text-[13px] leading-[20px] text-[var(--text-muted)]">
            正在读取近期上升标签
          </p>
        ) : isError ? (
          <p className="rounded-[12px] bg-[var(--danger-bg)] px-4 py-4 text-[13px] leading-[20px] text-[var(--danger-fg)]">
            近期上升标签读取失败，请稍后重试
          </p>
        ) : risingTop.length === 0 ? (
          <p className="rounded-[12px] bg-[var(--bg-subtle)] px-4 py-4 text-[13px] leading-[20px] text-[var(--text-muted)]">
            暂无处于快速上升或稳定上升状态的标签
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {risingTop.map((entry) => (
              <li
                key={entry.id}
                className="flex min-w-0 items-center justify-between gap-3 rounded-[12px] bg-[var(--bg-subtle)] px-3.5 py-3 transition-colors duration-[120ms] hover:bg-[var(--border-subtle)]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="min-w-0 truncate font-mono text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                      {entry.hashtag}
                    </span>
                    <StatusBadge variant={trendBadgeVariant(entry.trendRaw)}>
                      {entry.trendText}
                    </StatusBadge>
                  </div>
                  <p className="mt-1 truncate text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                    {countryDisplay(entry.countryCode)} ·{" "}
                    {entry.platformCount > 1
                      ? `跨 ${entry.platformCount} 平台`
                      : entry.platformCode}{" "}
                    · {entry.primaryVolumeText}
                    {entry.meaning ? ` · ${entry.meaning}` : ""}
                  </p>
                </div>
                <Link
                  href={entry.briefHref}
                  className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12px] leading-[18px] font-medium whitespace-nowrap text-[var(--text-primary)] transition-colors duration-[120ms] hover:bg-[var(--bg-icon-soft)] hover:text-[var(--brand-primary)]"
                >
                  <span>去写选题</span>
                  <Icon icon={ArrowUpRight} size={13} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
