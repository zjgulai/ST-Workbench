"use client";

import { useState } from "react";
import { BookOpen, Cable, Check, Code2, Copy, ServerCog, TriangleAlert } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { API_BASE_URL } from "@/lib/api/client";

/** 接入方式。见整合方案 §4.1 的 /connect。 */
const TABS = [
  { key: "rest", label: "REST", icon: Code2 },
  { key: "mcp", label: "MCP", icon: Cable },
  { key: "skill", label: "Skill", icon: BookOpen },
] as const;

type TabKey = (typeof TABS)[number]["key"];

type CopyStatus = "idle" | "success" | "error";

/** 一段可复制的代码。 */
function CodeBlock({ title, code }: { readonly title: string; readonly code: string }) {
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyStatus("success");
    } catch {
      setCopyStatus("error");
    }
    setTimeout(() => setCopyStatus("idle"), 2000);
  }

  const copyLabel =
    copyStatus === "success"
      ? "已复制"
      : copyStatus === "error"
        ? "复制失败，请手动选择"
        : "复制";

  return (
    <div className="min-w-0 rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
        <h3 className="min-w-0 text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
        <button
          type="button"
          onClick={copy}
          className="flex shrink-0 items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-muted)]"
        >
          {copyStatus === "success" ? (
            <Check size={12} />
          ) : copyStatus === "error" ? (
            <TriangleAlert size={12} />
          ) : (
            <Copy size={12} />
          )}
          <span aria-live="polite">{copyLabel}</span>
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3 text-xs leading-6 text-[var(--text-secondary)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function RestAuthenticationNotice() {
  return (
    <aside className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-muted)] p-4 text-xs leading-6 text-[var(--text-tertiary)]">
      <p className="font-semibold text-[var(--text-secondary)]">REST 会话鉴权</p>
      <p className="mt-1">
        先登录控制台，再把自己的 access_token Cookie 值放入本机临时环境变量
        SCRAPY_ACCESS_TOKEN。Cookie 属于敏感会话凭证，不要提交到代码仓库，也不要分享实际值。
        access_token 是 HttpOnly Cookie，页面脚本不能且不应通过 document.cookie 自动提取。
      </p>
      <p className="mt-1">
        返回 401 表示未提供有效会话或会话已过期，请重新登录并更新本机环境变量。请求体中的项目 ID
        用于选择项目；项目 API key 不是此 REST 接口的鉴权凭证。MCP Bearer 仅用于 MCP 配置，不能替代 REST Cookie。
      </p>
    </aside>
  );
}

export default function ConnectPage() {
  const [tab, setTab] = useState<TabKey>("rest");

  return (
    <AppShell
      title="接入"
      description="用 REST、MCP 或 Skill 接入采集能力"
      brief="选一种接入方式，复制示例后填入自己的项目与对应鉴权信息。"
    >
      <div className="flex flex-wrap gap-2">
        {TABS.map(t => {
          const on = tab === t.key;
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              aria-current={on ? "page" : undefined}
              className={[
                "inline-flex items-center gap-1.5 rounded-[var(--radius-2)] border px-3 py-1.5 text-sm font-medium transition-colors",
                on
                  ? "border-[var(--action-primary)] bg-[var(--action-primary)] text-[var(--text-inverse)]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]",
              ].join(" ")}
            >
              <Icon size={13} />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="grid min-w-0 gap-4">
        {tab === "rest" && (
          <>
            <CodeBlock
              title="发起一次采集"
              code={`export SCRAPY_ACCESS_TOKEN='<access-token>'
curl -X POST ${API_BASE_URL}/api/quick-collect \\
  -H "Cookie: access_token=$SCRAPY_ACCESS_TOKEN" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "project_id": "<project-uuid>",
    "endpoint_type": "anysearch_brand_media",
    "params": { "query": "关键词" }
  }'`}
            />
            <RestAuthenticationNotice />
            <CodeBlock
              title="查目录里的必填参数"
              code={`curl ${API_BASE_URL}/api/tools/anysearch_brand_media`}
            />
          </>
        )}

        {tab === "mcp" && (
          <CodeBlock
            title="MCP 配置"
            code={`{
  "mcpServers": {
    "data-intelligence-hub": {
      "url": "${API_BASE_URL}/mcp/",
      "headers": { "Authorization": "Bearer <SCRAPY_MCP_TOKEN>" }
    }
  }
}`}
          />
        )}

        {tab === "skill" && (
          <>
            <div className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">安装 Skill</h3>
              <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
                到「工具」页选一个平台，下载 Skill ZIP。
                解压到 Agent 的 Skill 目录即可。
              </p>
              <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
                {[
                  ["Claude Code", "~/.claude/skills/<platform>-collector/"],
                  ["Codex", "~/.agents/skills/<platform>-collector/"],
                  ["OpenCode", "~/.config/opencode/skills/<platform>-collector/"],
                  ["Cursor", "项目 .cursor/skills/<platform>-collector/"],
                ].map(([name, path]) => (
                  <div key={name}>
                    <dt className="font-semibold text-[var(--text-secondary)]">{name}</dt>
                    <dd className="mt-0.5 break-all font-mono text-[var(--text-tertiary)]">{path}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-muted)] p-4 text-xs leading-6 text-[var(--text-tertiary)]">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
                <ServerCog size={13} />
                密钥只在服务端保存
              </p>
              <p className="mt-1">
                Skill 与 MCP 都不携带平台密钥。缺密钥时请到「凭证设置」补配置。
              </p>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
