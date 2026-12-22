import Link from "next/link";
import { Telescope } from "lucide-react";
import { Icon } from "@/components/ui/icon";

export default function NotFound() {
  return (
    <main
      id="main"
      className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-3 px-4 text-center"
    >
      <p className="text-[13px] leading-[18px] font-medium text-[var(--text-muted)]">
        404
      </p>
      <h1>页面不存在</h1>
      <p className="text-[14px] leading-[22px] text-[var(--text-secondary)]">
        该路由不存在或尚未开放。可返回今日起势继续查看证据边界清楚的趋势数据。
      </p>
      <Link
        href="/overview"
        className="mt-2 inline-flex min-h-[36px] items-center gap-2 rounded-[6px] bg-[var(--brand-primary)] px-3 py-1.5 text-[13px] leading-[18px] font-medium text-[var(--text-inverse)] hover:bg-[var(--brand-hover)]"
      >
        <Icon icon={Telescope} size={16} />
        返回今日起势
      </Link>
    </main>
  );
}
