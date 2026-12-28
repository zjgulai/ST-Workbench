import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const APP_DIR = path.join(SRC_DIR, "app");
const COMPONENTS_DIR = path.join(SRC_DIR, "components");

export const UX1_SCAN_DIRS = [
  path.join(COMPONENTS_DIR, "shell"),
  path.join(COMPONENTS_DIR, "ui"),
  path.join(APP_DIR, "(workbench)", "overview"),
] as const;

export const UX2_SCAN_DIRS = [
  path.join(APP_DIR, "(workbench)", "topic-radar"),
  path.join(COMPONENTS_DIR, "topic-radar"),
  path.join(APP_DIR, "(workbench)", "profiles"),
  path.join(APP_DIR, "(workbench)", "watchlist"),
  path.join(APP_DIR, "(workbench)", "sources"),
  path.join(COMPONENTS_DIR, "sources"),
] as const;

/** UX-3 起，门禁覆盖 src/app 与 src/components 的全部页面与组件。 */
export const SCAN_ROOTS = [APP_DIR, COMPONENTS_DIR] as const;
export const SCAN_DIRS = SCAN_ROOTS;

export const LIB_VISIBLE_FILES = [
  path.join(SRC_DIR, "lib", "topic-radar.ts"),
  path.join(SRC_DIR, "lib", "topic-radar-analytics.ts"),
] as const;

/** src/ 根目录下不在 app/components 扫描根内、但包含可见 404 HTML 文案的文件。 */
export const EXTRA_VISIBLE_FILES = [
  path.join(SRC_DIR, "middleware.ts"),
] as const;

/** 折叠在默认关闭的 <details> 内、仅供研发运维排查的技术诊断文件。 */
export const EXCLUDED_SOURCE_FILES = [
  path.join(COMPONENTS_DIR, "sources", "advanced-diagnostics.tsx"),
] as const;

/** briefs / drafts 业务页额外禁止的旧公文腔口吻词。 */
export const UX3_BRIEFS_DRAFTS_EXTRA_VISIBLE_BLACKLIST = ["拍板"] as const;

const BRIEFS_DRAFTS_DIRS = [
  path.join(APP_DIR, "(workbench)", "briefs"),
  path.join(COMPONENTS_DIR, "briefs"),
  path.join(APP_DIR, "(workbench)", "drafts"),
  path.join(COMPONENTS_DIR, "drafts"),
] as const;

const API_SERVICES_DIR = path.join(
  SRC_DIR,
  "..",
  "..",
  "api",
  "src",
  "data_intelligence_hub",
  "services",
);

const BACKEND_SERVICE_FILES = [
  "trend_workbench_service.py",
  "trend_workbench_voc.py",
  "trend_workbench_virals.py",
] as const;

export const ANTI_JARGON_BLACKLIST = [
  "离线夹具",
  "冻结快照",
  "7 要素",
  "GET /api/",
  "POST /api/",
  "trend_content_briefs",
  "trend_identity_drafts",
  "topic_radar_profiles",
  "last_collected_at",
  "min_n=",
  "G7 BLOCKED",
  "metric_rows",
  "趋势观星",
  "内容策源",
  "多身份草稿",
  "证据边界铁律",
] as const;

/** 默认可见文案中永不允许出现的工程/接口/表名/旧术语。 */
export const BASE_VISIBLE_BLACKLIST = [
  ...ANTI_JARGON_BLACKLIST,
  "min_n",
  "离线种子",
  "夹具",
  "实网 · 混合校验",
  "实网 · TikHub",
  "实网 · Monid",
  "口径已核",
  "破圈起势",
  "provider=offline",
  "auto_update=true",
  "stale_hours",
  "TaskRun",
  "OFFLINE_COLLECTORS",
  "PROVIDER_API_COLLECTORS",
  "GUARDED_HTTP_COLLECTORS",
  "UNSUPPORTED_COLLECTORS",
  "normalized_key",
  "NFC",
  "decision_contract",
  "runtime_gate",
  "last_task_run_id",
  "last_raw_record_id",
  "next_scheduled_at",
  "auto_update_enabled",
  "freshness_status",
  "offline_fixture",
  "data_origin",
  "force=true",
  "COLLECTION_NETWORK_MODE",
  "heat_score",
  "topic_radar_items",
] as const;

/** UX-2 业务页面额外禁止的旧工程口吻词（保留导出兼容旧引用）。 */
export const UX2_EXTRA_VISIBLE_BLACKLIST = [
  "实网",
  "离线",
  "话题雷达",
] as const;

