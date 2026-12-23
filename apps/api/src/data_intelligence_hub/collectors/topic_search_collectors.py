"""Instagram / YouTube / TikTok 话题与关键词检索采集器。

三个平台各自一个 collector_type，全部继承同一套 ``BaseCollector`` 契约：
- 配置校验（空白词、非法语种/品类/词类拦截）；
- 通过 ``TopicDataProvider`` 取数（默认离线确定性夹具）；
- 每条候选话题落为一条 ``CollectorRawRecord``，保留平台口径原始指标字典。
"""

from __future__ import annotations

import unicodedata
from typing import Any

from data_intelligence_hub.collectors.base import (
    BaseCollector,
    CollectionResult,
    CollectorError,
    CollectorRawRecord,
    CollectorTestResult,
    collector_log,
    require_text,
)
from data_intelligence_hub.collectors.topic_providers import (
    TopicProviderNotFoundError,
    TopicSearchQuery,
    get_topic_provider,
)
from data_intelligence_hub.services.topic_radar_metrics import (
    extract_platform_metrics,
    normalize_topic_key,
    platform_metric_spec,
)
from data_intelligence_hub.topic_radar_constants import (
    CATEGORY_LINES,
    SUPPORTED_LOCALES,
    WORD_TYPES,
    topic_record_type,
)

_TOPIC_SCHEMA_VERSION = "topic_radar.v1"
_DEFAULT_MAX_RESULTS = 8
_MIN_MAX_RESULTS = 1
_MAX_MAX_RESULTS = 30


