from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import Any, Protocol, cast

import pytest

from data_intelligence_hub.topic_radar_constants import (
    LEGACY_076_PRODUCT_LINES_MAP,
    PRODUCT_LINES_MAP,
)

MIGRATION_PATH = (
    Path(__file__).parents[2]
    / "alembic"
    / "versions"
    / "202612240076_seo_mapping_and_product_lines.py"
)


class FakeResult:
    def __init__(self, rows: list[tuple[object, object]]) -> None:
        self._rows = rows

    def fetchall(self) -> list[tuple[object, object]]:
        return self._rows


class FakeConnection:
    def __init__(self, rows: list[tuple[object, object]]) -> None:
        self.rows = rows
        self.updates: list[tuple[str, dict[str, object]]] = []
        self.other: list[str] = []

    def execute(self, statement: Any, params: dict[str, object] | None = None) -> FakeResult:
        sql = str(statement)
        if sql.lstrip().upper().startswith("SELECT"):
            return FakeResult(self.rows)
        merged = dict(statement.compile().params)
        if params:
            merged.update(params)
        if sql.lstrip().upper().startswith("UPDATE"):
            self.updates.append((sql, merged))
        else:
            self.other.append(sql)
        return FakeResult([])


class RecordingOp:
    def __init__(self, rows: list[tuple[object, object]]) -> None:
        self.connection = FakeConnection(rows)
        self.calls: list[tuple[str, tuple[object, ...], dict[str, object]]] = []

    def add_column(self, *args: object, **kwargs: object) -> None:
        self.calls.append(("add_column", args, kwargs))

    def drop_column(self, *args: object, **kwargs: object) -> None:
        self.calls.append(("drop_column", args, kwargs))

    def execute(self, *args: object, **kwargs: object) -> None:
        self.calls.append(("execute", args, kwargs))

    def get_bind(self) -> FakeConnection:
        return self.connection


class MigrationModule(Protocol):
    revision: str
    down_revision: str | None
    _CATEGORY_TO_PRODUCT_LINE: dict[str, str]
    op: object

    def _resolve_product_line(self, categories_raw: object) -> str | None: ...

    def upgrade(self) -> None: ...

    def downgrade(self) -> None: ...


def _load_migration() -> MigrationModule:
    spec = importlib.util.spec_from_file_location("seo_product_lines", MIGRATION_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return cast(MigrationModule, module)


def test_revision_076_stays_linear_and_does_not_renumber() -> None:
    module = _load_migration()
    assert module.revision == "202612240076"
    assert module.down_revision == "202612230075"


def test_mapping_matches_the_repository_canonical_product_line_map() -> None:
    module = _load_migration()
    assert module._CATEGORY_TO_PRODUCT_LINE == LEGACY_076_PRODUCT_LINES_MAP
    assert module._CATEGORY_TO_PRODUCT_LINE.items() <= PRODUCT_LINES_MAP.items()


@pytest.mark.parametrize(("category", "expected"), sorted(LEGACY_076_PRODUCT_LINES_MAP.items()))
def test_known_categories_and_aliases_backfill_the_canonical_line(
    category: str, expected: str
) -> None:
    module = _load_migration()
    assert module._resolve_product_line([category]) == expected
    assert module._resolve_product_line(tuple([category])) == expected
    assert module._resolve_product_line(json.dumps([category], ensure_ascii=False)) == expected
    assert module._resolve_product_line([f"  {category}  "]) == expected


@pytest.mark.parametrize(
    "categories_raw",
    [
        None,
        "",
        "   ",
        "[]",
        "null",
        "NULL",
        "not-json",
        [],
        [""],
        ["   "],
        [None],
        [{"name": "吸奶器"}],
        ["未知品类"],
        ["餐具清洗机"],
        json.dumps([]),
        json.dumps(["未知品类"], ensure_ascii=False),
        json.dumps({"category": "吸奶器"}, ensure_ascii=False),
        json.dumps("吸奶器", ensure_ascii=False),
        123,
        True,
    ],
)
def test_unknown_empty_or_non_list_categories_stay_null(categories_raw: object) -> None:
    module = _load_migration()
    assert module._resolve_product_line(categories_raw) is None


@pytest.mark.parametrize(
    ("categories_raw", "expected"),
    [
        (["未知品类", "奶瓶清洗机"], "喂养(P0)"),
        (["", "未知品类", "婴儿背带"], "家纺与出行(P1)"),
        (["餐具清洗机", "孕妇枕"], "家纺与出行(P1)"),
        ([None, {"name": "未知"}, "吸奶器"], "吸奶器(P0)"),
        ([123, True, "暖奶器"], "喂养(P0)"),
        (["吸奶器", "暖奶器"], "吸奶器(P0)"),
        (json.dumps(["未知品类", "婴儿推车"], ensure_ascii=False), "家纺与出行(P1)"),
    ],
)
def test_mixed_categories_pick_first_known_entry_and_ignore_others(
    categories_raw: object, expected: str
) -> None:
    module = _load_migration()
    assert module._resolve_product_line(categories_raw) == expected


def test_upgrade_backfills_only_known_rows_and_leaves_unknown_rows_null() -> None:
    module = _load_migration()
    rows: list[tuple[object, object]] = [
        ("row-unknown", ["未知品类"]),
        ("row-empty", []),
        ("row-mixed", ["未知品类", "奶瓶清洗机"]),
        ("row-known", ["婴儿推车"]),
        ("row-non-list", {"category": "吸奶器"}),
    ]
    recorder = RecordingOp(rows)
    module.op = recorder

    module.upgrade()

    assert [name for name, _, _ in recorder.calls] == ["add_column"] * 4
    assert [args[0] for _, args, _ in recorder.calls] == ["topic_radar_items"] * 4
    assert [cast(Any, args[1]).name for _, args, _ in recorder.calls] == [
        "product_line",
        "sub_scenario",
        "english_ref",
        "seo_seed_keyword",
    ]
    assert all(cast(Any, args[1]).nullable is True for _, args, _ in recorder.calls)

    assert len(recorder.connection.updates) == 2
    updated = {
        cast(str, params["row_id"]): cast(str, params["line"])
        for _, params in recorder.connection.updates
    }
    assert updated == {
        "row-mixed": "喂养(P0)",
        "row-known": "家纺与出行(P1)",
    }
    assert all(
        sql
        == "UPDATE topic_radar_items SET product_line = :line WHERE id = :row_id"
        for sql, _ in recorder.connection.updates
    )
    assert recorder.connection.other == []


def test_upgrade_has_no_default_product_line_fallback_statement() -> None:
    module = _load_migration()
    recorder = RecordingOp([("row-unknown", ["未知品类"])])
    module.op = recorder

    module.upgrade()

    assert recorder.connection.updates == []
    assert recorder.calls == [call for call in recorder.calls if call[0] == "add_column"]


def test_downgrade_drops_only_the_four_new_columns() -> None:
    module = _load_migration()
    recorder = RecordingOp([])
    module.op = recorder

    module.downgrade()

    assert [name for name, _, _ in recorder.calls] == ["drop_column"] * 4
    assert [args[1] for _, args, _ in recorder.calls] == [
        "seo_seed_keyword",
        "english_ref",
        "sub_scenario",
        "product_line",
    ]
    assert recorder.connection.updates == []
    assert recorder.connection.other == []