/** Wave UX-3 起全站页面与组件可见文案统一禁止的旧术语与工程字段。 */
export const FULL_SITE_EXTRA_VISIBLE_BLACKLIST = [
  "G7",
  "FC-01",
  "FC 禁止结论",
  "多身份",
  "双身份",
  "策源输入",
  "策源",
  "载体规格",
  "话题雷达",
  "实网",
  "离线",
  "abi_migtest",
  "snapshot_only",
  "snapshot_archive",
  "source_status",
  "generation_available",
  "replicability",
  "raw_object",
  "raw_objects",
  "canonical_record",
  "canonical_records",
  "frame_membership",
  "frame_memberships",
  "canonical_id",
  "evidence_ledger",
  "forbidden_conclusions",
  "zero_metric_row_reason",
  "source_kind",
  "question_cluster",
  "run-20261029-v2",
  "run_id",
  "g7_status",
  "metric_rows_count",
  "evidence_grade",
  "product_match",
  "codes_hit",
  "medical_flags",
  "tiktok_shop_verified",
  "机制族",
  "黄金钩子",
  "回测",
  "留存率",
  "复刻率",
  "红海",
  "本地快照",
  "TTL",
  "视觉锚点",
  "万圣节偏态隔离",
  "今日起势",
  "起势信号锚点",
  "双蓝线证据卡",
  "check_id=",
  "fact_anchor",
  "disclosure_checks",
  "generation_mode",
  "7要素",
] as const;

/** 页面与组件源码原文（非注释部分）中绝不允许出现的字面串。 */
export const RAW_UNDENIABLE_TERMS = [
  "离线夹具",
  "冻结快照",
  "离线种子",
  "实网 · 混合校验",
  "实网 · TikHub",
  "实网 · Monid",
  "趋势观星",
  "内容策源",
  "多身份草稿",
  "多身份",
  "双身份",
  "策源输入",
  "载体规格",
  "口径已核",
  "破圈起势",
  "证据边界铁律",
  "7 要素",
  "7要素",
  "话题雷达",
  "机制族",
  "黄金钩子",
  "本地快照",
  "今日起势",
  "万圣节偏态隔离",
  "trend_content_briefs",
  "trend_identity_drafts",
  "topic_radar_profiles",
  "topic_radar_items",
  "COLLECTION_NETWORK_MODE",
  "force=true",
] as const;

