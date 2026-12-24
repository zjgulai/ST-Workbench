"""Ensure customer-facing draft and seed copy stays free of internal jargon."""

from __future__ import annotations

import ast
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest

from data_intelligence_hub.services.trend_workbench_drafts import (
    _build_approval_checklist,
    _build_disclosure_checks,
    build_identity_draft_payload,
)

BANNED_VISIBLE_TERMS = (
    "G7",
    "FC-01",
    "话题雷达",
    "离线夹具",
    "metric_rows",
    "7 要素",
    "snapshot_only",
    "abi_migtest",
    "双身份",
    "多身份",
    "拍板",
    "NFC",
    "canonical_id",
)

SOURCE_BANNED_TERMS = (
    "G7",
    "Pre-G7",
    "离线",
    "话题雷达",
    "metric_rows",
    "FC-01",
    "7 要素",
    "snapshot_only",
    "abi_migtest",
    "双身份",
    "多身份",
    "拍板",
    "NFC",
    "受限快照",
    "灰度",
)


def _visible_strings(value: Any) -> list[str]:
    if isinstance(value, dict):
        strings: list[str] = []
        for key, item in value.items():
            if key in {"id", "anchor_id", "source_id", "source_type"}:
                continue
            strings.extend(_visible_strings(item))
        return strings
    if isinstance(value, list | tuple):
        return [text for item in value for text in _visible_strings(item)]
    return [value] if isinstance(value, str) else []


def _assert_plain_copy(value: Any) -> None:
    visible_text = "\n".join(_visible_strings(value))
    for term in BANNED_VISIBLE_TERMS:
        assert term not in visible_text, f"visible copy contains {term!r}"


@pytest.mark.parametrize(
    ("country_code", "disclosure"),
    [
        ("DE", "Anzeige / Werbung"),
        ("FR", "Collaboration commerciale"),
        ("UK", "Ad / Gifted partnership"),
        ("IT", "Pubblicità"),
        ("ES", "Publicidad"),
        ("PL", "Współpraca reklamowa"),
        ("NL", "Advertentie / Betaalde samenwerking"),
        (None, "Paid partnership / Sponsored"),
    ],
)
def test_localized_draft_payload_has_plain_visible_copy(
    country_code: str | None,
    disclosure: str,
) -> None:
    profile = SimpleNamespace(
        id=UUID("00000000-0000-0000-0000-000000000001"),
        product_name="Milchpumpe",
        sub_category="吸奶器",
        audience=["Berufstätige Mütter"],
        pain_points=["zu wenig Zeit zum Abpumpen"],
        scenarios=["Nachtfütterung"],
        selling_points=["leise"],
        product_attributes=["Doppelpumpe"],
    )
    brief = {
        "id": "brief-1",
        "title": "夜间哺乳真实使用记录",
        "country_code": country_code,
        "hook_three_seconds": "夜间时间不够用",
        "trend_signal_summary": "标签样本与评论内容相互印证",
    }
    payload = build_identity_draft_payload(
        brief=brief,
        profile=profile,  # type: ignore[arg-type]
        hashtags=["#StillenMama", "#Milchpumpe"],
        voc_records=[
            {
                "canonical_id": "abi_migtest",
                "pain_mechanism_criterion": "夜间吸奶时间紧张",
                "reusable_hook_3s": "记录真实使用感受",
            }
        ],
        viral_cluster={
            "cluster": {
                "cluster_id": "F8",
                "name": "真实使用过程",
                "definition": "展示问题、使用过程和个人感受",
            }
        },
        country_code=country_code,
    )

    _assert_plain_copy(payload)
    assert payload["koc_script"]["commercial_disclosure"] == disclosure
    assert payload["official_script"]["commercial_disclosure"] == disclosure
    assert payload["embedded_hashtags"] == ["#StillenMama", "#Milchpumpe"]


def test_review_copy_is_plain_while_contract_ids_stay_stable() -> None:
    checks = _build_disclosure_checks(
        profile=None,
        localized="Ad / Gifted partnership",
        country="UK",
    )
    checklist = _build_approval_checklist("Ad / Gifted partnership")

    _assert_plain_copy(checks)
    _assert_plain_copy(checklist)
    assert [item["id"] for item in checks] == [
        "g7_blocked_sentiment_excluded",
        "commercial_disclosure_isolated",
        "fact_anchor_locked",
        "non_medical_safety_boundary",
        "fc_forbidden_conclusions_guard",
        "no_auto_publish",
    ]
    assert [item["id"] for item in checklist] == [
        "native_oral_proofread",
        "local_disclosure_placed",
        "fact_anchor_verified",
        "safety_and_g7_guard",
    ]
    assert "Ad / Gifted partnership" in checklist[1]["label"]


def test_source_string_literals_contain_no_internal_jargon() -> None:
    api_root = Path(__file__).resolve().parents[2]
    source_paths = (
        api_root
        / "src/data_intelligence_hub/services/trend_workbench_drafts.py",
        api_root / "src/data_intelligence_hub/scripts/seed_topic_radar.py",
    )
    for source_path in source_paths:
        tree = ast.parse(source_path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Constant) or not isinstance(node.value, str):
                continue
            for term in SOURCE_BANNED_TERMS:
                assert term not in node.value, (
                    f"{source_path.name}:{node.lineno} contains {term!r}"
                )
