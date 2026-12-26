"use client";

import { Compass, RefreshCw } from "lucide-react";
import type {
  ExplorationTheme,
  SubmissionResponse,
} from "@/lib/api/topic-radar";
import {
  DIMENSION_LABELS,
  WORD_TYPE_LABELS,
  formatHashtag,
  platformDisplay,
} from "@/lib/topic-radar";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip } from "@/components/ui/form-controls";
import { Icon } from "@/components/ui/icon";
import { toggleValue } from "./profile-helpers";

const EXPLORE_PLATFORM_CHOICES = [
  { value: "instagram", label: "IG · Instagram（帖子量）" },
  { value: "youtube", label: "YT · YouTube（浏览量）" },
  { value: "tiktok", label: "TT · TikTok（浏览量）" },
] as const;

export type ProfileExplorePanelProps = Readonly<{
  themes: readonly ExplorationTheme[];
  isThemesLoading: boolean;
  isThemesError: boolean;
  onRetryThemes: () => void;
  selectedThemeKeys: readonly string[];
  onChangeSelectedThemeKeys: (next: string[]) => void;
  explorePlatforms: readonly string[];
  onChangeExplorePlatforms: (next: string[]) => void;
  topN: number;
  onChangeTopN: (next: number) => void;
  autoUpdateEnabled: boolean;
  onChangeAutoUpdateEnabled: (next: boolean) => void;
  estimatedRuns: number;
  isExplorePending: boolean;
  exploreError: string | null;
  exploreResult: SubmissionResponse | null;
  onSubmitExplore: () => void;
  onJumpToRadar: () => void;
}>;

/**
 * 检索三平台热门标签面板：嵌入右侧单层档案卡片内，采用无边框底色块与细线分隔。
 */