export const RAW_UNDENIABLE_PATTERNS = [
  { label: "/api/ path", pattern: /(?<![\w@])\/api\// },
  { label: "GET /api/", pattern: /GET\s+\/api\//i },
  { label: "POST /api/", pattern: /POST\s+\/api\//i },
  { label: "auto_update=true", pattern: /auto_update=true/i },
  { label: "TaskRun", pattern: /\bTaskRun\b/ },
  { label: "provider=offline", pattern: /provider=offline/i },
  { label: "NFC", pattern: /\bNFC\b/ },
  { label: "min_n label", pattern: /(?<![\w.])min_n\b/ },
  { label: "stale_hours label", pattern: /(?<![\w.])stale_hours\b/ },
  { label: "normalized_key label", pattern: /(?<![\w.])normalized_key\b/ },
  {
    label: "last_collected_at label",
    pattern: /(?<![\w.])last_collected_at\b/,
  },
  {
    label: "last_task_run_id label",
    pattern: /(?<![\w.])last_task_run_id\b/,
  },
  {
    label: "last_raw_record_id label",
    pattern: /(?<![\w.])last_raw_record_id\b/,
  },
  {
    label: "next_scheduled_at label",
    pattern: /(?<![\w.])next_scheduled_at\b/,
  },
  {
    label: "OFFLINE_COLLECTORS",
    pattern: /\bOFFLINE_COLLECTORS\b/,
  },
  {
    label: "PROVIDER_API_COLLECTORS",
    pattern: /\bPROVIDER_API_COLLECTORS\b/,
  },
  {
    label: "GUARDED_HTTP_COLLECTORS",
    pattern: /\bGUARDED_HTTP_COLLECTORS\b/,
  },
  {
    label: "UNSUPPORTED_COLLECTORS",
    pattern: /\bUNSUPPORTED_COLLECTORS\b/,
  },
  { label: "decision_contract", pattern: /\bdecision_contract\b/ },
  { label: "runtime_gate", pattern: /\bruntime_gate\b/ },
  { label: "metric_rows", pattern: /\bmetric_rows\b/ },
  { label: "G7 BLOCKED", pattern: /G7\s+BLOCKED/i },
  { label: "FC code", pattern: /\bFC-(?:0[1-9]|1[0-2])\b/i },
] as const;

export const FORBIDDEN_STYLE_PATTERNS = [
  { label: "linear-gradient", pattern: /linear-gradient/i },
  { label: "radial-gradient", pattern: /radial-gradient/i },
  { label: "disabled:opacity-", pattern: /disabled:opacity-/i },
  { label: "opacity-50/60/70/80", pattern: /\bopacity-(?:50|60|70|80)\b/ },
] as const;

/** 在代码/比较/接口入参中合法、仅在可见文案里才算黑话的标识符。 */
const CODE_IDENTIFIERS = new Set<string>([
  "data_origin",
  "offline_fixture",
  "live_hybrid",
  "live_tikhub",
  "live_monid",
  "manual_import",
  "auto_update_enabled",
  "freshness_status",
  "stale_hours",
  "min_n",
  "max_n",
  "next_scheduled_at",
  "last_collected_at",
  "last_task_run_id",
  "last_raw_record_id",
  "metric_rows",
  "metric_rows_count",
  "normalized_key",
  "runtime_gate",
  "decision_contract",
  "g7_status",
  "source_status",
  "snapshot_only",
  "snapshot_archive",
  "generation_available",
  "replicability",
  "source_kind",
  "question_cluster",
  "raw_object",
  "raw_objects",
  "canonical_record",
  "canonical_records",
  "frame_membership",
  "frame_memberships",
  "canonical_id",
  "evidence_ledger",
  "forbidden_conclusions",
  "zero_metric_row_reason",
  "evidence_grade",
  "product_match",
  "codes_hit",
  "medical_flags",
  "tiktok_shop_verified",
  "fact_anchor",
  "fact_anchor_verified",
  "safety_and_g7_guard",
  "native_oral_proofread",
  "local_disclosure_placed",
  "disclosure_checks",
  "generation_mode",
  "run_id",
  "红海",
  "live",
  "offline",
  "manual",
  "fresh",
  "stale",
  "unevaluated",
  "monitored",
  "candidate",
  "archived",
  "instagram",
  "tiktok",
  "youtube",
  "facebook",
  "IG",
  "TT",
  "YT",
  "FB",
  "GET",
  "POST",
  "table",
  "analytics",
  "candidates",
  "compact",
  "full",
  "gap",
  "thin",
  "covered",
  "primary",
  "secondary",
  "tertiary",
  "icon",
  "success",
  "warning",
  "danger",
  "neutral",
  "info",
  "numeric",
  "restricted",
]);

const UI_LITERAL_PROPERTY_KEYS = new Set<string>([
  "label",
  "title",
  "subtitle",
  "description",
  "hint",
  "explanation",
  "target",
  "basis",
  "window",
  "note",
  "placeholder",
  "ariaLabel",
  "summary",
  "message",
  "emptyText",
  "emptyCopy",
  "actionLabel",
  "confirmLabel",
  "cancelLabel",
  "reason",
  "detail",
  "boundaryNote",
  "prompt",
  "helper",
  "caption",
  "heading",
  "feedback",
  "successMessage",
  "errorMessage",
  "tooltip",
  "desc",
]);

const NON_VISIBLE_JSX_SUBTREE_ATTRS = new Set<string>([
  "className",
  "class",
  "style",
  "href",
  "src",
  "key",
  "id",
  "htmlFor",
  "role",
  "type",
  "name",
  "value",
  "defaultValue",
  "variant",
  "size",
  "tone",
  "state",
  "icon",
  "as",
  "target",
  "rel",
  "tabIndex",
  "autoComplete",
  "inputMode",
  "pattern",
  "min",
  "max",
  "step",
  "rows",
  "cols",
  "width",
  "height",
  "viewBox",
  "fill",
  "stroke",
  "strokeWidth",
  "xmlns",
]);

const VISIBLE_ARIA_ATTRS = new Set<string>([
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-valuetext",
  "aria-roledescription",
]);

/** 直接渲染到 JSX 中即视为可见泄漏的技术字段。 */
const TECHNICAL_RENDER_PROPERTIES = new Set<string>([
  "data_origin",
  "freshness_status",
  "auto_update_enabled",
  "normalized_key",
  "last_task_run_id",
  "last_raw_record_id",
  "next_scheduled_at",
  "last_collected_at",
  "heat_score",
  "runtime_gate",
  "decision_contract",
  "metric_rows",
  "metric_rows_count",
  "g7_status",
  "source_status",
  "snapshot_only",
  "snapshot_archive",
  "generation_available",
  "replicability",
  "abi_migtest",
  "canonical_id",
  "run_id",
  "evidence_grade",
  "product_match",
  "codes_hit",
  "medical_flags",
  "source_kind",
  "question_cluster",
  "tiktok_shop_verified",
  "fact_anchor",
  "disclosure_checks",
  "generation_mode",
  "offline_fixture",
  "live_hybrid",
  "live_tikhub",
  "live_monid",
  "manual_import",
]);

export type VisibleFragment = Readonly<{ text: string; line: number }>;
export type TermViolation = Readonly<{ term: string; line: number }>;

function isUnder(filePath: string, dir: string): boolean {
  return filePath === dir || filePath.startsWith(`${dir}${path.sep}`);
}

export function collectSourceFiles(
  dirs: readonly string[] = SCAN_ROOTS,
): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      if (entry === "__tests__") continue;
      const fullPath = path.join(dir, entry);
      if (EXCLUDED_SOURCE_FILES.includes(fullPath as never)) continue;
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
        files.push(fullPath);
      }
    }
  };
  for (const dir of dirs) walk(dir);
  return files.sort();
}

