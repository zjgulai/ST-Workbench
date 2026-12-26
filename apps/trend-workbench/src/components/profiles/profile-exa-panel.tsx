"use client";

import { ArrowUpRight, Compass, RefreshCw } from "lucide-react";
import type {
  ExaExpandResponse,
  SubmissionResponse,
} from "@/lib/api/topic-radar";
import { ApiError, getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  WORD_TYPE_LABELS,
  countryDisplay,
  localeToCountry,
} from "@/lib/topic-radar";
import {
  formatUsdAmount,
  type SanitizedExaCandidate,
  type SanitizedExaEvidence,
} from "@/lib/topic-radar-phase2";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { toggleValue } from "./profile-helpers";

export type ProfileExaPanelProps = Readonly<{
  exaEnabled: boolean;
  exaDisabledHint: string;
  selectedProfileId: string;
  exaResult: ExaExpandResponse | null;
  exaCandidates: readonly SanitizedExaCandidate[];
  exaSources: readonly SanitizedExaEvidence[];
  selectedExaKeywords: readonly string[];
  onChangeSelectedKeywords: (next: string[]) => void;
  exaError: unknown;
  exaSubmission: SubmissionResponse | null;
  exaSubmittedKeywords: readonly string[];
  explorePlatformsCount: number;
  isPreviewPending: boolean;
  isCollectPending: boolean;
  onRunPreview: () => void;
  onCollectSelected: () => void;
}>;

/**
 * 母语社区拓词面板：在候选词旁显著呈现来源域名锚点与安全外链，便于人工核验与信任校准。
 */