class _BaseTopicSearchCollector(BaseCollector):
    platform: str
    collector_type: str
    allow_empty = False
    min_expected_records = 1

    def validate_config(self) -> dict[str, Any]:
        raw_keyword = require_text(self.config, "keyword")
        keyword = unicodedata.normalize("NFC", raw_keyword).strip()
        if not keyword:
            raise CollectorError("Collector config field is required: keyword")
        # 校验规范化键非空，同时不改变原生词条本身。
        try:
            normalize_topic_key(keyword)
        except ValueError as exc:
            raise CollectorError("keyword must not contain only '#' characters") from exc

        locale = self.config.get("locale", "UK-en")
        if not isinstance(locale, str) or locale not in SUPPORTED_LOCALES:
            raise CollectorError(
                f"locale must be one of {', '.join(SUPPORTED_LOCALES)}"
            )
        category_line = self.config.get("category_line", "beauty")
        if not isinstance(category_line, str) or category_line not in CATEGORY_LINES:
            raise CollectorError(
                f"category_line must be one of {', '.join(CATEGORY_LINES)}"
            )
        word_type = self.config.get("word_type", "product")
        if not isinstance(word_type, str) or word_type not in WORD_TYPES:
            raise CollectorError(f"word_type must be one of {', '.join(WORD_TYPES)}")

        max_results = self.config.get("max_results", _DEFAULT_MAX_RESULTS)
        if (
            isinstance(max_results, bool)
            or not isinstance(max_results, int)
            or not _MIN_MAX_RESULTS <= max_results <= _MAX_MAX_RESULTS
        ):
            raise CollectorError(
                f"max_results must be an integer between {_MIN_MAX_RESULTS} and "
                f"{_MAX_MAX_RESULTS}"
            )

        snapshot_version = self.config.get("snapshot_version", 0)
        if (
            isinstance(snapshot_version, bool)
            or not isinstance(snapshot_version, int)
            or not 0 <= snapshot_version <= 10_000
        ):
            raise CollectorError(
                "snapshot_version must be an integer between 0 and 10000"
            )

        provider_name = self.config.get("provider", "offline")
        if not isinstance(provider_name, str) or not provider_name.strip():
            raise CollectorError("provider must be a non-empty string")

        top_n = self.config.get("top_n", 20)
        if (
            isinstance(top_n, bool)
            or not isinstance(top_n, int)
            or not 1 <= top_n <= 200
        ):
            raise CollectorError("top_n must be an integer between 1 and 200")

        return {
            "platform": self.platform,
            "keyword": keyword,
            "locale": locale,
            "category_line": category_line,
            "word_type": word_type,
            "max_results": max_results,
            "snapshot_version": snapshot_version,
            "provider": provider_name.strip(),
            "top_n": top_n,
        }

    async def test(self) -> CollectorTestResult:
        config = self.validate_config()
        return CollectorTestResult(
            status="ok",
            message=(
                f"{self.platform} topic search config is valid "
                f"(locale={config['locale']}, mode=deterministic fixture)."
            ),
            logs=[
                collector_log(
                    "collector_tested",
                    f"{self.platform} topic search collector is ready.",
                )
            ],
        )

    async def collect(self) -> CollectionResult:
        config = self.validate_config()
        try:
            provider = get_topic_provider(config["provider"])
        except TopicProviderNotFoundError as exc:
            raise CollectorError(str(exc)) from exc

        query = TopicSearchQuery(
            platform=self.platform,
            keyword=config["keyword"],
            locale=config["locale"],
            category_line=config["category_line"],
            word_type=config["word_type"],
            max_results=config["max_results"],
            snapshot_version=config["snapshot_version"],
            top_n=config["top_n"],
        )
        try:
            candidates = await provider.search(query)
        except ValueError as exc:
            raise CollectorError(str(exc)) from exc

        spec = platform_metric_spec(self.platform)
        raw_records: list[CollectorRawRecord] = []
        for candidate in candidates:
            metrics = extract_platform_metrics(self.platform, candidate.raw_metrics)
            content: dict[str, Any] = {
                "schema_version": _TOPIC_SCHEMA_VERSION,
                "provider": provider.name,
                "platform": self.platform,
                "locale": config["locale"],
                "category_line": config["category_line"],
                "word_type": config["word_type"],
                "query_keyword": config["keyword"],
                "keyword": candidate.keyword,
                "normalized_key": candidate.normalized_key,
                "is_seed_keyword": candidate.is_seed_keyword,
                "rank": candidate.rank,
                "snapshot_version": config["snapshot_version"],
                "max_results": config["max_results"],
                "data_origin": candidate.data_origin,
                "volume_caliber_note": candidate.volume_caliber_note,
                "sample_posts": list(candidate.sample_posts),
                "primary_metric": {
                    "field": spec["primary"]["field"],
                    "value": metrics.primary_volume,
                    "unit": metrics.primary_unit,
                },
                "secondary_metric": {
                    "field": spec["secondary"]["field"],
                    "value": metrics.secondary_volume,
                    "unit": metrics.secondary_unit,
                },
                "heat_score": metrics.heat_score,
                "raw_metrics": metrics.raw_metrics,
            }
            raw_records.append(
                CollectorRawRecord(
                    record_type=topic_record_type(self.platform),
                    source_url=None,
                    content=content,
                )
            )

        return CollectionResult(
            raw_records=raw_records,
            logs=[
                collector_log(
                    "topic_search_collected",
                    (
                        f"{self.platform} collected {len(raw_records)} topic records "
                        f"for locale={config['locale']}."
                    ),
                )
            ],
            errors=[],
        )


class InstagramTopicSearchCollector(_BaseTopicSearchCollector):
    platform = "instagram"
    collector_type = "instagram_topic_search"
    allow_empty = False


class YoutubeTopicSearchCollector(_BaseTopicSearchCollector):
    platform = "youtube"
    collector_type = "youtube_topic_search"
    allow_empty = False


class TiktokTopicSearchCollector(_BaseTopicSearchCollector):
    platform = "tiktok"
    collector_type = "tiktok_topic_search"
    allow_empty = False


# 显式导出类与平台映射，供 registry 与测试引用。
TOPIC_SEARCH_COLLECTORS = (
    InstagramTopicSearchCollector,
    YoutubeTopicSearchCollector,
    TiktokTopicSearchCollector,
)
