"use client";

import type { TelemetryEventRow } from "@/lib/api/providers";
import {
  formatEventEngineLabel,
  formatEventErrorHint,
  formatEventOperation,
  formatEventUtc,
  formatLatencyMs,
  formatUsdFixed,
} from "./sources-telemetry-helpers";

export type SourcesEventsTableProps = Readonly<{
  events: readonly TelemetryEventRow[];
  windowDays: number;
}>;

/**
 * 近期采集请求事件明细表：
 * 单层 1px 外框、无竖向分割线、单层横向细线分隔行、6px 纯 CSS 状态圆点。
 */
export function SourcesEventsTable({
  events,
  windowDays,
}: SourcesEventsTableProps) {
  return (
    <section
      aria-label="近期采集请求事件明细表"
      className="powertools-card flex min-w-0 flex-col gap-3 p-[var(--density-card-pad)]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            近期采集请求事件明细表
          </h2>
          <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
            展示近 {windowDays} 天最新请求状态、延迟与单次费用记录
          </p>
        </div>
        <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
          {events.length} 条记录
        </span>
      </div>

      {events.length === 0 ? (
        <div className="rounded-[10px] bg-[var(--bg-subtle)] px-4 py-8 text-center text-[13px] leading-[20px] text-[var(--text-muted)]">
          暂无采集事件记录
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-[13px] leading-[20px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  时间 (UTC)
                </th>
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  引擎与平台
                </th>
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  状态
                </th>
                <th
                  scope="col"
                  className="py-2.5 pr-4 text-right font-medium"
                >
                  响应延迟
                </th>
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  操作类型
                </th>
                <th scope="col" className="py-2.5 text-right font-medium">
                  单次费用
                </th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => {
                const engineLabel = formatEventEngineLabel(
                  event.provider,
                  event.platform,
                );
                const operationLabel = formatEventOperation(
                  event.operation,
                  event.operation_label,
                );
                const errorHint = formatEventErrorHint(event);

                return (
                  <tr
                    key={event.id}
                    className="border-b border-[var(--border-subtle)] last:border-b-0"
                  >
                    <td className="tabular-nums whitespace-nowrap py-2.5 pr-4 text-[var(--text-secondary)]">
                      {formatEventUtc(event.created_at)}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 font-medium text-[var(--text-primary)]">
                      {engineLabel}
                    </td>
                    <td className="py-2.5 pr-4">
                      <div className="flex flex-col gap-0.5">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[var(--text-primary)]">
                          <span
                            aria-hidden="true"
                            className="status-dot"
                            style={{
                              backgroundColor: event.succeeded
                                ? "var(--dot-healthy)"
                                : "var(--dot-danger)",
                            }}
                          />
                          <span>{event.succeeded ? "成功" : "失败"}</span>
                        </span>
                        {errorHint ? (
                          <span
                            title={errorHint}
                            className="max-w-[220px] truncate text-[11px] leading-[16px] text-[var(--text-muted)]"
                          >
                            {errorHint}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="tabular-nums whitespace-nowrap py-2.5 pr-4 text-right text-[var(--text-secondary)]">
                      {formatLatencyMs(event.latency_ms)}
                    </td>
                    <td className="max-w-[240px] truncate py-2.5 pr-4 text-[var(--text-secondary)]">
                      <span title={operationLabel}>{operationLabel}</span>
                    </td>
                    <td className="tabular-nums whitespace-nowrap py-2.5 text-right font-medium text-[var(--text-primary)]">
                      {formatUsdFixed(event.cost_usd, 4)}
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