export function ProfileExaPanel({
  exaEnabled,
  exaDisabledHint,
  selectedProfileId,
  exaResult,
  exaCandidates,
  exaSources,
  selectedExaKeywords,
  onChangeSelectedKeywords,
  exaError,
  exaSubmission,
  exaSubmittedKeywords,
  explorePlatformsCount,
  isPreviewPending,
  isCollectPending,
  onRunPreview,
  onCollectSelected,
}: ProfileExaPanelProps) {
  return (
    <section
      aria-label="Exa 母语社区拓词"
      className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-5"
    >
      {exaError ? (
        <D10StateBoundary
          state={
            exaError instanceof ApiError && exaError.status === 503
              ? "unconfigured"
              : mapApiErrorToD10State(exaError)
          }
          title="母语社区拓词未完成"
          description="若今日拓词次数已达上限，请等待次日自动恢复，或先在「数据连接与今日额度」查看配额。"
          details={getErrorMessage(exaError)}
          onRetry={onRunPreview}
        />
      ) : null}

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              Exa 母语社区拓词
            </h2>
            <span className="inline-flex items-center gap-1.5 text-[12px] leading-[18px] text-[var(--text-secondary)]">
              <span
                aria-hidden="true"
                className="status-dot"
                style={{
                  backgroundColor: exaEnabled
                    ? "var(--dot-healthy)"
                    : "var(--dot-neutral)",
                }}
              />
              {exaEnabled ? "可用" : "暂未开启"}
            </span>
          </div>
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
            检索目标市场母语育儿社区与评测内容，候选词旁标注来源域名锚点以便快速核验。
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!exaEnabled || !selectedProfileId || isPreviewPending}
          onClick={onRunPreview}
          className="disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
        >
          <Icon
            icon={isPreviewPending ? RefreshCw : Compass}
            size={14}
            className={isPreviewPending ? "animate-spin" : undefined}
          />
          {isPreviewPending ? "正在拓词" : "Exa 母语社区拓词"}
        </Button>
      </div>

      {!exaEnabled ? (
        <p className="rounded-[10px] bg-[var(--bg-subtle)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
          {exaDisabledHint}
        </p>
      ) : null}

      {exaResult ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
            <span>{countryDisplay(localeToCountry(exaResult.locale))}</span>
            <span className="tabular-nums">
              返回 {exaResult.results_count} 条内容
            </span>
            <span className="tabular-nums">
              本次费用 {formatUsdAmount(exaResult.cost_usd)}
            </span>
            <span className="truncate text-[var(--text-muted)]">
              检索词：{sanitizeDisplayText(exaResult.query)}
            </span>
          </div>

          {exaCandidates.length === 0 ? (
            <p className="rounded-[10px] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
              本次未提取到合适的母语候选词，可稍后重试或调整档案常用词。
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12px] leading-[18px] tabular-nums text-[var(--text-secondary)]">
                  候选词（已选 {selectedExaKeywords.length} / 共{" "}
                  {exaCandidates.length} 条）
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    onClick={() =>
                      onChangeSelectedKeywords(
                        exaCandidates.map((candidate) => candidate.keyword),
                      )
                    }
                  >
                    全选
                  </Button>
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    disabled={selectedExaKeywords.length === 0}
                    onClick={() => onChangeSelectedKeywords([])}
                    className="disabled:border-transparent disabled:bg-transparent disabled:text-[var(--ink-disabled)]"
                  >
                    清空
                  </Button>
                </div>
              </div>

              <div className="flex max-h-[320px] flex-col gap-1.5 overflow-y-auto">
                {exaCandidates.map((candidate, index) => {
                  const checked = selectedExaKeywords.includes(
                    candidate.keyword,
                  );
                  const topEvidence = candidate.evidence[0] ?? null;
                  const checkboxId = `profile-exa-candidate-${index}`;
                  return (
                    <div
                      key={`${candidate.normalizedKey}-${index}`}
                      className="flex items-start gap-2.5 rounded-[10px] bg-[var(--bg-subtle)] px-3 py-2"
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        className="mt-1 h-3.5 w-3.5 accent-[var(--brand-primary)]"
                        checked={checked}
                        onChange={() =>
                          onChangeSelectedKeywords(
                            toggleValue(selectedExaKeywords, candidate.keyword),
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor={checkboxId}
                            className="flex cursor-pointer flex-wrap items-center gap-2"
                          >
                            <span className="font-mono text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                              {candidate.keyword}
                            </span>
                            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                              {candidate.kind === "hashtag"
                                ? "Hashtag"
                                : "母语短语"}{" "}
                              ·{" "}
                              <span className="tabular-nums">
                                出现 {candidate.occurrences} 次
                              </span>{" "}
                              ·{" "}
                              {WORD_TYPE_LABELS[candidate.wordType] ??
                                candidate.wordType}
                            </span>
                          </label>

                          {topEvidence ? (
                            topEvidence.url ? (
                              <a
                                href={topEvidence.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex shrink-0 items-center gap-1 rounded-[9999px] bg-[var(--bg-canvas)] px-2.5 py-0.5 font-mono text-[11px] leading-[16px] font-medium text-[var(--brand-primary)] hover:underline"
                              >
                                <span>{topEvidence.domain}</span>
                                <Icon icon={ArrowUpRight} size={12} />
                              </a>
                            ) : (
                              <span className="inline-flex shrink-0 items-center rounded-[9999px] bg-[var(--bg-canvas)] px-2.5 py-0.5 font-mono text-[11px] leading-[16px] text-[var(--text-secondary)]">
                                {topEvidence.domain}
                              </span>
                            )
                          ) : null}
                        </div>

                        {topEvidence && topEvidence.snippet ? (
                          <p className="mt-1 text-[11px] leading-[16px] text-[var(--text-secondary)]">
                            {topEvidence.snippet}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {exaSources.length > 0 ? (
                <div className="flex flex-col gap-1.5 pt-1">
                  <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                    参考来源锚点（最多 3 条）
                  </p>
                  <ul className="flex flex-col gap-1.5">
                    {exaSources.map((source, index) => (
                      <li
                        key={`${source.domain}-${index}`}
                        className="rounded-[10px] bg-[var(--bg-subtle)] px-3 py-2 text-[12px] leading-[18px]"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-[9999px] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[11px] leading-[16px] font-medium text-[var(--text-primary)]">
                            {source.domain}
                          </span>
                          {source.url ? (
                            <a
                              href={source.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--brand-primary)] hover:underline"
                            >
                              <span>{source.title}</span>
                              <Icon icon={ArrowUpRight} size={12} />
                            </a>
                          ) : (
                            <span className="text-[var(--text-primary)]">
                              {source.title}
                            </span>
                          )}
                        </div>
                        {source.snippet ? (
                          <p className="mt-1 text-[11px] leading-[16px] text-[var(--text-muted)]">
                            {source.snippet}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={
                    isCollectPending ||
                    selectedExaKeywords.length === 0 ||
                    explorePlatformsCount === 0
                  }
                  onClick={onCollectSelected}
                  className="disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
                >
                  {isCollectPending
                    ? "正在送入三平台采集"
                    : `一键送入词库采集（已选 ${selectedExaKeywords.length} 词 × ${explorePlatformsCount} 平台）`}
                </Button>
                <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  沿用下方所选平台与每个主题保留条数，写入词库候选池。
                </span>
              </div>
            </>
          )}
        </div>
      ) : null}

      {exaSubmission ? (
        <p
          role="status"
          className="rounded-[10px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
        >
          已送入 {exaSubmittedKeywords.length} 条候选词：完成{" "}
          {exaSubmission.runs.length} 项 · 新增 {exaSubmission.items_created}{" "}
          条 · 更新 {exaSubmission.items_updated} 条 · 合并{" "}
          {exaSubmission.items_merged} 条
        </p>
      ) : null}
    </section>
  );
}
