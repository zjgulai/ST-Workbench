from __future__ import annotations

from typing import Any, Literal

SourceState = Literal["live", "pending_quota", "limited", "broken", "not_built"]
DataMode = Literal["offline_fixture", "snapshot_archive", "live"]
SampleStatus = Literal["sufficient", "insufficient", "unmeasured"]


def determine_sample_status(
    sample_n: int | None,
    min_n: int,
    source_state: SourceState,
) -> SampleStatus:
    if sample_n is None or (sample_n == 0 and source_state == "not_built"):
        return "unmeasured"
    if sample_n < min_n:
        return "insufficient"
    return "sufficient"


def build_evidence_boundary(
    *,
    source_state: SourceState,
    data_mode: DataMode,
    sample_n: int | None,
    min_n: int,
    window: str,
    caveats: list[str],
    basis: str = "",
    observed_at: str | None = None,
    ttl_days: int = 14,
    is_stale: bool = False,
) -> dict[str, Any]:
    sample_status = determine_sample_status(sample_n, min_n, source_state)
    return {
        "source_state": source_state,
        "data_mode": data_mode,
        "provenance_mode": data_mode,
        "sample_n": sample_n,
        "min_n": min_n,
        "window": window,
        "caveats": list(caveats),
        "sample": {
            "n": sample_n,
            "min_n": min_n,
            "sample_status": sample_status,
            "basis": basis,
        },
        "freshness": {
            "observed_at": observed_at,
            "ttl_days": ttl_days,
            "is_stale": is_stale,
        },
        "limitations": list(caveats),
    }
