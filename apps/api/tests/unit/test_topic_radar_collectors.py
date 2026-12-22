from __future__ import annotations

import pytest

from data_intelligence_hub.collectors.base import CollectorError
from data_intelligence_hub.collectors.outbound_policy import execution_kind
from data_intelligence_hub.collectors.registry import COLLECTOR_REGISTRY, build_collector
from data_intelligence_hub.collectors.topic_providers import (
    TopicProviderNotFoundError,
    TopicSearchQuery,
    get_topic_provider,
    register_topic_provider,
)
from data_intelligence_hub.collectors.topic_search_collectors import (
    InstagramTopicSearchCollector,
    TiktokTopicSearchCollector,
    YoutubeTopicSearchCollector,
)
from data_intelligence_hub.services.topic_radar_metrics import extract_platform_metrics
from data_intelligence_hub.topic_radar_constants import (
    PLATFORM_METRIC_SPECS,
    SUPPORTED_LOCALES,
)

ENDPOINTS = {
    "instagram": "instagram_topic_search",
    "youtube": "youtube_topic_search",
    "tiktok": "tiktok_topic_search",
}

COLLECTORS = {
    "instagram": InstagramTopicSearchCollector,
    "youtube": YoutubeTopicSearchCollector,
    "tiktok": TiktokTopicSearchCollector,
}

REQUIRED_RAW_FIELDS = {
    "instagram": {"post_count", "avg_likes", "avg_comments", "recent_7d_posts"},
    "youtube": {"view_count", "video_count", "avg_likes", "avg_comments"},
    "tiktok": {"view_count", "publish_count", "avg_likes", "avg_shares"},
}


def test_topic_search_collectors_are_registered_and_offline() -> None:
    for platform, collector_type in ENDPOINTS.items():
        assert COLLECTOR_REGISTRY[collector_type] is COLLECTORS[platform]
        assert execution_kind(collector_type) == "offline"


def test_build_collector_returns_typed_platform_collector() -> None:
    collector = build_collector(
        "instagram_topic_search",
        {"keyword": "Haarpflege", "locale": "DE-de"},
    )
    assert isinstance(collector, InstagramTopicSearchCollector)


@pytest.mark.parametrize("platform", list(ENDPOINTS))
def test_collector_validates_config(platform: str) -> None:
    collector_cls = COLLECTORS[platform]
    with pytest.raises(CollectorError):
        collector_cls({"keyword": "   "}).validate_config()
    with pytest.raises(CollectorError):
        collector_cls({"keyword": "Haarpflege", "locale": "US-en"}).validate_config()
    with pytest.raises(CollectorError):
        collector_cls({"keyword": "Haarpflege", "category_line": "unknown"}).validate_config()
    with pytest.raises(CollectorError):
        collector_cls({"keyword": "Haarpflege", "word_type": "unknown"}).validate_config()
    with pytest.raises(CollectorError):
        collector_cls({"keyword": "Haarpflege", "max_results": 0}).validate_config()
    with pytest.raises(CollectorError):
        collector_cls({"keyword": "#", "locale": "DE-de"}).validate_config()


@pytest.mark.asyncio
@pytest.mark.parametrize("platform", list(ENDPOINTS))
async def test_collector_collects_deterministic_platform_metrics(platform: str) -> None:
    config = {
        "keyword": "Haarpflege",
        "locale": "DE-de",
        "category_line": "beauty",
        "word_type": "product",
        "max_results": 8,
    }
    collector = COLLECTORS[platform](config)
    test_result = await collector.test()
    assert test_result.status == "ok"

    first = await collector.collect()
    second = await collector.collect()
    assert first.errors == []
    assert len(first.raw_records) == 8
    assert [record.content for record in first.raw_records] == [
        record.content for record in second.raw_records
    ]

    spec = PLATFORM_METRIC_SPECS[platform]
    normalized_keys: set[str] = set()
    for record in first.raw_records:
        assert record.record_type == f"topic_radar_{platform}"
        content = record.content
        assert isinstance(content, dict)
        assert content["platform"] == platform
        assert content["locale"] == "DE-de"
        assert content["category_line"] == "beauty"
        assert content["word_type"] == "product"
        assert content["primary_metric"]["field"] == spec["primary"]["field"]
        assert content["primary_metric"]["unit"] == spec["primary"]["unit"]
        assert content["secondary_metric"]["field"] == spec["secondary"]["field"]
        assert content["secondary_metric"]["unit"] == spec["secondary"]["unit"]
        raw_metrics = content["raw_metrics"]
        assert isinstance(raw_metrics, dict)
        assert REQUIRED_RAW_FIELDS[platform] <= set(raw_metrics)
        metrics = extract_platform_metrics(platform, raw_metrics)
        assert metrics.primary_volume == content["primary_metric"]["value"]
        assert metrics.secondary_volume == content["secondary_metric"]["value"]
        assert 0.0 <= content["heat_score"] <= 100.0
        normalized_keys.add(str(content["normalized_key"]))

    # 夹具故意包含大小写/无 # 变体，用于验证去重合并。
    assert len(normalized_keys) < len(first.raw_records)
    assert "haarpflege" in normalized_keys


@pytest.mark.asyncio
async def test_collector_supports_all_locales_and_native_characters() -> None:
    for locale in SUPPORTED_LOCALES:
        collector = YoutubeTopicSearchCollector(
            {
                "keyword": "Sérum visage",
                "locale": locale,
                "category_line": "beauty",
                "word_type": "product",
                "max_results": 4,
            }
        )
        result = await collector.collect()
        assert len(result.raw_records) == 4
        content = result.raw_records[0].content
        assert isinstance(content, dict)
        assert content["locale"] == locale
        assert "#" in str(content["keyword"])


@pytest.mark.asyncio
async def test_pluggable_provider_boundary() -> None:
    class CustomProvider:
        name = "custom_test_provider"

        async def search(self, query: TopicSearchQuery):
            from data_intelligence_hub.collectors.topic_providers import TopicCandidate
            from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key

            return [
                TopicCandidate(
                    platform=query.platform,
                    locale=query.locale,
                    category_line=query.category_line,
                    word_type=query.word_type,
                    query_keyword=query.keyword,
                    keyword="#FromProvider",
                    normalized_key=normalize_topic_key("#FromProvider"),
                    raw_metrics={
                        "view_count": 12_000,
                        "video_count": 30,
                        "avg_likes": 100,
                        "avg_comments": 10,
                    },
                    rank=1,
                    is_seed_keyword=True,
                )
            ]

    register_topic_provider("custom_test_provider", CustomProvider)
    assert isinstance(get_topic_provider("custom_test_provider"), CustomProvider)
    collector = YoutubeTopicSearchCollector(
        {
            "keyword": "Haarpflege",
            "locale": "DE-de",
            "provider": "custom_test_provider",
        }
    )
    result = await collector.collect()
    assert len(result.raw_records) == 1
    content = result.raw_records[0].content
    assert isinstance(content, dict)
    assert content["keyword"] == "#FromProvider"

    with pytest.raises(TopicProviderNotFoundError):
        get_topic_provider("missing_provider")
    with pytest.raises(CollectorError):
        await TiktokTopicSearchCollector(
            {"keyword": "Haarpflege", "provider": "missing_provider"}
        ).collect()
