import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildSourcesMetricTiles,
  filterSourcesCapabilityGroups,
  getSourcesExternalStateTone,
  getSourcesPartitionOptions,
  getSourcesStateMeta,
} from "../lib/trend-workbench.ts";
import { resolveMetricTileDisplay } from "../lib/metric-display.ts";
import type {
  SourcesCapabilityGroup,
  SourcesRegistryResponse,
} from "../lib/api/trend-workbench.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const COMPONENT_PATH = path.join(
  SRC_DIR,
  "components",
  "sources",
  "sources-workbench.tsx",
);
const PAGE_PATH = path.join(
  SRC_DIR,
  "app",
  "(workbench)",
  "sources",
  "page.tsx",
);

function makeSourcesRegistry(): SourcesRegistryResponse {
  const capabilityGroups: SourcesCapabilityGroup[] = [
    {
      group_id: "offline_deterministic",
      title: "离线确定性采集器",
      policy_partition: "OFFLINE_COLLECTORS",
      internal_state: "limited",
      external_state: "受限可用",
      sample_freshness_label: "离线确定性夹具，4 个采集器零网络依赖",
      what_we_see: "manual_json 与三平台 topic_search 夹具输入",
      what_we_cannot_see: "任何实网时点数据",
      unlock_requirement: "离线模式默认可用，无需额外授权",
      collector_count: 4,
      collectors: [
        {
          collector_id: "manual_json",
          partition: "offline",
          required_env_vars: [],
          is_configured: true,
          execution_allowed: true,
        },
        {
          collector_id: "instagram_topic_search",
          partition: "offline",
          required_env_vars: [],
          is_configured: true,
          execution_allowed: true,
        },
        {
          collector_id: "youtube_topic_search",
          partition: "offline",
          required_env_vars: [],
          is_configured: true,
          execution_allowed: true,
        },
        {
          collector_id: "tiktok_topic_search",
          partition: "offline",
          required_env_vars: [],
          is_configured: true,
          execution_allowed: true,
        },
      ],
    },
    {
      group_id: "topic_radar_fixture",
      title: "话题雷达离线夹具投影",
      policy_partition: "PROVIDER_API",
      internal_state: "limited",
      external_state: "受限可用",
      sample_freshness_label: "topic_radar 硬编码 provider=offline 夹具",
      what_we_see: "三平台离线夹具条目",
      what_we_cannot_see: "实网热度实时排行",
      unlock_requirement: "需接入受控实网 Provider 后才可标注为实网可用",
      collector_count: 0,
      collectors: [],
    },
    {
      group_id: "tikhub_provider",
      title: "TikHub 第三方 API 采集",
      policy_partition: "PROVIDER_API",
      internal_state: "pending_quota",
      external_state: "受限可用",
      sample_freshness_label: "需受限网络模式与 TIKHUB_API_KEY",
      what_we_see: "接口映射 62 个 TikHub 端点的采集器配置状态",
      what_we_cannot_see: "未配置密钥时的实网样本",
      unlock_requirement: "配置 TIKHUB_API_KEY 并启用 restricted 网络模式",
      collector_count: 1,
      endpoint_mapping_count: 62,
      key_configured: false,
      collectors: [
        {
          collector_id: "tikhub_social",
          partition: "provider_api",
          required_env_vars: ["TIKHUB_API_KEY"],
          is_configured: false,
          env_var_statuses: [
            { name: "TIKHUB_API_KEY", is_configured: false },
          ],
          missing_env_vars: ["TIKHUB_API_KEY"],
          blocked_reason: "缺少 TIKHUB_API_KEY",
          execution_allowed: false,
          source: "tikhub",
          kind: "provider_api",
        },
      ],
    },
    {
      group_id: "guarded_http",
      title: "受控 HTTP 采集",
      policy_partition: "GUARDED_HTTP",
      internal_state: "pending_quota",
      external_state: "受限可用",
      sample_freshness_label: "需服务端域名白名单授权",
      what_we_see: "generic_web / public_feed 等 4 个受控出口采集器",
      what_we_cannot_see: "未获域名批准的目标站点",
      unlock_requirement: "配置 COLLECTION_HTTP_GRANTS 单域名白名单并启用 restricted 网络模式",
      collector_count: 4,
      collectors: [
        {
          collector_id: "generic_web",
          partition: "guarded_http",
          required_env_vars: ["COLLECTION_HTTP_GRANTS"],
          is_configured: true,
          execution_allowed: true,
          kind: "guarded_http",
        },
      ],
    },
    {
      group_id: "virals_snapshot",
      title: "爆款拆解历史快照",
      policy_partition: "SNAPSHOT_ARCHIVE",
      internal_state: "limited",
      external_state: "受限可用",
      sample_freshness_label:
        "本地 abi_migtest 2026-10 快照：288 条非随机视频，万圣节偏态 22.2%",
      what_we_see: "288 条爆款视频机制族与评论联动样本",
      what_we_cannot_see: "实网持续更新与全量生命周期播放",
      unlock_requirement: "在线重生成能力尚未接入，需接入实网数据源",
      collector_count: 0,
      collectors: [],
      snapshot_package: {
        volume_id: "abi_migtest-2026-10",
        title: "TikTok 母婴爆款拆解",
        path: "insight_pipeline/tiktok_viral",
        ready: true,
        methodology_gate: "non_random_288",
        source_state: "limited",
        videos_count: 288,
        seasonality_skew_pct: 22.2,
      },
    },
    {
      group_id: "voc_snapshot",
      title: "评论洞察冻结快照",
      policy_partition: "SNAPSHOT_ARCHIVE",
      internal_state: "limited",
      external_state: "受限可用",
      sample_freshness_label:
        "run-20261029-v2 冻结产物：423 条规范记录，G7 门禁阻断",
      what_we_see: "423 条去重规范评论原声与四框架独立计数",
      what_we_cannot_see: "G7 未校准下的正式定量情绪占比",
      unlock_requirement: "完成 G7 双编码员校准后才可产出正式指标行",
      collector_count: 0,
      collectors: [],
      snapshot_package: {
        volume_id: "run-20261029-v2",
        title: "VOC 冻结产物",
        path: "voc_pipeline/artifacts/run-20261029-v2",
        ready: true,
        methodology_gate: "G7 BLOCKED",
        source_state: "limited",
        deduplicated_records: 423,
        metric_rows: 0,
      },
    },
    {
      group_id: "unsupported_collectors",
      title: "策略默认封锁与未建设采集器",
      policy_partition: "UNSUPPORTED",
      internal_state: "broken",
      external_state: "未建设或异常",
      sample_freshness_label: "受控出口禁止执行，无可用样本",
      what_we_see: "53 个 unsupported 采集器清单与策略拦截原因",
      what_we_cannot_see: "任何受禁出口采集结果",
      unlock_requirement: "未具备受控出口，任何请求参数都无法解锁",
      collector_count: 53,
      collectors: [
        {
          collector_id: "firecrawl_crawl",
          partition: "unsupported",
          required_env_vars: ["FIRECRAWL_API_KEY"],
          is_configured: false,
          blocked_reason: "firecrawl_crawl 未具备受控出口，禁止执行",
          execution_allowed: false,
        },
      ],
    },
    {
      group_id: "official_direct_api",
      title: "官方直连 API 边界",
      policy_partition: "OFFICIAL_DIRECT_API",
      internal_state: "not_built",
      external_state: "未建设或异常",
      sample_freshness_label: "YouTube / Reddit 官方直连结构性禁用，配额未测",
      what_we_see: "官方直连 preflight 与配额契约声明",
      what_we_cannot_see: "YouTube / Reddit 实网官方直连流式样本",
      unlock_requirement: "显式批准并重构 live transport 后才可解锁，本轮明确不新增官方 collector",
      collector_count: 0,
      collectors: [],
      official_direct_apis: [
        {
          id: "youtube",
          name: "YouTube Data API",
          transport_enabled: false,
          block_reason: "youtube_live_execution_disabled",
          required_env_vars: ["YOUTUBE_API_KEY"],
          is_configured: false,
        },
        {
          id: "reddit",
          name: "Reddit API",
          transport_enabled: false,
          block_reason: "reddit_live_execution_disabled",
          required_env_vars: ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET"],
          is_configured: false,
        },
      ],
    },
  ];

  return {
    generated_at: "2026-12-22T00:00:00Z",
    runtime_gate: {
      network_mode: "restricted",
      http_grants_count: 0,
      total_collectors: 90,
      partition_counts: {
        offline: 4,
        provider_api: 29,
        guarded_http: 4,
        unsupported: 53,
      },
      offline_collectors_count: 4,
      provider_api_collectors_count: 29,
      guarded_http_collectors_count: 4,
      unsupported_collectors_count: 53,
      allowed_collectors_count: 37,
      policy_blocked_collectors_count: 53,
      snapshot_volumes_ready_count: 2,
      snapshot_volumes_total_count: 2,
      snapshot_volumes: [
        {
          volume_id: "run-20261029-v2",
          title: "VOC 冻结快照",
          path: "voc_pipeline/artifacts/run-20261029-v2",
          ready: true,
          methodology_gate: "G7 BLOCKED",
          source_state: "limited",
          deduplicated_records: 423,
          metric_rows: 0,
        },
        {
          volume_id: "abi_migtest-2026-10",
          title: "TikTok 爆款拆解快照",
          path: "insight_pipeline/tiktok_viral",
          ready: true,
          methodology_gate: "non_random_288",
          source_state: "limited",
          videos_count: 288,
          seasonality_skew_pct: 22.2,
        },
      ],
      official_api: {
        youtube_live_enabled: false,
        reddit_live_enabled: false,
        structurally_disabled: true,
        youtube_block_reason: "youtube_live_execution_disabled",
        reddit_block_reason: "reddit_live_execution_disabled",
      },
    },
    metrics: [
      {
        key: "offline_deterministic_collectors",
        label: "离线确定性可用采集器",
        numerator: 4,
        denominator: 90,
        unit: "个",
        window: "本地运行态探针",
        sampling_layer: "offline_fixture",
        sample_n: 90,
        min_n: 1,
        status: "evaluated",
        target: "离线确定性采集器数量 / 全量采集器总数",
        provenance: "offline_fixture",
        basis: "runtime_gate 离线确定性分组扫描",
        observed_at: "2026-12-22T00:00:00Z",
        is_stale: false,
      },
      {
        key: "restricted_unlockable_collectors",
        label: "受限可解锁第三方采集器",
        numerator: 33,
        denominator: 90,
        unit: "个",
        window: "本地运行态探针",
        sampling_layer: "derived",
        sample_n: 90,
        min_n: 1,
        status: "limited",
        target: "provider_api + guarded_http 采集器数量 / 全量采集器总数",
        provenance: "snapshot_archive",
        basis: "受限网络模式下补齐密钥与域名授权后可解锁",
        observed_at: "2026-12-22T00:00:00Z",
        is_stale: false,
      },
      {
        key: "default_blocked_collectors",
        label: "默认封锁与未建设采集器",
        numerator: 53,
        denominator: 90,
        unit: "个",
        window: "本地运行态探针",
        sampling_layer: "derived",
        sample_n: 90,
        min_n: 1,
        status: "evaluated",
        target: "unsupported 采集器数量 / 全量采集器总数",
        provenance: "snapshot_archive",
        basis: "受控出口禁止执行，无请求参数可解锁",
        observed_at: "2026-12-22T00:00:00Z",
        is_stale: false,
      },
      {
        key: "official_direct_live_quota",
        label: "实网官方直连流式配额",
        numerator: null,
        denominator: null,
        value: null,
        unit: "流式配额",
        window: "官方直连结构性禁用",
        sampling_layer: "unmeasured",
        sample_n: null,
        min_n: 1,
        status: "unevaluated",
        target: "YouTube / Reddit 官方直连流式配额",
        provenance: "live",
        basis: "official_api.structurally_disabled=true",
        observed_at: null,
        is_stale: false,
      },
    ],
    evidence_boundary: {
      source_state: "limited",
      data_mode: "offline_fixture",
      provenance_mode: "offline_fixture",
    },
    capability_groups: capabilityGroups,
    decision_contract: [
      {
        external_state: "实网可用",
        internal_states: ["live"],
        tone: "success",
        summary: "实网证据可进入人工拍板",
        business_permission: "允许立项与排期",
        allowed_decisions: ["立项并排期", "引用为高置信证据"],
        required_guardrail: "展示观测时间与样本量",
        prohibited_actions: ["绕过人工拍板直接外发"],
      },
      {
        external_state: "受限可用",
        internal_states: ["limited", "pending_quota"],
        tone: "warning",
        summary: "受限样本仅可作侧证",
        business_permission: "仅用于内部假设探索",
        allowed_decisions: ["登记待验证假设", "补充选题灵感"],
        required_guardrail: "显式标注离线夹具或历史快照",
        prohibited_actions: ["宣称全网绝对趋势真相"],
      },
      {
        external_state: "未建设或异常",
        internal_states: ["broken", "not_built"],
        tone: "neutral",
        summary: "仅可登记能力缺口",
        business_permission: "不具备业务拍板资格",
        allowed_decisions: ["登记缺口与排期", "切换可用替代源"],
        required_guardrail: "展示阻断原因，不显示必败按钮",
        prohibited_actions: ["标记为已验证", "绕过策略封锁"],
      },
    ],
  };
}

