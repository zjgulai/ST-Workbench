"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Icon } from "@/components/ui/icon";
import {
  formatLocalDateTime,
  type SessionBatchRunRecord,
} from "./watchlist-helpers";

export type WatchlistBatchHistoryProps = Readonly<{
  runs: readonly SessionBatchRunRecord[];
}>;

/**
 * 近期批量刷新记录表：单层外框、无竖向分割线、单层横向细线分隔，仅记录真实执行结果。
 */
export function WatchlistBatchHistory({ runs }: WatchlistBatchHistoryProps) {
  return (
    <section
      aria-label="近期批量刷新记录"
      className="powertools-card flex min-w-0 flex-col gap-3 p-[var(--density-card-pad)]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            近期批量刷新记录
          </h2>
          <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
            展示当前会话内发起的批量刷新结果；完整通道请求明细可在采集额度页查看
          </p>
        </div>
        <Link
          href="/sources"
          className="inline-flex shrink-0 items-center gap-1 text-[12px] leading-[18px] font-medium text-[var(--brand-primary)] hover:underline"
        >
          <span>查看通道请求记录</span>
          <Icon icon={ArrowUpRight} size={13} />
        </Link>
      </div>

      {runs.length === 0 ? (
        <div className="rounded-[10px] bg-[var(--bg-subtle)] px-4 py-6 text-center text-[13px] leading-[20px] text-[var(--text-muted)]">
          当前会话尚未发起批量刷新。点击右上角「批量刷新」执行后，此处会如实记录每次处理结果。
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-[13px] leading-[20px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] leading-[18px] text-[var(--text-muted)]">
                <th scope="col" className="py-2 pr-4 font-medium">
                  执行时间
                </th>
                <th scope="col" className="py-2 pr-4 font-medium">
                  刷新模式
                </th>
                <th scope="col" className="py-2 pr-4 font-medium">
                  状态
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  处理条数
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  成功
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  失败
                </th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                const hasErrors = run.failed > 0;
                return (
                  <tr
                    key={run.id}
                    className="h-[var(--density-row-height)] border-b border-[var(--border-subtle)] last:border-b-0"
                  >
                    <td className="tabular-nums whitespace-nowrap py-2 pr-4 text-[var(--text-secondary)]">
                      {formatLocalDateTime(run.ranAt) ?? "刚刚"}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-4 text-[var(--text-secondary)]">
                      {run.force ? "强制刷新" : "到期刷新"} · 上限 {run.limit} 条
                    </td>
                    <td className="whitespace-nowrap py-2 pr-4">
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{
                            backgroundColor: hasErrors
                              ? "var(--dot-warning)"
                              : "var(--dot-healthy)",
                          }}
                        />
                        {hasErrors ? "部分失败" : "全部完成"}
                      </span>
                    </td>
                    <td className="tabular-nums whitespace-nowrap py-2 pr-4 text-right font-medium text-[var(--text-primary)]">
                      {run.processed}
                    </td>
                    <td className="tabular-nums whitespace-nowrap py-2 pr-4 text-right text-[var(--success-fg)]">
                      {run.succeeded}
                    </td>
                    <td className="tabular-nums whitespace-nowrap py-2 text-right text-[var(--text-secondary)]">
                      {run.failed}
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
