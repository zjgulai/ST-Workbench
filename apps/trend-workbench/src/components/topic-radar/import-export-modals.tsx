"use client";

import { useMemo, useState } from "react";
import { Download, Upload } from "lucide-react";
import type {
  ImportResponse,
  TopicRadarMeta,
} from "@/lib/api/topic-radar";
import {
  EXCEL_TEMPLATE_SHEET_NAME,
  STANDARD_EXCEL_COLUMNS,
} from "@/lib/topic-radar";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Button } from "@/components/ui/button";
import { CheckboxChip } from "@/components/ui/form-controls";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";

export type ImportModalProps = Readonly<{
  open: boolean;
  onClose: () => void;
  onImport: (file: File, cleanExamplePrefix: boolean) => void;
  importing?: boolean;
  result?: ImportResponse | null;
  errorText?: string | null;
}>;

export function ImportModal({
  open,
  onClose,
  onImport,
  importing = false,
  result,
  errorText,
}: ImportModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [cleanExamplePrefix, setCleanExamplePrefix] = useState(true);

  const fileHint = useMemo(() => {
    if (!selectedFile) return "尚未选择文件";
    const sizeKb = (selectedFile.size / 1024).toFixed(1);
    return `${selectedFile.name} · ${sizeKb} KB`;
  }, [selectedFile]);

  return (
    <OverlayPanel
      open={open}
      onClose={onClose}
      title="导入 Excel / CSV 标签表"
      description="支持《欧洲社媒 Hashtag 地图及使用指南》15 列 Excel 与 CSV，自动识别中文表头并合并重复标签。"
      widthClassName="max-w-[760px]"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            关闭
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!selectedFile || importing}
            onClick={() => {
              if (selectedFile) onImport(selectedFile, cleanExamplePrefix);
            }}
          >
            <Icon icon={Upload} size={14} />
            {importing ? "正在解析与合并" : "上传并导入标签表"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-2 rounded-[6px] bg-[var(--surface-secondary)] p-3">
          <label
            htmlFor="topic-radar-import-file"
            className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]"
          >
            选择 Excel 或 CSV 文件
          </label>
          <input
            id="topic-radar-import-file"
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(event) => {
              setSelectedFile(event.target.files?.[0] ?? null);
            }}
            className="block w-full cursor-pointer rounded-[6px] border border-[var(--border-control)] bg-[var(--canvas)] px-3 py-2 text-[13px] leading-[18px] text-[var(--text-secondary)]"
          />
          <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
            {fileHint}
          </p>
          <CheckboxChip
            label="清理【示例】前缀（例如「【示例】吸奶器」自动清理为「吸奶器」）"
            checked={cleanExamplePrefix}
            onChange={setCleanExamplePrefix}
          />
        </section>

        <section className="rounded-[6px] bg-[var(--surface-secondary)] p-3 text-[12px] leading-[18px] text-[var(--text-secondary)]">
          <p className="font-medium text-[var(--text-primary)]">导入说明</p>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-4">
            <li>
              优先读取名为「{EXCEL_TEMPLATE_SHEET_NAME}」的工作表，否则读取第一个非空工作表。
            </li>
            <li>
              标准 15 列：
              {STANDARD_EXCEL_COLUMNS.join(" / ")}
            </li>
            <li>自动统一字符格式，并保留法语/德语重音符号。</li>
            <li>Facebook 记录仅作为手工维护保存，不参与自动更新。</li>
            <li>
              国家、平台、标签类型、优先级或热度趋势填写不标准的行会被跳过，并逐条列出原因。
            </li>
          </ul>
        </section>

        {errorText ? (
          <p
            role="alert"
            className="rounded-[6px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {errorText}
          </p>
        ) : null}

        {result ? (
          <section className="rounded-[6px] bg-[var(--surface-secondary)] p-3 text-[12px] leading-[18px]">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge variant="success">导入完成</StatusBadge>
              <span className="font-medium text-[var(--text-primary)]">
                导入格式 {result.format.toUpperCase()}
              </span>
              {result.sheet_name ? (
                <span>工作表：{result.sheet_name}</span>
              ) : null}
            </div>
            <p className="mt-2 tabular-nums text-[var(--text-primary)]">
              总数据行 {result.total_rows} 行 · 新增 {result.imported} 条 ·
              合并更新 {result.merged} 条 · 校验跳过 {result.skipped} 条
            </p>
            {result.errors.length > 0 ? (
              <div className="mt-3 overflow-x-auto rounded-[6px] bg-[var(--warning-bg)]">
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="text-[var(--warning-fg)]">
                    <tr>
                      <th scope="col" className="px-2.5 py-1.5 font-medium">
                        行号
                      </th>
                      <th scope="col" className="px-2.5 py-1.5 font-medium">
                        字段
                      </th>
                      <th scope="col" className="px-2.5 py-1.5 font-medium">
                        错误原因
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.errors.map((error, index) => (
                      <tr
                        key={`${error.row}-${error.field}-${index}`}
                        className="border-t border-[var(--warning-border)] text-[var(--warning-fg)]"
                      >
                        <td className="px-2.5 py-1.5 tabular-nums">
                          第 {error.row} 行
                        </td>
                        <td className="px-2.5 py-1.5">{error.field}</td>
                        <td className="px-2.5 py-1.5">{error.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </OverlayPanel>
  );
}

export type ExportModalProps = Readonly<{
  open: boolean;
  meta?: TopicRadarMeta;
  filterSummary: string;
  exportingFormat: "xlsx" | "csv" | "json" | null;
  feedback?: string | null;
  errorText?: string | null;
  onClose: () => void;
  onExport: (format: "xlsx" | "csv" | "json") => void;
  onExportV5Wide?: () => void;
  exportingV5Wide?: boolean;
}>;

export function ExportModal({
  open,
  meta,
  filterSummary,
  exportingFormat,
  feedback,
  errorText,
  onClose,
  onExport,
  onExportV5Wide,
  exportingV5Wide = false,
}: ExportModalProps) {
  const columns =
    meta?.standard_excel_columns &&
    meta.standard_excel_columns.length > 0
      ? meta.standard_excel_columns
      : STANDARD_EXCEL_COLUMNS;
  const sheetName = meta?.excel_sheet_name ?? EXCEL_TEMPLATE_SHEET_NAME;
  return (
    <OverlayPanel
      open={open}
      onClose={onClose}
      title="导出 15 列标准 Excel / CSV / JSON"
      description="按当前筛选条件导出标签表；Excel 与业务模板保持相同列名和列序，并保留下拉选项校验。"
      widthClassName="max-w-[680px]"
      footer={
        <Button type="button" variant="secondary" onClick={onClose}>
          关闭
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <section className="rounded-[6px] bg-[var(--surface-secondary)] p-3 text-[12px] leading-[18px] text-[var(--text-secondary)]">
          <p className="font-medium text-[var(--text-primary)]">
            当前导出范围
          </p>
          <p className="mt-1">{filterSummary}</p>
          <p className="mt-2 font-medium text-[var(--text-primary)]">
            标准模板信息
          </p>
          <p className="mt-1">工作表名称：{sheetName}</p>
          <p className="mt-1">15 列顺序：{columns.join(" / ")}</p>
          <p className="mt-1">
            Excel 下拉选项：近期热度趋势 / 适用国家 / 社媒平台 / 统计方式 /
            标签类型 / 品牌品类相关性 / 使用优先级
          </p>
        </section>

        <section className="grid gap-2 sm:grid-cols-3">
          <Button
            type="button"
            variant="primary"
            onClick={() => onExport("xlsx")}
            disabled={exportingFormat !== null || exportingV5Wide}
          >
            <Icon icon={Download} size={14} />
            {exportingFormat === "xlsx" ? "正在导出" : "导出标准 Excel"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onExport("csv")}
            disabled={exportingFormat !== null || exportingV5Wide}
          >
            <Icon icon={Download} size={14} />
            {exportingFormat === "csv" ? "正在导出" : "导出标准 CSV"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onExport("json")}
            disabled={exportingFormat !== null || exportingV5Wide}
          >
            <Icon icon={Download} size={14} />
            {exportingFormat === "json" ? "正在导出" : "导出 JSON 数据"}
          </Button>
        </section>

        {onExportV5Wide ? (
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--bg-subtle)] p-3">
            <div className="min-w-0 flex-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
              <p className="font-medium text-[var(--text-primary)]">
                完整候选池大宽表（v5 全量多 Sheet）
              </p>
              <p className="mt-0.5 text-[var(--text-muted)]">
                包含来源轨道、共现原帖、跨品线关联、职场妈妈专题与美国对标信号。
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              data-testid="export-v5-wide-xlsx-btn"
              onClick={onExportV5Wide}
              disabled={exportingFormat !== null || exportingV5Wide}
              className="shrink-0 disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
            >
              <Icon icon={Download} size={14} />
              {exportingV5Wide
                ? "正在生成大宽表"
                : "导出 v5 完整候选池大宽表 (.xlsx)"}
            </Button>
          </section>
        ) : null}

        {errorText ? (
          <p
            role="alert"
            className="rounded-[6px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {errorText}
          </p>
        ) : null}
        {feedback ? (
          <p
            role="status"
            className="rounded-[6px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
          >
            {feedback}
          </p>
        ) : null}
      </div>
    </OverlayPanel>
  );
}