test("buildSourcesMetricTiles maps backend metrics into 4 tiles with 4/90, 33/90, 53/90 and 未测", () => {
  const registry = makeSourcesRegistry();
  const tiles = buildSourcesMetricTiles(registry);
  assert.equal(tiles.length, 4);
  assert.deepEqual(
    tiles.map((tile) => tile.label),
    [
      "离线确定性可用采集器",
      "受限可解锁第三方采集器",
      "默认封锁与未建设采集器",
      "实网官方直连流式配额",
    ],
  );

  const displays = tiles.map((tile) => resolveMetricTileDisplay(tile));
  assert.deepEqual(
    displays.map((display) => display.mainValue),
    ["4 / 90", "33 / 90", "53 / 90", "未测"],
  );
  assert.equal(displays[3].statusLabel, "未测");

  assert.equal(tiles[0].samplingLayer, "offline_fixture");
  assert.equal(tiles[0].sampleN, 90);
  assert.equal(tiles[0].minN, 1);
  assert.equal(tiles[0].observedAt, "2026-12-22T00:00:00Z");
  assert.equal(tiles[0].isStale, false);
  assert.equal(tiles[0].provenance, "offline_fixture");
  assert.ok((tiles[0].basis ?? "").length > 0);

  assert.equal(tiles[1].samplingLayer, "derived");
  assert.equal(tiles[1].provenance, "snapshot_archive");
  assert.equal(tiles[3].status, "unevaluated");
  assert.equal(tiles[3].observedAt, null);
});

