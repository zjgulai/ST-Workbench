"use client";

import { FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle,
  Download,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { PlatformLogo } from "@/components/platforms/platform-logo";
import {
  batchUpdateTopicRadarAutoUpdate,
  batchUpdateTopicRadarStatus,
  createTopicRadarProfile,
  downloadTopicRadarExport,
  fetchExplorationThemes,
  fetchTopicRadarItems,
  fetchTopicRadarMeta,
  fetchTopicRadarProfiles,
  refreshTopicRadarItem,
  runTopicRadarScheduler,
  submitKeywordBatch,
  submitProfileExploration,
  updateTopicRadarItem,
  type ExplorationTheme,
  type ProfileCreateInput,
  type TopicRadarItem,
  type TopicRadarProfile,
} from "@/lib/api/topic-radar";
import {
  CATEGORY_OPTIONS,
  EMPTY_TOPIC_FILTERS,
  LOCALE_OPTIONS,
  PLATFORM_OPTIONS,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  WORD_TYPE_OPTIONS,
  buildProfileThemeSubmission,
  categoryLabel,
  formatDateTime,
  formatHeatDelta,
  formatHeatScore,
  formatNumber,
  localeLabel,
  parseKeywordInput,
  platformLabel,
  selectAllIds,
  shortId,
  statusLabel,
  toggleSelectedId,
  wordTypeLabel,
  type TopicItemFilters,
} from "@/lib/topic-radar";

function splitTerms(value: string): string[] {
  return value
    .split(/[\n,，;；]+/)
    .map(term => term.trim())
    .filter(Boolean);
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "monitored"
      ? "bg-[var(--success-soft)] text-[var(--state-success)]"
      : status === "archived"
        ? "bg-[var(--surface-muted)] text-[var(--text-tertiary)]"
        : "bg-[var(--warning-soft)] text-[var(--state-warning)]";
  return (
    <span
      className={`inline-flex items-center rounded-[var(--radius-pill)] px-2 py-0.5 text-[11px] font-medium ${tone}`}
    >
      {statusLabel(status)}
    </span>
  );
}

function PlatformPill({ platform }: { platform: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
      <PlatformLogo platform={platform} size={18} />
      {platformLabel(platform)}
    </span>
  );
}

function ProfileSummary({ profile }: { profile: TopicRadarProfile }) {
  const rows: Array<[string, string[]]> = [
    ["人群", profile.audience],
    ["用户痛点", profile.pain_points],
    ["使用场景", profile.scenarios],
    ["功能卖点", profile.selling_points],
  ];
  return (
    <div className="mt-3 grid gap-2 rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-tertiary)]">
        <span className="font-semibold text-[var(--text-primary)]">
          {profile.product_name}
        </span>
        <span>{localeLabel(profile.target_locale)}</span>
        <span>·</span>
        <span>{categoryLabel(profile.category_line)}</span>
      </div>
      {rows.map(([label, terms]) => (
        <div key={label} className="text-xs text-[var(--text-secondary)]">
          <span className="font-medium text-[var(--text-tertiary)]">{label}：</span>
          {terms.length > 0 ? terms.join(" / ") : "—"}
        </div>
      ))}
    </div>
  );
}

function MetricSpecPanel({
  specs,
}: {
  specs: Record<
    string,
    {
      primary: { field: string; unit: string; label: string };
      secondary: { field: string; unit: string; label: string };
      raw_fields: string[];
    }
  >;
}) {
  return (
    <section className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
      <h2 className="text-sm font-semibold text-[var(--text-primary)]">
        三平台话题量统计口径对照
      </h2>
      <p className="mt-1 text-xs text-[var(--text-tertiary)]">
        主/辅声量按平台各自口径采集，raw_metrics 保留平台原始指标字典；heat_score
        由对数尺度归一化到 0~100。
      </p>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {PLATFORM_OPTIONS.map(platform => {
          const spec = specs[platform.value];
          if (!spec) return null;
          return (
            <div
              key={platform.value}
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-xs"
            >
              <div className="font-semibold text-[var(--text-primary)]">
                {platform.label}
              </div>
              <div className="mt-2 grid gap-1 text-[var(--text-secondary)]">
                <div>
                  主口径：{spec.primary.label}（{spec.primary.field} /{" "}
                  {spec.primary.unit}）
                </div>
                <div>
                  辅口径：{spec.secondary.label}（{spec.secondary.field} /{" "}
                  {spec.secondary.unit}）
                </div>
                <div className="text-[var(--text-tertiary)]">
                  raw_metrics：{spec.raw_fields.join(", ")}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ItemRow({
  item,
  selected,
  onToggleSelect,
  onSetStatus,
  onToggleAutoUpdate,
  onRefresh,
  refreshing,
}: {
  item: TopicRadarItem;
  selected: boolean;
  onToggleSelect: () => void;
  onSetStatus: (status: string) => void;
  onToggleAutoUpdate: () => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <tr className="border-t border-[var(--border-subtle)] align-top">
      <td className="px-3 py-3">
        <input
          type="checkbox"
          aria-label={`选择 ${item.keyword}`}
          checked={selected}
          onChange={onToggleSelect}
          className="h-4 w-4 accent-[var(--action-primary)]"
        />
      </td>
      <td className="max-w-[220px] px-3 py-3">
        <p className="break-words text-sm font-medium text-[var(--text-primary)]">
          {item.keyword}
        </p>
        <p className="mt-0.5 break-words text-[11px] text-[var(--text-tertiary)]">
          规范化：{item.normalized_key}
        </p>
        <p className="mt-0.5 break-words text-[11px] text-[var(--text-tertiary)]">
          种子词：{item.seed_keyword}
        </p>
      </td>
      <td className="px-3 py-3">
        <PlatformPill platform={item.platform} />
      </td>
      <td className="px-3 py-3 text-xs text-[var(--text-secondary)]">
        {localeLabel(item.locale)}
      </td>
      <td className="px-3 py-3 text-xs text-[var(--text-secondary)]">
        {categoryLabel(item.category_line)}
      </td>
      <td className="px-3 py-3 text-xs text-[var(--text-secondary)]">
        {wordTypeLabel(item.word_type)}
      </td>
      <td className="px-3 py-3 text-xs tabular-nums text-[var(--text-primary)]">
        <div>{formatNumber(item.primary_volume)}</div>
        <div className="text-[11px] text-[var(--text-tertiary)]">
          {item.primary_unit}
        </div>
      </td>
      <td className="px-3 py-3 text-xs tabular-nums text-[var(--text-primary)]">
        <div>{formatNumber(item.secondary_volume)}</div>
        <div className="text-[11px] text-[var(--text-tertiary)]">
          {item.secondary_unit}
        </div>
      </td>
      <td className="px-3 py-3 text-xs tabular-nums">
        <div className="font-semibold text-[var(--text-primary)]">
          {formatHeatScore(item.heat_score)}
        </div>
        <div className="text-[11px] text-[var(--text-tertiary)]">
          差值 {formatHeatDelta(item.heat_delta)}
        </div>
      </td>
      <td className="px-3 py-3">
        <StatusBadge status={item.status} />
      </td>
      <td className="px-3 py-3">
        <button
          type="button"
          aria-pressed={item.auto_update_enabled}
          aria-label={`${item.keyword} 每日自动更新`}
          onClick={onToggleAutoUpdate}
          className={`inline-flex items-center rounded-[var(--radius-pill)] border px-2 py-1 text-[11px] font-medium ${
            item.auto_update_enabled
              ? "border-[var(--state-success)] bg-[var(--success-soft)] text-[var(--state-success)]"
              : "border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[var(--text-tertiary)]"
          }`}
        >
          {item.auto_update_enabled ? "每日更新：开" : "每日更新：关"}
        </button>
      </td>
      <td className="px-3 py-3 text-[11px] text-[var(--text-tertiary)]">
        <div>{formatDateTime(item.last_collected_at)}</div>
        <div>
          {item.last_collection_status ?? "—"} · 下次{" "}
          {formatDateTime(item.next_scheduled_at)}
        </div>
      </td>
      <td className="px-3 py-3 text-[11px] text-[var(--text-tertiary)]">
        <div title={item.last_task_run_id ?? ""}>
          Run: {shortId(item.last_task_run_id)}
        </div>
        <div title={item.last_raw_record_id ?? ""}>
          Raw: {shortId(item.last_raw_record_id)}
        </div>
      </td>
      <td className="px-3 py-3">
        <div className="flex min-w-[120px] flex-col gap-1.5">
          {item.status !== "monitored" && (
            <button
              type="button"
              onClick={() => onSetStatus("monitored")}
              className="rounded-[var(--radius-2)] border border-[var(--state-success)] px-2 py-1 text-[11px] font-medium text-[var(--state-success)] hover:bg-[var(--success-soft)]"
            >
              设为重点监测
            </button>
          )}
          {item.status !== "archived" && (
            <button
              type="button"
              onClick={() => onSetStatus("archived")}
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
            >
              归档剔除
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center justify-center gap-1 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-60"
          >
            {refreshing ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <RefreshCw size={11} />
            )}
            立即增量刷新
          </button>
        </div>
      </td>
    </tr>
  );
}

export default function TopicRadarPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [filters, setFilters] = useState<TopicItemFilters>(EMPTY_TOPIC_FILTERS);
  const [searchInput, setSearchInput] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [profileFormOpen, setProfileFormOpen] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileLocale, setProfileLocale] = useState("DE-de");
  const [profileCategory, setProfileCategory] = useState("beauty");
  const [profileProductName, setProfileProductName] = useState("");
  const [profileAudience, setProfileAudience] = useState("");
  const [profilePainPoints, setProfilePainPoints] = useState("");
  const [profileScenarios, setProfileScenarios] = useState("");
  const [profileSellingPoints, setProfileSellingPoints] = useState("");

  const [selectedThemeKeys, setSelectedThemeKeys] = useState<Set<string> | null>(null);
  const [explorePlatforms, setExplorePlatforms] = useState<string[]>([
    "instagram",
    "youtube",
    "tiktok",
  ]);
  const [exploreAutoUpdate, setExploreAutoUpdate] = useState(true);
  const [exploreTopN, setExploreTopN] = useState(20);

  const [keywordInput, setKeywordInput] = useState("");
  const [keywordLocale, setKeywordLocale] = useState("DE-de");
  const [keywordCategory, setKeywordCategory] = useState("beauty");
  const [keywordWordType, setKeywordWordType] = useState("product");
  const [keywordPlatforms, setKeywordPlatforms] = useState<string[]>([
    "instagram",
    "youtube",
    "tiktok",
  ]);
  const [keywordAutoUpdate, setKeywordAutoUpdate] = useState(true);
  const [keywordTopN, setKeywordTopN] = useState(20);

  const metaQuery = useQuery({
    queryKey: ["topic-radar-meta"],
    queryFn: fetchTopicRadarMeta,
  });
  const profilesQuery = useQuery({
    queryKey: ["topic-radar-profiles"],
    queryFn: fetchTopicRadarProfiles,
  });
  const effectiveProfileId =
    selectedProfileId || profilesQuery.data?.[0]?.id || "";
  const themesQuery = useQuery({
    queryKey: ["topic-radar-themes", effectiveProfileId],
    queryFn: () => fetchExplorationThemes(effectiveProfileId),
    enabled: effectiveProfileId !== "",
  });
  const itemsQuery = useQuery({
    queryKey: ["topic-radar-items", filters],
    queryFn: () => fetchTopicRadarItems(filters),
  });

  const effectiveSelectedThemeKeys = useMemo(() => {
    if (!themesQuery.data) return new Set<string>();
    if (selectedThemeKeys !== null) return selectedThemeKeys;
    return new Set(
      themesQuery.data.themes.map((theme: ExplorationTheme) => theme.theme_key),
    );
  }, [themesQuery.data, selectedThemeKeys]);

  const parsedKeywords = useMemo(
    () => parseKeywordInput(keywordInput),
    [keywordInput],
  );

  function showNotice(message: string): void {
    setNotice(message);
    setErrorMessage(null);
  }

  function showError(message: string): void {
    setErrorMessage(message);
    setNotice(null);
  }

  async function invalidateRadar(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ["topic-radar-items"] });
    await queryClient.invalidateQueries({ queryKey: ["topic-radar-profiles"] });
  }

  const createProfileMutation = useMutation({
    mutationFn: (payload: ProfileCreateInput) => createTopicRadarProfile(payload),
    onSuccess: async profile => {
      setProfileFormOpen(false);
      setSelectedProfileId(profile.id);
      setSelectedThemeKeys(null);
      setProfileName("");
      setProfileProductName("");
      setProfileAudience("");
      setProfilePainPoints("");
      setProfileScenarios("");
      setProfileSellingPoints("");
      showNotice(`产品档案「${profile.name}」已创建。`);
      await invalidateRadar();
      await queryClient.invalidateQueries({ queryKey: ["topic-radar-themes"] });
    },
    onError: err => showError(`创建档案失败：${(err as Error).message}`),
  });

  const exploreMutation = useMutation({
    mutationFn: () => {
      if (!effectiveProfileId) throw new Error("请先选择产品档案");
      if (effectiveSelectedThemeKeys.size === 0) throw new Error("请至少勾选一个探索主题");
      if (explorePlatforms.length === 0) throw new Error("请至少选择一个平台");
      return submitProfileExploration(
        effectiveProfileId,
        buildProfileThemeSubmission(
          Array.from(effectiveSelectedThemeKeys),
          explorePlatforms,
          exploreTopN,
          exploreAutoUpdate,
        ),
      );
    },
    onSuccess: async result => {
      setSelectedIds(new Set());
      showNotice(
        `已提交 ${result.themes_submitted ?? 0} 个探索主题，执行 ${result.runs.length} 次采集；新增 ${result.items_created} 条、更新 ${result.items_updated} 条、合并去重 ${result.items_merged} 条。`,
      );
      await invalidateRadar();
    },
    onError: err => showError(`提交探索主题失败：${(err as Error).message}`),
  });

  const keywordMutation = useMutation({
    mutationFn: () => {
      const parsed = parseKeywordInput(keywordInput);
      if (parsed.errors.length > 0) throw new Error(parsed.errors[0]);
      if (keywordPlatforms.length === 0) throw new Error("请至少选择一个平台");
      return submitKeywordBatch({
        keywords: parsed.keywords,
        platforms: keywordPlatforms,
        locale: keywordLocale,
        category_line: keywordCategory,
        word_type: keywordWordType,
        top_n: keywordTopN,
        auto_update_enabled: keywordAutoUpdate,
      });
    },
    onSuccess: async result => {
      setSelectedIds(new Set());
      showNotice(
        `关键词检索已提交：${result.runs.length} 次采集，新增 ${result.items_created} 条、更新 ${result.items_updated} 条、合并去重 ${result.items_merged} 条，Top N 归档 ${result.retention_archived} 条。`,
      );
      await invalidateRadar();
    },
    onError: err => showError(`提交关键词失败：${(err as Error).message}`),
  });

  const updateItemMutation = useMutation({
    mutationFn: (input: {
      itemId: string;
      status?: string;
      autoUpdate?: boolean;
    }) =>
      updateTopicRadarItem(input.itemId, {
        status: input.status,
        auto_update_enabled: input.autoUpdate,
      }),
    onSuccess: async () => {
      showNotice("监测状态已更新。");
      await invalidateRadar();
    },
    onError: err => showError(`更新失败：${(err as Error).message}`),
  });

  const batchStatusMutation = useMutation({
    mutationFn: (status: string) => {
      if (selectedIds.size === 0) throw new Error("请先选择条目");
      return batchUpdateTopicRadarStatus(Array.from(selectedIds), status);
    },
    onSuccess: async result => {
      setSelectedIds(new Set());
      showNotice(`已更新 ${result.length} 条状态。`);
      await invalidateRadar();
    },
    onError: err => showError(`批量更新状态失败：${(err as Error).message}`),
  });

  const batchAutoMutation = useMutation({
    mutationFn: (enabled: boolean) => {
      if (selectedIds.size === 0) throw new Error("请先选择条目");
      return batchUpdateTopicRadarAutoUpdate(Array.from(selectedIds), enabled);
    },
    onSuccess: async result => {
      setSelectedIds(new Set());
      showNotice(`已更新 ${result.length} 条每日自动更新开关。`);
      await invalidateRadar();
    },
    onError: err => showError(`批量更新开关失败：${(err as Error).message}`),
  });

  const refreshMutation = useMutation({
    mutationFn: async (itemId: string) => {
      setRefreshingId(itemId);
      return refreshTopicRadarItem(itemId);
    },
    onSuccess: async result => {
      setRefreshingId(null);
      showNotice(
        `「${result.item.keyword}」增量刷新完成，热度差值 ${formatHeatDelta(result.item.heat_delta)}。`,
      );
      await invalidateRadar();
    },
    onError: err => {
      setRefreshingId(null);
      showError(`增量刷新失败：${(err as Error).message}`);
    },
  });

  const schedulerMutation = useMutation({
    mutationFn: () => runTopicRadarScheduler({ force: true, limit: 50 }),
    onSuccess: async result => {
      showNotice(
        `自动更新执行完成：处理 ${result.processed} 条，成功 ${result.succeeded} 条，失败 ${result.failed} 条。`,
      );
      await invalidateRadar();
    },
    onError: err => showError(`自动更新失败：${(err as Error).message}`),
  });

  const [exporting, setExporting] = useState<"csv" | "json" | null>(null);

  async function handleExport(format: "csv" | "json"): Promise<void> {
    setExporting(format);
    try {
      const result = await downloadTopicRadarExport(filters, format);
      triggerBrowserDownload(result.blob, result.filename);
      showNotice(`已导出 ${format.toUpperCase()} 文件：${result.filename}`);
    } catch (err) {
      showError(`导出失败：${(err as Error).message}`);
    } finally {
      setExporting(null);
    }
  }

  function handleCreateProfile(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!profileName.trim() || !profileProductName.trim()) {
      showError("请填写档案名称与产品核心名称。");
      return;
    }
    createProfileMutation.mutate({
      name: profileName.trim(),
      target_locale: profileLocale,
      category_line: profileCategory,
      product_name: profileProductName.trim(),
      audience: splitTerms(profileAudience),
      pain_points: splitTerms(profilePainPoints),
      scenarios: splitTerms(profileScenarios),
      selling_points: splitTerms(profileSellingPoints),
    });
  }

  function togglePlatform(
    current: string[],
    setter: (value: string[]) => void,
    platform: string,
  ): void {
    if (current.includes(platform)) {
      setter(current.filter(item => item !== platform));
    } else {
      setter([...current, platform]);
    }
  }

  function applyFilters(updates: Partial<TopicItemFilters>): void {
    setFilters(previous => ({
      ...previous,
      ...updates,
      offset: 0,
    }));
    setSelectedIds(new Set());
  }

  const selectedProfile =
    profilesQuery.data?.find(profile => profile.id === effectiveProfileId) ?? null;
  const items = itemsQuery.data?.items ?? [];
  const total = itemsQuery.data?.total ?? 0;
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;
  const allVisibleSelected =
    items.length > 0 && items.every(item => selectedIds.has(item.id));

  return (
    <AppShell
      title="欧洲话题雷达"
      description="跨 Instagram / YouTube / TikTok 的原生语种关键词与话题挖掘监测"
      brief="一期不做机器翻译：直接接收、校验并存储德/法/西/意/荷/英原生语言词条。提交即触发可追溯的采集运行并落 RawRecord。"
      breadcrumbs={[{ label: "工作台" }, { label: "欧洲话题雷达" }]}
    >
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[var(--radius-2)] border border-[var(--state-danger)] bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--state-danger)]"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span className="flex-1">{errorMessage}</span>
          <button
            type="button"
            aria-label="关闭错误提示"
            onClick={() => setErrorMessage(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-[var(--radius-2)] border border-[var(--state-success)] bg-[var(--success-soft)] px-4 py-3 text-sm text-[var(--state-success)]"
        >
          <CheckCircle size={16} className="mt-0.5 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <Radar size={16} />
              产品档案与探索主题
            </h2>
            <button
              type="button"
              onClick={() => setProfileFormOpen(open => !open)}
              className="inline-flex items-center gap-1 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
            >
              {profileFormOpen ? <X size={12} /> : <Plus size={12} />}
              {profileFormOpen ? "收起新建" : "新建档案"}
            </button>
          </div>

          {profileFormOpen && (
            <form onSubmit={handleCreateProfile} className="mt-4 grid gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
                  档案名称
                  <input
                    value={profileName}
                    onChange={event => setProfileName(event.target.value)}
                    placeholder="例如：德国 · Haarpflege Pflegeserie"
                    className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:shadow-[var(--focus-ring)]"
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
                  产品核心名称（原生语言）
                  <input
                    value={profileProductName}
                    onChange={event => setProfileProductName(event.target.value)}
                    placeholder="例如：Haarpflege Serum"
                    className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:shadow-[var(--focus-ring)]"
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
                  目标国家/语种
                  <select
                    value={profileLocale}
                    onChange={event => setProfileLocale(event.target.value)}
                    className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
                  >
                    {LOCALE_OPTIONS.map(option => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
                  所属品类线
                  <select
                    value={profileCategory}
                    onChange={event => setProfileCategory(event.target.value)}
                    className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
                  >
                    {CATEGORY_OPTIONS.map(option => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  ["目标人群", profileAudience, setProfileAudience, "每行或用逗号分隔"],
                  ["用户痛点", profilePainPoints, setProfilePainPoints, "每行或用逗号分隔"],
                  ["使用场景", profileScenarios, setProfileScenarios, "每行或用逗号分隔"],
                  ["功能卖点", profileSellingPoints, setProfileSellingPoints, "每行或用逗号分隔"],
                ].map(([label, value, setter, placeholder]) => (
                  <label
                    key={label as string}
                    className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]"
                  >
                    {label as string}
                    <textarea
                      value={value as string}
                      onChange={event =>
                        (setter as (next: string) => void)(event.target.value)
                      }
                      rows={2}
                      placeholder={placeholder as string}
                      className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:shadow-[var(--focus-ring)]"
                    />
                  </label>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={createProfileMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-2)] bg-[var(--action-primary)] px-3.5 py-2 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--action-primary-hover)] disabled:opacity-60"
                >
                  {createProfileMutation.isPending && (
                    <Loader2 size={12} className="animate-spin" />
                  )}
                  保存产品档案
                </button>
              </div>
            </form>
          )}

          <div className="mt-4 grid gap-2">
            <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
              选择产品档案
              {profilesQuery.isLoading ? (
                <div className="flex items-center gap-2 py-2 text-xs text-[var(--text-tertiary)]">
                  <Loader2 size={14} className="animate-spin" /> 加载档案…
                </div>
              ) : profilesQuery.error ? (
                <p className="text-xs text-[var(--state-danger)]">
                  档案读取失败：{(profilesQuery.error as Error).message}
                </p>
              ) : (profilesQuery.data ?? []).length === 0 ? (
                <p className="rounded-[var(--radius-2)] border border-dashed border-[var(--border-subtle)] px-3 py-3 text-xs text-[var(--text-tertiary)]">
                  暂无产品档案，可点击右上角「新建档案」，或运行种子脚本生成德语/法语/西班牙语示例。
                </p>
              ) : (
                <select
                  value={effectiveProfileId}
                  onChange={event => {
                    setSelectedProfileId(event.target.value);
                    setSelectedThemeKeys(null);
                  }}
                  className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
                >
                  {(profilesQuery.data ?? []).map(profile => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name} · {localeLabel(profile.target_locale)} ·{" "}
                      {categoryLabel(profile.category_line)}
                    </option>
                  ))}
                </select>
              )}
            </label>
            {selectedProfile && <ProfileSummary profile={selectedProfile} />}
          </div>

          {effectiveProfileId && (
            <div className="mt-4 grid gap-3 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
                  探索主题词预览（可勾选）
                </h3>
                {themesQuery.data && themesQuery.data.themes.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedThemeKeys(
                        effectiveSelectedThemeKeys.size > 0 ? new Set() : null,
                      )
                    }
                    className="text-xs font-medium text-[var(--action-primary)] hover:underline"
                  >
                    {effectiveSelectedThemeKeys.size > 0 ? "取消全选" : "全选"}
                  </button>
                )}
              </div>
              {themesQuery.isLoading ? (
                <div className="flex items-center gap-2 py-3 text-xs text-[var(--text-tertiary)]">
                  <Loader2 size={14} className="animate-spin" /> 生成探索主题…
                </div>
              ) : themesQuery.error ? (
                <p className="text-xs text-[var(--state-danger)]">
                  探索主题生成失败：{(themesQuery.error as Error).message}
                </p>
              ) : (themesQuery.data?.themes.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--text-tertiary)]">
                  该档案尚未填写词素维度，无法组合探索主题。
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto rounded-[var(--radius-2)] border border-[var(--border-subtle)]">
                  {(themesQuery.data?.themes ?? []).map((theme: ExplorationTheme) => (
                    <label
                      key={theme.theme_key}
                      className="flex cursor-pointer items-start gap-2 border-b border-[var(--border-subtle)] px-3 py-2 text-xs last:border-b-0 hover:bg-[var(--surface-muted)]"
                    >
                      <input
                        type="checkbox"
                        checked={effectiveSelectedThemeKeys.has(theme.theme_key)}
                        onChange={() =>
                          setSelectedThemeKeys(previous =>
                            toggleSelectedId(
                              previous ?? effectiveSelectedThemeKeys,
                              theme.theme_key,
                            ),
                          )
                        }
                        className="mt-0.5 h-3.5 w-3.5 accent-[var(--action-primary)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium text-[var(--text-primary)]">
                          {theme.keyword}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-[var(--text-tertiary)]">
                          {wordTypeLabel(theme.word_type)} · {theme.label}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="grid gap-1 text-xs text-[var(--text-secondary)]">
                  <span className="font-medium">目标平台（多选）</span>
                  <div className="flex flex-wrap gap-2">
                    {PLATFORM_OPTIONS.map(platform => (
                      <label
                        key={platform.value}
                        className="inline-flex items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2 py-1"
                      >
                        <input
                          type="checkbox"
                          checked={explorePlatforms.includes(platform.value)}
                          onChange={() =>
                            togglePlatform(
                              explorePlatforms,
                              setExplorePlatforms,
                              platform.value,
                            )
                          }
                          className="h-3.5 w-3.5 accent-[var(--action-primary)]"
                        />
                        {platform.label}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="grid gap-1 text-xs text-[var(--text-secondary)]">
                  <span className="font-medium">Top N / 每日更新</span>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5">
                      Top N
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={exploreTopN}
                        onChange={event =>
                          setExploreTopN(
                            Math.max(1, Math.min(200, Number(event.target.value) || 20)),
                          )
                        }
                        className="w-16 rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 py-1"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={exploreAutoUpdate}
                        onChange={event => setExploreAutoUpdate(event.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--action-primary)]"
                      />
                      开启每日自动更新
                    </label>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-tertiary)]">
                  已勾选 {effectiveSelectedThemeKeys.size} 个主题
                </span>
                <button
                  type="button"
                  disabled={exploreMutation.isPending}
                  onClick={() => exploreMutation.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-2)] bg-[var(--action-primary)] px-3.5 py-2 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--action-primary-hover)] disabled:opacity-60"
                >
                  {exploreMutation.isPending && (
                    <Loader2 size={12} className="animate-spin" />
                  )}
                  提交选中主题并采集
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            原生语言关键词 / Hashtag 直录检索
          </h2>
          <p className="mt-1 text-xs text-[var(--text-tertiary)]">
            每行或用逗号分隔，支持 `#Haarpflege`、`Sérum visage`、`Cuidado capilar`
            等原生词条；不自动翻译。
          </p>
          <div className="mt-4 grid gap-3">
            <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
              关键词 / Hashtag
              <textarea
                value={keywordInput}
                onChange={event => setKeywordInput(event.target.value)}
                rows={4}
                placeholder={"#Haarpflege\nSérum visage\nCuidado capilar"}
                className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:shadow-[var(--focus-ring)]"
              />
            </label>
            <div className="text-[11px] text-[var(--text-tertiary)]">
              解析到 {parsedKeywords.keywords.length} 个关键词
              {parsedKeywords.errors.length > 0
                ? ` · ${parsedKeywords.errors.join("；")}`
                : ""}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
                国家/语种
                <select
                  value={keywordLocale}
                  onChange={event => setKeywordLocale(event.target.value)}
                  className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
                >
                  {LOCALE_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
                品类线
                <select
                  value={keywordCategory}
                  onChange={event => setKeywordCategory(event.target.value)}
                  className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
                >
                  {CATEGORY_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium text-[var(--text-secondary)]">
                词类维度
                <select
                  value={keywordWordType}
                  onChange={event => setKeywordWordType(event.target.value)}
                  className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]"
                >
                  {WORD_TYPE_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1 text-xs text-[var(--text-secondary)]">
                <span className="font-medium">目标平台（多选）</span>
                <div className="flex flex-wrap gap-2">
                  {PLATFORM_OPTIONS.map(platform => (
                    <label
                      key={platform.value}
                      className="inline-flex items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={keywordPlatforms.includes(platform.value)}
                        onChange={() =>
                          togglePlatform(
                            keywordPlatforms,
                            setKeywordPlatforms,
                            platform.value,
                          )
                        }
                        className="h-3.5 w-3.5 accent-[var(--action-primary)]"
                      />
                      {platform.label}
                    </label>
                  ))}
                </div>
              </div>
              <div className="grid gap-1 text-xs text-[var(--text-secondary)]">
                <span className="font-medium">Top N / 每日更新</span>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5">
                    Top N
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={keywordTopN}
                      onChange={event =>
                        setKeywordTopN(
                          Math.max(1, Math.min(200, Number(event.target.value) || 20)),
                        )
                      }
                      className="w-16 rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 py-1"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={keywordAutoUpdate}
                      onChange={event => setKeywordAutoUpdate(event.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--action-primary)]"
                    />
                    开启每日自动更新
                  </label>
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={keywordMutation.isPending || parsedKeywords.keywords.length === 0}
                onClick={() => keywordMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-2)] bg-[var(--action-primary)] px-3.5 py-2 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--action-primary-hover)] disabled:opacity-60"
              >
                {keywordMutation.isPending && (
                  <Loader2 size={12} className="animate-spin" />
                )}
                提交关键词并采集
              </button>
            </div>
          </div>
        </section>
      </div>

      {metaQuery.data && (
        <MetricSpecPanel specs={metaQuery.data.metric_specs} />
      )}

      <section className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              关键词与话题监测清单
            </h2>
            <p className="mt-1 text-xs text-[var(--text-tertiary)]">
              共 {formatNumber(total)} 条 · 按热度排序 · 支持组合筛选、重点监测状态流转与 CSV/JSON 导出
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => schedulerMutation.mutate()}
              disabled={schedulerMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-60"
            >
              {schedulerMutation.isPending ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <RefreshCw size={12} />
              )}
              触发每日自动更新
            </button>
            <button
              type="button"
              onClick={() => void handleExport("csv")}
              disabled={exporting !== null}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-60"
            >
              {exporting === "csv" ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Download size={12} />
              )}
              导出 CSV
            </button>
            <button
              type="button"
              onClick={() => void handleExport("json")}
              disabled={exporting !== null}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-60"
            >
              {exporting === "json" ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Download size={12} />
              )}
              导出 JSON
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3 rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
          <label className="grid gap-1 text-[11px] font-medium text-[var(--text-tertiary)]">
            关键词模糊搜索
            <div className="flex items-center gap-1.5">
              <input
                value={searchInput}
                onChange={event => setSearchInput(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter") {
                    applyFilters({ q: searchInput.trim() || undefined });
                  }
                }}
                placeholder="原生词 / Hashtag"
                className="w-44 rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                aria-label="搜索"
                onClick={() => applyFilters({ q: searchInput.trim() || undefined })}
                className="inline-flex items-center rounded-[var(--radius-2)] border border-[var(--border-subtle)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
              >
                <Search size={13} />
              </button>
            </div>
          </label>
          <label className="grid gap-1 text-[11px] font-medium text-[var(--text-tertiary)]">
            国家/语种
            <select
              value={filters.locale ?? ""}
              onChange={event => applyFilters({ locale: event.target.value || undefined })}
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="">全部</option>
              {LOCALE_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[11px] font-medium text-[var(--text-tertiary)]">
            平台
            <select
              value={filters.platform ?? ""}
              onChange={event => applyFilters({ platform: event.target.value || undefined })}
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="">全部</option>
              {PLATFORM_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[11px] font-medium text-[var(--text-tertiary)]">
            品类线
            <select
              value={filters.category_line ?? ""}
              onChange={event =>
                applyFilters({ category_line: event.target.value || undefined })
              }
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="">全部</option>
              {CATEGORY_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[11px] font-medium text-[var(--text-tertiary)]">
            词类维度
            <select
              value={filters.word_type ?? ""}
              onChange={event => applyFilters({ word_type: event.target.value || undefined })}
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="">全部</option>
              {WORD_TYPE_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[11px] font-medium text-[var(--text-tertiary)]">
            监测状态
            <select
              value={filters.status ?? ""}
              onChange={event => applyFilters({ status: event.target.value || undefined })}
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="">全部</option>
              {STATUS_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[11px] font-medium text-[var(--text-tertiary)]">
            排序
            <select
              value={filters.sort ?? "heat_desc"}
              onChange={event => applyFilters({ sort: event.target.value })}
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              {SORT_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              setFilters(EMPTY_TOPIC_FILTERS);
              setSelectedIds(new Set());
            }}
            className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
          >
            重置筛选
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--text-tertiary)]">
            已选 {selectedIds.size} 条
          </span>
          <button
            type="button"
            disabled={selectedIds.size === 0 || batchStatusMutation.isPending}
            onClick={() => batchStatusMutation.mutate("monitored")}
            className="rounded-[var(--radius-2)] border border-[var(--state-success)] px-2.5 py-1.5 text-xs font-medium text-[var(--state-success)] hover:bg-[var(--success-soft)] disabled:opacity-50"
          >
            批量设为重点监测
          </button>
          <button
            type="button"
            disabled={selectedIds.size === 0 || batchStatusMutation.isPending}
            onClick={() => batchStatusMutation.mutate("archived")}
            className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
          >
            批量归档剔除
          </button>
          <button
            type="button"
            disabled={selectedIds.size === 0 || batchAutoMutation.isPending}
            onClick={() => batchAutoMutation.mutate(true)}
            className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
          >
            批量开启每日更新
          </button>
          <button
            type="button"
            disabled={selectedIds.size === 0 || batchAutoMutation.isPending}
            onClick={() => batchAutoMutation.mutate(false)}
            className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
          >
            批量关闭每日更新
          </button>
        </div>

        {itemsQuery.isLoading ? (
          <div className="mt-4 grid gap-2" aria-hidden="true">
            {[0, 1, 2, 3].map(index => (
              <div
                key={index}
                className="h-12 animate-pulse rounded-[var(--radius-2)] bg-[var(--surface-muted)]"
              />
            ))}
          </div>
        ) : itemsQuery.error ? (
          <div className="mt-4 rounded-[var(--radius-2)] border border-[var(--state-danger)] bg-[var(--danger-soft)] px-4 py-4 text-sm text-[var(--state-danger)]">
            清单加载失败：{(itemsQuery.error as Error).message}
          </div>
        ) : items.length === 0 ? (
          <div className="mt-4 rounded-[var(--radius-2)] border border-dashed border-[var(--border-subtle)] px-4 py-10 text-center text-sm text-[var(--text-tertiary)]">
            当前筛选条件下暂无话题。可在上方新建产品档案并提交探索主题，或直接录入原生语言关键词触发采集。
          </div>
        ) : (
          <>
            <div className="mt-4 overflow-x-auto rounded-[var(--radius-2)] border border-[var(--border-subtle)]">
              <table className="min-w-[1320px] w-full border-collapse text-left">
                <thead className="bg-[var(--surface-secondary)] text-[11px] font-semibold text-[var(--text-tertiary)]">
                  <tr>
                    <th className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label="全选当前页"
                        checked={allVisibleSelected}
                        onChange={event =>
                          setSelectedIds(
                            selectAllIds(
                              items.map(item => item.id),
                              event.target.checked,
                            ),
                          )
                        }
                        className="h-4 w-4 accent-[var(--action-primary)]"
                      />
                    </th>
                    <th className="px-3 py-2.5">原生词 / Hashtag</th>
                    <th className="px-3 py-2.5">平台</th>
                    <th className="px-3 py-2.5">国家/语种</th>
                    <th className="px-3 py-2.5">品类线</th>
                    <th className="px-3 py-2.5">词类维度</th>
                    <th className="px-3 py-2.5">主声量口径</th>
                    <th className="px-3 py-2.5">辅声量口径</th>
                    <th className="px-3 py-2.5">热度</th>
                    <th className="px-3 py-2.5">监测状态</th>
                    <th className="px-3 py-2.5">每日更新</th>
                    <th className="px-3 py-2.5">最近采集</th>
                    <th className="px-3 py-2.5">溯源</th>
                    <th className="px-3 py-2.5">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map(item => (
                    <ItemRow
                      key={item.id}
                      item={item}
                      selected={selectedIds.has(item.id)}
                      onToggleSelect={() =>
                        setSelectedIds(previous =>
                          toggleSelectedId(previous, item.id),
                        )
                      }
                      onSetStatus={status =>
                        updateItemMutation.mutate({ itemId: item.id, status })
                      }
                      onToggleAutoUpdate={() =>
                        updateItemMutation.mutate({
                          itemId: item.id,
                          autoUpdate: !item.auto_update_enabled,
                        })
                      }
                      onRefresh={() => refreshMutation.mutate(item.id)}
                      refreshing={refreshingId === item.id}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-[var(--text-tertiary)]">
              <span>
                第 {total === 0 ? 0 : offset + 1} - {Math.min(offset + limit, total)} 条 /
                共 {total} 条
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={offset === 0}
                  onClick={() =>
                    setFilters(previous => ({
                      ...previous,
                      offset: Math.max(0, (previous.offset ?? 0) - limit),
                    }))
                  }
                  className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-40"
                >
                  上一页
                </button>
                <button
                  type="button"
                  disabled={offset + limit >= total}
                  onClick={() =>
                    setFilters(previous => ({
                      ...previous,
                      offset: (previous.offset ?? 0) + limit,
                    }))
                  }
                  className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </AppShell>
  );
}