function scannedSourceFiles(): string[] {
  return [
    ...collectSourceFiles(),
    ...EXTRA_VISIBLE_FILES.filter((file) => existsSync(file)),
  ].sort();
}

/**
 * 保留行列位置的注释遮罩：原文级扫描检查非注释源码中的 API 路径与
 * 技术 token，避免 route handler 注释或死代码说明造成非可见误报。
 */
export function stripCommentsPreserveLines(source: string): string {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    source,
  );
  let result = "";
  let last = 0;
  const templateBraceStack: number[] = [];
  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    const start = scanner.getTokenPos();
    const end = scanner.getTextPos();
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      result += source.slice(last, start);
      result += source.slice(start, end).replace(/[^\r\n]/g, " ");
      last = end;
    }
    if (token === ts.SyntaxKind.TemplateHead) {
      templateBraceStack.push(1);
    } else if (
      token === ts.SyntaxKind.OpenBraceToken &&
      templateBraceStack.length > 0
    ) {
      templateBraceStack[templateBraceStack.length - 1] += 1;
    } else if (
      token === ts.SyntaxKind.CloseBraceToken &&
      templateBraceStack.length > 0
    ) {
      templateBraceStack[templateBraceStack.length - 1] -= 1;
      if (templateBraceStack[templateBraceStack.length - 1] === 0) {
        const nextTemplateToken = scanner.reScanTemplateToken(false);
        if (nextTemplateToken === ts.SyntaxKind.TemplateMiddle) {
          templateBraceStack[templateBraceStack.length - 1] = 1;
        } else if (nextTemplateToken === ts.SyntaxKind.TemplateTail) {
          templateBraceStack.pop();
        }
      }
    }
    token = scanner.scan();
  }
  result += source.slice(last);
  return result;
}

