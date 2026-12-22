"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleAlert, Loader2, TriangleAlert } from "lucide-react";
import { fetchTopicRadarMeta } from "@/lib/api/topic-radar";
import { StatusBadge } from "@/components/ui/status-badge";

/**
 * 顶栏当前数据边界状态徽标。
 * 基于 /api/topic-radar/meta 的真实探针展示连接态；因后端 topic_radar
 * 当前硬编码 provider=offline，连接成功时必须诚实标注「离线夹具 · 受限样本」。
 */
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
        title="后端服务可能未启动或请求超时，这不代表没有数据"
      >
        后端连接异常
      </StatusBadge>
    );
  }

  return (
    <StatusBadge
      variant="warning"
      icon={TriangleAlert}
      title="topic_radar 当前硬编码 provider=offline，离线夹具与受限样本不代表全网真实热度"
    >
      离线夹具 · 受限样本
    </StatusBadge>
  );
}