test("buildSourcesMetricTiles returns 4 unevaluated tiles when registry is null or missing", () => {
  for (const input of [null, undefined]) {
    const tiles = buildSourcesMetricTiles(input);
    assert.equal(tiles.length, 4);
    for (const tile of tiles) {
      const display = resolveMetricTileDisplay(tile);
      assert.equal(display.mainValue, "未测");
      assert.equal(display.statusLabel, "未测");
      assert.equal(tile.status, "unevaluated");
      assert.equal(tile.samplingLayer, "unmeasured");
    }
    const joined = tiles
      .map((tile) => resolveMetricTileDisplay(tile).mainValue)
      .join(" ");
    assert.equal(joined.includes("4 / 90"), false);
    assert.equal(joined.includes("33 / 90"), false);
    assert.equal(joined.includes("53 / 90"), false);
  }
});

test("buildSourcesMetricTiles falls back to runtime_gate counts when backend metrics list is empty", () => {
  const registry = makeSourcesRegistry();
  const tiles = buildSourcesMetricTiles({
    ...registry,
    metrics: [],
  });
  assert.deepEqual(
    tiles.map((tile) => resolveMetricTileDisplay(tile).mainValue),
    ["4 / 90", "33 / 90", "53 / 90", "未测"],
  );
});

test("filterSourcesCapabilityGroups applies the four five-state boundary tabs", () => {
  const groups = makeSourcesRegistry().capability_groups;
  assert.equal(filterSourcesCapabilityGroups(groups).length, 8);
  assert.equal(
    filterSourcesCapabilityGroups(groups, { tab: "all" }).length,
    8,
  );

  const available = filterSourcesCapabilityGroups(groups, {
    tab: "available_fixture",
  });
  assert.deepEqual(
    available.map((group) => group.group_id),
    ["offline_deterministic", "topic_radar_fixture"],
  );

  const restricted = filterSourcesCapabilityGroups(groups, {
    tab: "restricted_snapshot",
  });
  assert.deepEqual(
    restricted.map((group) => group.group_id),
    [
      "topic_radar_fixture",
      "tikhub_provider",
      "guarded_http",
      "virals_snapshot",
      "voc_snapshot",
    ],
  );

  const disabled = filterSourcesCapabilityGroups(groups, {
    tab: "disabled_unbuilt",
  });
  assert.deepEqual(
    disabled.map((group) => group.group_id),
    ["unsupported_collectors", "official_direct_api"],
  );
});

