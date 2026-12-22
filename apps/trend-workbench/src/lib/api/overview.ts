import { fetchProviderStatus, type ProviderStatusResponse } from "./providers";
import {
  fetchTopicRadarItems,
  fetchTopicRadarMeta,
  type TopicRadarItemList,
  type TopicRadarMeta,
} from "./topic-radar";

export type OverviewProbes = Readonly<{
  meta: TopicRadarMeta;
  items: TopicRadarItemList;
  providers: ProviderStatusResponse;
}>;

/** /overview 并行只读探针：元数据、工作区 Top N 话题条目、Provider 可用度摘要。 */
export async function fetchOverviewProbes(): Promise<OverviewProbes> {
  const [meta, items, providers] = await Promise.all([
    fetchTopicRadarMeta(),
    fetchTopicRadarItems({ limit: 20 }),
    fetchProviderStatus(),
  ]);
  return { meta, items, providers };
}
