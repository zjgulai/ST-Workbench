"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { TopicRadarItem } from "@/lib/api/topic-radar";
import {
  formatHashtag,
  formatMeaning,
  formatPrimaryVolume,
  formatStatusLabel,
  platformDisplay,
  resolveCountry,
  resolveStatCaliber,
  resolveUsagePriority,
} from "@/lib/topic-radar";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { Icon } from "@/components/ui/icon";

export type ProfileRelatedTagsTableProps = Readonly<{
  items: readonly TopicRadarItem[];
  matchMode: "linked" | "market" | "none";
  isLoading: boolean;
  countryCode: string;
}>;

function statusDotVar(status: string): string {
  if (status === "monitored") return "var(--dot-healthy)";
  if (status === "candidate") return "var(--dot-info)";
  if (status === "archived" || status === "rejected") return "var(--dot-neutral)";
  return "var(--dot-brand)";
}

/**
 * 关联精选标签明细表：无竖向分割线、单层横向细线分隔、右对齐双行指标。
 */
export function ProfileRelatedTagsTable({
  items,
  matchMode,
  isLoading,
  countryCode,
}: ProfileRelatedTagsTableProps) {
  const hint =
    matchMode === "linked"
      ? "显示直接关联当前档案的标签词条"
      : matchMode === "market"
        ? "按当前档案目标市场与细分品类匹配展示"
        : "当前档案暂无关联标签，可发起三平台检索或前往词库补充";

  const radarHref = countryCode
    ? `/topic-radar?country_code=${encodeURIComponent(countryCode)}`
    : "/topic-radar";

  return (
    <section
      aria-label="关联精选标签"
      className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            关联精选标签
          </h2>
          <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
            {hint}
          </p>
        </div>
        <Link
          href={radarHref}
          className="inline-flex shrink-0 items-center gap-1 text-[12px] leading-[18px] font-medium text-[var(--brand-primary)] hover:underline"
        >
          <span>进入词库筛选</span>
          <Icon icon={ArrowUpRight} size={13} />
        </Link>
      </div>

      {isLoading ? (
        <div className="rounded-[10px] bg-[var(--bg-subtle)] px-4 py-6 text-center text-[13px] text-[var(--text-muted)]">
          正在读取关联标签
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[10px] bg-[var(--bg-subtle)] px-4 py-6 text-center text-[13px] text-[var(--text-muted)]">
          暂无关联精选标签
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[580px] border-collapse text-left text-[13px] leading-[20px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] leading-[18px] text-[var(--text-muted)]">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Hashtag
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  平台与市场
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  状态
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  优先级
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  当前话题量
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const tagText = sanitizeDisplayText(
                  formatHashtag(item.hashtag_display ?? item.keyword),
                );
                const meaning = sanitizeDisplayText(
                  formatMeaning(item.meaning_zh),
                );
                const volume = formatPrimaryVolume(item);
                const caliber = resolveStatCaliber(item);
                const itemCountry = resolveCountry(item);

                return (
                  <tr
                    key={item.id}
                    className="h-[var(--density-row-height)] border-b border-[var(--border-subtle)] last:border-b-0"
                  >
                    <td className="py-2 pr-3">
                      <Link
                        href={`/topic-radar?q=${encodeURIComponent(tagText)}`}
                        className="font-mono text-[13px] font-medium text-[var(--text-primary)] hover:text-[var(--brand-primary)] hover:underline"
                      >
                        {tagText}
                      </Link>
                      {meaning && meaning !== "未标注" ? (
                        <p className="truncate text-[11px] leading-[16px] text-[var(--text-muted)]">
                          {meaning}
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-[var(--text-secondary)]">
                      {platformDisplay(item.platform)} · {itemCountry}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3">
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{ backgroundColor: statusDotVar(item.status) }}
                        />
                        {formatStatusLabel(item.status)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-[var(--text-secondary)]">
                      {resolveUsagePriority(item)}
                    </td>
                    <td className="py-2 text-right">
                      <div className="num-stacked-cell">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {volume}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {caliber}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