test("filterSourcesCapabilityGroups filters by policy partition and combines with tabs", () => {
  const groups = makeSourcesRegistry().capability_groups;
  const snapshotGroups = filterSourcesCapabilityGroups(groups, {
    policyPartition: "SNAPSHOT_ARCHIVE",
  });
  assert.deepEqual(
    snapshotGroups.map((group) => group.group_id),
    ["virals_snapshot", "voc_snapshot"],
  );

  const offlineGroups = filterSourcesCapabilityGroups(groups, {
    tab: "available_fixture",
    policyPartition: "OFFLINE_COLLECTORS",
  });
  assert.deepEqual(
    offlineGroups.map((group) => group.group_id),
    ["offline_deterministic"],
  );

  const unavailableCombination = filterSourcesCapabilityGroups(groups, {
    tab: "disabled_unbuilt",
    policyPartition: "SNAPSHOT_ARCHIVE",
  });
  assert.equal(unavailableCombination.length, 0);
});

test("filterSourcesCapabilityGroups keyword search matches titles, collector ids and official API ids case-insensitively", () => {
  const groups = makeSourcesRegistry().capability_groups;

  assert.deepEqual(
    filterSourcesCapabilityGroups(groups, { query: "TikHub 第三方" }).map(
      (group) => group.group_id,
    ),
    ["tikhub_provider"],
  );
  assert.deepEqual(
    filterSourcesCapabilityGroups(groups, { query: "TIKHUB_SOCIAL" }).map(
      (group) => group.group_id,
    ),
    ["tikhub_provider"],
  );
  assert.deepEqual(
    filterSourcesCapabilityGroups(groups, {
      query: "instagram_topic_search",
    }).map((group) => group.group_id),
    ["offline_deterministic"],
  );
  assert.deepEqual(
    filterSourcesCapabilityGroups(groups, {
      query: "youtube_live_execution_disabled",
    }).map((group) => group.group_id),
    ["official_direct_api"],
  );
  assert.deepEqual(
    filterSourcesCapabilityGroups(groups, { query: "G7 BLOCKED" }).map(
      (group) => group.group_id,
    ),
    ["voc_snapshot"],
  );
  assert.deepEqual(
    filterSourcesCapabilityGroups(groups, { query: "不存在的关键词" }),
    [],
  );
});

