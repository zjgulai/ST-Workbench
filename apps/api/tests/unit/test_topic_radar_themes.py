from __future__ import annotations

from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, cast

from data_intelligence_hub.services.topic_radar_service import (
    generate_exploration_themes,
)

if TYPE_CHECKING:
    from data_intelligence_hub.models.topic_radar import TopicRadarProfile


def _profile(**overrides: object) -> SimpleNamespace:
    """构造 generate_exploration_themes 所需的 duck-typed profile 测试替身。

    显式 cast 仅为 mypy 窄化 SimpleNamespace；运行时不变。
    """
    defaults: dict[str, Any] = {
        "target_locale": "DE-de",
        "category_line": "beauty",
        "product_name": "Haarpflege Serum",
        "audience": ["Frauen über 30"],
        "pain_points": ["trockene Kopfhaut"],
        "scenarios": ["Morgenroutine", "nach dem Sport"],
        "selling_points": ["vegan"],
    }
    defaults.update(cast("dict[str, Any]", overrides))
    return SimpleNamespace(**defaults)


def test_generate_exploration_themes_combines_all_morpheme_dimensions() -> None:
    themes = generate_exploration_themes(
        cast("TopicRadarProfile", _profile())
    )
    dimensions = {theme["dimension"] for theme in themes}
    assert {
        "product_audience",
        "category_audience",
        "product_pain_point",
        "category_pain_point",
        "product_scenario",
        "category_scenario",
        "selling_point_scenario",
    } <= dimensions

    keywords = {theme["keyword"] for theme in themes}
    assert "Haarpflege Serum Frauen über 30" in keywords
    assert "Haarpflege Serum trockene Kopfhaut" in keywords
    assert "Haarpflege Serum Morgenroutine" in keywords
    assert "vegan nach dem Sport" in keywords
    # 品类锚点使用原生语言，而不是翻译成中文或英文。
    assert "Schönheit Frauen über 30" in keywords

    # 主题 key 唯一，词类维度合法。
    assert len({theme["theme_key"] for theme in themes}) == len(themes)
    assert all(theme["locale"] == "DE-de" for theme in themes)
    assert all(theme["category_line"] == "beauty" for theme in themes)


def test_generate_exploration_themes_preserves_french_native_characters() -> None:
    themes = generate_exploration_themes(
        cast(
            "TopicRadarProfile",
            _profile(
                target_locale="FR-fr",
                product_name="Sérum Visage Éclat",
                audience=["peaux sensibles"],
                pain_points=["peau sèche"],
                scenarios=["routine du soir"],
                selling_points=["naturel"],
            ),
        )
    )
    keywords = " | ".join(theme["keyword"] for theme in themes)
    assert "Sérum Visage Éclat peaux sensibles" in keywords
    assert "peau sèche" in keywords
    assert "Beauté peaux sensibles" in keywords
    assert "é" in keywords
