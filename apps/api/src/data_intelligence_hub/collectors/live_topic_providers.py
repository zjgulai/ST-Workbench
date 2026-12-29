"""Phase 2 实网话题 Provider：TikHub / Monid / LiveHybrid。

所有上游调用都走 ``build_live_http_client``（支持显式代理与 MockTransport 注入），
发起前经 ``check_provider_quota`` 做出站策略 + 每日配额/美元预算硬熔断，
结束后写入 ``trend_provider_usage_ledger``。任何情况下都不伪造全网总量：
缺少精确总量时主声量置 0 并在 ``volume_caliber_note`` 明确标注样本窗口口径。
"""

from __future__ import annotations

import re
import time
import unicodedata
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlparse

import httpx

from data_intelligence_hub.collectors.base import CollectorError
from data_intelligence_hub.collectors.tikhub_social import (
    TIKHUB_BASE_URL,
    _extract_items,
    _safe_str,
)
from data_intelligence_hub.collectors.topic_providers import TopicCandidate, TopicSearchQuery
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    build_live_http_client,
    check_provider_quota,
    provider_api_key,
    record_provider_usage,
)
from data_intelligence_hub.services.monid_client import run_monid
from data_intelligence_hub.services.tikhub_transport import (
    call_tikhub_endpoint,
)
from data_intelligence_hub.services.topic_radar_metrics import (
    extract_platform_metrics,
    format_hashtag_display,
    normalize_topic_key,
)
from data_intelligence_hub.topic_radar_constants import locale_to_country

_TIKHUB_TIMEOUT_SECONDS = 30.0
_TIKHUB_LIVE_HEADERS_USER_AGENT = "DataIntelligenceHub-TrendWorkbench/1.0"

_HASHTAG_RE = re.compile(r"#([^\W_][\w]*)", re.UNICODE)
_COMPACT_HASHTAG_STRIP_RE = re.compile(r"[\s\-\u2010-\u2015]+")
_TOKEN_RE = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*", re.UNICODE)
_NUMBER_RE = re.compile(r"\d+(?:[\s\u00a0\u202f\u2009.,'’]\d+)*")

_KNOWN_MONID_COSTS_USD: dict[tuple[str, str], float] = {
    ("everyinfra", "/instagram/hashtag_search"): 0.000556,
    ("mrscraper", "/tiktok/hashtag"): 0.001,
    ("litescrape", "/youtube/search"): 0.00015,
}

_TIKHUB_USER_INFO_PATH = "/api/v1/tikhub/user/get_user_info"
_TIKHUB_USER_INFO_FALLBACK_PATH = "/api/v1/user/get_user_info"

_SUFFIX_MULTIPLIERS: tuple[tuple[str, float], ...] = tuple(
    sorted(
        {
            "milliards": 1_000_000_000.0,
            "milliard": 1_000_000_000.0,
            "billions": 1_000_000_000.0,
            "billion": 1_000_000_000.0,
            "millions": 1_000_000.0,
            "million": 1_000_000.0,
            "millones": 1_000_000.0,
            "millón": 1_000_000.0,
            "milionów": 1_000_000.0,
            "milioni": 1_000_000.0,
            "miliony": 1_000_000.0,
            "milion": 1_000_000.0,
            "mrd": 1_000_000_000.0,
            "mio": 1_000_000.0,
            "mln": 1_000_000.0,
            "mil": 1_000.0,
            "mille": 1_000.0,
            "tys": 1_000.0,
            "tsd": 1_000.0,
            "bn": 1_000_000_000.0,
            "b": 1_000_000_000.0,
            "m": 1_000_000.0,
            "k": 1_000.0,
        }.items(),
        key=lambda item: len(item[0]),
        reverse=True,
    )
)


@dataclass(frozen=True)
class TikHubBridgeResult:
    ok: bool
    data: dict[str, Any] | None
    http_status: int | None
    error_code: str | None = None


def _unicode_nfc(value: str) -> str:
    return unicodedata.normalize("NFC", value).strip()


def _sanitize_text(value: Any, *, limit: int) -> str:
    if value is None:
        return ""
    text = unicodedata.normalize("NFC", str(value))
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def _heading_keyword(keyword: str) -> str:
    cleaned = _unicode_nfc(keyword)
    while cleaned.startswith("#"):
        cleaned = cleaned[1:].strip()
    return cleaned


def _strip_hash(keyword: str) -> str:
    return _heading_keyword(keyword)


def _sample_limit(query: TopicSearchQuery) -> int:
    raw = int(getattr(query, "top_n", 0) or query.max_results or 8)
    return max(1, min(raw, 20))


def _display_hashtag(raw: str) -> str:
    formatted = format_hashtag_display(raw)
    return "" if formatted == "#" else formatted


def _extract_hashtags(text: str) -> list[str]:
    normalized = unicodedata.normalize("NFC", text or "")
    found: list[str] = []
    seen: set[str] = set()
    for match in _HASHTAG_RE.finditer(normalized):
        tag = f"#{match.group(1)}"
        if len(tag) < 2:
            continue
        try:
            key = normalize_topic_key(tag)
        except ValueError:
            continue
        if key not in seen:
            seen.add(key)
            found.append(tag)
    return found


def _dedupe_hashtags(values: list[str], *, exclude_key: str | None = None) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for raw in values:
        display = _display_hashtag(raw)
        if not display:
            continue
        try:
            key = normalize_topic_key(display)
        except ValueError:
            continue
        if exclude_key is not None and key == exclude_key:
            continue
        if key in seen:
            continue
        seen.add(key)
        result.append(display)
    return result