test("getSourcesPartitionOptions returns deduplicated Chinese partition options", () => {
  const groups = makeSourcesRegistry().capability_groups;
  const options = getSourcesPartitionOptions(groups);

  const values = options.map((option) => option.value);
  assert.equal(new Set(values).size, values.length);
  assert.deepEqual(values, [
    "OFFLINE_COLLECTORS",
    "PROVIDER_API",
    "GUARDED_HTTP",
    "SNAPSHOT_ARCHIVE",
    "UNSUPPORTED",
    "OFFICIAL_DIRECT_API",
  ]);

  const cjk = /[\u4e00-\u9fff]/;
  for (const option of options) {
    assert.ok(cjk.test(option.label), `expected Chinese label for ${option.value}`);
  }
  assert.equal(
    options.find((option) => option.value === "SNAPSHOT_ARCHIVE")?.label,
    "历史快照归档",
  );
  assert.equal(
    options.find((option) => option.value === "OFFLINE_COLLECTORS")?.label,
    "离线确定性采集器",
  );
  assert.deepEqual(getSourcesPartitionOptions(null), []);
});

test("getSourcesStateMeta and getSourcesExternalStateTone return semantic five-state and three-state metadata", () => {
  const live = getSourcesStateMeta("live");
  assert.equal(live.tone, "success");
  assert.ok(live.label.includes("实网可用"));
  assert.ok(live.label.includes("live"));

  const pending = getSourcesStateMeta("pending_quota");
  assert.equal(pending.tone, "warning");
  assert.ok(pending.label.includes("配额"));
  assert.ok(pending.label.includes("pending_quota"));

  const limited = getSourcesStateMeta("limited");
  assert.equal(limited.tone, "warning");
  assert.ok(limited.label.includes("受限"));
  assert.ok(limited.label.includes("limited"));

  const broken = getSourcesStateMeta("broken");
  assert.equal(broken.tone, "danger");
  assert.ok(broken.label.includes("broken"));

  const notBuilt = getSourcesStateMeta("not_built");
  assert.equal(notBuilt.tone, "neutral");
  assert.ok(notBuilt.label.includes("建设"));
  assert.ok(notBuilt.label.includes("not_built"));

  for (const unknown of [getSourcesStateMeta("mystery"), getSourcesStateMeta(null), getSourcesStateMeta(undefined)]) {
    assert.equal(unknown.tone, "neutral");
    assert.ok(unknown.label.includes("未测"));
  }

  assert.equal(getSourcesExternalStateTone("实网可用"), "success");
  assert.equal(getSourcesExternalStateTone("受限可用"), "warning");
  assert.equal(getSourcesExternalStateTone("未建设或异常"), "neutral");
  assert.equal(getSourcesExternalStateTone("unknown"), "neutral");
  assert.equal(getSourcesExternalStateTone(undefined), "neutral");
});

