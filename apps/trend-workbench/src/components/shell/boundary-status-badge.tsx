"use client";

import { useQuery } from "@tanstack/react-query";
import { Activity, CircleAlert, Loader2 } from "lucide-react";
import { fetchTopicRadarMeta } from "@/lib/api/topic-radar";
import { StatusBadge } from "@/components/ui/status-badge";

/** 顶栏数据连接与采集模式状态徽标。 */
export function BoundaryStatusBadge() {
  const metaQuery = useQuery({
    queryKey: ["topic-radar-meta"],
    queryFn: fetchTopicRadarMeta,
    staleTime: 60_000,
    retry: 0,
  });

  if (metaQuery.isLoading) {
    return (
      <StatusBadge variant="neutral" icon={Loader2}>
        连接检测中
      </StatusBadge>
    );
  }

  if (metaQuery.isError) {
    return (
      <StatusBadge
        variant="danger"
        icon={CircleAlert}
        title="后端服务连接失败，请稍后重试"
      >
        连接异常
      </StatusBadge>
    );
  }

  const meta = metaQuery.data;
  const isLive =
    meta?.effective_network_mode === "restricted" ||
    meta?.network_mode === "restricted";

  if (isLive) {
    return (
      <StatusBadge
        variant="success"
        icon={Activity}
        title="实网通道已连接，支持按需与定时更新"
      >
        实网通道已连接
      </StatusBadge>
    );
  }

  return (
    <StatusBadge
      variant="neutral"
      title="当前展示示例数据，供选词与排期参考"
    >
      示例数据模式
    </StatusBadge>
  );
}
