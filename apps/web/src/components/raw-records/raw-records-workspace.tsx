"use client";

import {
  BookOpenCheck,
  Braces,
  Clock3,
  Database,
  FileJson2,
  Filter,
  Fingerprint,
  Globe2,
  Hash,
  Link2,
  Search,
  ShieldCheck,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";

import { getRawRecord, listRawRecords } from "@/lib/api/raw-records";
import { buildAuditFacts, getAuditFactCount, type AuditFact } from "@/lib/audit-display";
import {
  getTrainingCategory,
  getTrainingRiskLevel,
  getTrainingSourceId,
  isTrainingRawRecord,
  trainingCategoryLabel,
  trainingRiskLabel,
} from "@/lib/training-data";
import { cn } from "@/lib/utils";
import {
  WorkbenchDetailRow,
  WorkbenchKeyValueRow,
  WorkbenchMetricPill,
} from "@/components/common/workbench-ui";
import type { RawRecord } from "@/types/raw-record";

type RecordFilter = "all" | string;
type RecordScope = "all" | "training";

const recordTypeTone: Record<
  string,
  {
    label: string;
    accent: string;
    surface: string;
    text: string;
  }
> = {
  github_repo: {
    label: "GitHub Repo",
    accent: "bg-[#C96F5C]",
    surface: "border-[#E8D4CB] bg-[#FFF7F2]",
    text: "text-[#9E4F41]",
  },
  github_topic: {
    label: "GitHub Topic",
    accent: "bg-[#D5A642]",
    surface: "border-[#E7D8B8] bg-[#FFF9E9]",
    text: "text-[#8C6824]",
  },
  generic_web: {
    label: "Generic Web",
    accent: "bg-[#7D9A68]",
    surface: "border-[#D9E2CC] bg-[#F7FBF1]",
    text: "text-[#536B40]",
  },
  public_feed: {
    label: "Public Feed",
    accent: "bg-[#4F85A8]",
    surface: "border-[#D8E4F0] bg-[#F4FAFF]",
    text: "text-[#45677E]",
  },
  manual_json: {
    label: "Manual JSON",
    accent: "bg-[#8D75A8]",
    surface: "border-[#DFD5E8] bg-[#FAF6FF]",
    text: "text-[#6B5685]",
  },
};

/**
 * 从 URL 读深链记录 ID。
 *
 * 情报页的证据按钮会链接到 `/raw-records?record=<rawRecordId>`。
 * 在 effect 里读取而不是渲染期读，避免 SSR 与客户端首帧不一致。
 */
function readLinkedRecordId(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get("record")?.trim() || null;
}

function clearLinkedRecordHref(): string {
  if (typeof window === "undefined") {
    return "/raw-records";
  }
  const params = new URLSearchParams(window.location.search);
  params.delete("record");
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  return `${window.location.pathname}${suffix}`;
}

export function RawRecordsWorkspace() {
  const [rawRecords, setRawRecords] = useState<RawRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [linkedRecord, setLinkedRecord] = useState<RawRecord | null>(null);
  const [linkedRecordId, setLinkedRecordId] = useState<string | null>(null);
  const [linkedRecordError, setLinkedRecordError] = useState<string | null>(null);
  const [linkedRecordLoading, setLinkedRecordLoading] = useState(false);
  const [clearDeepLinkHref, setClearDeepLinkHref] = useState("/raw-records");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [recordFilter, setRecordFilter] = useState<RecordFilter>("all");
  const [recordScope, setRecordScope] = useState<RecordScope>("all");

  useEffect(() => {
    let mounted = true;
    listRawRecords()
      .then((items) => {
        if (!mounted) {
          return;
        }
        setRawRecords(items);
        const linkedId = readLinkedRecordId();
        setLinkedRecordId(linkedId);
        setClearDeepLinkHref(clearLinkedRecordHref());
        const linked = linkedId ? items.find((item) => item.id === linkedId) : undefined;
        if (linkedId && !linked) {
          setSelectedId(null);
          setLinkedRecordLoading(true);
          getRawRecord(linkedId)
            .then((record) => {
              if (!mounted) {
                return;
              }
              if (record.id !== linkedId) {
                throw new Error("Raw record response did not match the requested id");
              }
              setLinkedRecord(record);
              setSelectedId(record.id);
              setLinkedRecordError(null);
            })
            .catch(() => {
              if (!mounted) {
                return;
              }
              setLinkedRecord(null);
              setSelectedId(null);
              setLinkedRecordError("当前页未找到指定记录");
            })
            .finally(() => {
              if (mounted) {
                setLinkedRecordLoading(false);
              }
            });
          return;
        }
        setSelectedId(linked?.id ?? items[0]?.id ?? null);
      })
      .catch(() => {
        if (mounted) {
          setError("原始记录列表加载失败，请重试。");
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const selectedRecord = useMemo(() => {
    if (linkedRecord?.id === selectedId) {
      return linkedRecord;
    }
    return rawRecords.find((item) => item.id === selectedId) ?? null;
  }, [linkedRecord, rawRecords, selectedId]);

  const recordTypes = useMemo(() => {
    return Array.from(new Set(rawRecords.map((record) => record.recordType)));
  }, [rawRecords]);

  const filteredRecords = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return rawRecords.filter((record) => {
      const matchesScope = recordScope === "all" || isTrainingRawRecord(record);
      if (!matchesScope) {
        return false;
      }
      const matchesType = recordFilter === "all" || record.recordType === recordFilter;
      if (!matchesType) {
        return false;
      }
      if (!term) {
        return true;
      }
      return [
        record.id,
        record.recordType,
        record.sourceId ?? "",
        record.taskRunId ?? "",
        record.workflowRunId ?? "",
        record.workflowStepRunId ?? "",
        record.workflowLineageContractVersion ?? "",
        record.sourceUrl ?? "",
        record.contentHash,
        getTrainingSourceId(record.content),
        JSON.stringify(record.content),
      ]
        .join(" ")
        .toLowerCase()
        .includes(term);
      });
  }, [rawRecords, recordFilter, recordScope, searchTerm]);

  useEffect(() => {
    if (linkedRecordLoading || linkedRecordError) {
      return;
    }
    if (filteredRecords.length === 0) {
      setSelectedId(null);
      return;
    }
    if (
      linkedRecord?.id === selectedId ||
      (linkedRecordId && !filteredRecords.some((record) => record.id === linkedRecordId))
    ) {
      return;
    }
    if (!selectedId || !filteredRecords.some((record) => record.id === selectedId)) {
      setSelectedId(filteredRecords[0].id);
    }
  }, [
    filteredRecords,
    linkedRecord,
    linkedRecordError,
    linkedRecordId,
    linkedRecordLoading,
    selectedId,
  ]);

  const stats = useMemo(() => {
    const uniqueSources = new Set(
      rawRecords.map(
        (record) =>
          record.sourceId ??
          record.workflowStepRunId ??
          record.workflowRunId ??
          record.id,
      ),
    ).size;
    const trainingRecords = rawRecords.filter((record) => isTrainingRawRecord(record)).length;
    const latest = rawRecords
      .map((record) => new Date(record.collectedAt).getTime())
      .sort((a, b) => b - a)[0];
    return {
      total: rawRecords.length,
      uniqueSources,
      trainingRecords,
      latest: latest ? formatDate(new Date(latest).toISOString()) : "—",
    };
  }, [rawRecords]);

  return (
    <div className="grid min-w-0 gap-5">
      <section className="overflow-hidden rounded-2xl border border-[#EDDCD3] bg-[#FFF8F4] shadow-[0_18px_60px_rgba(115,70,58,0.08)]">
        <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#E8D4CB] bg-white/75 px-3 py-1 text-xs font-semibold text-[#9E5C4D]">
              <Database size={14} aria-hidden="true" />
              事实证据层
            </div>
            <h2 className="mt-4 text-2xl font-semibold tracking-normal text-[#2E201C] sm:text-3xl">
              原始事实层审计台
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-[#7A625A]">
              每条原始事实都保留来源、采集时间和可校验指纹，用于回看实体、信号、证据的事实出处。
            </p>
            <div className="mt-5 grid gap-3 sm:grid-cols-4">
              <WorkbenchMetricPill icon={FileJson2} label="记录数" value={String(stats.total)} />
              <WorkbenchMetricPill icon={BookOpenCheck} label="培训证据" value={`${stats.trainingRecords}/${stats.total}`} />
              <WorkbenchMetricPill icon={Globe2} label="来源数" value={String(stats.uniqueSources)} />
              <WorkbenchMetricPill icon={Clock3} label="最近采集" value={stats.latest} />
            </div>
          </div>

          <div className="rounded-2xl border border-[#E8D4CB] bg-white/85 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase text-[#B47767]">Integrity</p>
                <h3 className="mt-1 text-base font-semibold text-[#2E201C]">证据完整性</h3>
              </div>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#C96F5C] text-white">
                <ShieldCheck size={18} aria-hidden="true" />
              </span>
            </div>
            <div className="mt-4 grid gap-2">
              <WorkbenchKeyValueRow label="校验覆盖" value={`${rawRecords.length}/${rawRecords.length}`} />
              <WorkbenchKeyValueRow label="可追溯采集" value={`${rawRecords.length}/${rawRecords.length}`} />
              <WorkbenchKeyValueRow label="可回看来源" value={`${rawRecords.filter((record) => record.sourceUrl).length}`} />
            </div>
          </div>
        </div>
      </section>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_460px]">
        <section
          className="min-w-0 rounded-2xl border border-[#EDDCD3] bg-white p-4 shadow-[0_16px_48px_rgba(72,45,38,0.07)] sm:p-5"
          id="raw-record-list"
        >
          <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-[#B47767]">Fact Records</p>
              <h2 className="mt-1 text-lg font-semibold text-[#2E201C]">采集原始记录</h2>
              <p className="mt-1 text-sm text-[#7A625A]">按类型、校验指纹、来源和采集时间定位可审计事实。</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex h-10 rounded-xl border border-[#E8D4CB] bg-[#FFFDFC] p-1">
                {(["all", "training"] as const).map((scope) => (
                  <button
                    className={cn(
                      "rounded-lg px-3 text-xs font-semibold transition",
                      recordScope === scope
                        ? "bg-white text-[#C96F5C] shadow-sm"
                        : "text-[#7A625A] hover:text-[#3B2924]",
                    )}
                    key={scope}
                    onClick={() => setRecordScope(scope)}
                    type="button"
                  >
                    {scope === "training" ? "培训证据" : "全部"}
                  </button>
                ))}
              </div>
              <label className="relative block">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#B49A91]"
                  size={16}
                  aria-hidden="true"
                />
                <input
                  className="h-10 w-full rounded-xl border border-[#E8D4CB] bg-[#FFFDFC] pl-9 pr-3 text-sm text-[#3B2924] outline-none transition placeholder:text-[#B9A19A] focus:border-[#C96F5C] focus:ring-4 focus:ring-[#F3D7CE] sm:w-64"
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="搜索标题、来源、字段"
                  value={searchTerm}
                />
              </label>
              <label className="relative block">
                <Filter
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#B49A91]"
                  size={16}
                  aria-hidden="true"
                />
                <select
                  className="h-10 w-full rounded-xl border border-[#E8D4CB] bg-[#FFFDFC] pl-9 pr-8 text-sm text-[#3B2924] outline-none transition focus:border-[#C96F5C] focus:ring-4 focus:ring-[#F3D7CE] sm:w-44"
                  onChange={(event) => setRecordFilter(event.target.value)}
                  value={recordFilter}
                >
                  <option value="all">全部类型</option>
                  {recordTypes.map((type) => (
                    <option key={type} value={type}>
                      {getRecordTone(type).label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-dashed border-[#E8D4CB] bg-[#FFF8F4] p-8 text-sm text-[#7A625A]">
              加载原始记录中
            </div>
          ) : null}
          {error ? (
            <p className="mb-4 rounded-xl border border-[#F0C8C0] bg-[#FFF2EF] px-3 py-2 text-sm font-medium text-[#B85F4F]">
              {error}
            </p>
          ) : null}

          <div className="grid gap-3">
            {filteredRecords.map((rawRecord) => (
              <RawRecordCard
                key={rawRecord.id}
                onSelect={() => setSelectedId(rawRecord.id)}
                rawRecord={rawRecord}
                selected={rawRecord.id === selectedId}
              />
            ))}
            {!loading && filteredRecords.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E8D4CB] bg-[#FFF8F4] p-8 text-sm text-[#7A625A]">
                没有匹配的原始事实。
              </div>
            ) : null}
          </div>
        </section>

        <aside className="min-w-0 rounded-2xl border border-[#EDDCD3] bg-white p-4 shadow-[0_16px_48px_rgba(72,45,38,0.07)] sm:p-5">
          <div className="mb-5 flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase text-[#B47767]">Record Detail</p>
              <h2 className="mt-1 text-lg font-semibold text-[#2E201C]">记录详情</h2>
              <p className="mt-1 text-sm text-[#7A625A]">事实字段、来源和校验摘要</p>
            </div>
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#C96F5C] text-white">
              <Braces size={18} aria-hidden="true" />
            </span>
          </div>

          {linkedRecordLoading ? (
            <div className="rounded-[var(--radius-3)] border border-dashed border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-8 text-sm text-[var(--text-secondary)]">
              加载指定记录中
            </div>
          ) : linkedRecordError && linkedRecordId ? (
            <MissingLinkedRecord
              clearHref={clearDeepLinkHref}
              linkedRecordId={linkedRecordId}
            />
          ) : selectedRecord ? (
            <RecordDetail rawRecord={selectedRecord} />
          ) : (
            <EmptyDetail />
          )}
        </aside>
      </div>
    </div>
  );
}

function RawRecordCard({
  rawRecord,
  selected,
  onSelect,
}: {
  rawRecord: RawRecord;
  selected: boolean;
  onSelect: () => void;
}) {
  const tone = getRecordTone(rawRecord.recordType);
  const training = isTrainingRawRecord(rawRecord);
  return (
    <button
      className={cn(
        "rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-[0_14px_36px_rgba(72,45,38,0.1)]",
        tone.surface,
        selected ? "ring-2 ring-[#C96F5C] ring-offset-2 ring-offset-white" : "",
      )}
      onClick={onSelect}
      type="button"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={cn(
                "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white",
                tone.accent,
              )}
            >
              <FileJson2 size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="break-words text-base font-semibold text-[#2E201C]">
                  {getRecordHeadline(rawRecord)}
                </h3>
                <span className={cn("rounded-full bg-white/80 px-2.5 py-1 text-xs font-semibold", tone.text)}>
                  {tone.label}
                </span>
                {training ? (
                  <span className="rounded-full border border-white/80 bg-white/80 px-2.5 py-1 text-xs font-semibold text-[#9E5C4D]">
                    培训证据
                  </span>
                ) : null}
              </div>
              <p className="mt-1 break-all text-sm text-[#7A625A]">{getSourceLabel(rawRecord)}</p>
            </div>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            <RecordFact label="采集时间" value={formatDate(rawRecord.collectedAt)} />
            <RecordFact label="事实字段" value={`${getAuditFactCount(rawRecord.content)} fields`} />
            <RecordFact
              label={training ? "训练分类" : "内容大小"}
              value={
                training
                  ? trainingCategoryLabel(getTrainingCategory(rawRecord.content))
                  : `${getContentSize(rawRecord.content)} chars`
              }
            />
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-2 lg:w-52">
          <span className="inline-flex items-center gap-2 rounded-xl border border-white/80 bg-white/80 px-3 py-2 text-xs font-semibold text-[#7D4F43]">
            <Hash size={14} aria-hidden="true" />
            校验已记录
          </span>
          <span className="inline-flex items-center gap-2 rounded-xl border border-white/80 bg-white/80 px-3 py-2 text-xs font-semibold text-[#7D4F43]">
            <Fingerprint size={14} aria-hidden="true" />
            可追溯采集
          </span>
        </div>
      </div>
    </button>
  );
}

function RecordDetail({ rawRecord }: { rawRecord: RawRecord }) {
  const tone = getRecordTone(rawRecord.recordType);
  const facts = buildAuditFacts(rawRecord.content, 14);
  const contentSize = getContentSize(rawRecord.content);
  const training = isTrainingRawRecord(rawRecord);

  return (
    <div className="grid gap-4">
      <div className={cn("rounded-2xl border p-4", tone.surface)}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={cn("text-xs font-semibold uppercase", tone.text)}>{tone.label}</p>
            <h3 className="mt-1 break-words text-lg font-semibold text-[#2E201C]">
              {getRecordHeadline(rawRecord)}
            </h3>
          </div>
          <span
            className={cn(
              "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white",
              tone.accent,
            )}
          >
            <FileJson2 size={18} aria-hidden="true" />
          </span>
        </div>
        <div className="mt-4 grid gap-2">
          <WorkbenchDetailRow label="采集类型" value={tone.label} />
          <WorkbenchDetailRow label="采集时间" value={formatDate(rawRecord.collectedAt)} />
          <WorkbenchDetailRow label="事实字段" value={`${facts.length} fields`} />
          <WorkbenchDetailRow label="内容大小" value={`${contentSize} chars`} />
          {rawRecord.workflowRunId ? (
            <WorkbenchDetailRow label="Workflow run" value={rawRecord.workflowRunId} />
          ) : null}
          {rawRecord.workflowStepRunId ? (
            <WorkbenchDetailRow label="Workflow step" value={rawRecord.workflowStepRunId} />
          ) : null}
          {rawRecord.workflowLineageContractVersion ? (
            <WorkbenchDetailRow
              label="Lineage contract"
              value={rawRecord.workflowLineageContractVersion}
            />
          ) : null}
          {training ? (
            <>
              <WorkbenchDetailRow label="训练源 ID" value={getTrainingSourceId(rawRecord.content)} />
              <WorkbenchDetailRow label="训练分类" value={trainingCategoryLabel(getTrainingCategory(rawRecord.content))} />
              <WorkbenchDetailRow label="风险边界" value={trainingRiskLabel(getTrainingRiskLevel(rawRecord.content))} />
            </>
          ) : null}
        </div>
      </div>

      {rawRecord.sourceUrl ? (
        <a
          className="inline-flex items-center gap-2 break-all rounded-xl border border-[#E8D4CB] bg-[#FFFDFC] px-3 py-2 text-sm font-semibold text-[#9E5C4D] transition hover:border-[#C96F5C] hover:text-[#B85F4F]"
          href={rawRecord.sourceUrl}
          rel="noreferrer"
          target="_blank"
        >
          <Link2 size={16} aria-hidden="true" />
          {rawRecord.sourceUrl}
        </a>
      ) : null}

      {rawRecord.screenshotUrl ? (
        <div className="overflow-hidden rounded-2xl border border-[#E8D4CB] bg-[#FFF8F4]">
          <Image
            alt={`${rawRecord.id} screenshot`}
            className="h-auto w-full object-cover"
            height={520}
            priority
            src={rawRecord.screenshotUrl}
            unoptimized
            width={900}
          />
        </div>
      ) : null}

      <div className="rounded-2xl border border-[#E8D4CB] bg-[#FFF8F4] p-3">
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase text-[#B47767]">关键事实字段</p>
          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-[#7D4F43]">
            {facts.length} fields
          </span>
        </div>
        {facts.length > 0 ? <FactGrid facts={facts} /> : <EmptyFacts />}
      </div>
    </div>
  );
}

function FactGrid({ facts }: { facts: AuditFact[] }) {
  return (
    <div className="grid gap-2">
      {facts.map((fact) => (
        <WorkbenchDetailRow key={`${fact.label}-${fact.value}`} label={fact.label} value={fact.value} />
      ))}
    </div>
  );
}

function EmptyFacts() {
  return (
    <div className="rounded-xl border border-dashed border-[#E8D4CB] bg-[#FFFDFC] px-3 py-4 text-sm text-[#7A625A]">
      暂无可读事实字段。
    </div>
  );
}

function RecordFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-white/80 bg-white/70 px-3 py-2">
      <p className="text-xs font-semibold text-[#B47767]">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold leading-5 text-[#3B2924]">{value}</p>
    </div>
  );
}

function MissingLinkedRecord({
  clearHref,
  linkedRecordId,
}: {
  clearHref: string;
  linkedRecordId: string;
}) {
  return (
    <div
      className="grid gap-3 rounded-[var(--radius-3)] border border-[var(--state-danger)] bg-[var(--surface-primary)] p-5 text-sm text-[var(--text-secondary)]"
      role="alert"
    >
      <div>
        <p className="font-semibold text-[var(--state-danger)]">当前页未找到指定记录</p>
        <p className="mt-2 break-all">目标记录 ID：{linkedRecordId}</p>
        <p className="mt-2">未使用列表中的其他记录替代该证据。</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <a
          className="inline-flex min-h-[var(--touch-target)] items-center rounded-[var(--radius-2)] border border-[var(--state-danger)] px-3 text-xs font-semibold text-[var(--state-danger)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          href="#raw-record-list"
        >
          查看当前列表
        </a>
        <a
          className="inline-flex min-h-[var(--touch-target)] items-center rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-xs font-semibold text-[var(--action-primary)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
          data-testid="raw-record-clear-deep-link"
          href={clearHref}
        >
          清除深链
        </a>
      </div>
    </div>
  );
}

function EmptyDetail() {
  return (
    <div className="rounded-2xl border border-dashed border-[#E8D4CB] bg-[#FFF8F4] p-8 text-sm text-[#7A625A]">
      选择一条记录查看详情。
    </div>
  );
}

function getRecordTone(recordType: string) {
  return (
    recordTypeTone[recordType] ?? {
      label: recordType,
      accent: "bg-[#B47767]",
      surface: "border-[#E8D4CB] bg-[#FFF8F4]",
      text: "text-[#9E5C4D]",
    }
  );
}

function getRecordHeadline(record: RawRecord): string {
  const content = asRecord(record.content);
  const payload = asRecord(content.payload);
  return (
    getString(content.headline) ||
    getString(content.title) ||
    getString(content.full_name) ||
    getString(payload.name) ||
    record.recordType
  );
}

function getSourceLabel(record: RawRecord): string {
  if (record.sourceUrl) {
    return record.sourceUrl;
  }
  if (record.workflowStepRunId) {
    return `Workflow step ${record.workflowStepRunId}`;
  }
  if (record.workflowRunId) {
    return `Workflow run ${record.workflowRunId}`;
  }
  const content = asRecord(record.content);
  const payload = asRecord(content.payload);
  return getString(content.full_name) || getString(payload.name) || "手动录入事实";
}

function getContentSize(content: RawRecord["content"]): number {
  return JSON.stringify(content).length;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function getString(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