test("sources-workbench.tsx and sources/page.tsx satisfy static UI and design gates", () => {
  const component = readFileSync(COMPONENT_PATH, "utf8");
  const page = readFileSync(PAGE_PATH, "utf8");
  const combined = `${component}\n${page}`;

  const requiredLabels = [
    "数据连接与今日额度",
    "今日采集请求",
    "今日配额使用率",
    "通道可用总余额",
    "刷新余额",
    "分时采集用量热力图",
    "采集引擎与平台通道健康时间线",
    "调用分布",
    "费用分布",
    "系统底层连接诊断",
    "fetchSourcesTelemetry",
    "formatQuotaUsage",
    "probeSourceBalances",
    "live-engine-card-",
    "HeroKpiCard",
    "DiscreteMatrixHeatmap",
    "HealthBlockTimeline",
    "DonutDistributionCard",
    "SourcesEventsTable",
    "D10StateBoundary",
    "mapApiErrorToD10State",
    "tabular-nums",
    "AdvancedDiagnostics",
  ];
  for (const label of requiredLabels) {
    assert.ok(combined.includes(label), `Expected required label: ${label}`);
  }
  assert.equal(
    /<details\b[^>]*\bopen(?=\s|=|>)/.test(component),
    false,
    "Advanced diagnostics details must be collapsed by default",
  );
  for (const forbidden of [
    "数据源注册表与能力边界台",
    "刷新运行态探针",
    "OFFLINE_COLLECTORS",
    "PROVIDER_API_COLLECTORS",
    "GUARDED_HTTP_COLLECTORS",
    "UNSUPPORTED_COLLECTORS",
    "runtime_gate",
    "decision_contract",
    "sources-group-row-",
  ]) {
    assert.equal(
      component.includes(forbidden),
      false,
      `Legacy engineering content must move into collapsed advanced diagnostics: ${forbidden}`,
    );
  }
  const advanced = readFileSync(
    path.join(SRC_DIR, "components", "sources", "advanced-diagnostics.tsx"),
    "utf8",
  );
  assert.ok(advanced.includes("export function AdvancedDiagnostics"));
  assert.ok(advanced.includes("decision_contract"));
  assert.ok(advanced.includes("runtime_gate"));
  assert.ok(advanced.includes("COLLECTION_NETWORK_MODE"));
  assert.ok(advanced.includes("sources-group-row-"));

  const apiSource = readFileSync(
    path.join(SRC_DIR, "lib", "api", "trend-workbench.ts"),
    "utf8",
  );
  assert.match(apiSource, /\/api\/trend-workbench\/sources\/registry/);
  assert.match(apiSource, /\/api\/trend-workbench\/sources\/export/);
  assert.match(apiSource, /export function fetchSourcesRegistry/);
  assert.match(apiSource, /export async function downloadSourcesRegistryExport/);

  assert.match(page, /SourcesWorkbench/);
  assert.equal(page.includes("ContractSkeletonPage"), false);
  assert.equal(new RegExp("<" + "h1[\\s>]").test(page), false);
  assert.equal(new RegExp("<" + "h1[\\s>]").test(component), false);

  const emDash = String.fromCodePoint(0x2014);
  assert.equal(component.includes(emDash), false);
  assert.equal(page.includes(emDash), false);

  const rawHex = new RegExp("#[0-9a-fA-F]{3,8}\\b");
  assert.equal(rawHex.test(component), false);
  assert.equal(rawHex.test(page), false);

  const svgTag = new RegExp("<" + "svg[\\s>]");
  const canvasTag = new RegExp("<" + "canvas[\\s>]");
  assert.equal(svgTag.test(component), false);
  assert.equal(canvasTag.test(component), false);
  assert.equal(svgTag.test(page), false);
  assert.equal(canvasTag.test(page), false);

  const forbiddenWords = [
    "dash" + "board",
    "Dash" + "board",
    ["驾", "驶", "舱"].join(""),
    ["数", "据", "大", "盘"].join(""),
    ["大", "盘"].join(""),
    ["全", "网", "热", "点"].join(""),
    ["爆", "款", "神", "器"].join(""),
    ["一", "键", "生", "成"].join(""),
    ["A", "I", " ", "驱", "动"].join(""),
    ["智", "能", "赋", "能"].join(""),
    ["赋", "能"].join(""),
    ["实", "时", "监", "控"].join(""),
    ["全", "自", "动", "发", "布"].join(""),
  ];
  for (const word of forbiddenWords) {
    const lowered = word.toLowerCase();
    assert.equal(
      component.toLowerCase().includes(lowered),
      false,
      `Forbidden word found in component: ${word}`,
    );
    assert.equal(
      page.toLowerCase().includes(lowered),
      false,
      `Forbidden word found in page: ${word}`,
    );
  }

  const forbiddenCodepoints = [
    0x2713, 0x2717, 0x2718, 0x2714, 0x26a0, 0x25cf, 0x25b2, 0x25d0, 0x25a0,
    0x25cb, 0x2192, 0x2190, 0x2191, 0x2193, 0x2605, 0x2606, 0x25bc,
  ];
  for (const codepoint of forbiddenCodepoints) {
    const symbol = String.fromCodePoint(codepoint);
    assert.equal(
      component.includes(symbol),
      false,
      `Forbidden symbol U+${codepoint.toString(16)} found in component`,
    );
    assert.equal(
      page.includes(symbol),
      false,
      `Forbidden symbol U+${codepoint.toString(16)} found in page`,
    );
  }

  const emojiRegex = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
  assert.equal(emojiRegex.test(component), false);
  assert.equal(emojiRegex.test(page), false);
});
