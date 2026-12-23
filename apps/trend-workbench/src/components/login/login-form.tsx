"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, Loader2, LogIn } from "lucide-react";
import { login } from "@/lib/api/auth";
import { ApiError, getErrorMessage } from "@/lib/api-client";
import { resolveSafeNextPath } from "@/lib/auth-route";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { InputField } from "@/components/ui/input-field";

export type LoginFormProps = Readonly<{
  nextParam: string | null;
}>;

export function LoginForm({ nextParam }: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!hydrated) {
      return;
    }
    setError(null);

    if (!email.trim() || !password) {
      setError("请输入工作区账号邮箱与密码。");
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      const target = resolveSafeNextPath(nextParam, window.location.origin);
      router.replace(target);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError("邮箱或密码不正确。");
      } else if (err instanceof ApiError && err.status === 429) {
        setError("今日登录尝试已达上限，请稍后再试。");
      } else if (err instanceof ApiError && err.kind === "network_error") {
        setError("无法连接后端服务，请确认 API 已启动。这不代表账号不存在。");
      } else {
        setError(`登录失败：${getErrorMessage(err)}`);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      method="post"
      action="/login"
      autoComplete="on"
      data-hydrated={hydrated ? "true" : "false"}
      onSubmit={handleSubmit}
      noValidate
      className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-6 shadow-[var(--shadow-panel)]"
    >
      <div className="flex flex-col gap-4">
        <InputField
          id="login-email"
          name="email"
          type="email"
          label="工作区账号邮箱"
          placeholder="name@example.com"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />

        <InputField
          id="login-password"
          name="password"
          type="password"
          label="密码"
          placeholder="请输入密码"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          <Icon icon={CircleAlert} size={16} className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
        </div>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        size="md"
        disabled={submitting || !hydrated}
        className="mt-5 w-full"
      >
        <Icon
          icon={submitting || !hydrated ? Loader2 : LogIn}
          size={15}
          className={submitting || !hydrated ? "animate-spin" : undefined}
        />
        {submitting ? "登录中" : !hydrated ? "界面就绪中..." : "登录"}
      </Button>
    </form>
  );
}