function isNonVisibleJsxAttr(name: string): boolean {
  if (VISIBLE_ARIA_ATTRS.has(name)) return false;
  if (NON_VISIBLE_JSX_SUBTREE_ATTRS.has(name)) return true;
  if (name.startsWith("data-")) return true;
  if (/^on[A-Z]/.test(name)) return true;
  if (name.startsWith("aria-")) return true;
  return false;
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function directTechnicalName(node: ts.Expression): string | null {
  const expr = unwrapExpression(node);
  if (ts.isPropertyAccessExpression(expr)) {
    const name = expr.name.text;
    return TECHNICAL_RENDER_PROPERTIES.has(name) ? name : null;
  }
  if (ts.isIdentifier(expr) && TECHNICAL_RENDER_PROPERTIES.has(expr.text)) {
    return expr.text;
  }
  return null;
}

/** 从 TSX/TS 中提取用户可见文案（JSX 文本 + 可见属性 + UI 字符串字面量）。 */
export function extractVisibleText(
  source: string,
  fileName: string,
): VisibleFragment[] {
  const scriptKind = fileName.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const fragments: VisibleFragment[] = [];

  function push(text: string, node: ts.Node): void {
    if (text.trim().length === 0) return;
    const { line } = sourceFile.getLineAndCharacterOfPosition(
      node.getStart(sourceFile),
    );
    fragments.push({ text, line: line + 1 });
  }

  function isInsideSkippedContext(node: ts.Node): boolean {
    let current: ts.Node | undefined = node.parent;
    while (current) {
      if (
        ts.isImportDeclaration(current) ||
        ts.isExportDeclaration(current) ||
        ts.isImportEqualsDeclaration(current) ||
        ts.isTypeNode(current)
      ) {
        return true;
      }
      if (
        ts.isCallExpression(current) &&
        current.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        return true;
      }
      if (ts.isJsxAttribute(current)) {
        const attrName = current.name.getText(sourceFile);
        if (isNonVisibleJsxAttr(attrName) && !/^on[A-Z]/.test(attrName)) {
          return true;
        }
      }
      if (ts.isPropertyAssignment(current) && current.name === node) {
        return true;
      }
      if (
        ts.isElementAccessExpression(current) &&
        current.argumentExpression === node
      ) {
        return true;
      }
      current = current.parent;
    }
    return false;
  }

  function propertyKeyFor(node: ts.Node): string | null {
    const parent = node.parent;
    if (ts.isPropertyAssignment(parent) && parent.initializer === node) {
      if (ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name)) {
        return parent.name.text;
      }
    }
    return null;
  }

  function handleLiteral(node: ts.StringLiteralLike): void {
    if (isInsideSkippedContext(node)) return;
    const text = node.text;
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    const propertyKey = propertyKeyFor(node);
    const isUiProperty =
      propertyKey !== null && UI_LITERAL_PROPERTY_KEYS.has(propertyKey);
    if (!isUiProperty && CODE_IDENTIFIERS.has(trimmed)) {
      return;
    }
    push(text, node);
  }

  function visit(node: ts.Node): void {
    if (ts.isJsxText(node)) {
      push(node.getText(sourceFile), node);
      return;
    }

    if (ts.isJsxExpression(node) && node.expression) {
      const attrParent = node.parent;
      const hiddenAttrExpr =
        attrParent !== undefined &&
        ts.isJsxAttribute(attrParent) &&
        isNonVisibleJsxAttr(attrParent.name.getText(sourceFile));
      if (!hiddenAttrExpr) {
        const expr = unwrapExpression(node.expression);
        const technicalName = directTechnicalName(expr);
        if (technicalName) {
          push(technicalName, expr);
        } else if (ts.isTemplateExpression(expr)) {
          for (const span of expr.templateSpans) {
            const spanName = directTechnicalName(span.expression);
            if (spanName) push(spanName, span.expression);
          }
        }
      }
    }

    if (ts.isJsxAttribute(node) && node.initializer) {
      const attrName = node.name.getText(sourceFile);
      if (!isNonVisibleJsxAttr(attrName)) {
        const init = node.initializer;
        if (ts.isJsxExpression(init) && init.expression) {
          const direct = directTechnicalName(init.expression);
          if (direct) push(direct, init.expression);
        }
      }
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      handleLiteral(node);
      return;
    }

    if (
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (!isInsideSkippedContext(node)) {
        push(node.text, node);
      }
      return;
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return fragments;
}

function matchesTerm(text: string, term: string): boolean {
  if (/^[A-Za-z0-9_]+$/.test(term)) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(
      `(^|[^A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`,
      "i",
    ).test(text);
  }
  return text.toLowerCase().includes(term.toLowerCase());
}

/** 仅在边界状态徽标中豁免精确短语「实网通道已连接」，其余位置仍全面禁止「实网」。 */
const BOUNDARY_BADGE_REL_PATH = path.join(
  "components",
  "shell",
  "boundary-status-badge.tsx",
);
const BOUNDARY_BADGE_EXEMPT_PHRASE = "实网通道已连接";

export function findVisibleViolations(
  source: string,
  fileName: string,
  blacklist: readonly string[],
  exemptPhrases: readonly string[] = [],
): TermViolation[] {
  const fragments = extractVisibleText(source, fileName);
  const violations: TermViolation[] = [];
  for (const fragment of fragments) {
    const textToScan = exemptPhrases.reduce(
      (acc, phrase) => acc.split(phrase).join(""),
      fragment.text,
    );
    for (const term of blacklist) {
      if (matchesTerm(textToScan, term)) {
        violations.push({ term, line: fragment.line });
      }
    }
  }
  return violations;
}

export function findRawViolations(
  source: string,
): Array<{ label: string; line: number }> {
  const violations: Array<{ label: string; line: number }> = [];
  const maskedSource = stripCommentsPreserveLines(source);
  const lines = maskedSource.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const lowered = line.toLowerCase();
    for (const term of RAW_UNDENIABLE_TERMS) {
      if (lowered.includes(term.toLowerCase())) {
        violations.push({ label: term, line: index + 1 });
      }
    }
    for (const rule of RAW_UNDENIABLE_PATTERNS) {
      if (rule.pattern.test(line)) {
        violations.push({ label: rule.label, line: index + 1 });
      }
    }
  }
  return violations;
}

export function findForbiddenStyleViolations(source: string): string[] {
  const violations: string[] = [];
  for (const { label, pattern } of FORBIDDEN_STYLE_PATTERNS) {
    if (pattern.test(source)) violations.push(label);
  }
  return violations;
}

function fullSiteBlacklist(): readonly string[] {
  return [...BASE_VISIBLE_BLACKLIST, ...FULL_SITE_EXTRA_VISIBLE_BLACKLIST];
}

