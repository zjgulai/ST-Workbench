"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Cable, Check, Code2, Copy, Download, ServerCog, TriangleAlert } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import {
  fetchPlatformPackage,
  fetchPlatformPlaybook,
  fetchPlatformRelease,
  fetchProviderStatus,
} from "@/lib/api/platform-packages";
import {
  BlockerList,
  ReachabilityProvider,
  useAvailability,
  type AvailabilityLookup,
} from "@/components/ui/reachability-badge";
import { resolveReachability } from "@/lib/reachability";
import type { CapabilityNote, PackageEndpoint } from "@/lib/api/platform-packages";
import { API_BASE_URL } from "@/lib/api/client";

export function SkillDetail({ platformId }: { readonly platformId: string }) {
  const packageQuery = useQuery({
    queryKey: ["platform-package", platformId],
    queryFn: () => fetchPlatformPackage(platformId),
  });
  const playbookQuery = useQuery({
    queryKey: ["platform-playbook", platformId],
    queryFn: () => fetchPlatformPlaybook(platformId),
  });
  const releaseQuery = useQuery({
    queryKey: ["platform-release", platformId],
    queryFn: () => fetchPlatformRelease(platformId),
  });
  // 实时可用性。三态标记的唯一来源。
  const statusQuery = useQuery({
    queryKey: ["provider-status"],
    queryFn: fetchProviderStatus,
  });
  const availabilityLookup: AvailabilityLookup = (endpointType: string) => {
    const hit = statusQuery.data?.endpoints.find(e => e.endpoint_type === endpointType);
    return hit ?? null;
  };
  const item = packageQuery.data;

  if (packageQuery.isLoading) {
    return <ShellState title="加载中" text="正在读取平台 Skill 契约…" />;
  }
  if (packageQuery.error || !item) {
    return <ShellState title="平台不存在" text="未找到对应的平台工具包。" danger />;
  }

  const notes = [...item.platform_notes, ...item.endpoints.flatMap((endpoint) => endpoint.notes)];
  const firstEndpoint = item.endpoints[0];
  const restExample = firstEndpoint
    ? JSON.stringify(
        {
          project_id: "<project-uuid>",
          endpoint_type: firstEndpoint.endpoint_type,
          params: Object.fromEntries(
            firstEndpoint.required_params.map((name) => [name, `<${name}>`]),
          ),
        },
        null,
        2,
      )
    : "{}";

  return (
    <AppShell
      title={`${item.display_name} Skill`}
      description={`${item.endpoint_count} 个能力视图 · ${item.provider_groups.length} 个 Provider`}
      breadcrumbs={[
        { label: "工具", href: "/tools" },
        { label: item.display_name },
      ]}
    >
      <section className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-6">
          <p className="text-sm leading-6 text-[var(--text-secondary)]">{item.description}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            {item.methods.map((method) => <Tag key={method}>{method}</Tag>)}
            {item.content_types.map((type) => <Tag key={type}>{type}</Tag>)}
          </div>
        </div>
        <aside className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
          <InfoRow icon={<Code2 size={14} />} label="Skill" value={item.skill_path} />
          <InfoRow icon={<Cable size={14} />} label="MCP" value={`${API_BASE_URL}/mcp/`} />
          <InfoRow icon={<BookOpen size={14} />} label="Playbook" value={item.playbook_path} />
          <InfoRow icon={<ServerCog size={14} />} label="Catalog digest" value="由 API 响应提供" />
          {releaseQuery.data && (
            <>
              <InfoRow icon={<ServerCog size={14} />} label="版本" value={releaseQuery.data.version} />
              <InfoRow icon={<ServerCog size={14} />} label="ZIP SHA-256" value={releaseQuery.data.archive_sha256} />
            </>
          )}
          <a
            href={`${API_BASE_URL}/api/platform-packages/${encodeURIComponent(item.platform_id)}/download`}
            className="mt-4 flex min-h-10 items-center justify-center gap-2 rounded-[var(--radius-2)] bg-[var(--action-primary)] px-3 text-sm font-semibold text-[var(--text-inverse)] hover:bg-[var(--action-primary-hover)]"
          >
            <Download size={15} />
            下载 Skill ZIP
          </a>
        </aside>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <CodePanel title="REST 调用" code={`export SCRAPY_ACCESS_TOKEN='<access-token>'
curl -X POST ${API_BASE_URL}/api/quick-collect \\
  -H "Cookie: access_token=$SCRAPY_ACCESS_TOKEN" \\
  -H 'Content-Type: application/json' \\
  -d '${restExample.replaceAll("'", "'\\''")}'`} />
        <CodePanel title="MCP 配置" code={`{
  "mcpServers": {
    "data-intelligence-hub": {
      "url": "${API_BASE_URL}/mcp/",
      "headers": { "Authorization": "Bearer <SCRAPY_MCP_TOKEN>" }
    }
  }
}`} />
      </section>

      <RestAuthenticationNotice />

      <section className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-6">
        <h2 className="font-bold">安装说明</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <InstallCard name="Claude Code" path="~/.claude/skills/<platform>-collector/" />
          <InstallCard name="Codex" path="~/.agents/skills/<platform>-collector/" />
          <InstallCard name="OpenCode" path="~/.config/opencode/skills/<platform>-collector/" />
          <InstallCard name="Cursor" path="项目 .cursor/skills/<platform>-collector/" />
        </div>
        <p className="mt-4 text-xs text-[var(--text-tertiary)]">
          下载 ZIP 后解压到对应目录，保留 SKILL.md、manifest.json、references 和 evals 结构。
        </p>
      </section>

      <section className="overflow-hidden rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
        <div className="border-b border-[var(--border-subtle)] px-5 py-4">
          <h2 className="font-bold">能力清单</h2>
          <p className="mt-1 text-xs text-[var(--text-tertiary)]">参数来自生产 catalog，disabled 能力不可执行。</p>
        </div>
        <ReachabilityProvider lookup={availabilityLookup}>
          <div className="divide-y divide-[var(--border-subtle)]">
            {item.endpoints.map((endpoint) => <CapabilityRow key={endpoint.capability_id} endpoint={endpoint} />)}
          </div>
        </ReachabilityProvider>
      </section>

      {notes.length > 0 ? (
        <section className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-6">
          <h2 className="font-bold">坑点与规避</h2>
          <p className="mt-1 text-xs text-[var(--text-tertiary)]">来自策展坑点源，随平台包一同发布。</p>
          <div className="mt-4 grid gap-3">
            {notes.map((note, index) => (
              <PitfallCard key={`${note.target}-${index}`} note={note} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-6">
        <h2 className="font-bold">Playbook</h2>
        {playbookQuery.isLoading ? (
          <p className="mt-4 text-sm text-[var(--text-tertiary)]">正在加载 Playbook…</p>
        ) : playbookQuery.data ? (
          <pre className="mt-4 max-h-[32rem] overflow-auto whitespace-pre-wrap rounded-[var(--radius-2)] bg-[var(--surface-canvas)] p-4 text-xs leading-6 text-[var(--text-secondary)]">
            {playbookQuery.data.markdown}
          </pre>
        ) : (
          <p className="mt-4 text-sm text-[var(--state-danger)]">Playbook 加载失败。</p>
        )}
      </section>
      <Link href="/tools" className="text-sm font-semibold text-[var(--action-primary)] hover:underline">返回能力目录</Link>
    </AppShell>
  );
}

function CapabilityRow({ endpoint }: { readonly endpoint: PackageEndpoint }) {
  const availability = useAvailability(endpoint.endpoint_type);
  const reachability = resolveReachability({
    catalogStatus: endpoint.status,
    policyBlockReason: endpoint.policy_block_reason ?? availability?.policy_block_reason ?? null,
    missingConfiguration: availability?.missing_configuration ?? [],
    availability: availability?.availability ?? null,
  });
  return (
    <article className="grid gap-3 px-5 py-4 lg:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <code className="text-sm font-semibold text-[var(--text-primary)]">{endpoint.endpoint_type}</code>
          <Status value={endpoint.status} />
          <Tag>{endpoint.method}</Tag>
          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-muted)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-tertiary)]">
            {reachability.label}
          </span>
        </div>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{endpoint.label}</p>
        <p className="mt-1 text-xs leading-5 text-[var(--text-tertiary)]">{endpoint.description}</p>
        {reachability.blockers.length > 0 && <BlockerList reachability={reachability} />}
      </div>
      <div className="flex max-w-md flex-wrap content-start gap-1.5 lg:justify-end">
        {endpoint.required_params.map((param) => <Param key={param} name={param} required />)}
        {endpoint.optional_params.slice(0, 6).map((param) => <Param key={param} name={param} />)}
      </div>
    </article>
  );
}

function Param({ name, required = false }: { readonly name: string; readonly required?: boolean }) {
  return <span className={`rounded-[var(--radius-1)] border px-2 py-1 font-mono text-[10px] ${required ? "border-[var(--action-primary)] bg-[var(--accent-1-soft)] text-[var(--action-primary)]" : "border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[var(--text-tertiary)]"}`}>{name}{required ? " *" : ""}</span>;
}

function Status({ value }: { readonly value: string }) {
  const style = value === "verified" ? "border-[var(--state-success)] bg-[var(--success-soft)] text-[var(--state-success)]" : value === "disabled" ? "border-[var(--border-subtle)] bg-[var(--surface-muted)] text-[var(--text-tertiary)]" : "border-[var(--state-warning)] bg-[var(--warning-soft)] text-[var(--state-warning)]";
  return <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${style}`}>{value}</span>;
}

function Tag({ children }: { readonly children: React.ReactNode }) {
  return <span className="rounded-[var(--radius-1)] border border-[var(--border-subtle)] bg-[var(--surface-muted)] px-2 py-1 font-mono text-[10px] text-[var(--text-tertiary)]">{children}</span>;
}

function InfoRow({ icon, label, value }: { readonly icon: React.ReactNode; readonly label: string; readonly value: string }) {
  return <div className="border-b border-[var(--border-subtle)] py-3 last:border-0"><div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">{icon}{label}</div><p className="mt-1 break-all font-mono text-[10px] leading-5 text-[var(--text-tertiary)]">{value}</p></div>;
}

type CopyStatus = "idle" | "success" | "error";

function CodePanel({ title, code }: { readonly title: string; readonly code: string }) {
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
    <section className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">{title}</h2>
        <button
          type="button"
          onClick={copy}
          aria-label={`复制${title}`}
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
      <pre className="mt-4 overflow-auto whitespace-pre-wrap rounded-[var(--radius-2)] bg-[var(--surface-canvas)] p-4 text-xs leading-6 text-[var(--text-secondary)]">
        {code}
      </pre>
    </section>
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

function InstallCard({ name, path }: { readonly name: string; readonly path: string }) {
  return <div className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4"><p className="text-sm font-semibold">{name}</p><code className="mt-2 block break-all text-[10px] leading-5 text-[var(--text-tertiary)]">{path}</code></div>;
}

function PitfallCard({ note }: { readonly note: CapabilityNote }) {
  const tone =
    note.severity === "blocker"
      ? "var(--state-danger)"
      : note.severity === "warning"
        ? "var(--action-primary)"
        : "var(--text-tertiary)";
  return (
    <article className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold uppercase" style={{ color: tone }}>{note.severity}</span>
        <code className="text-xs text-[var(--text-secondary)]">{note.target}</code>
        {note.failure_class ? <Tag>{note.failure_class}</Tag> : null}
        {note.verified_at ? (
          <span className="text-xs text-[var(--text-tertiary)]">已验证 {note.verified_at}</span>
        ) : null}
      </div>
      <p className="mt-2 text-sm font-semibold text-[var(--text-primary)]">{note.symptom}</p>
      <div className="mt-2 grid gap-1 text-xs leading-6 text-[var(--text-secondary)]">
        <p><span className="font-semibold">原因：</span>{note.cause}</p>
        <p><span className="font-semibold">规避：</span>{note.workaround}</p>
      </div>
      {note.source_ref ? (
        <p className="mt-2 text-xs text-[var(--text-tertiary)]">来源：{note.source_ref}</p>
      ) : null}
    </article>
  );
}

function ShellState({ title, text, danger = false }: { readonly title: string; readonly text: string; readonly danger?: boolean }) {
  return <AppShell title={title}><div className={`rounded-[var(--radius-3)] border p-10 text-center text-sm ${danger ? "border-[var(--state-danger)] bg-[var(--danger-soft)] text-[var(--state-danger)]" : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-tertiary)]"}`}>{text}</div></AppShell>;
}
