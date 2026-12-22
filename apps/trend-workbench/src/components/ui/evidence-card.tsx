"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";

export type EvidenceCardProps = Readonly<{
  /** 原生语种原句，不得改写或伪造翻译 */
  quote: string;
  platform: string;
  locale: string;
  sampleSize: number | string | null;
  sampleNote?: string;
  provenance?: string;
  /** 痛点 / 机制判据 */
  mechanism: string;
  /** 一键可复制的脚本钩子或草稿建议 */
  hook: string;
  className?: string;
}>;

type CopyState = "idle" | "copied" | "failed";

export function EvidenceCard({
  quote,
  platform,
  locale,
  sampleSize,
  sampleNote,
  provenance,
  mechanism,
  hook,
  className,
}: EvidenceCardProps) {
  const [copyState, setCopyState] = useState<CopyState>("idle");

  const sampleLabel =
    sampleSize === null || sampleSize === undefined || String(sampleSize).trim() === ""
      ? "未测"
      : String(sampleSize);

  async function handleCopy(): Promise<void> {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) {
        throw new Error("clipboard_unavailable");
      }
      await navigator.clipboard.writeText(hook);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <article
      className={cn(
        "rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-4",
        className,
      )}
    >
      <blockquote className="text-[14px] leading-[22px] text-[var(--text-primary)]">
        “{quote}”
      </blockquote>

      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
        <StatusBadge variant="neutral">平台：{platform}</StatusBadge>
        <StatusBadge variant="neutral">语种：{locale}</StatusBadge>
        <StatusBadge variant="numeric">样本 n={sampleLabel}</StatusBadge>
        {provenance ? (
          <StatusBadge variant="info">{provenance}</StatusBadge>
        ) : null}
        {sampleNote ? <span>{sampleNote}</span> : null}
      </div>

      <div className="mt-3 border-l-2 border-[var(--quote-bar)] pl-3">
        <p className="text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
          痛点与机制判据
        </p>
        <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
          {mechanism}
        </p>

        <div className="mt-3 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
                脚本钩子 / 草稿建议
              </p>
              <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-primary)]">
                {hook}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCopy}
              >
                <Icon
                  icon={copyState === "copied" ? Check : Copy}
                  size={14}
                />
                {copyState === "copied" ? "已复制" : "复制脚本钩子"}
              </Button>
              <span
                aria-live="polite"
                className={cn(
                  "text-[12px] leading-[18px]",
                  copyState === "failed"
                    ? "text-[var(--danger-fg)]"
                    : "text-[var(--text-muted)]",
                )}
              >
                {copyState === "copied"
                  ? "已复制到剪贴板"
                  : copyState === "failed"
                    ? "复制失败，请手动选择文本"
                    : ""}
              </span>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