function blacklistForFile(filePath: string): readonly string[] {
  const base = fullSiteBlacklist();
  if (BRIEFS_DRAFTS_DIRS.some((dir) => isUnder(filePath, dir))) {
    return [...base, ...UX3_BRIEFS_DRAFTS_EXTRA_VISIBLE_BLACKLIST];
  }
  return base;
}

test("anti-jargon gate scans all app pages and components recursively and /dashboard stays absent", () => {
  for (const root of SCAN_ROOTS) {
    assert.equal(existsSync(root), true, `Scan root missing: ${root}`);
  }
  for (const dir of [...UX1_SCAN_DIRS, ...UX2_SCAN_DIRS]) {
    assert.equal(existsSync(dir), true, `Scan directory missing: ${dir}`);
    assert.ok(
      collectSourceFiles([dir]).length > 0,
      `Expected scanned source files under ${dir}`,
    );
  }

  const files = collectSourceFiles();
  assert.ok(
    files.length >= 30,
    `Expected full-site gate to scan at least 30 source files, got ${files.length}`,
  );
  assert.ok(
    collectSourceFiles([APP_DIR]).length > 0,
    "Expected app pages under src/app to be scanned",
  );
  assert.ok(
    collectSourceFiles([COMPONENTS_DIR]).length > 0,
    "Expected components under src/components to be scanned",
  );

  const relativeFiles = files.map((file) => path.relative(SRC_DIR, file));
  for (const relative of relativeFiles) {
    assert.equal(
      relative.split(path.sep).includes("__tests__"),
      false,
      `Test files must stay outside the anti-jargon scan: ${relative}`,
    );
  }
  for (const required of [
    path.join("components", "shell", "app-shell.tsx"),
    path.join("components", "ui", "inline-metric-summary.tsx"),
    path.join("app", "(workbench)", "overview", "page.tsx"),
    path.join("app", "(workbench)", "topic-radar", "page.tsx"),
    path.join("components", "topic-radar", "hashtag-drawer.tsx"),
    path.join("app", "(workbench)", "profiles", "page.tsx"),
    path.join("app", "(workbench)", "watchlist", "page.tsx"),
    path.join("app", "(workbench)", "sources", "page.tsx"),
    path.join("components", "sources", "sources-workbench.tsx"),
    path.join("app", "(workbench)", "voc", "page.tsx"),
    path.join("components", "voc", "voc-workbench.tsx"),
    path.join("app", "(workbench)", "virals", "page.tsx"),
    path.join("components", "virals", "virals-workbench.tsx"),
    path.join("app", "(workbench)", "briefs", "page.tsx"),
    path.join("components", "briefs", "briefs-workbench.tsx"),
    path.join("app", "(workbench)", "drafts", "page.tsx"),
    path.join("components", "drafts", "drafts-workbench.tsx"),
    path.join("app", "login", "page.tsx"),
    path.join("app", "layout.tsx"),
    path.join("app", "not-found.tsx"),
    path.join("app", "api", "[...path]", "route.ts"),
  ]) {
    assert.ok(
      relativeFiles.includes(required),
      `Expected full-site gate scan set to include ${required}`,
    );
  }

  const excludedRelative = path.join(
    "components",
    "sources",
    "advanced-diagnostics.tsx",
  );
  assert.equal(
    relativeFiles.includes(excludedRelative),
    false,
    "Collapsed dev-only advanced diagnostics file must stay outside default visible scan",
  );

  for (const libFile of LIB_VISIBLE_FILES) {
    assert.equal(
      existsSync(libFile),
      true,
      `Missing UI copy library file: ${libFile}`,
    );
  }

  for (const extraFile of EXTRA_VISIBLE_FILES) {
    assert.equal(
      existsSync(extraFile),
      true,
      `Missing extra visible-copy file: ${extraFile}`,
    );
  }
  const scannedRelativeFiles = scannedSourceFiles().map((file) =>
    path.relative(SRC_DIR, file),
  );
  assert.ok(
    scannedRelativeFiles.includes(path.join("middleware.ts")),
    "Expected middleware.ts (404 HTML copy) to be included in extra visible-copy scan",
  );

  assert.equal(existsSync(path.join(APP_DIR, "dashboard")), false);
  for (const dir of readdirSync(APP_DIR)) {
    const fullPath = path.join(APP_DIR, dir);
    if (statSync(fullPath).isDirectory()) {
      assert.notEqual(
        path.basename(fullPath),
        "dashboard",
        `Forbidden /dashboard directory found at ${fullPath}`,
      );
    }
  }
});

