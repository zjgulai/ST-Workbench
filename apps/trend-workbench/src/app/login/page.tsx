import { Telescope } from "lucide-react";
import { APP_NAME, APP_NAME_EN } from "@/lib/navigation";
import { LoginForm } from "@/components/login/login-form";
import { Icon } from "@/components/ui/icon";

type LoginPageProps = Readonly<{
  searchParams: Promise<{
    next?: string | string[];
  }>;
}>;

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const resolved = await searchParams;
  const rawNext = resolved.next;
  const nextParam =
    typeof rawNext === "string"
      ? rawNext
      : Array.isArray(rawNext)
        ? (rawNext[0] ?? null)
        : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--canvas)] px-4 py-10 text-[var(--text-primary)]">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-[var(--brand-primary)] text-[var(--text-inverse)]">
            <Icon icon={Telescope} size={20} />
          </span>
          <div className="min-w-0">
            <p className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
              {APP_NAME}
            </p>
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              {APP_NAME_EN}
            </p>
          </div>
        </div>

        <div className="mb-5">
          <h1>登录工作区</h1>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            使用已授权的工作区邮箱与密码进入{APP_NAME}，登录后默认进入词库统计总览。
          </p>
        </div>

        <LoginForm nextParam={nextParam} />

        <div className="mt-4 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-2.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
          <p className="font-medium text-[var(--text-secondary)]">
            本地开发种子账号提示
          </p>
          <p className="mt-1">
            可先运行{" "}
            <code className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-1 py-0.5 font-mono text-[var(--text-primary)]">
              ./scripts/seed-topic-radar.sh
            </code>{" "}
            生成演示账号与欧洲母婴选词示例数据，再使用对应邮箱与密码登录。本页不会预填、硬编码或自动提交任何密码。
          </p>
        </div>
      </div>
    </main>
  );
}
