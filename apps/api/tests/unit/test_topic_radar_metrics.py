from __future__ import annotations

import unicodedata

import pytest

from data_intelligence_hub.services.topic_radar_metrics import (
    TopicMetricError,
    compute_heat_score,
    extract_platform_metrics,
    normalize_native_text,
    normalize_topic_key,
)


def test_normalize_topic_key_merges_hash_case_and_whitespace() -> None:
    assert normalize_topic_key("#Haarpflege") == "haarpflege"
    assert normalize_topic_key("haarpflege") == "haarpflege"
    assert normalize_topic_key("  #HAARPFLEGE  ") == "haarpflege"
    assert normalize_topic_key("## Cuidado   Capilar ") == "cuidado capilar"


def test_normalize_topic_key_preserves_multilingual_diacritics() -> None:
    assert normalize_topic_key("#Schönheitspflege") == "schönheitspflege"
    assert normalize_topic_key("Straße") == "straße"
    assert normalize_topic_key("Crème Brûlée") == "crème brûlée"
    assert normalize_topic_key("Niño") == "niño"
    assert normalize_topic_key("Garçon") == "garçon"
    assert normalize_topic_key("Perché") == "perché"
    assert normalize_topic_key("#Übermäßig") == "übermäßig"


def test_normalize_topic_key_uses_unicode_nfc() -> None:
    decomposed = unicodedata.normalize("NFD", "Café")
    composed = unicodedata.normalize("NFC", "Café")
    assert decomposed != composed
    assert normalize_topic_key(decomposed) == normalize_topic_key(composed) == "café"
    assert normalize_native_text(decomposed) == composed


def test_normalize_topic_key_rejects_blank_and_hash_only() -> None:
    for value in ("", "   ", "#", "###  "):
        with pytest.raises(ValueError):
            normalize_topic_key(value)


def test_compute_heat_score_bounds_and_monotonicity() -> None:
    zero = compute_heat_score("instagram", 0, 0)
    assert zero == 0.0
    low = compute_heat_score("instagram", 1_000, 100)
    mid = compute_heat_score("instagram", 500_000, 10_000)
    high = compute_heat_score("instagram", 10_000_000, 100_000)
    assert 0.0 <= low < mid < high <= 100.0
    assert compute_heat_score("tiktok", 10**15, 10**15) == 100.0


@pytest.mark.parametrize(
    ("platform", "raw_metrics", "expected"),
    [
        (
            "instagram",
            {
                "post_count": 12_000,
                "avg_likes": 300,
                "avg_comments": 50,
                "recent_7d_posts": 120,
            },
            ("posts", "interactions", 12_000, 350),
        ),
        (
            "youtube",
            {
                "view_count": 80_000,
                "video_count": 42,
                "avg_likes": 900,
                "avg_comments": 30,
            },
            ("videos", "views", 42, 80_000),
        ),
        (
            "tiktok",
            {
                "view_count": 900_000,
                "publish_count": 77,
                "avg_likes": 5_000,
                "avg_shares": 300,
            },
            ("views", "videos", 900_000, 77),
        ),
    ],
)
def test_extract_platform_metrics_matches_stats_caliber_table(
    platform: str,
    raw_metrics: dict[str, int],
    expected: tuple[str, str, int, int],
) -> None:
    metrics = extract_platform_metrics(platform, raw_metrics)
    primary_unit, secondary_unit, primary_volume, secondary_volume = expected
    assert metrics.primary_unit == primary_unit
    assert metrics.secondary_unit == secondary_unit
    assert metrics.primary_volume == primary_volume
    assert metrics.secondary_volume == secondary_volume
    assert 0.0 <= metrics.heat_score <= 100.0
    assert metrics.raw_metrics == raw_metrics


def test_extract_platform_metrics_rejects_missing_required_fields() -> None:
    with pytest.raises(TopicMetricError):
        extract_platform_metrics("instagram", {"post_count": 10})
    with pytest.raises(TopicMetricError):
        extract_platform_metrics("youtube", {"video_count": 10})
    with pytest.raises(TopicMetricError):
        extract_platform_metrics("youtube", {"view_count": 10})
    with pytest.raises(TopicMetricError):
        extract_platform_metrics("unknown", {})