def _to_int(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return max(0, value)
    if isinstance(value, float):
        return max(0, int(round(value)))
    if isinstance(value, str):
        cleaned = value.strip().replace(",", "").replace(" ", "")
        if not cleaned:
            return None
        try:
            return max(0, int(float(cleaned)))
        except ValueError:
            return None
    return None


def _to_iso_datetime(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        seconds = float(value)
        if seconds > 10_000_000_000:
            seconds /= 1000.0
        try:
            return datetime.fromtimestamp(seconds, tz=UTC).isoformat()
        except (OSError, OverflowError, ValueError):
            return None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            numeric = float(text)
        except ValueError:
            return text[:64]
        return _to_iso_datetime(numeric)
    return None


def _round_avg(values: list[int]) -> int:
    if not values:
        return 0
    return int(round(sum(values) / len(values)))


def _clean_url(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    text = value.strip()
    if not text:
        return ""
    parsed = urlparse(text)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return ""
    return text[:500]


def _sanitize_sample_post(
    *,
    post_id: str,
    title: str,
    author: str,
    url: str,
    like_count: int | None,
    comment_count: int | None,
    view_count: int | None,
    published_at: str | None,
    co_hashtags: list[str],
) -> dict[str, Any]:
    return {
        "id": _sanitize_text(post_id, limit=120),
        "title": _sanitize_text(title, limit=400),
        "author": _sanitize_text(author.lstrip("@"), limit=120),
        "url": _clean_url(url),
        "like_count": max(0, int(like_count or 0)),
        "comment_count": max(0, int(comment_count or 0)),
        "view_count": max(0, int(view_count or 0)),
        "published_at": _to_iso_datetime(published_at),
        "co_hashtags": _dedupe_hashtags(co_hashtags)[:12],
    }


def _recent_sample_posts(posts: list[dict[str, Any]], *, now: datetime | None = None) -> int:
    current = now or datetime.now(UTC)
    cutoff = current - timedelta(days=7)
    count = 0
    for post in posts:
        raw = post.get("published_at")
        if not isinstance(raw, str) or not raw.strip():
            continue
        try:
            parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            continue
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        if parsed >= cutoff:
            count += 1
    return count


def _suffix_multiplier(after: str) -> tuple[float, str]:
    lowered = after.lstrip(" \t\u00a0\u202f\u2009.")
    for suffix, multiplier in _SUFFIX_MULTIPLIERS:
        if lowered.startswith(suffix):
            tail = lowered[len(suffix) :]
            if not tail or not tail[0].isalpha():
                return multiplier, suffix
    return 1.0, ""


def _parse_numeric_token(token: str, *, has_suffix: bool) -> float:
    cleaned = token.replace(" ", "").replace("\u00a0", "").replace("\u202f", "")
    cleaned = cleaned.replace("\u2009", "").replace("'", "").replace("’", "")
    has_dot = "." in cleaned
    has_comma = "," in cleaned
    if has_dot and has_comma:
        last_dot = cleaned.rfind(".")
        last_comma = cleaned.rfind(",")
        decimal_sep = "." if last_dot > last_comma else ","
        thousands_sep = "," if decimal_sep == "." else "."
        integer_part, decimal_part = cleaned.rsplit(decimal_sep, 1)
        integer_part = integer_part.replace(thousands_sep, "")
        if len(decimal_part) <= 2 or has_suffix:
            return float(f"{integer_part or '0'}.{decimal_part}")
        return float(integer_part + decimal_part)
    if has_dot or has_comma:
        sep = "." if has_dot else ","
        parts = cleaned.split(sep)
        if len(parts) == 2:
            left, right = parts
            if len(right) <= 2 and (has_suffix or len(right) != 3):
                return float(f"{left or '0'}.{right}")
            return float((left + right) or "0")
        return float("".join(parts) or "0")
    return float(cleaned or "0")


def parse_view_count_text(raw: Any) -> int | None:
    """解析多语种播放量文本（英文 K/M、德法西意波千分位空格/点号）。"""
    if raw is None:
        return None
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return max(0, int(round(float(raw))))
    if isinstance(raw, dict):
        simple = raw.get("simpleText")
        if isinstance(simple, str):
            raw = simple
        else:
            runs = raw.get("runs")
            if isinstance(runs, list):
                raw = "".join(
                    str(run.get("text") or "")
                    for run in runs
                    if isinstance(run, dict)
                )
            else:
                text = raw.get("text")
                raw = text if isinstance(text, str) else None
    if not isinstance(raw, str):
        return None
    text = unicodedata.normalize("NFC", raw).strip()
    if not text:
        return None
    lowered = text.lower()
    if any(
        phrase in lowered
        for phrase in (
            "no views",
            "0 view",
            "aucune vue",
            "keine aufrufe",
            "sin vistas",
            "nessuna visualizzazione",
            "brak wyświetleń",
        )
    ):
        return 0
    match = _NUMBER_RE.search(text)
    if match is None:
        return None
    token = match.group(0).strip(" .,'’")
    if not token:
        return None
    after = text[match.end() :]
    multiplier, suffix = _suffix_multiplier(after.lower())
    # 如果数字后紧跟普通单词（不是量级后缀），则保留原后缀判定。
    if not suffix:
        multiplier = 1.0
    value = _parse_numeric_token(token, has_suffix=bool(suffix))
    return max(0, int(round(value * multiplier)))


def _tikhub_headers(api_key: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
        "User-Agent": _TIKHUB_LIVE_HEADERS_USER_AGENT,
    }


async def _tikhub_get(
    path: str,
    params: dict[str, Any],
    *,
    operation: str,
    platform: str | None,
    settings: Settings,
) -> TikHubBridgeResult:
    if operation != "probe_balance":
        routed = await call_tikhub_endpoint(
            path,
            method="GET",
            query_params=params,
            platform=platform,
            operation=operation,
            settings=settings,
        )
        bridged_data: dict[str, Any] | None = None
        if routed.ok and routed.payload is not None:
            bridged_data = (
                routed.payload
                if "data" in routed.payload
                else {"code": routed.http_status or 200, "data": routed.payload}
            )
        return TikHubBridgeResult(
            ok=bridged_data is not None,
            data=bridged_data,
            http_status=routed.http_status,
            error_code=routed.error_code,
        )

    api_key = provider_api_key(PROVIDER_TIKHUB, settings)
    if not api_key:
        return TikHubBridgeResult(
            ok=False,
            data=None,
            http_status=None,
            error_code="tikhub_api_key_missing",
        )
    await check_provider_quota(PROVIDER_TIKHUB, settings=settings)
    started = time.perf_counter()
    http_status: int | None = None
    error_code: str | None = None
    data: dict[str, Any] | None = None
    try:
        async with build_live_http_client(
            settings,
            base_url=TIKHUB_BASE_URL,
            headers=_tikhub_headers(api_key),
            timeout=_TIKHUB_TIMEOUT_SECONDS,
        ) as client:
            response = await client.get(
                path,
                params={key: value for key, value in params.items() if value is not None},
            )
        http_status = response.status_code
        if response.status_code != 200:
            error_code = f"http_{response.status_code}"
        else:
            try:
                parsed = response.json()
            except ValueError:
                parsed = None
            if isinstance(parsed, dict):
                data = parsed
            else:
                error_code = "invalid_json"
    except httpx.HTTPError as exc:
        error_code = f"network_error:{exc.__class__.__name__}"[:100]
    latency_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    await record_provider_usage(
        provider=PROVIDER_TIKHUB,
        operation=operation,
        platform=platform,
        endpoint=path,
        http_status=http_status,
        succeeded=data is not None,
        cost_usd=0.0,
        latency_ms=latency_ms,
        error_code=error_code,
    )
    return TikHubBridgeResult(
        ok=data is not None,
        data=data,
        http_status=http_status,
        error_code=error_code,
    )


def _deep_find_values(node: Any, keys: tuple[str, ...]) -> list[Any]:
    found: list[Any] = []
    if isinstance(node, dict):
        for key in keys:
            if key in node and node[key] is not None:
                found.append(node[key])
        for value in node.values():
            if isinstance(value, (dict, list)):
                found.extend(_deep_find_values(value, keys))
    elif isinstance(node, list):
        for value in node:
            if isinstance(value, (dict, list)):
                found.extend(_deep_find_values(value, keys))
    return found


def _deep_find_dicts(node: Any, predicate: Any) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    if isinstance(node, dict):
        if predicate(node):
            found.append(node)
        for value in node.values():
            if isinstance(value, (dict, list)):
                found.extend(_deep_find_dicts(value, predicate))
    elif isinstance(node, list):
        for value in node:
            if isinstance(value, (dict, list)):
                found.extend(_deep_find_dicts(value, predicate))
    return found


def _parse_everyinfra_hashtag_output(
    output: Any,
    seed_key: str | None = None,
) -> tuple[int | None, list[str]]:
    """解析 EveryInfra ``/instagram/hashtag_search`` 输出。

    真实输出按行给出 ``rank / name / post_count``；只有行名与查询词根完全匹配时
    才采用其 ``post_count`` 作为全网精确总帖数，其余行作为同根关联标签，避免把
    联想词或单页条数误标成主词全网总量。
    """
    exact_post_count: int | None = None
    related: list[str] = []
    count_keys = (
        "post_count",
        "postCount",
        "posts_count",
        "postsCount",
        "media_count",
        "mediaCount",
        "total_post_count",
        "totalPostCount",
    )
    name_keys = ("name", "hashtag", "keyword", "tag", "title", "query", "text")
    rows = _deep_find_dicts(
        output,
        lambda node: any(key in node for key in count_keys),
    )
    seen_rows: set[str] = set()
    for row in rows:
        row_count: int | None = None
        for key in count_keys:
            row_count = _to_int(row.get(key))
            if row_count is not None:
                break
        if row_count is None:
            continue
        row_name = ""
        for key in name_keys:
            raw_name = row.get(key)
            if isinstance(raw_name, str) and raw_name.strip():
                row_name = raw_name.strip()
                break
        if row_name:
            display = _display_hashtag(row_name)
            if not display:
                continue
            try:
                key = normalize_topic_key(display)
            except ValueError:
                continue
            marker = f"{key}:{row_count}"
            if marker in seen_rows:
                continue
            seen_rows.add(marker)
            if seed_key is not None and key == seed_key:
                if exact_post_count is None:
                    exact_post_count = row_count
            else:
                related.append(display)
        elif exact_post_count is None:
            # 兼容直接返回 {"post_count": 54321} 的轻量包装响应。
            exact_post_count = row_count

    for value in _deep_find_values(
        output,
        (
            "related_tags",
            "relatedTags",
            "related_hashtags",
            "relatedHashtags",
            "similar_hashtags",
            "similarHashtags",
            "suggested_hashtags",
            "suggestedHashtags",
        ),
    ):
        if not isinstance(value, list):
            continue
        for item in value:
            if isinstance(item, str):
                related.append(_display_hashtag(item))
            elif isinstance(item, dict):
                name = (
                    item.get("name")
                    or item.get("tag")
                    or item.get("hashtag")
                    or item.get("keyword")
                    or item.get("text")
                )
                if isinstance(name, str):
                    related.append(_display_hashtag(name))
    return exact_post_count, _dedupe_hashtags(related)


def _extract_caption(item: dict[str, Any]) -> str:
    caption = item.get("caption")
    if isinstance(caption, dict):
        text = caption.get("text")
        return str(text) if text else ""
    if isinstance(caption, str):
        return caption
    for key in ("text", "desc", "title", "description", "captionText", "caption_text"):
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return ""


def _instagram_post_counts(item: dict[str, Any]) -> tuple[int, int, int]:
    likes = _to_int(item.get("like_count"))
    if likes is None:
        edge_likes = item.get("edge_liked_by")
        if isinstance(edge_likes, dict):
            likes = _to_int(edge_likes.get("count"))
    if likes is None:
        likes_obj = item.get("likes")
        if isinstance(likes_obj, dict):
            likes = _to_int(likes_obj.get("count"))
    if likes is None:
        likes = _to_int(item.get("likesCount") or item.get("likes_count"))

    comments = _to_int(item.get("comment_count"))
    if comments is None:
        edge_comments = item.get("edge_media_to_comment")
        if isinstance(edge_comments, dict):
            comments = _to_int(edge_comments.get("count"))
    if comments is None:
        comments_obj = item.get("comments")
        if isinstance(comments_obj, dict):
            comments = _to_int(comments_obj.get("count"))
    if comments is None:
        comments = _to_int(item.get("commentsCount") or item.get("comments_count"))

    views = _to_int(
        item.get("view_count")
        or item.get("video_view_count")
        or item.get("play_count")
        or item.get("viewCount")
        or item.get("videoPlayCount")
    )
    return likes or 0, comments or 0, views or 0


@dataclass(frozen=True)
class _SampleItem:
    post: dict[str, Any]
    hashtags: list[str]
    hashtag_keys: frozenset[str]
    likes: int
    comments: int
    views: int
    shares: int = 0


def _parse_instagram_items(
    data: dict[str, Any],
    *,
    seed_key: str,
    limit: int,
) -> list[_SampleItem]:
    raw_items = _extract_items(data, "instagram")
    if not raw_items:
        raw_items = _deep_find_dicts(
            data,
            lambda node: (
                any(key in node for key in ("id", "pk", "shortcode", "code"))
                and any(
                    key in node
                    for key in ("caption", "like_count", "edge_liked_by", "user", "owner")
                )
            ),
        )
    samples: list[_SampleItem] = []
    seen_ids: set[str] = set()
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        raw_id = item.get("id") or item.get("pk") or item.get("shortcode") or item.get("code")
        if raw_id is None:
            continue
        post_id = _sanitize_text(raw_id, limit=120)
        if not post_id or post_id in seen_ids:
            continue
        seen_ids.add(post_id)
        shortcode = _safe_str(item.get("shortcode") or item.get("code")) or post_id
        caption = _extract_caption(item)
        user_raw = item.get("user")
        user: dict[str, Any] = user_raw if isinstance(user_raw, dict) else {}
        owner_raw = item.get("owner")
        owner: dict[str, Any] = owner_raw if isinstance(owner_raw, dict) else {}
        author = (
            _safe_str(
                user.get("username")
                or owner.get("username")
                or item.get("username")
                or item.get("ownerUsername")
                or item.get("author")
            )
            or ""
        )
        url = _clean_url(
            item.get("url")
            or item.get("permalink")
            or (
                f"https://www.instagram.com/p/{shortcode}/"
                if shortcode
                else f"https://www.instagram.com/{author}/"
                if author
                else ""
            )
        )
        likes, comments, views = _instagram_post_counts(item)
        raw_hashtags: list[str] = []
        raw_hashtags.extend(_extract_hashtags(caption))
        for extra in item.get("hashtags") or []:
            if isinstance(extra, str):
                raw_hashtags.append(_display_hashtag(extra))
            elif isinstance(extra, dict):
                name = extra.get("name") or extra.get("tag") or extra.get("text")
                if isinstance(name, str):
                    raw_hashtags.append(_display_hashtag(name))
        hashtags = _dedupe_hashtags(raw_hashtags)
        hashtag_keys = frozenset(normalize_topic_key(tag) for tag in hashtags)
        published_at = _to_iso_datetime(
            item.get("taken_at")
            or item.get("taken_at_timestamp")
            or item.get("timestamp")
            or item.get("published_at")
            or item.get("date")
        )
        co_hashtags = [tag for tag in hashtags if normalize_topic_key(tag) != seed_key]
        post = _sanitize_sample_post(
            post_id=post_id,
            title=caption,
            author=author,
            url=url,
            like_count=likes,
            comment_count=comments,
            view_count=views,
            published_at=published_at,
            co_hashtags=co_hashtags,
        )
        samples.append(
            _SampleItem(
                post=post,
                hashtags=hashtags,
                hashtag_keys=hashtag_keys,
                likes=likes,
                comments=comments,
                views=views,
            )
        )
        if len(samples) >= limit:
            break
    return samples


def _parse_ig_apify_output(
    output: Any,
    *,
    seed_key: str,
    limit: int,
) -> list[_SampleItem]:
    raw_items: list[dict[str, Any]] = []
    if isinstance(output, list):
        raw_items = [item for item in output if isinstance(item, dict)]
    elif isinstance(output, dict):
        raw_items = _extract_items(output, "instagram")
        if not raw_items:
            for key in ("items", "results", "posts", "data"):
                value = output.get(key)
                if isinstance(value, list):
                    raw_items.extend(
                        item for item in value if isinstance(item, dict)
                    )
                    break
        if not raw_items:
            raw_items = _deep_find_dicts(
                output,
                lambda node: (
                    "caption" in node
                    or "captionText" in node
                    or "caption_text" in node
                ),
            )
    wrapped = {"data": {"items": raw_items}}
    return _parse_instagram_items(wrapped, seed_key=seed_key, limit=min(limit, 10))


def _extract_tiktok_raw_items(data: dict[str, Any]) -> list[dict[str, Any]]:
    items = _extract_items(data, "tiktok")
    result: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        if isinstance(item.get("aweme_info"), dict):
            result.append(item["aweme_info"])
        else:
            result.append(item)
    if not result:
        result = _deep_find_dicts(
            data,
            lambda node: isinstance(node.get("aweme_id"), str)
            and isinstance(node.get("statistics"), dict),
        )
    return result


def _challenge_match_key(value: Any) -> str:
    """TikTok 挑战名宽容匹配键：NFC + 去重音 + 去空白/前导 # + 小写。"""
    text = unicodedata.normalize("NFC", str(value or "")).strip()
    while text.startswith("#"):
        text = text[1:].strip()
    decomposed = unicodedata.normalize("NFKD", text)
    char_map: dict[str, str | int | None] = {
        "ł": "l",
        "Ł": "l",
        "ø": "o",
        "Ø": "o",
        "đ": "d",
        "Đ": "d",
    }
    folded = "".join(
        ch for ch in decomposed if not unicodedata.combining(ch)
    ).translate(str.maketrans(char_map))
    return re.sub(r"\s+", "", folded).lower()


def _tiktok_challenge_entries(item: dict[str, Any]) -> list[tuple[str, str]]:
    entries: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()

    def append_entry(raw_name: Any, raw_cid: Any) -> None:
        if not isinstance(raw_name, str) or not raw_name.strip():
            return
        display = _display_hashtag(raw_name)
        if not display:
            return
        cid = str(raw_cid).strip() if raw_cid not in (None, "") else ""
        marker = (_challenge_match_key(display), cid)
        if marker in seen:
            return
        seen.add(marker)
        entries.append((display, cid))

    challenges = item.get("cha_list")
    if isinstance(challenges, list):
        for challenge in challenges:
            if not isinstance(challenge, dict):
                continue
            name = (
                challenge.get("cha_name")
                or challenge.get("challenge_name")
                or challenge.get("hashtag_name")
                or challenge.get("title")
                or challenge.get("name")
            )
            cid = (
                challenge.get("cid")
                or challenge.get("ch_id")
                or challenge.get("hashtag_id")
                or challenge.get("challenge_id")
                or challenge.get("id")
            )
            append_entry(name, cid)

    # TikTok 搜索结果常只在 text_extra 里携带 hashtag_name / hashtag_id。
    text_extra = item.get("text_extra")
    if isinstance(text_extra, list):
        for extra in text_extra:
            if not isinstance(extra, dict):
                continue
            name = extra.get("hashtag_name")
            if not isinstance(name, str) or not name.strip():
                continue
            cid = (
                extra.get("hashtag_id")
                or extra.get("cid")
                or extra.get("ch_id")
                or extra.get("challenge_id")
            )
            append_entry(name, cid)

    # 兜底进入各版本可能出现的 challenges 字段。
    fallback_challenges = item.get("challenges")
    if isinstance(fallback_challenges, list):
        for challenge in fallback_challenges:
            if not isinstance(challenge, dict):
                continue
            name = (
                challenge.get("cha_name")
                or challenge.get("challenge_name")
                or challenge.get("hashtag_name")
                or challenge.get("title")
                or challenge.get("name")
            )
            cid = (
                challenge.get("cid")
                or challenge.get("ch_id")
                or challenge.get("hashtag_id")
                or challenge.get("challenge_id")
                or challenge.get("id")
            )
            append_entry(name, cid)
    return entries


def _find_tiktok_challenge_cid(items: list[dict[str, Any]], seed_key: str) -> str | None:
    target_key = _challenge_match_key(seed_key)
    for item in items:
        for display, cid in _tiktok_challenge_entries(item):
            if not cid:
                continue
            try:
                normalized = normalize_topic_key(display)
            except ValueError:
                normalized = ""
            if normalized == seed_key or _challenge_match_key(display) == target_key:
                return cid
    return None


def _parse_tiktok_samples(
    items: list[dict[str, Any]],
    *,
    seed_key: str,
    limit: int,
) -> list[_SampleItem]:
    samples: list[_SampleItem] = []
    seen: set[str] = set()
    for item in items:
        video_id = _safe_str(item.get("aweme_id") or item.get("id"))
        if not video_id or video_id in seen:
            continue
        seen.add(video_id)
        desc = str(item.get("desc") or item.get("text") or "")
        author_raw = item.get("author")
        author: dict[str, Any] = author_raw if isinstance(author_raw, dict) else {}
        author_handle = (
            _safe_str(author.get("unique_id") or author.get("uniqueId")) or ""
        )
        author_name = (
            author_handle
            or _safe_str(author.get("nickname") or author.get("nickName"))
            or ""
        )
        stats_raw = item.get("statistics") or item.get("stats")
        stats: dict[str, Any] = stats_raw if isinstance(stats_raw, dict) else {}
        likes = _to_int(
            stats.get("digg_count")
            or stats.get("diggCount")
            or stats.get("like_count")
            or stats.get("likeCount")
            or item.get("diggCount")
            or item.get("digg_count")
            or item.get("likesCount")
            or item.get("likeCount")
        ) or 0
        comments = _to_int(
            stats.get("comment_count")
            or stats.get("commentCount")
            or item.get("commentCount")
            or item.get("commentsCount")
        ) or 0
        views = _to_int(
            stats.get("play_count")
            or stats.get("playCount")
            or item.get("playCount")
            or item.get("play_count")
            or item.get("viewCount")
            or item.get("views")
        ) or 0
        shares = _to_int(
            stats.get("share_count")
            or stats.get("shareCount")
            or item.get("shareCount")
            or item.get("sharesCount")
        ) or 0
        raw_hashtags: list[str] = []
        for display, _cid in _tiktok_challenge_entries(item):
            raw_hashtags.append(display)
        raw_hashtags.extend(_extract_hashtags(desc))
        hashtags = _dedupe_hashtags(raw_hashtags)
        hashtag_keys = frozenset(normalize_topic_key(tag) for tag in hashtags)
        co_hashtags = [tag for tag in hashtags if normalize_topic_key(tag) != seed_key]
        published_at = _to_iso_datetime(
            item.get("create_time") or item.get("createTime")
        )
        url = _clean_url(
            item.get("web_video_url")
            or item.get("share_url")
            or (
                f"https://www.tiktok.com/@{author_handle}/video/{video_id}"
                if author_handle
                else f"https://www.tiktok.com/video/{video_id}"
            )
        )
        post = _sanitize_sample_post(
            post_id=video_id,
            title=desc,
            author=author_name,
            url=url,
            like_count=likes,
            comment_count=comments,
            view_count=views,
            published_at=published_at,
            co_hashtags=co_hashtags,
        )
        samples.append(
            _SampleItem(
                post=post,
                hashtags=hashtags,
                hashtag_keys=hashtag_keys,
                likes=likes,
                comments=comments,
                views=views,
                shares=shares,
            )
        )
        if len(samples) >= limit:
            break
    return samples


def _extract_tiktok_detail_counts(output: Any) -> tuple[int | None, int | None]:
    view_count: int | None = None
    use_count: int | None = None
    if isinstance(output, dict):
        data = output.get("data")
        if isinstance(data, dict):
            ch_info = data.get("ch_info")
            if isinstance(ch_info, dict):
                view_count = _to_int(
                    ch_info.get("view_count") or ch_info.get("viewCount")
                )
                use_count = _to_int(
                    ch_info.get("use_count") or ch_info.get("useCount")
                )
        if view_count is None:
            ch_infos = _deep_find_dicts(
                output,
                lambda node: "view_count" in node or "viewCount" in node,
            )
            for info in ch_infos:
                view_count = _to_int(info.get("view_count") or info.get("viewCount"))
                if view_count is not None:
                    use_count = _to_int(
                        info.get("use_count")
                        or info.get("useCount")
                        or info.get("video_count")
                    )
                    break
    return view_count, use_count


def _parse_monid_tiktok_output(
    output: Any,
    *,
    seed_key: str,
    limit: int,
) -> tuple[int | None, int | None, list[_SampleItem]]:
    view_count: int | None = None
    use_count: int | None = None
    view_keys = ("view_count", "viewCount", "play_count", "playCount", "views")
    count_keys = (
        "use_count",
        "useCount",
        "publish_count",
        "publishCount",
        "video_count",
        "videoCount",
        "post_count",
        "postCount",
    )
    summary_dicts = _deep_find_dicts(
        output,
        lambda node: (
            any(key in node for key in view_keys)
            and any(key in node for key in count_keys)
        ),
    )
    if not summary_dicts:
        summary_dicts = _deep_find_dicts(
            output,
            lambda node: any(key in node for key in (*view_keys, *count_keys)),
        )
    for info in summary_dicts:
        if view_count is None:
            for key in view_keys:
                parsed = _to_int(info.get(key))
                if parsed is not None:
                    view_count = parsed
                    break
        if use_count is None:
            for key in count_keys:
                parsed = _to_int(info.get(key))
                if parsed is not None:
                    use_count = parsed
                    break
        if view_count is not None and use_count is not None:
            break

    raw_items = _extract_tiktok_raw_items(output) if isinstance(output, dict) else []
    if not raw_items and isinstance(output, list):
        raw_items = [item for item in output if isinstance(item, dict)]
    if not raw_items:
        raw_items = _deep_find_dicts(
            output,
            lambda node: (
                "aweme_id" in node
                or (
                    "id" in node
                    and any(
                        key in node
                        for key in (
                            "desc",
                            "text",
                            "statistics",
                            "stats",
                            "playCount",
                            "diggCount",
                            "video",
                        )
                    )
                )
            ),
        )
    samples = _parse_tiktok_samples(raw_items, seed_key=seed_key, limit=limit)
    return view_count, use_count, samples


def _iter_youtube_video_dicts(node: Any) -> list[dict[str, Any]]:
    found = _deep_find_dicts(
        node,
        lambda item: (
            "videoId" in item
            or "videoRenderer" in item
            or "videoWithContextRenderer" in item
            or "lockupViewModel" in item
            or (
                isinstance(item.get("title"), (str, dict))
                and any(
                    key in item
                    for key in (
                        "viewCountText",
                        "view_count",
                        "viewCount",
                        "views",
                        "video_id",
                    )
                )
            )
        ),
    )
    videos: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in found:
        candidate = item
        for wrapper_key in (
            "videoRenderer",
            "videoWithContextRenderer",
            "lockupViewModel",
            "compactVideoRenderer",
        ):
            renderer = item.get(wrapper_key)
            if isinstance(renderer, dict):
                candidate = renderer
                break
        video_id = _safe_str(
            candidate.get("videoId")
            or candidate.get("video_id")
            or candidate.get("contentId")
            or candidate.get("id")
        )
        key = video_id or _sanitize_text(candidate.get("title"), limit=200)
        if not key or key in seen:
            continue
        seen.add(key)
        videos.append(candidate)
    return videos


def _youtube_text(value: Any) -> str:
    if isinstance(value, str):
        return _sanitize_text(value, limit=400)
    if isinstance(value, dict):
        simple = value.get("simpleText")
        if isinstance(simple, str):
            return _sanitize_text(simple, limit=400)
        runs = value.get("runs")
        if isinstance(runs, list):
            return _sanitize_text(
                "".join(
                    str(run.get("text") or "")
                    for run in runs
                    if isinstance(run, dict)
                ),
                limit=400,
            )
        text = value.get("text")
        if isinstance(text, str):
            return _sanitize_text(text, limit=400)
    return ""


def _youtube_view_count(item: dict[str, Any]) -> int | None:
    for key in ("viewCountText", "viewCount", "view_count", "viewsCount", "views"):
        if key in item and item[key] is not None:
            parsed = parse_view_count_text(item[key])
            if parsed is not None:
                return parsed
    stats = item.get("statistics")
    if isinstance(stats, dict):
        for key in ("viewCount", "view_count"):
            parsed = parse_view_count_text(stats.get(key))
            if parsed is not None:
                return parsed
    return None


def _parse_youtube_items(
    items: list[dict[str, Any]],
    *,
    seed_key: str,
    limit: int,
) -> list[_SampleItem]:
    samples: list[_SampleItem] = []
    seen: set[str] = set()
    for item in items:
        video_id = _safe_str(
            item.get("videoId") or item.get("video_id") or item.get("id")
        ) or ""
        title = (
            _youtube_text(item.get("title"))
            or _sanitize_text(item.get("text") or item.get("name"), limit=400)
        )
        key = video_id or title
        if not key or key in seen:
            continue
        seen.add(key)
        author = (
            _youtube_text(item.get("ownerText") or item.get("longBylineText"))
            or _youtube_text(item.get("channelTitle") or item.get("channel"))
            or _sanitize_text(item.get("author") or item.get("channel_name"), limit=120)
        )
        views = _youtube_view_count(item) or 0
        likes = parse_view_count_text(
            item.get("likeCountText")
            or item.get("likeCount")
            or item.get("like_count")
        )
        comments = parse_view_count_text(
            item.get("commentCountText")
            or item.get("commentCount")
            or item.get("comment_count")
        )
        raw_hashtags = _extract_hashtags(title)
        description_text = _youtube_text(
            item.get("description") or item.get("snippet") or item.get("descriptionSnippet")
        )
        raw_hashtags.extend(_extract_hashtags(description_text))
        for extra in item.get("hashtags") or []:
            if isinstance(extra, str):
                raw_hashtags.append(_display_hashtag(extra))
        hashtags = _dedupe_hashtags(raw_hashtags)
        hashtag_keys = frozenset(normalize_topic_key(tag) for tag in hashtags)
        co_hashtags = [tag for tag in hashtags if normalize_topic_key(tag) != seed_key]
        published_at = (
            _to_iso_datetime(
                item.get("published_at")
                or item.get("publishedAt")
                or item.get("publishedTime")
                or item.get("publishDate")
            )
            or _youtube_text(item.get("publishedTimeText"))
            or None
        )
        raw_url = _clean_url(
            item.get("url")
            or item.get("link")
            or (
                f"https://www.youtube.com/watch?v={video_id}"
                if video_id
                else ""
            )
        )
        post = _sanitize_sample_post(
            post_id=video_id or _sanitize_text(title, limit=80),
            title=title,
            author=author,
            url=raw_url,
            like_count=likes,
            comment_count=comments,
            view_count=views,
            published_at=published_at,
            co_hashtags=co_hashtags,
        )
        samples.append(
            _SampleItem(
                post=post,
                hashtags=hashtags,
                hashtag_keys=hashtag_keys,
                likes=likes or 0,
                comments=comments or 0,
                views=views,
            )
        )
        if len(samples) >= limit:
            break
    return samples


def _tiktok_region(locale: str) -> str:
    try:
        country = locale_to_country(locale)
    except ValueError:
        country = locale.split("-")[-1].upper() if "-" in locale else "US"
    mapping = {
        "UK": "GB",
        "Global": "US",
        "NL": "NL",
        "FR": "FR",
        "DE": "DE",
        "IT": "IT",
        "ES": "ES",
        "PL": "PL",
    }
    return mapping.get(country, "US")


def _youtube_locale_params(locale: str) -> tuple[str, str]:
    """返回 TikHub / Litescrape YouTube 搜索所需的 (language_code, country_code)。"""
    raw = (locale or "Global").strip()
    normalized_map = {
        "UK-en": "en-GB",
        "FR-fr": "fr-FR",
        "DE-de": "de-DE",
        "ES-es": "es-ES",
        "IT-it": "it-IT",
        "PL-pl": "pl-PL",
        "NL-nl": "nl-NL",
    }
    language = normalized_map.get(raw, raw)
    if language == "Global":
        language = "en-US"
    try:
        country = locale_to_country(locale)
    except ValueError:
        country = language.split("-")[-1].upper() if "-" in language else "US"
    country = {"UK": "GB", "Global": "US"}.get(country, country)
    return language, country


def _seed_metrics_candidate(
    *,
    query: TopicSearchQuery,
    keyword: str,
    raw_metrics: dict[str, Any],
    data_origin: str,
    volume_caliber_note: str | None,
    sample_posts: list[dict[str, Any]],
    rank: int = 1,
    is_seed_keyword: bool = True,
) -> TopicCandidate:
    extract_platform_metrics(query.platform, raw_metrics)
    return TopicCandidate(
        platform=query.platform,
        locale=query.locale,
        category_line=query.category_line,
        word_type=query.word_type,
        query_keyword=query.keyword,
        keyword=_unicode_nfc(keyword),
        normalized_key=normalize_topic_key(keyword),
        raw_metrics=raw_metrics,
        rank=rank,
        is_seed_keyword=is_seed_keyword,
        data_origin=data_origin,
        volume_caliber_note=volume_caliber_note,
        sample_posts=sample_posts,
    )


class _BaseLiveTopicProvider:
    name: str
    data_origin: str
    allow_tikhub: bool
    allow_monid: bool

    async def search(self, query: TopicSearchQuery) -> list[TopicCandidate]:
        if query.platform == "instagram":
            return await self._search_instagram(query)
        if query.platform == "tiktok":
            return await self._search_tiktok(query)
        if query.platform == "youtube":
            return await self._search_youtube(query)
        raise ValueError(f"unsupported platform: {query.platform}")

    async def _search_instagram(self, query: TopicSearchQuery) -> list[TopicCandidate]:
        settings = get_settings()
        keyword = _unicode_nfc(query.keyword)
        search_term = _strip_hash(keyword)
        compact_stem = _COMPACT_HASHTAG_STRIP_RE.sub("", search_term) or search_term
        seed_key = normalize_topic_key(keyword)
        compact_seed_key = normalize_topic_key(compact_stem)
        sample_limit = _sample_limit(query)
        tikhub_key = (
            provider_api_key(PROVIDER_TIKHUB, settings) if self.allow_tikhub else ""
        )
        monid_key = (
            provider_api_key(PROVIDER_MONID, settings) if self.allow_monid else ""
        )
        if not tikhub_key and not monid_key:
            raise CollectorError("live_provider_keys_missing: 未配置 TikHub 或 Monid 密钥")

        exact_post_count: int | None = None
        related_monid: list[str] = []
        samples: list[_SampleItem] = []
        engines_used: list[str] = []
        tikhub_ok = False

        if monid_key:
            monid_result = await run_monid(
                "everyinfra",
                "/instagram/hashtag_search",
                operation="instagram_hashtag_search",
                body={"keyword": compact_stem},
                platform="instagram",
                estimated_cost_usd=_KNOWN_MONID_COSTS_USD[
                    ("everyinfra", "/instagram/hashtag_search")
                ],
                settings=settings,
            )
            if monid_result.ok:
                engines_used.append("monid")
                exact_post_count, related_monid = _parse_everyinfra_hashtag_output(
                    monid_result.output,
                    seed_key=compact_seed_key,
                )

        if tikhub_key:
            tikhub_result = await _tikhub_get(
                "/api/v1/instagram/v2/general_search",
                {"keyword": compact_stem},
                operation="instagram_search",
                platform="instagram",
                settings=settings,
            )
            if tikhub_result.ok and tikhub_result.data is not None:
                samples = _parse_instagram_items(
                    tikhub_result.data,
                    seed_key=compact_seed_key,
                    limit=sample_limit,
                )
                tikhub_ok = bool(samples)
                if samples:
                    engines_used.append("tikhub")

        if (
            self.allow_tikhub
            and not samples
            and monid_key
            and not tikhub_ok
        ):
            apify_result = await run_monid(
                "apify",
                "/apify/instagram-hashtag-scraper",
                operation="instagram_apify_hashtag_fallback",
                body={
                    "hashtags": [compact_stem],
                    "resultsLimit": min(sample_limit, 10),
                },
                platform="instagram",
                estimated_cost_usd=0.02,
                settings=settings,
            )
            if apify_result.ok:
                samples = _parse_ig_apify_output(
                    apify_result.output,
                    seed_key=compact_seed_key,
                    limit=min(sample_limit, 10),
                )
                if samples:
                    engines_used.append("monid_apify")

        if not samples and exact_post_count is None and not related_monid:
            raise CollectorError(
                "instagram_live_unavailable: Monid 与 TikHub 均未返回可用 Instagram 数据"
            )

        avg_likes = _round_avg([sample.likes for sample in samples])
        avg_comments = _round_avg([sample.comments for sample in samples])
        sample_posts = [sample.post for sample in samples]
        raw_metrics: dict[str, Any] = {
            "post_count": int(exact_post_count) if exact_post_count is not None else 0,
            "avg_likes": avg_likes,
            "avg_comments": avg_comments,
            "recent_7d_posts": _recent_sample_posts(sample_posts),
            "sample_count": len(samples),
        }
        if exact_post_count is not None and samples:
            caliber_note = "Instagram 官方话题总帖数口径（含近期样本）"
        elif exact_post_count is not None:
            caliber_note = "Instagram 官方话题总帖数口径"
        elif samples:
            caliber_note = (
                f"近期搜索样本窗口口径（{len(samples)} 条，未获取平台总帖数）"
            )
        else:
            caliber_note = "近期样本窗口口径（未获取平台总帖数）"

        candidates: list[TopicCandidate] = [
            _seed_metrics_candidate(
                query=query,
                keyword=keyword,
                raw_metrics=raw_metrics,
                data_origin=self.data_origin,
                volume_caliber_note=caliber_note,
                sample_posts=sample_posts,
            )
        ]

        if query.max_results > 1:
            co_counts: Counter[str] = Counter()
            co_display: dict[str, str] = {}
            for sample in samples:
                for display in _dedupe_hashtags(
                    [tag for tag in sample.post["co_hashtags"]],
                    exclude_key=compact_seed_key,
                ):
                    key = normalize_topic_key(display)
                    co_counts[key] += 1
                    co_display.setdefault(key, display)
            ordered_related: list[tuple[str, str]] = []
            seen_related: set[str] = {seed_key, compact_seed_key}
            for key, _count in co_counts.most_common():
                if key in seen_related:
                    continue
                seen_related.add(key)
                ordered_related.append((key, co_display[key]))
            for display in related_monid:
                try:
                    key = normalize_topic_key(display)
                except ValueError:
                    continue
                if key in seen_related:
                    continue
                seen_related.add(key)
                ordered_related.append((key, display))

            for idx, (rel_key, display) in enumerate(
                ordered_related[: max(0, query.max_results - 1)],
                start=2,
            ):
                subset = [s for s in samples if rel_key in s.hashtag_keys]
                subset_posts = [sample.post for sample in subset]
                if subset:
                    rel_metrics: dict[str, Any] = {
                        "post_count": 0,
                        "avg_likes": _round_avg([sample.likes for sample in subset]),
                        "avg_comments": _round_avg(
                            [sample.comments for sample in subset]
                        ),
                        "recent_7d_posts": _recent_sample_posts(subset_posts),
                        "sample_count": len(subset),
                    }
                    rel_note = (
                        f"共现话题样本窗口口径（{len(subset)} 条，未获取平台总帖数）"
                    )
                else:
                    rel_metrics = {
                        "post_count": 0,
                        "avg_likes": 0,
                        "avg_comments": 0,
                        "recent_7d_posts": 0,
                        "sample_count": 0,
                    }
                    rel_note = "关联话题口径（未获取平台总帖数）"
                candidates.append(
                    _seed_metrics_candidate(
                        query=query,
                        keyword=display,
                        raw_metrics=rel_metrics,
                        data_origin=self.data_origin,
                        volume_caliber_note=rel_note,
                        sample_posts=subset_posts,
                        rank=idx,
                        is_seed_keyword=False,
                    )
                )
        return candidates

    async def _search_tiktok(self, query: TopicSearchQuery) -> list[TopicCandidate]:
        settings = get_settings()
        keyword = _unicode_nfc(query.keyword)
        search_term = _strip_hash(keyword)
        seed_key = normalize_topic_key(keyword)
        sample_limit = _sample_limit(query)
        region = _tiktok_region(query.locale)
        tikhub_key = (
            provider_api_key(PROVIDER_TIKHUB, settings) if self.allow_tikhub else ""
        )
        monid_key = (
            provider_api_key(PROVIDER_MONID, settings) if self.allow_monid else ""
        )
        if not tikhub_key and not monid_key:
            raise CollectorError("live_provider_keys_missing: 未配置 TikHub 或 Monid 密钥")

        samples: list[_SampleItem] = []
        tikhub_search_ok = False
        cid: str | None = None
        detail_views: int | None = None
        detail_uses: int | None = None
        detail_engine: str | None = None
        raw_items: list[dict[str, Any]] = []

        if tikhub_key:
            search_res = await _tikhub_get(
                "/api/v1/tiktok/app/v3/fetch_video_search_result",
                {
                    "keyword": search_term,
                    "count": min(sample_limit, 20),
                    "offset": 0,
                    "sort_type": 0,
                    "region": region,
                },
                operation="tiktok_video_search",
                platform="tiktok",
                settings=settings,
            )
            if search_res.ok and search_res.data is not None:
                tikhub_search_ok = True
                raw_items = _extract_tiktok_raw_items(search_res.data)
                samples = _parse_tiktok_samples(
                    raw_items,
                    seed_key=seed_key,
                    limit=sample_limit,
                )
                cid = _find_tiktok_challenge_cid(raw_items, seed_key)

        if tikhub_key and tikhub_search_ok and cid:
            detail_res = await _tikhub_get(
                "/api/v1/tiktok/app/v3/fetch_hashtag_detail",
                {"ch_id": cid, "region": region},
                operation="tiktok_hashtag_detail",
                platform="tiktok",
                settings=settings,
            )
            if detail_res.ok and detail_res.data is not None:
                detail_views, detail_uses = _extract_tiktok_detail_counts(
                    detail_res.data
                )
                if detail_views is not None:
                    detail_engine = "tikhub"

        need_monid_fallback = (
            bool(monid_key)
            and (
                not tikhub_key
                or not tikhub_search_ok
                or cid is None
                or detail_engine is None
            )
        )
        if need_monid_fallback:
            monid_result = await run_monid(
                "mrscraper",
                "/tiktok/hashtag",
                operation="tiktok_hashtag_fallback",
                body={"tag": search_term},
                platform="tiktok",
                estimated_cost_usd=_KNOWN_MONID_COSTS_USD[
                    ("mrscraper", "/tiktok/hashtag")
                ],
                settings=settings,
            )
            if monid_result.ok:
                monid_views, monid_uses, monid_samples = _parse_monid_tiktok_output(
                    monid_result.output,
                    seed_key=seed_key,
                    limit=sample_limit,
                )
                if monid_views is not None:
                    detail_views = monid_views
                    detail_uses = monid_uses
                    detail_engine = "monid"
                if monid_samples:
                    if not samples:
                        samples = monid_samples
                    else:
                        seen_sample_ids = {sample.post["id"] for sample in samples}
                        for sample in monid_samples:
                            if len(samples) >= sample_limit:
                                break
                            if sample.post["id"] in seen_sample_ids:
                                continue
                            seen_sample_ids.add(sample.post["id"])
                            samples.append(sample)

        if not samples and detail_views is None:
            raise CollectorError(
                "tiktok_live_unavailable: TikHub 与 Monid 均未返回可用 TikTok 数据"
            )

        avg_likes = _round_avg([sample.likes for sample in samples])
        avg_shares = _round_avg([sample.shares for sample in samples])
        sample_posts = [sample.post for sample in samples]
        if detail_views is not None:
            publish_count = (
                int(detail_uses)
                if detail_uses is not None
                else (len(samples) if samples else 0)
            )
            caliber_note = (
                "TikTok 官方话题总量口径"
                if detail_engine == "tikhub"
                else "多平台官方话题总量口径"
            )
            raw_metrics = {
                "view_count": int(detail_views),
                "publish_count": publish_count,
                "avg_likes": avg_likes,
                "avg_shares": avg_shares,
                "sample_count": len(samples),
            }
        else:
            raw_metrics = {
                "view_count": sum(sample.views for sample in samples),
                "publish_count": len(samples),
                "avg_likes": avg_likes,
                "avg_shares": avg_shares,
                "sample_count": len(samples),
            }
            caliber_note = (
                f"近期搜索样本窗口口径（{len(samples)} 条，未获取官方话题总量）"
            )
        return [
            _seed_metrics_candidate(
                query=query,
                keyword=keyword,
                raw_metrics=raw_metrics,
                data_origin=self.data_origin,
                volume_caliber_note=caliber_note,
                sample_posts=sample_posts,
            )
        ]

    async def _search_youtube(self, query: TopicSearchQuery) -> list[TopicCandidate]:
        settings = get_settings()
        keyword = _unicode_nfc(query.keyword)
        search_term = _strip_hash(keyword)
        seed_key = normalize_topic_key(keyword)
        sample_limit = _sample_limit(query)
        tikhub_key = (
            provider_api_key(PROVIDER_TIKHUB, settings) if self.allow_tikhub else ""
        )
        monid_key = (
            provider_api_key(PROVIDER_MONID, settings) if self.allow_monid else ""
        )
        if not tikhub_key and not monid_key:
            raise CollectorError("live_provider_keys_missing: 未配置 TikHub 或 Monid 密钥")

        samples: list[_SampleItem] = []
        language_code, country_code = _youtube_locale_params(query.locale)
        if tikhub_key:
            tikhub_result = await _tikhub_get(
                "/api/v1/youtube/web_v2/get_general_search",
                {
                    "search_query": search_term,
                    "language_code": language_code,
                    "country_code": country_code,
                },
                operation="youtube_search",
                platform="youtube",
                settings=settings,
            )
            if tikhub_result.ok and tikhub_result.data is not None:
                videos = _iter_youtube_video_dicts(tikhub_result.data)
                samples = _parse_youtube_items(
                    videos,
                    seed_key=seed_key,
                    limit=sample_limit,
                )

        if not samples and monid_key:
            monid_result = await run_monid(
                "litescrape",
                "/youtube/search",
                operation="youtube_search_fallback",
                query_params={
                    "q": search_term,
                    "hl": language_code,
                    "gl": country_code,
                },
                platform="youtube",
                estimated_cost_usd=_KNOWN_MONID_COSTS_USD[
                    ("litescrape", "/youtube/search")
                ],
                settings=settings,
            )
            if monid_result.ok:
                videos = _iter_youtube_video_dicts(monid_result.output)
                samples = _parse_youtube_items(
                    videos,
                    seed_key=seed_key,
                    limit=sample_limit,
                )

        if not samples:
            raise CollectorError(
                "youtube_live_unavailable: TikHub 与 Monid 均未返回可用 YouTube 搜索样本"
            )

        total_views = sum(sample.views for sample in samples)
        raw_metrics = {
            "view_count": total_views,
            "video_count": len(samples),
            "avg_likes": _round_avg([sample.likes for sample in samples]),
            "avg_comments": _round_avg([sample.comments for sample in samples]),
            "sample_count": len(samples),
        }
        return [
            _seed_metrics_candidate(
                query=query,
                keyword=keyword,
                raw_metrics=raw_metrics,
                data_origin=self.data_origin,
                volume_caliber_note="Top-N 搜索样本累计播放量",
                sample_posts=[sample.post for sample in samples],
            )
        ]


class TikHubTopicDataProvider(_BaseLiveTopicProvider):
    name = "tikhub"
    data_origin = "live_tikhub"
    allow_tikhub = True
    allow_monid = False


class MonidTopicDataProvider(_BaseLiveTopicProvider):
    name = "monid"
    data_origin = "live_monid"
    allow_tikhub = False
    allow_monid = True


class LiveHybridTopicDataProvider(_BaseLiveTopicProvider):
    name = "live_hybrid"
    data_origin = "live_hybrid"
    allow_tikhub = True
    allow_monid = True


async def probe_tikhub_balance(settings: Settings | None = None) -> dict[str, Any]:
    """轻量读取 TikHub ``get_user_info`` 余额，不返回任何账号隐私字段。"""
    resolved = settings or get_settings()
    api_key = provider_api_key(PROVIDER_TIKHUB, resolved)
    if not api_key:
        return {
            "available": False,
            "balance_usd": None,
            "held_usd": None,
            "checked_at": datetime.now(UTC).isoformat(),
            "state": "unconfigured",
        }
    result = await _tikhub_get(
        _TIKHUB_USER_INFO_PATH,
        {},
        operation="probe_balance",
        platform=None,
        settings=resolved,
    )
    if result.ok and result.data is not None:
        balance = _extract_tikhub_balance(result.data)
        return {
            "available": balance is not None,
            "balance_usd": balance,
            "held_usd": None,
            "checked_at": datetime.now(UTC).isoformat(),
            "state": "ok" if balance is not None else "unavailable",
        }
    if result.http_status == 404:
        fallback = await _tikhub_get(
            _TIKHUB_USER_INFO_FALLBACK_PATH,
            {},
            operation="probe_balance",
            platform=None,
            settings=resolved,
        )
        if fallback.ok and fallback.data is not None:
            balance = _extract_tikhub_balance(fallback.data)
            return {
                "available": balance is not None,
                "balance_usd": balance,
                "held_usd": None,
                "checked_at": datetime.now(UTC).isoformat(),
                "state": "ok" if balance is not None else "unavailable",
            }
        return {
            "available": False,
            "balance_usd": None,
            "held_usd": None,
            "checked_at": datetime.now(UTC).isoformat(),
            "state": "error",
            "error_code": fallback.error_code or "tikhub_balance_unavailable",
        }
    return {
        "available": False,
        "balance_usd": None,
        "held_usd": None,
        "checked_at": datetime.now(UTC).isoformat(),
        "state": "error",
        "error_code": result.error_code or "tikhub_balance_unavailable",
    }


def _extract_tikhub_balance(payload: dict[str, Any]) -> float | None:
    balance_keys = (
        "balance",
        "remaining_balance",
        "balance_usd",
        "available_balance",
        "credits",
        "remaining_credit",
        "credit",
    )
    values = _deep_find_values(payload, balance_keys)
    for value in values:
        if isinstance(value, dict):
            for nested_key in balance_keys:
                parsed = _as_balance_number(value.get(nested_key))
                if parsed is not None:
                    return parsed
        parsed = _as_balance_number(value)
        if parsed is not None:
            return parsed
    return None


def _as_balance_number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return round(float(value), 6)
    if isinstance(value, str):
        cleaned = value.strip().replace("$", "").replace(",", "")
        if not cleaned:
            return None
        try:
            return round(float(cleaned), 6)
        except ValueError:
            return None
    return None


__all__ = [
    "LiveHybridTopicDataProvider",
    "MonidTopicDataProvider",
    "TikHubTopicDataProvider",
    "parse_view_count_text",
    "probe_tikhub_balance",
]