export function ProfileExplorePanel({
  themes,
  isThemesLoading,
  isThemesError,
  onRetryThemes,
  selectedThemeKeys,
  onChangeSelectedThemeKeys,
  explorePlatforms,
  onChangeExplorePlatforms,
  topN,
  onChangeTopN,
  autoUpdateEnabled,
  onChangeAutoUpdateEnabled,
  estimatedRuns,
  isExplorePending,
  exploreError,
  exploreResult,
  onSubmitExplore,
  onJumpToRadar,
}: ProfileExplorePanelProps) {
  return (
    <section
      aria-label="检索三平台热门标签"
      className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            检索三平台热门标签
          </h2>
          <p className="mt-1 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
            按所选搜索主题与平台检索 IG / YT / TT 热门标签，预计发起{" "}
            {estimatedRuns} 项检索。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="tertiary"
            size="sm"
            disabled={themes.length === 0}
            onClick={() =>
              onChangeSelectedThemeKeys(themes.map((theme) => theme.theme_key))
            }
            className="disabled:border-transparent disabled:bg-transparent disabled:text-[var(--ink-disabled)]"
          >
            全选
          </Button>
          <Button
            type="button"
            variant="tertiary"
            size="sm"
            disabled={selectedThemeKeys.length === 0}
            onClick={() => onChangeSelectedThemeKeys([])}
            className="disabled:border-transparent disabled:bg-transparent disabled:text-[var(--ink-disabled)]"
          >
            清空
          </Button>
        </div>
      </div>

      <p className="text-[13px] leading-[18px] font-medium tabular-nums text-[var(--text-secondary)]">
        搜索主题（已选 {selectedThemeKeys.length} / 共 {themes.length} 条）
      </p>

      {isThemesLoading ? (
        <p className="text-[13px] leading-[18px] text-[var(--text-muted)]">
          正在生成搜索主题
        </p>
      ) : null}

      {isThemesError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]">
          <span>搜索主题读取失败，这不代表当前档案没有可用词。</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onRetryThemes}
          >
            重试读取
          </Button>
        </div>
      ) : null}

      {!isThemesLoading && !isThemesError && themes.length === 0 ? (
        <p className="rounded-[10px] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
          当前档案尚未填写人群、痛点或使用场景的当地常用词，暂无法生成搜索主题。
        </p>
      ) : null}

      {themes.length > 0 ? (
        <ul className="grid max-h-[260px] gap-2 overflow-y-auto pr-1 md:grid-cols-2">
          {themes.map((theme) => {
            const checked = selectedThemeKeys.includes(theme.theme_key);
            return (
              <li key={theme.theme_key}>
                <label
                  className={
                    checked
                      ? "flex cursor-pointer items-start gap-2 rounded-[10px] bg-[var(--bg-icon-soft)] p-2.5"
                      : "flex cursor-pointer items-start gap-2 rounded-[10px] bg-[var(--bg-subtle)] p-2.5 hover:bg-[var(--bg-icon-soft)]"
                  }
                >
                  <input
                    type="checkbox"
                    className="mt-1 h-3.5 w-3.5 accent-[var(--brand-primary)]"
                    checked={checked}
                    onChange={() =>
                      onChangeSelectedThemeKeys(
                        toggleValue(selectedThemeKeys, theme.theme_key),
                      )
                    }
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                      {theme.keyword}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-[16px] text-[var(--text-muted)]">
                      {DIMENSION_LABELS[theme.dimension] ?? theme.dimension} ·{" "}
                      {WORD_TYPE_LABELS[theme.word_type] ?? theme.word_type}
                    </p>
                  </div>
                </label>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="flex flex-col gap-3">
        <div>
          <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
            检索平台（Facebook 暂不支持自动抓取，可手工维护）
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {EXPLORE_PLATFORM_CHOICES.map((choice) => (
              <CheckboxChip
                key={choice.value}
                label={choice.label}
                checked={explorePlatforms.includes(choice.value)}
                onChange={() =>
                  onChangeExplorePlatforms(
                    toggleValue(explorePlatforms, choice.value),
                  )
                }
              />
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <InputField
            label="每个主题保留条数"
            type="number"
            min={1}
            max={200}
            value={topN}
            onChange={(event) => onChangeTopN(Number(event.target.value))}
            hint="每个主题在每个平台最多保留的高相关标签数"
          />
          <div className="flex flex-col justify-end gap-1.5">
            <CheckboxChip
              label="开启每日自动更新"
              checked={autoUpdateEnabled}
              onChange={onChangeAutoUpdateEnabled}
            />
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              开启后可在「定时更新」中持续跟踪。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onSubmitExplore}
            disabled={
              isExplorePending ||
              selectedThemeKeys.length === 0 ||
              explorePlatforms.length === 0
            }
            className="disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
          >
            <Icon
              icon={isExplorePending ? RefreshCw : Compass}
              size={14}
              className={isExplorePending ? "animate-spin" : undefined}
            />
            {isExplorePending ? "正在发起三平台检索" : "发起三平台检索"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onJumpToRadar}
          >
            前往词库查看
          </Button>
        </div>
      </div>

      {exploreError ? (
        <p
          role="alert"
          className="rounded-[10px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          {exploreError}
        </p>
      ) : null}

      {exploreResult ? (
        <div className="flex flex-col gap-2 rounded-[10px] bg-[var(--bg-subtle)] p-3 text-[12px] leading-[18px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium tabular-nums text-[var(--text-primary)]">
              检索结果：完成 {exploreResult.runs.length} 项 · 新增{" "}
              {exploreResult.items_created} 条 · 更新{" "}
              {exploreResult.items_updated} 条 · 合并{" "}
              {exploreResult.items_merged} 条 · 归档{" "}
              {exploreResult.retention_archived} 条
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onJumpToRadar}
            >
              在词库查看
            </Button>
          </div>
          {exploreResult.runs.length > 0 ? (
            <ul className="flex max-h-[220px] flex-col divide-y divide-[var(--border-subtle)] overflow-y-auto">
              {exploreResult.runs.map((run) => (
                <li
                  key={`${run.task_run_id}-${run.platform}-${run.keyword}`}
                  className="flex flex-wrap items-center gap-2 py-1.5"
                >
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
                    <span
                      aria-hidden="true"
                      className="status-dot"
                      style={{
                        backgroundColor:
                          run.status === "success"
                            ? "var(--dot-healthy)"
                            : "var(--dot-danger)",
                      }}
                    />
                    {run.status === "success" ? "已采集" : "采集失败"}
                  </span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {platformDisplay(run.platform)}
                  </span>
                  <span className="font-mono text-[var(--text-secondary)]">
                    {formatHashtag(run.keyword)}
                  </span>
                  <span className="tabular-nums text-[var(--text-muted)]">
                    获取 {run.records_count} 条
                  </span>
                  {run.error_message ? (
                    <span className="text-[var(--danger-fg)]">
                      {run.error_message}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
