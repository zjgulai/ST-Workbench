"use client";

import { RefreshCw } from "lucide-react";
import type { SchedulerRunResponse } from "@/lib/api/topic-radar";
import { formatHashtag, platformDisplay } from "@/lib/topic-radar";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip } from "@/components/ui/form-controls";
import { StatusBadge } from "@/components/ui/status-badge";

export type OverviewSchedulerModalProps = Readonly<{
  open: boolean;
  onClose: () => void;
  limit: number;
  force: boolean;
  isPending: boolean;
  result: SchedulerRunResponse | null;
  error: string | null;
  onLimitChange: (next: number) => void;
  onForceChange: (next: boolean) => void;
  onRun: () => void;
}>;

export function OverviewSchedulerModal({
  open,
  onClose,
  limit,
  force,
  isPending,
  result,
  error,
  onLimitChange,
  onForceChange,
  onRun,
}: OverviewSchedulerModalProps) {
  return (
    <OverlayPanel
      open={open}
      onClose={onClose}
      title="更新监测数据"
      description="对已开启自动更新的重点监测标签重新采集最新数据，并重算近期热度变化。人工维护的 Facebook 词条不参与自动更新。"
      widthClassName="max-w-[760px]"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            关闭
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={isPending}
            onClick={onRun}
          >
            <Icon
              icon={RefreshCw}
              size={14}
              className={isPending ? "animate-spin" : undefined}
            />
            {isPending ? "正在更新监测数据" : "开始更新监测数据"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section className="grid gap-3 sm:grid-cols-2">
          <InputField
            label="单次最多更新条数"
            type="number"
            min={1}
            max={500}
            value={limit}
            hint="允许范围 1 到 500 条"
            onChange={(event) => onLimitChange(Number(event.target.value))}
          />
          <div className="flex flex-col justify-end gap-1.5">
            <CheckboxChip
              label="忽略预定时间，立即强制刷新"
              checked={force}
              onChange={onForceChange}
            />
            <p className="min-w-0 text-[12px] leading-[18px] text-[var(--text-muted)]">
              未勾选时只更新已到期的监测标签。
            </p>
          </div>
        </section>

        {error ? (
          <p
            role="alert"
            className="rounded-[8px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {sanitizeDisplayText(error)}
          </p>
        ) : null}

        {result ? (
          <section className="flex flex-col gap-2 text-[12px] leading-[18px]">
            <p className="font-medium tabular-nums text-[var(--text-primary)]">
              更新完成：共处理 {result.processed} 条，成功 {result.succeeded} 条，失败{" "}
              {result.failed} 条
            </p>
            {result.results.length > 0 ? (
              <ul className="flex max-h-[260px] flex-col divide-y divide-[var(--border-hairline)] overflow-y-auto">
                {result.results.map((entry) => (
                  <li
                    key={`${entry.item_id}-${entry.task_run_id ?? "run"}`}
                    className="flex flex-wrap items-center gap-2 py-2"
                  >
                    <StatusBadge
                      variant={
                        entry.error
                          ? "danger"
                          : entry.status === "success"
                            ? "success"
                            : "neutral"
                      }
                    >
                      {entry.error
                        ? "失败"
                        : entry.status === "success"
                          ? "成功"
                          : "已处理"}
                    </StatusBadge>
                    <span className="font-medium text-[var(--text-primary)]">
                      {sanitizeDisplayText(formatHashtag(entry.keyword))}
                    </span>
                    <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      {platformDisplay(entry.platform)}
                    </span>
                    {entry.error ? (
                      <span className="text-[var(--danger-fg)]">
                        {sanitizeDisplayText(entry.error)}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="whitespace-normal text-[12px] leading-[18px] text-[var(--text-muted)]">
                本次没有需要更新的监测标签；可勾选立即强制刷新，或先在重点监测与日更中开启自动更新。
              </p>
            )}
          </section>
        ) : null}
      </div>
    </OverlayPanel>
  );
}
