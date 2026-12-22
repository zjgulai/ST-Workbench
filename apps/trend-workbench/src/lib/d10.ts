/**
 * D10 十种界面状态契约（纯数据模块，供组件与 node --test 门禁共用）。
 */
export const D10_STATES = [
  "loading",
  "empty",
  "error",
  "unconfigured",
  "unauthorized",
  "insufficient_sample",
  "computing",
  "stale",
  "forbidden",
  "quota_reached",
] as const;

export type D10State = (typeof D10_STATES)[number];

export type D10Tone = "neutral" | "info" | "warning" | "danger";

export type D10IconName =
  | "loader"
  | "inbox"
  | "circle-alert"
  | "plug-zap"
  | "key-round"
  | "triangle-alert"
  | "refresh-cw"
  | "clock"
  | "shield-x"
  | "gauge";

export type D10StateMeta = Readonly<{
  state: D10State;
  codeLabel: string;
  title: string;
  description: string;
  tone: D10Tone;
  iconName: D10IconName;
}>;

export const D10_STATE_META: Readonly<Record<D10State, D10StateMeta>> = {
  loading: {
    state: "loading",
    codeLabel: "加载中",
    title: "正在读取数据",
    description: "正在读取当前工作区数据，容器已保留几何占位。",
    tone: "neutral",
    iconName: "loader",
  },
  empty: {
    state: "empty",
    codeLabel: "暂无数据",
    title: "暂无符合条件的数据",
    description: "当前工作区尚未生成相关记录，或当前筛选条件没有命中。",
    tone: "neutral",
    iconName: "inbox",
  },
  error: {
    state: "error",
    codeLabel: "读取失败",
    title: "读取失败",
    description: "读取失败，这不代表没有数据，可能是后端服务暂不可用或请求超时。",
    tone: "danger",
    iconName: "circle-alert",
  },
  unconfigured: {
    state: "unconfigured",
    codeLabel: "未接入",
    title: "该能力尚未接入",
    description: "上游数据源或该业务视图尚未接入，当前不展示伪造指标或必败按钮。",
    tone: "neutral",
    iconName: "plug-zap",
  },
  unauthorized: {
    state: "unauthorized",
    codeLabel: "未授权",
    title: "尚未授权或凭据缺失",
    description: "缺少必要配置密钥或授权边界（如 G7 双编码未执行），不把未授权数据展示为 0。",
    tone: "warning",
    iconName: "key-round",
  },
  insufficient_sample: {
    state: "insufficient_sample",
    codeLabel: "样本不足",
    title: "样本不足",
    description: "当前样本量未达到最低统计门槛，不输出总体比例或排名。",
    tone: "warning",
    iconName: "triangle-alert",
  },
  computing: {
    state: "computing",
    codeLabel: "计算中",
    title: "正在计算 / 汇总中",
    description: "异步任务正在处理中，完成后将自动更新，不伪造进度百分比。",
    tone: "info",
    iconName: "refresh-cw",
  },
  stale: {
    state: "stale",
    codeLabel: "数据过期",
    title: "数据已过期",
    description: "当前数据仍可读取，但已超过 14 天验证时效窗，不可宣称实网有效。",
    tone: "warning",
    iconName: "clock",
  },
  forbidden: {
    state: "forbidden",
    codeLabel: "无权限",
    title: "无权访问该工作区资源",
    description: "当前账号无权访问该工作区资源，请返回有权限页面、切换工作区或联系管理员。",
    tone: "danger",
    iconName: "shield-x",
  },
  quota_reached: {
    state: "quota_reached",
    codeLabel: "已达今日上限",
    title: "已达今日采集或配额上限",
    description: "今日采集或配额已达上限，不再触发扣费采集，次日自动恢复或申请额度调整。",
    tone: "warning",
    iconName: "gauge",
  },
};

export function mapHttpStatusToD10State(status: number): D10State {
  if (status === 401) return "unauthorized";
  if (401 < status && status <= 403) return "forbidden";
  if (status === 429) return "quota_reached";
  return "error";
}