test("anti-jargon gate rejects raw undeniable jargon, API paths and technical tokens across src/app, src/components and middleware", () => {
  const files = scannedSourceFiles();
  const failures: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const violation of findRawViolations(source)) {
      failures.push(
        `${path.relative(SRC_DIR, file)}:${violation.line} matched "${violation.label}"`,
      );
    }
  }
  assert.deepEqual(
    failures,
    [],
    `Raw forbidden jargon found:\n${failures.join("\n")}`,
  );
});

test("anti-jargon gate rejects jargon in rendered visible text across all pages, components, middleware and UI copy libraries", () => {
  const files = [
    ...scannedSourceFiles(),
    ...LIB_VISIBLE_FILES.filter((file) => existsSync(file)),
  ];
  const failures: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const relPath = path.relative(SRC_DIR, file);
    const exemptPhrases =
      relPath === BOUNDARY_BADGE_REL_PATH
        ? [BOUNDARY_BADGE_EXEMPT_PHRASE]
        : [];
    for (const violation of findVisibleViolations(
      source,
      file,
      blacklistForFile(file),
      exemptPhrases,
    )) {
      failures.push(
        `${relPath}:${violation.line} contains "${violation.term}" in visible text`,
      );
    }
  }
  assert.deepEqual(
    failures,
    [],
    `Forbidden visible jargon found:\n${failures.join("\n")}`,
  );
});

test("anti-jargon gate rejects gradients and opacity-based disabled states across src/app and src/components", () => {
  const files = [
    ...collectSourceFiles(),
    ...LIB_VISIBLE_FILES.filter((file) => existsSync(file)),
  ];
  const failures: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const violation of findForbiddenStyleViolations(source)) {
      failures.push(
        `${path.relative(SRC_DIR, file)} contains "${violation}"`,
      );
    }
  }
  assert.deepEqual(
    failures,
    [],
    `Forbidden visual styles found:\n${failures.join("\n")}`,
  );
});

test("backend VOC and Virals services no longer emit banned machine-template gibberish", () => {
  const bannedPhrases = [
    "用户自述孕期腰腹重力承载压力",
    "核心物理诉求聚焦于",
    "具备第一人称完整佩戴体验",
    "力学反馈",
    "为视觉锚点",
  ] as const;
  const oldViralsHookTemplate =
    /结合\s+[\s\S]{0,80}前\s*3\s*秒以[\s\S]{0,80}为视觉锚点/;

  let viralsSource = "";
  for (const fileName of BACKEND_SERVICE_FILES) {
    const filePath = path.join(API_SERVICES_DIR, fileName);
    assert.equal(
      existsSync(filePath),
      true,
      `Expected backend service file to exist: ${filePath}`,
    );
    const source = readFileSync(filePath, "utf8");
    if (fileName === "trend_workbench_virals.py") viralsSource = source;
    for (const phrase of bannedPhrases) {
      assert.equal(
        source.includes(phrase),
        false,
        `Backend direct-display copy must remove banned template phrase "${phrase}" from ${fileName}`,
      );
    }
  }
  assert.equal(
    oldViralsHookTemplate.test(viralsSource),
    false,
    "Backend virals hook_3s_suggestion must not reuse 结合 #xxx 真实场景 + 前 3 秒以...为视觉锚点 template",
  );
});

