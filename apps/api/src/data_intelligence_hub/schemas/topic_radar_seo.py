"""Compatibility re-exports for SEO request/response schemas.

Single source of truth lives in ``schemas.topic_radar``; keeping this module as
pure aliases prevents route/service drift.
"""

from __future__ import annotations

from data_intelligence_hub.schemas.topic_radar import (
    SeoKeywordCandidate,
    SeoKeywordCommitCandidate,
    SeoKeywordCommitRequest,
    SeoKeywordCommitResponse,
    SeoKeywordParseRequest,
    SeoKeywordParseResponse,
)

__all__ = [
    "SeoKeywordCandidate",
    "SeoKeywordCommitCandidate",
    "SeoKeywordCommitRequest",
    "SeoKeywordCommitResponse",
    "SeoKeywordParseRequest",
    "SeoKeywordParseResponse",
]