test("visible-text extractor catches injected forbidden copy while ignoring code identifiers and imports", () => {
  const dirtySource = [
    'import { formatDataOrigin } from "@/lib/api/topic-radar";',
    "// comment mention 离线夹具 should not count as visible copy",
    'type Origin = "offline_fixture" | "live_tikhub";',
    "export function Dirty({ item, record }: { item: any; record: any }) {",
    "  return (",
    '    <div className={cn("offline_fixture")} data-testid="G7">',
    '      <span title="离线夹具">提示</span>',
    "      <p>{item.data_origin}</p>",
    "      <p>G7 阻断 · 7 要素</p>",
    "      <span>{record.canonical_id}</span>",
    "    </div>",
    "  );",
    "}",
  ].join("\n");
  const dirtyViolations = findVisibleViolations(
    dirtySource,
    "dirty.tsx",
    fullSiteBlacklist(),
  );
  for (const expectedTerm of [
    "离线夹具",
    "data_origin",
    "G7",
    "7 要素",
    "canonical_id",
  ] as const) {
    assert.ok(
      dirtyViolations.some((violation) => violation.term === expectedTerm),
      `Extractor must catch forbidden visible copy: ${expectedTerm}`,
    );
  }

  const cleanSource = [
    'import { formatDataOrigin } from "@/lib/api/topic-radar";',
    'type Origin = "offline_fixture" | "live_tikhub" | "manual_import";',
    'const origin = resolveDataOrigin({ data_origin: "offline_fixture" });',
    'const option = { value: "offline_fixture", label: "示例数据" };',
    "function handler() { updateFilter(\"data_origin\", \"live\"); }",
    'const meta = { auto_update_enabled: true, freshness_status: "stale", stale_hours: 12 };',
    'const raw = { source_status: "snapshot_only", canonical_id: "c-1" };',
    "function statusLabel(summary: any) {",
    '  return summary?.source_status === "snapshot_only" ? "未测" : "已更新";',
    "}",
    "export function Clean({ record, id }: { record: any; id: string }) {",
    "  return (",
    '    <div data-testid="G7" className="offline_fixture">',
    "      <a href={`/briefs?voc_id=${encodeURIComponent(record.canonical_id)}`} key={record.canonical_id}>",
    '        {formatDataOrigin("offline_fixture")}',
    "      </a>",
    "      <span>{id}</span>",
    "    </div>",
    "  );",
    "}",
  ].join("\n");
  const cleanViolations = findVisibleViolations(
    cleanSource,
    "clean.tsx",
    fullSiteBlacklist(),
  );
  assert.deepEqual(
    cleanViolations,
    [],
    "Code identifiers, imports, type literals, data attrs, href params and type fields must not be false positives",
  );

  // Verify the strict exact-phrase exemption for BoundaryStatusBadge.
  const exactBadgeSample = `<span title="实网通道已连接，支持按需与定时更新">实网通道已连接</span>`;
  assert.deepEqual(
    findVisibleViolations(
      exactBadgeSample,
      BOUNDARY_BADGE_REL_PATH,
      fullSiteBlacklist(),
      [BOUNDARY_BADGE_EXEMPT_PHRASE],
    ),
    [],
  );
  assert.ok(
    findVisibleViolations(
      `<span>实网采集运行中</span>`,
      BOUNDARY_BADGE_REL_PATH,
      fullSiteBlacklist(),
      [BOUNDARY_BADGE_EXEMPT_PHRASE],
    ).some((violation) => violation.term === "实网"),
    "Other occurrences of 实网 inside boundary-status-badge.tsx must still fail",
  );
  assert.ok(
    findVisibleViolations(
      exactBadgeSample,
      "components/shell/other.tsx",
      fullSiteBlacklist(),
    ).some((violation) => violation.term === "实网"),
    "Exempt phrase must remain banned in all other files",
  );
});

test("raw scanner masks comments while still catching API paths and tech tokens in code or strings", () => {
  assert.deepEqual(
    findRawViolations("// comment /api/ 离线夹具\nconst ok = 1;"),
    [],
    "Comments are not user-visible and must not trigger raw violations",
  );
  const violations = findRawViolations(
    '// comment /api/\nconst endpoint = "/api/trend-workbench/voc";',
  );
  assert.equal(
    violations.some(
      (violation) => violation.label === "/api/ path" && violation.line === 2,
    ),
    true,
    "Raw scanner must still catch real /api/ path strings in source",
  );
});

test("middleware 404 HTML copy stays plain and old page-name regressions are caught", () => {
  const middlewarePath = path.join(SRC_DIR, "middleware.ts");
  assert.equal(existsSync(middlewarePath), true, "Expected src/middleware.ts to exist");
  const source = readFileSync(middlewarePath, "utf8");
  assert.ok(source.includes("HARD_NOT_FOUND_HTML"), "middleware must keep HARD_NOT_FOUND_HTML 404 body");

  for (const term of ["今日起势", "话题雷达", "实网", "G7", "7 要素", "离线夹具"]) {
    assert.equal(
      source.includes(term),
      false,
      `middleware 404 copy must not contain legacy term: ${term}`,
    );
  }
  assert.deepEqual(
    findRawViolations(source),
    [],
    "middleware.ts must pass raw scan with comment masking (TS code and matcher regex are not false positives)",
  );
  assert.deepEqual(
    findVisibleViolations(source, middlewarePath, fullSiteBlacklist()),
    [],
    "middleware.ts visible HTML copy must pass the full-site visible blacklist",
  );

  const dirtyMiddleware =
    "const HARD_NOT_FOUND_HTML = `<p>可返回今日起势继续查看趋势数据</p>`;";
  const dirtyViolations = findVisibleViolations(
    dirtyMiddleware,
    "middleware.ts",
    fullSiteBlacklist(),
  );
  assert.ok(
    dirtyViolations.some((violation) => violation.term === "今日起势"),
    "Extractor must catch legacy page-name copy inside middleware template-literal HTML",
  );
});
