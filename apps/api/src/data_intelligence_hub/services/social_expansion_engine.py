"""社媒原生 v5 双轨扩词引擎（Track A 美国 TK 2 年爆款聚合 + Track B 三平台共现扩词）。

设计约束与五大实证护栏：
- 所有 TikHub 外呼统一走 ``services.tikhub_transport.call_tikhub_endpoint``，绝不直接调用
  ``httpx`` 或跳过 ``live_quota_ledger`` 熔断门禁；
- 护栏 (a) TikTok 3 源 Hashtag 并集（``cha_list`` ∪ ``text_extra`` ∪ ``desc`` 正则）+
  欧洲变音符保留 + 停用词过滤；
- 护栏 (b) TikTok 软地区过滤与语种纯度守卫：仅出现在非目标区泄露视频中的词条隔离至
  ``isolated_variant_candidates``（``needs_market_variant=True``，
  ``discovery_track="cross_market_variant"``），保证原生词优先排序；
- 护栏 (c) Instagram 死链守卫：仅当 ``code`` 非空且非纯数字时构造 permalink，否则置
  ``url=None``，绝不回退数字 ``id``；
- 护栏 (d1/d2) YouTube 多语种 ``viewCountText`` 清洗（含 ``U+202F`` / ``U+00A0`` 与
  多语种量级后缀）+ P0 分层详情补全硬顶 ``min(enrich_yt_p0_top_n, 3)``；
- MC 人工决策保护铁律：幂等更新既有 ``TopicRadarItem`` 时，绝不覆盖 ``status``、
  ``usage_priority``、``auto_update_enabled`` 与非空 ``owner_name``。
"""

from __future__ import annotations

import re
import statistics
import unicodedata
import uuid
from collections import Counter
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    get_daily_usage,
)
from data_intelligence_hub.services.social_scene_inference import (
    INCREMENT_SOURCE_COOCCURRENCE,
    INCREMENT_SOURCE_SCENE_SUPPLEMENT,
    INCREMENT_SOURCE_SEED,
    INCREMENT_SOURCE_TK_2Y,
    extract_supplemental_keywords,
    infer_scenes_from_posts,
    is_domain_relevant_phrase,
)
from data_intelligence_hub.services.tikhub_transport import (
    TikHubTransportResult,
    call_tikhub_endpoint,
    effective_tikhub_transport_state,
)
from data_intelligence_hub.services.topic_radar_metrics import (
    compute_heat_score,
    normalize_topic_key,
)
from data_intelligence_hub.topic_radar_constants import (
    AUTO_COLLECT_PLATFORMS,
    COUNTRY_CODES,
    COUNTRY_LOCALE_MAP,
    DATA_ORIGIN_LIVE_MONID,
    DATA_ORIGIN_LIVE_TIKHUB,
    PASSTHROUGH_BUSINESS_LINES,
    PLATFORM_METRIC_SPECS,
    PRODUCT_LINE_PRIORITY_MAP,
    PRODUCT_LINES,
    SOURCE_TYPE_DIRECT_INPUT,
    classify_cross_domain_viral_noise,
    derive_compact_hashtag,
    ensure_compact_hashtag,
    infer_working_moms_related_product_lines,
    normalize_platform,
    normalize_product_line,
    normalize_scene_tag,
    normalize_sub_category,
    platform_default_stat_caliber,
)

ENDPOINT_TIKTOK_VIDEO_SEARCH = "/api/v1/tiktok/app/v3/fetch_video_search_result"
ENDPOINT_TIKTOK_TRENDS_HASHTAG = "/api/v1/tiktok/ads/get_trends_hashtag_list"
ENDPOINT_INSTAGRAM_GENERAL_SEARCH = "/api/v1/instagram/v2/general_search"
ENDPOINT_YOUTUBE_GENERAL_SEARCH = "/api/v1/youtube/web_v2/get_general_search"
ENDPOINT_YOUTUBE_VIDEO_INFO = "/api/v1/youtube/web_v2/get_video_info"

COST_TIKTOK_SEARCH_USD = 0.001
COST_TIKTOK_TRENDS_USD = 0.001
COST_INSTAGRAM_SEARCH_USD = 0.002
COST_YOUTUBE_SEARCH_USD = 0.001
COST_YOUTUBE_VIDEO_INFO_USD = 0.001
MAX_PROXY_SINGLE_CALL_COST_USD = 0.005

DEFAULT_HASHTAG_STOPWORDS: frozenset[str] = frozenset(
    {
        "fyp",
        "foryou",
        "foryoupage",
        "viral",
        "trending",
        "tiktok",
        "xyzbca",
        "fy",
        "pourtoi",
        "parati",
        "perte",
        "fürdich",
        "furdich",
        "explore",
        "explorepage",
    }
)

_HASHTAG_RE = re.compile(r"#([\w\u00C0-\u024F\u1E00-\u1EFF]+)", re.UNICODE)
_WORD_TOKEN_RE = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)*", re.UNICODE)
_SPACES_RE = re.compile(r"\s+")
_NUMBER_RE = re.compile(r"\d+(?:[\s\u00a0\u202f\u2009.,'’]\d+)*")
_NON_NATIVE_PHRASE_STOPWORDS: frozenset[str] = frozenset(
    {
        "le", "la", "les", "des", "une", "pour", "dans", "avec", "sans", "sur", "par",
        "mon", "ton", "son", "mes", "tes", "ses", "que", "qui", "est", "sont", "comment",
        "bien", "faire", "plus", "tout", "tous", "vos", "nos", "aux", "chez", "pas",
        "the", "and", "for", "with", "from", "that", "this", "your", "how", "best",
        "der", "die", "das", "und", "für", "mit", "eine", "einen", "wie", "bei",
        "del", "los", "las", "una", "con", "para", "como",
        "gli", "della", "delle", "per", "come", "che",
        "dla", "jak", "nie", "jest", "oraz", "lub",
    }
)

_FRENCH_DIACRITICS_RE = re.compile(r"[àâäæçéèêëîïôœùûüÿ]", re.IGNORECASE)
_GERMAN_DIACRITICS_RE = re.compile(r"[äöüß]", re.IGNORECASE)
_ITALIAN_DIACRITICS_RE = re.compile(r"[àèéìòù]", re.IGNORECASE)
_SPANISH_DIACRITICS_RE = re.compile(r"[ñáéíóúü¿¡]", re.IGNORECASE)
_POLISH_DIACRITICS_RE = re.compile(r"[ąćęłńóśźż]", re.IGNORECASE)

_MARKET_PURITY_RULES: dict[str, tuple[frozenset[str], re.Pattern[str] | None, frozenset[str]]] = {
    "FR": (
        frozenset({"FR", "BE", "CH", "LU", "MC", "CA"}),
        _FRENCH_DIACRITICS_RE,
        frozenset(
            {
                "le", "la", "les", "des", "mon", "ma", "pour", "dans", "avec",
                "bébé", "bebe", "maman", "allaitement", "langer", "chambre",
                "maternité", "maternite", "poussette", "biberon", "tire-lait",
                "tirelait", "couche", "couches", "grossesse", "enceinte",
                "produitsofferts", "sacalanger", "listedenaissance", "sac",
            }
        ),
    ),
    "DE": (
        frozenset({"DE", "AT", "CH", "LI", "LU"}),
        _GERMAN_DIACRITICS_RE,
        frozenset(
            {
                "der", "die", "das", "und", "für", "mit", "ein", "eine", "mein", "meine",
                "stillen", "milchpumpe", "wickeltasche", "windel", "windeln", "kinderwagen",
                "schwangerschaft", "schwanger", "erstausstattung", "fläschchen", "babyphone",
                "trage", "mutterschaft", "neugeborenes",
            }
        ),
    ),
    "IT": (
        frozenset({"IT", "CH", "SM", "VA"}),
        _ITALIAN_DIACRITICS_RE,
        frozenset(
            {
                "il", "lo", "la", "gli", "le", "per", "con", "una", "mio", "mia",
                "bambino", "neonato", "mamma", "allattamento", "tiralatte", "gravidanza",
                "incinta", "passeggino", "fasciatoio", "pannolini", "biberon", "marsupio",
                "cameretta", "consigli",
            }
        ),
    ),
    "ES": (
        frozenset({"ES", "MX", "AR", "CO", "CL", "PE", "UY", "EC"}),
        _SPANISH_DIACRITICS_RE,
        frozenset(
            {
                "el", "la", "los", "las", "para", "con", "una", "mi", "bebé", "mamá",
                "lactancia", "sacaleches", "embarazo", "embarazada", "pañales", "pañalera",
                "carrito", "cuna", "maternidad", "crianza", "portabebé", "biberón",
            }
        ),
    ),
    "PL": (
        frozenset({"PL"}),
        _POLISH_DIACRITICS_RE,
        frozenset(
            {
                "dla", "jak", "nie", "jest", "moje", "moja", "niemowlę", "niemowle",
                "dziecko", "ciąża", "ciaza", "karmienie", "laktator", "laktacja",
                "pieluszki", "wózek", "wozek", "wyprawka", "macierzyństwo", "butelka",
                "nosidełko",
            }
        ),
    ),
    "UK": (
        frozenset({"UK", "GB", "IE", "US", "CA", "AU", "NZ"}),
        None,
        frozenset(
            {
                "the", "and", "for", "with", "my", "your", "this", "that", "from",
                "pump", "pumping", "breastfeeding", "newborn", "postpartum", "diaper",
                "nappy", "stroller", "pram", "bottle", "pregnancy", "pregnant", "maternity",
                "mom", "mum", "baby", "toddler", "nursery",
            }
        ),
    ),
    "US": (
        frozenset({"US", "UK", "GB", "CA", "AU", "NZ", "IE"}),
        None,
        frozenset(
            {
                "the", "and", "for", "with", "my", "your", "this", "that", "from",
                "pump", "pumping", "breastfeeding", "newborn", "postpartum", "diaper",
                "stroller", "bottle", "pregnancy", "pregnant", "maternity", "mom",
                "mum", "baby", "toddler", "nursery",
            }
        ),
    ),
}

_VIEW_WORD_SUFFIX_RE = re.compile(
    r"\b(?:vues|vue|views|view|aufrufe|aufruf|visualizaciones|vistas|vista|"
    r"visualizzazioni|visualizzazione|wyświetleń|wyświetlenia|wyswietlen|wyswietlenia)\b",
    re.IGNORECASE,
)

_SCALE_SUFFIX_MULTIPLIERS: tuple[tuple[str, float], ...] = tuple(
    sorted(
        {
            "milliards": 1_000_000_000.0,
            "milliard": 1_000_000_000.0,
            "billions": 1_000_000_000.0,
            "billion": 1_000_000_000.0,
            "mrd": 1_000_000_000.0,
            "bn": 1_000_000_000.0,
            "b": 1_000_000_000.0,
            "millions": 1_000_000.0,
            "million": 1_000_000.0,
            "millones": 1_000_000.0,
            "millón": 1_000_000.0,
            "milioni": 1_000_000.0,
            "miliony": 1_000_000.0,
            "milionów": 1_000_000.0,
            "milion": 1_000_000.0,
            "mio": 1_000_000.0,
            "mln": 1_000_000.0,
            "m": 1_000_000.0,
            "mille": 1_000.0,
            "mil": 1_000.0,
            "tsd": 1_000.0,
            "tys": 1_000.0,
            "k": 1_000.0,
        }.items(),
        key=lambda item: len(item[0]),
        reverse=True,
    )
)

_MARKET_TIME_ZONES: dict[str, str] = {
    "FR": "Europe/Paris",
    "DE": "Europe/Berlin",
    "IT": "Europe/Rome",
    "ES": "Europe/Madrid",
    "PL": "Europe/Warsaw",
    "UK": "Europe/London",
    "GB": "Europe/London",
    "US": "America/New_York",
}

_PRIORITY_HINT_MAP: dict[str, str] = {
    "P0": "P0必须使用",
    "P1": "P1重点推荐",
    "P2": "P2灵活选用",
    "P3": "P3观察研究",
}

_US_LOCALE_DEFAULT = "en-US"
_DAYS_PER_MONTH = 30.4375


def _nfc(value: Any) -> str:
    if value is None:
        return ""
    return unicodedata.normalize("NFC", str(value)).strip()


def _safe_int(value: Any) -> int:
    if isinstance(value, bool) or value is None:
        return 0
    if isinstance(value, int):
        return max(0, value)
    if isinstance(value, float):
        return max(0, int(round(value)))
    if isinstance(value, str):
        cleaned = value.replace(",", "").replace(" ", "").strip()
        if not cleaned:
            return 0
        try:
            return max(0, int(round(float(cleaned))))
        except ValueError:
            return 0
    return 0


def _to_utc_datetime(value: Any) -> datetime | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    if isinstance(value, (int, float)):
        seconds = float(value)
        if seconds <= 0:
            return None
        if seconds > 10_000_000_000:
            seconds /= 1000.0
        try:
            return datetime.fromtimestamp(seconds, tz=UTC)
        except (OSError, OverflowError, ValueError):
            return None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            return _to_utc_datetime(float(text))
        except ValueError:
            try:
                parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
                return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
            except ValueError:
                return None
    return None


def _normalized_stopwords(stopwords: frozenset[str]) -> frozenset[str]:
    return frozenset(_nfc(word).lstrip("#").lower() for word in stopwords if _nfc(word))


def _register_tag(
    raw_tag: Any,
    *,
    seen_keys: set[str],
    output: list[str],
    stopwords_norm: frozenset[str],
) -> None:
    if not isinstance(raw_tag, str):
        return
    cleaned = _nfc(raw_tag)
    while cleaned.startswith("#"):
        cleaned = cleaned[1:].strip()
    compact = _SPACES_RE.sub("", cleaned)
    if not compact:
        return
    key = compact.lower()
    if key in stopwords_norm or key in seen_keys:
        return
    seen_keys.add(key)
    output.append(f"#{compact}")


def _extract_hashtags_from_text(
    text: str,
    *,
    seen_keys: set[str],
    output: list[str],
    stopwords_norm: frozenset[str],
) -> None:
    normalized = _nfc(text)
    if not normalized:
        return
    for match in _HASHTAG_RE.finditer(normalized):
        _register_tag(
            match.group(1),
            seen_keys=seen_keys,
            output=output,
            stopwords_norm=stopwords_norm,
        )


def extract_tiktok_hashtags(
    video: dict[str, Any],
    *,
    stopwords: frozenset[str] = DEFAULT_HASHTAG_STOPWORDS,
) -> list[str]:
    """护栏 (a)：TikTok 3 源 Hashtag 并集（``cha_list`` ∪ ``text_extra`` ∪ ``desc``）。"""
    seen_keys: set[str] = set()
    output: list[str] = []
    stopwords_norm = _normalized_stopwords(stopwords)

    cha_list = video.get("cha_list")
    if isinstance(cha_list, list):
        for entry in cha_list:
            if isinstance(entry, dict):
                _register_tag(
                    entry.get("cha_name") or entry.get("name"),
                    seen_keys=seen_keys,
                    output=output,
                    stopwords_norm=stopwords_norm,
                )
            elif isinstance(entry, str):
                _register_tag(
                    entry,
                    seen_keys=seen_keys,
                    output=output,
                    stopwords_norm=stopwords_norm,
                )

    text_extra = video.get("text_extra")
    if isinstance(text_extra, list):
        for entry in text_extra:
            if isinstance(entry, dict):
                _register_tag(
                    entry.get("hashtag_name") or entry.get("cha_name"),
                    seen_keys=seen_keys,
                    output=output,
                    stopwords_norm=stopwords_norm,
                )

    desc = video.get("desc") or video.get("title") or ""
    if isinstance(desc, str):
        _extract_hashtags_from_text(
            desc,
            seen_keys=seen_keys,
            output=output,
            stopwords_norm=stopwords_norm,
        )
    return output


def extract_instagram_hashtags(
    post: dict[str, Any],
    *,
    stopwords: frozenset[str] = DEFAULT_HASHTAG_STOPWORDS,
) -> list[str]:
    """Instagram ``caption.hashtags[]`` ∪ ``caption.text`` 正则并集与停用词过滤。"""
    seen_keys: set[str] = set()
    output: list[str] = []
    stopwords_norm = _normalized_stopwords(stopwords)

    caption = post.get("caption")
    caption_text = ""
    if isinstance(caption, dict):
        hashtags_field = caption.get("hashtags")
        if isinstance(hashtags_field, list):
            for tag in hashtags_field:
                if isinstance(tag, dict):
                    _register_tag(
                        tag.get("name") or tag.get("text") or tag.get("tag"),
                        seen_keys=seen_keys,
                        output=output,
                        stopwords_norm=stopwords_norm,
                    )
                else:
                    _register_tag(
                        tag,
                        seen_keys=seen_keys,
                        output=output,
                        stopwords_norm=stopwords_norm,
                    )
        raw_text = caption.get("text")
        if isinstance(raw_text, str):
            caption_text = raw_text
    elif isinstance(caption, str):
        caption_text = caption

    _extract_hashtags_from_text(
        caption_text,
        seen_keys=seen_keys,
        output=output,
        stopwords_norm=stopwords_norm,
    )
    return output


def extract_youtube_hashtags(
    text_parts: Sequence[str],
    *,
    stopwords: frozenset[str] = DEFAULT_HASHTAG_STOPWORDS,
) -> list[str]:
    """从 YouTube 标题 / 摘要 / 完整描述中提取去重后的 ``#Hashtag`` 列表。"""
    seen_keys: set[str] = set()
    output: list[str] = []
    stopwords_norm = _normalized_stopwords(stopwords)
    for part in text_parts:
        if isinstance(part, str) and part:
            _extract_hashtags_from_text(
                part,
                seen_keys=seen_keys,
                output=output,
                stopwords_norm=stopwords_norm,
            )
    return output


def build_safe_instagram_permalink(code: Any) -> str | None:
    """护栏 (c)：仅在 ``code`` 非空且非纯数字时构造 Instagram permalink，否则返回 ``None``。"""
    if not isinstance(code, str):
        return None
    cleaned = code.strip()
    if not cleaned or cleaned.isdigit():
        return None
    return f"https://www.instagram.com/p/{cleaned}/"


def classify_tiktok_market_purity(
    video: dict[str, Any],
    target_market: str,
) -> tuple[bool, str | None]:
    """护栏 (b)：判定 TikTok 视频是否属于目标市场原生语种/地区。

    返回 ``(is_native, leak_region)``。
    """
    normalized_target = _nfc(target_market).upper()
    if normalized_target == "GB":
        normalized_target = "UK"
    raw_region = (
        video.get("region")
        or video.get("country")
        or video.get("location_created")
        or ""
    )
    video_region = _nfc(raw_region).upper() or None

    rule = _MARKET_PURITY_RULES.get(normalized_target)
    if rule is None:
        return (True, None)

    accepted_regions, diacritic_re, marker_words = rule
    if video_region and video_region in accepted_regions:
        return (True, None)

    text_chunks: list[str] = []
    desc = video.get("desc") or video.get("title")
    if isinstance(desc, str) and desc:
        text_chunks.append(_nfc(desc))
    for tag in extract_tiktok_hashtags(video, stopwords=frozenset()):
        text_chunks.append(tag.lstrip("#"))
    combined = " ".join(text_chunks)

    if diacritic_re is not None and diacritic_re.search(combined):
        return (True, None)
    tokens = {tok.lower() for tok in _WORD_TOKEN_RE.findall(combined)}
    if tokens & marker_words:
        return (True, None)
    return (False, video_region)


def _extract_raw_text(raw: Any) -> str | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, str):
        return raw
    if isinstance(raw, dict):
        simple = raw.get("simpleText")
        if isinstance(simple, str):
            return simple
        runs = raw.get("runs")
        if isinstance(runs, list):
            return "".join(str(r.get("text") or "") for r in runs if isinstance(r, dict))
        text = raw.get("text")
        if isinstance(text, str):
            return text
    return None


def _parse_numeric_token(token: str, *, has_suffix: bool) -> float:
    cleaned = (
        token.replace(" ", "")
        .replace("\u00a0", "")
        .replace("\u202f", "")
        .replace("\u2009", "")
        .replace("'", "")
        .replace("’", "")
    )
    has_dot = "." in cleaned
    has_comma = "," in cleaned
    if has_dot and has_comma:
        last_dot = cleaned.rfind(".")
        last_comma = cleaned.rfind(",")
        decimal_sep = "." if last_dot > last_comma else ","
        thousands_sep = "," if decimal_sep == "." else "."
        int_part, dec_part = cleaned.rsplit(decimal_sep, 1)
        int_part = int_part.replace(thousands_sep, "")
        if len(dec_part) <= 2 or has_suffix:
            return float(f"{int_part or '0'}.{dec_part}")
        return float(int_part + dec_part)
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


def clean_multilingual_view_count(raw: Any) -> int | None:
    """护栏 (d1)：清洗多语种 ``viewCountText``（含 ``U+202F`` / ``U+00A0`` 与量级后缀）。"""
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return max(0, int(round(float(raw))))
    raw_text = _extract_raw_text(raw)
    if not raw_text:
        return None
    normalized = _nfc(raw_text)
    lowered = normalized.lower()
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
    stripped = _VIEW_WORD_SUFFIX_RE.sub(" ", normalized)
    stripped = (
        stripped.replace("\u202f", " ")
        .replace("\u00a0", " ")
        .replace("\u2009", " ")
        .strip()
    )
    match = _NUMBER_RE.search(stripped)
    if match is None:
        return None
    token = match.group(0).strip(" .,'’")
    if not token:
        return None
    tail = stripped[match.end() :].lstrip(" .").lower()
    multiplier = 1.0
    has_suffix = False
    for suffix, mult in _SCALE_SUFFIX_MULTIPLIERS:
        if tail.startswith(suffix):
            remainder = tail[len(suffix) :]
            if not remainder or not remainder[0].isalpha():
                multiplier = mult
                has_suffix = True
                break
    value = _parse_numeric_token(token, has_suffix=has_suffix)
    return max(0, int(round(value * multiplier)))


def _resolve_market_and_locale(
    market: str | None,
    *,
    fallback: str = "FR",
) -> tuple[str, str]:
    raw = _nfc(market).upper() or fallback.upper()
    if raw == "GB":
        raw = "UK"
    if raw == "US":
        return "US", _US_LOCALE_DEFAULT
    if raw in COUNTRY_LOCALE_MAP:
        return raw, COUNTRY_LOCALE_MAP[raw]
    if raw in COUNTRY_CODES:
        return raw, COUNTRY_LOCALE_MAP.get(raw, "Global")
    return fallback.upper(), COUNTRY_LOCALE_MAP.get(fallback.upper(), _US_LOCALE_DEFAULT)


def _normalize_line_and_category(
    product_line: str | None,
    sub_category: str | None,
) -> tuple[str | None, list[str]]:
    raw_line = _nfc(product_line)
    if raw_line in PASSTHROUGH_BUSINESS_LINES:
        resolved_line: str | None = raw_line
    elif raw_line:
        resolved_line = normalize_product_line(raw_line) or raw_line[:40]
    else:
        resolved_line = None
    cats: list[str] = []
    if sub_category and _nfc(sub_category):
        cats.append(normalize_sub_category(_nfc(sub_category)))
    return resolved_line, cats


def _resolve_usage_priority(
    *,
    priority_hint: str | None = None,
    usage_priority: str | None = None,
    product_line: str | None = None,
) -> str:
    raw_up = _nfc(usage_priority)
    if raw_up:
        return raw_up
    hint = _nfc(priority_hint).upper()
    if hint in _PRIORITY_HINT_MAP:
        return _PRIORITY_HINT_MAP[hint]
    if product_line and product_line in PRODUCT_LINE_PRIORITY_MAP:
        return PRODUCT_LINE_PRIORITY_MAP[product_line]
    if product_line == "家居":
        return "P1重点推荐"
    return "P2灵活选用"


def _is_p0_seed(seed: dict[str, Any]) -> bool:
    hint = _nfc(seed.get("priority_hint")).upper()
    usage_priority = _nfc(seed.get("usage_priority"))
    return hint == "P0" or usage_priority == "P0必须使用"


def _merge_sample_posts(
    existing: list[dict[str, Any]] | None,
    incoming: list[dict[str, Any]],
    *,
    limit: int = 5,
) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    order: list[str] = []

    def _add(post: dict[str, Any]) -> None:
        if not isinstance(post, dict):
            return
        post_id = _nfc(post.get("id"))
        post_url = post.get("url")
        safe_url = post_url.strip() if isinstance(post_url, str) and post_url.strip() else None
        key = post_id or safe_url or _nfc(post.get("title"))[:80]
        if not key:
            return
        normalized = {
            "id": post_id,
            "title": _nfc(post.get("title"))[:400],
            "author": _nfc(post.get("author")).lstrip("@")[:120],
            "url": safe_url,
            "view_count": _safe_int(post.get("view_count")),
            "like_count": _safe_int(post.get("like_count")),
            "comment_count": _safe_int(post.get("comment_count")),
            "published_at": post.get("published_at"),
            "co_hashtags": list(post.get("co_hashtags") or [])[:12],
        }
        if key not in merged:
            merged[key] = normalized
            order.append(key)
        else:
            prev = merged[key]
            if normalized["view_count"] > prev["view_count"]:
                merged[key] = normalized
            elif prev["url"] is None and normalized["url"] is not None:
                prev["url"] = normalized["url"]

    for item in existing or []:
        _add(item)
    for item in incoming:
        _add(item)

    ranked = sorted(
        (merged[k] for k in order),
        key=lambda p: (int(p.get("view_count") or 0), int(p.get("like_count") or 0)),
        reverse=True,
    )
    return ranked[:limit]


def _merge_unique_strings(existing: list[str] | None, incoming: list[str]) -> list[str]:
    result: list[str] = list(existing or [])
    seen = {val.lower() for val in result}
    for val in incoming:
        cleaned = _nfc(val)
        if cleaned and cleaned.lower() not in seen:
            result.append(cleaned)
            seen.add(cleaned.lower())
    return result


async def _budget_snapshot(
    session: AsyncSession | None,
    settings: Settings,
) -> tuple[str, int, float]:
    transport_mode = effective_tikhub_transport_state(settings)
    tikhub_used = 0
    monid_used = 0
    monid_cost = 0.0
    if session is not None:
        tikhub_used, _ = await get_daily_usage(session, PROVIDER_TIKHUB)
        monid_used, monid_cost = await get_daily_usage(session, PROVIDER_MONID)
    monid_remaining_calls = max(0, int(settings.monid_daily_call_limit) - monid_used)
    monid_remaining_budget = round(
        max(0.0, float(settings.monid_daily_budget_usd) - monid_cost), 6
    )
    tikhub_remaining_calls = max(0, int(settings.tikhub_daily_call_limit) - tikhub_used)
    if transport_mode in {"monid_proxy_first", "auto_fallback_monid"}:
        return transport_mode, monid_remaining_calls, monid_remaining_budget
    if transport_mode == "direct_only":
        return transport_mode, tikhub_remaining_calls, monid_remaining_budget
    return (
        transport_mode,
        max(monid_remaining_calls, tikhub_remaining_calls),
        monid_remaining_budget,
    )


async def _upsert_expanded_item(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    platform: str,
    locale: str,
    country_code: str,
    keyword: str,
    product_line: str | None,
    applicable_categories: list[str],
    scene_tag: str | None,
    discovery_track: str,
    source_search_keyword: str | None,
    source_video_count: int,
    primary_volume: int,
    secondary_volume: int,
    reference_market: str | None,
    needs_market_variant: bool,
    sample_posts: list[dict[str, Any]],
    raw_metrics: dict[str, Any],
    volume_caliber_note: str | None,
    usage_priority: str,
    transport_used: str,
    has_native_observation: bool,
    has_authoritative_primary_volume: bool = True,
    now: datetime,
) -> tuple[uuid.UUID, str]:
    """幂等写入 ``TopicRadarItem`` 并严格保护既有行的 MC 人工决策与权威主声量。"""
    compact_keyword = ensure_compact_hashtag(keyword)
    if compact_keyword == "#":
        compact_keyword = derive_compact_hashtag(source_search_keyword or keyword)
    normalized_key = normalize_topic_key(compact_keyword)
    existing = (
        await session.execute(
            select(TopicRadarItem).where(
                TopicRadarItem.workspace_id == workspace_id,
                TopicRadarItem.platform == platform,
                TopicRadarItem.locale == locale,
                TopicRadarItem.normalized_key == normalized_key,
            )
        )
    ).scalar_one_or_none()

    stat_caliber = platform_default_stat_caliber(platform)
    spec = PLATFORM_METRIC_SPECS.get(platform)
    primary_unit = str(spec["primary"]["unit"]) if spec else stat_caliber
    secondary_unit = str(spec["secondary"]["unit"]) if spec else "aux"
    live_origin = (
        DATA_ORIGIN_LIVE_MONID
        if transport_used == "monid_proxy"
        else DATA_ORIGIN_LIVE_TIKHUB
    )

    if existing is None:
        create_primary = max(0, int(primary_volume)) if has_authoritative_primary_volume else 0
        create_metrics = dict(raw_metrics)
        if not has_authoritative_primary_volume:
            create_metrics.setdefault("volume_caliber_type", "sample_window_cooccurrence")
        heat = (
            compute_heat_score(platform, create_primary, secondary_volume)
            if platform in PLATFORM_METRIC_SPECS
            else 0.0
        )
        item = TopicRadarItem(
            workspace_id=workspace_id,
            profile_id=None,
            platform=platform,
            locale=locale,
            category_line="mother_baby",
            word_type="category",
            keyword=compact_keyword[:300],
            normalized_key=normalized_key[:300],
            seed_keyword=(source_search_keyword or compact_keyword)[:300],
            source_type=SOURCE_TYPE_DIRECT_INPUT,
            status="candidate",
            auto_update_enabled=False,
            primary_volume=create_primary,
            primary_unit=primary_unit,
            secondary_volume=max(0, int(secondary_volume)),
            secondary_unit=secondary_unit,
            heat_score=heat,
            heat_delta=None,
            raw_metrics=create_metrics,
            last_task_run_id=None,
            last_raw_record_id=None,
            last_collected_at=now,
            next_scheduled_at=None,
            last_collection_status="success",
            collection_revision=1,
            query_max_results=20,
            top_n=20,
            product_line=product_line,
            sub_scenario=None,
            english_ref=None,
            seo_seed_keyword=None,
            meaning_zh=None,
            heat_trend="待观察",
            country_code=country_code,
            stat_caliber=stat_caliber,
            tag_type="品类词",
            applicable_categories=list(applicable_categories),
            target_audiences=[],
            relevance_level="中",
            usage_priority=usage_priority,
            marketing_channels=[],
            owner_name=None,
            previous_primary_volume=None,
            data_origin=live_origin,
            volume_caliber_note=(volume_caliber_note or "")[:500] or None,
            sample_posts=_merge_sample_posts([], sample_posts, limit=3),
            scene_tag=scene_tag,
            discovery_track=discovery_track,
            source_search_keyword=(source_search_keyword or "")[:300] or None,
            source_video_count=max(0, int(source_video_count)),
            reference_market=reference_market,
            needs_market_variant=bool(needs_market_variant),
        )
        session.add(item)
        await session.flush()
        return item.id, "created"

    # 铁律：绝不覆盖既有行的 status / usage_priority / auto_update_enabled / owner_name。
    existing_primary = int(existing.primary_volume or 0)
    if has_authoritative_primary_volume and (
        primary_volume > existing_primary or existing_primary == 0
    ):
        if existing_primary > 0 and primary_volume != existing_primary:
            existing.previous_primary_volume = existing_primary
        existing.primary_volume = max(0, int(primary_volume))

    existing_secondary = int(existing.secondary_volume or 0)
    if secondary_volume > existing_secondary or existing_secondary == 0:
        existing.secondary_volume = max(0, int(secondary_volume))

    if platform in PLATFORM_METRIC_SPECS:
        existing.heat_score = compute_heat_score(
            platform, int(existing.primary_volume or 0), int(existing.secondary_volume or 0)
        )

    existing.source_video_count = max(
        int(existing.source_video_count or 0), max(0, int(source_video_count))
    )
    existing.sample_posts = _merge_sample_posts(existing.sample_posts, sample_posts, limit=5)

    prev_metrics = dict(existing.raw_metrics or {})
    merged_metrics = dict(prev_metrics)
    merged_metrics.update(raw_metrics)

    # 保留既有 FR 业务原表存量验证及更高优先级增量来源，不降级覆盖
    prev_inc = _nfc(prev_metrics.get("increment_source"))
    new_inc = _nfc(raw_metrics.get("increment_source"))
    if prev_inc == INCREMENT_SOURCE_SEED or (
        existing.discovery_track in {"business_seed", "offline_seed"}
        and (existing.country_code or "").upper() == "FR"
        and not new_inc
    ):
        merged_metrics["increment_source"] = INCREMENT_SOURCE_SEED
    elif new_inc == INCREMENT_SOURCE_SCENE_SUPPLEMENT and prev_inc in {
        INCREMENT_SOURCE_SEED,
        INCREMENT_SOURCE_COOCCURRENCE,
        INCREMENT_SOURCE_TK_2Y,
    }:
        merged_metrics["increment_source"] = prev_inc

    # 保留已核验/已转正本地校验状态，不回退为待复核
    prev_val_status = _nfc(prev_metrics.get("local_validation_status"))
    if prev_val_status in {"法国业务原表已核验", "当地业务方已校验转正"}:
        merged_metrics["local_validation_status"] = prev_val_status

    # 合并列表/字典型推理字段，避免整键覆写丢失历史证据
    if prev_metrics.get("supplemental_keywords") or raw_metrics.get("supplemental_keywords"):
        merged_metrics["supplemental_keywords"] = _merge_unique_strings(
            list(prev_metrics.get("supplemental_keywords") or []),
            list(raw_metrics.get("supplemental_keywords") or []),
        )
    if prev_metrics.get("inferred_scenes") or raw_metrics.get("inferred_scenes"):
        merged_metrics["inferred_scenes"] = _merge_unique_strings(
            list(prev_metrics.get("inferred_scenes") or []),
            list(raw_metrics.get("inferred_scenes") or []),
        )
    if prev_metrics.get("scene_evidence_counts") or raw_metrics.get("scene_evidence_counts"):
        prev_counts = prev_metrics.get("scene_evidence_counts") or {}
        new_counts = raw_metrics.get("scene_evidence_counts") or {}
        merged_counts = dict(prev_counts) if isinstance(prev_counts, dict) else {}
        if isinstance(new_counts, dict):
            for sc, cnt in new_counts.items():
                merged_counts[sc] = max(_safe_int(merged_counts.get(sc)), _safe_int(cnt))
        merged_metrics["scene_evidence_counts"] = merged_counts
    if prev_metrics.get("related_product_lines") or raw_metrics.get("related_product_lines"):
        combined_lines = set(prev_metrics.get("related_product_lines") or []) | set(
            raw_metrics.get("related_product_lines") or []
        )
        merged_metrics["related_product_lines"] = [
            ln for ln in PRODUCT_LINES if ln in combined_lines
        ]

    # Precision Fix B：非权威主声量写入不得篡改或伪装既有权威主声量
    if not has_authoritative_primary_volume:
        if existing_primary > 0:
            merged_metrics["volume_caliber_type"] = "authoritative_seed_retained"
        else:
            merged_metrics["volume_caliber_type"] = (
                raw_metrics.get("volume_caliber_type") or "sample_window_cooccurrence"
            )
    existing.raw_metrics = merged_metrics

    if source_search_keyword:
        existing.source_search_keyword = source_search_keyword[:300]
    if volume_caliber_note and (has_authoritative_primary_volume or existing_primary == 0):
        existing.volume_caliber_note = volume_caliber_note[:500]
    if product_line and not existing.product_line:
        existing.product_line = product_line
    if applicable_categories:
        existing.applicable_categories = _merge_unique_strings(
            existing.applicable_categories, applicable_categories
        )
    if scene_tag and not existing.scene_tag:
        existing.scene_tag = scene_tag

    if (
        not existing.discovery_track
        or existing.discovery_track in {"business_seed", "offline_seed"}
        or (has_native_observation and existing.discovery_track == "cross_market_variant")
    ):
        existing.discovery_track = discovery_track

    if has_native_observation and not needs_market_variant:
        if existing.reference_market != "US":
            existing.needs_market_variant = False
    elif needs_market_variant:
        existing.needs_market_variant = True
    if reference_market and not existing.reference_market:
        existing.reference_market = reference_market

    if existing.data_origin not in {DATA_ORIGIN_LIVE_MONID, DATA_ORIGIN_LIVE_TIKHUB}:
        existing.data_origin = live_origin
    existing.last_collected_at = now
    existing.last_collection_status = "success"
    existing.collection_revision = int(existing.collection_revision or 0) + 1
    await session.flush()
    return existing.id, "updated"


async def mark_item_excluded_no_content(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    keyword: str,
    platform: str,
    country_code: str,
    product_line: str | None = None,
    sub_category: str | None = None,
    scene_tag: str | None = None,
    source_search_keyword: str | None = None,
    source_track: str = "eu_variants",
    reason: str = "检索返回0条有效母婴内容",
    now: datetime | None = None,
) -> tuple[uuid.UUID, str]:
    """将无有效母婴/目标市场内容的词条自动归档排除，关闭后续自动更新。"""
    current_now = now or datetime.now(UTC)
    market, locale = _resolve_market_and_locale(country_code, fallback="FR")
    canonical_platform = normalize_platform(platform)
    compact_keyword = ensure_compact_hashtag(keyword)
    if compact_keyword == "#":
        compact_keyword = derive_compact_hashtag(source_search_keyword or keyword)
    normalized_key = normalize_topic_key(compact_keyword)
    resolved_line, applicable_categories = _normalize_line_and_category(product_line, sub_category)
    resolved_scene = (
        (normalize_scene_tag(scene_tag) or _nfc(scene_tag)[:120]) if scene_tag else None
    )

    existing = (
        await session.execute(
            select(TopicRadarItem).where(
                TopicRadarItem.workspace_id == workspace_id,
                TopicRadarItem.platform == canonical_platform,
                TopicRadarItem.locale == locale,
                TopicRadarItem.normalized_key == normalized_key,
            )
        )
    ).scalar_one_or_none()

    exclusion_meta = {
        "excluded_no_content": True,
        "excluded_reason": reason,
        "excluded_at": current_now.isoformat(),
        "excluded_track": source_track,
        "local_validation_status": "无有效内容已自动排除",
    }

    if existing is None:
        stat_caliber = platform_default_stat_caliber(canonical_platform)
        spec = PLATFORM_METRIC_SPECS.get(canonical_platform)
        primary_unit = str(spec["primary"]["unit"]) if spec else stat_caliber
        secondary_unit = str(spec["secondary"]["unit"]) if spec else "aux"
        item = TopicRadarItem(
            workspace_id=workspace_id,
            profile_id=None,
            platform=canonical_platform,
            locale=locale,
            category_line="mother_baby",
            word_type="category",
            keyword=compact_keyword[:300],
            normalized_key=normalized_key[:300],
            seed_keyword=(source_search_keyword or compact_keyword)[:300],
            source_type=SOURCE_TYPE_DIRECT_INPUT,
            status="archived",
            auto_update_enabled=False,
            primary_volume=0,
            primary_unit=primary_unit,
            secondary_volume=0,
            secondary_unit=secondary_unit,
            heat_score=0.0,
            heat_delta=None,
            raw_metrics=exclusion_meta,
            last_collected_at=current_now,
            next_scheduled_at=None,
            last_collection_status="empty",
            collection_revision=1,
            query_max_results=20,
            top_n=20,
            product_line=resolved_line,
            country_code=market,
            stat_caliber=stat_caliber,
            tag_type="品类词",
            applicable_categories=applicable_categories,
            target_audiences=[],
            relevance_level="低",
            usage_priority="不建议使用",
            marketing_channels=[],
            data_origin=DATA_ORIGIN_LIVE_MONID,
            volume_caliber_note=reason[:500],
            sample_posts=[],
            scene_tag=resolved_scene,
            discovery_track="cross_market_variant"
            if source_track == "eu_variants"
            else "tt_keyword_expansion",
            source_search_keyword=(source_search_keyword or keyword)[:300],
            source_video_count=0,
            reference_market=None,
            needs_market_variant=False,
        )
        session.add(item)
        await session.flush()
        return item.id, "created"

    merged_metrics = dict(existing.raw_metrics or {})
    merged_metrics.update(exclusion_meta)
    existing.raw_metrics = merged_metrics
    existing.status = "archived"
    existing.auto_update_enabled = False
    existing.next_scheduled_at = None
    existing.usage_priority = "不建议使用"
    existing.needs_market_variant = False
    existing.last_collected_at = current_now
    existing.last_collection_status = "empty"
    existing.volume_caliber_note = reason[:500]
    if source_search_keyword and not existing.source_search_keyword:
        existing.source_search_keyword = source_search_keyword[:300]
    existing.collection_revision = int(existing.collection_revision or 0) + 1
    await session.flush()
    return existing.id, "updated"


def _as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _tiktok_sample_post(video: dict[str, Any], tags: list[str]) -> dict[str, Any]:
    stats = _as_dict(video.get("statistics"))
    author_obj = _as_dict(video.get("author"))
    author_handle = (
        _nfc(author_obj.get("unique_id"))
        or _nfc(author_obj.get("nickname"))
        or _nfc(video.get("author_handle"))
    )
    video_id = _nfc(video.get("aweme_id") or video.get("id"))
    created_dt = _to_utc_datetime(video.get("create_time"))
    url = (
        f"https://www.tiktok.com/@{author_handle}/video/{video_id}"
        if (author_handle and video_id)
        else (f"https://www.tiktok.com/video/{video_id}" if video_id else None)
    )
    return {
        "id": video_id,
        "title": _nfc(video.get("desc"))[:400],
        "author": author_handle[:120],
        "url": url,
        "view_count": _safe_int(stats.get("play_count") or video.get("play_count")),
        "like_count": _safe_int(stats.get("digg_count") or video.get("digg_count")),
        "comment_count": _safe_int(stats.get("comment_count") or video.get("comment_count")),
        "published_at": created_dt.isoformat() if created_dt else None,
        "co_hashtags": tags[:12],
    }


def _instagram_sample_post(post: dict[str, Any], tags: list[str]) -> dict[str, Any]:
    """护栏 (c)：IG 样本帖 permalink 仅接受合法非纯数字 ``code``，缺省必须为 ``None``。"""
    raw_code = post.get("code")
    if raw_code is None:
        raw_code = post.get("shortcode")
    safe_url = build_safe_instagram_permalink(raw_code)
    caption = post.get("caption")
    caption_text = (
        _nfc(caption.get("text"))
        if isinstance(caption, dict)
        else (_nfc(caption) if isinstance(caption, str) else "")
    )
    user_obj = _as_dict(post.get("user"))
    author = _nfc(user_obj.get("username") or post.get("username"))
    created_dt = _to_utc_datetime(post.get("taken_at") or post.get("taken_at_timestamp"))
    view_val = _safe_int(post.get("play_count") or post.get("view_count"))
    return {
        "id": _nfc(post.get("id") or post.get("pk")),
        "title": caption_text[:400],
        "author": author[:120],
        "url": safe_url,
        "view_count": view_val,
        "like_count": _safe_int(post.get("like_count")),
        "comment_count": _safe_int(post.get("comment_count")),
        "published_at": created_dt.isoformat() if created_dt else None,
        "co_hashtags": tags[:12],
    }


def _youtube_video_record(renderer: dict[str, Any]) -> dict[str, Any]:
    video_id = _nfc(
        renderer.get("videoId") or renderer.get("video_id") or renderer.get("id")
    )
    title = _nfc(_extract_raw_text(renderer.get("title")))
    author = _nfc(
        _extract_raw_text(renderer.get("ownerText"))
        or _extract_raw_text(renderer.get("longBylineText"))
        or _extract_raw_text(renderer.get("shortBylineText"))
        or renderer.get("author")
    )
    view_raw = (
        renderer.get("viewCountText")
        or renderer.get("shortViewCountText")
        or renderer.get("view_count")
    )
    view_count = clean_multilingual_view_count(view_raw) or 0
    published = _extract_raw_text(renderer.get("publishedTimeText")) or _nfc(
        renderer.get("published_time") or renderer.get("publishDate")
    )
    snippet = _nfc(_extract_raw_text(renderer.get("descriptionSnippet")))
    if not snippet:
        detailed = renderer.get("detailedMetadataSnippets")
        if isinstance(detailed, list) and detailed and isinstance(detailed[0], dict):
            snippet = _nfc(_extract_raw_text(detailed[0].get("snippetText")))
    return {
        "video_id": video_id,
        "title": title,
        "author": author,
        "url": f"https://www.youtube.com/watch?v={video_id}" if video_id else None,
        "view_count": view_count,
        "published_at": published or None,
        "snippet": snippet,
        "full_description": "",
    }


def _extract_yt_detail_text_and_views(payload: dict[str, Any] | None) -> tuple[str, int]:
    if not isinstance(payload, dict):
        return "", 0
    details = _as_dict(payload.get("videoDetails"))
    microformat = _as_dict(payload.get("microformat"))
    player_mf = _as_dict(microformat.get("playerMicroformatRenderer"))
    parts: list[str] = []
    short_desc = details.get("shortDescription")
    if isinstance(short_desc, str) and short_desc:
        parts.append(short_desc)
    mf_desc = _extract_raw_text(player_mf.get("description"))
    if mf_desc and mf_desc not in parts:
        parts.append(mf_desc)
    raw_desc = payload.get("description")
    if isinstance(raw_desc, str) and raw_desc and raw_desc not in parts:
        parts.append(raw_desc)
    views = clean_multilingual_view_count(details.get("viewCount")) or 0
    return "\n".join(parts), views


def _extract_native_bigrams(videos: list[dict[str, Any]]) -> list[tuple[str, int]]:
    doc_freq: Counter[str] = Counter()
    for video in videos:
        tokens = [
            tok.lower()
            for tok in _WORD_TOKEN_RE.findall(_nfc(video.get("title")))
            if len(tok) >= 3 and tok.lower() not in _NON_NATIVE_PHRASE_STOPWORDS
        ]
        seen_in_doc: set[str] = set()
        for first, second in zip(tokens, tokens[1:], strict=False):
            if first == second:
                continue
            bigram = f"{first} {second}"
            if bigram not in seen_in_doc:
                seen_in_doc.add(bigram)
                doc_freq[bigram] += 1
    return doc_freq.most_common(15)


async def expand_tk_2y_top_videos(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    keywords: list[str],
    *,
    region: str = "US",
    target_country: str | None = None,
    product_line: str | None = None,
    sub_category: str | None = None,
    scene_tag: str | None = None,
    window_months: int = 24,
    max_pages: int = 1,
    include_90d_trends: bool = False,
    dry_run: bool = False,
    settings: Settings | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Track A：按关键词聚合近 24 个月 TikTok 高赞视频共现 Hashtag 并幂等入库。"""
    resolved_settings = settings or get_settings()
    cleaned_keywords = [_nfc(kw) for kw in keywords if _nfc(kw)]
    clamped_pages = max(1, min(int(max_pages), 5))
    clamped_months = max(1, min(int(window_months), 60))
    normalized_region = _nfc(region).upper() or "US"
    if normalized_region == "GB":
        normalized_region = "UK"
    api_region = "GB" if normalized_region == "UK" else normalized_region

    search_calls = len(cleaned_keywords) * clamped_pages
    trend_calls = 1 if include_90d_trends else 0
    estimated_calls = search_calls + trend_calls
    estimated_cost = round(
        search_calls * COST_TIKTOK_SEARCH_USD + trend_calls * COST_TIKTOK_TRENDS_USD,
        6,
    )
    transport_mode, rem_calls, rem_budget = await _budget_snapshot(session, resolved_settings)

    if dry_run or not cleaned_keywords:
        return {
            "dry_run": dry_run,
            "estimated_calls": estimated_calls,
            "estimated_cost_usd": estimated_cost,
            "actual_calls": 0,
            "actual_cost_usd": 0.0,
            "remaining_daily_calls": rem_calls,
            "remaining_daily_budget_usd": rem_budget,
            "transport_mode": transport_mode,
            "total_videos_fetched": 0,
            "in_window_video_count": 0,
            "median_play_count": None,
            "items_created": 0,
            "items_updated": 0,
            "candidates": [],
            "warnings": [] if cleaned_keywords else ["keywords 为空，未发起任何请求"],
        }

    current_now = now or datetime.now(UTC)
    cutoff = current_now - timedelta(days=int(clamped_months * _DAYS_PER_MONTH))
    max_future = current_now + timedelta(days=1)

    target_mkt, locale = _resolve_market_and_locale(
        target_country or normalized_region, fallback=normalized_region
    )
    is_us_ref = normalized_region == "US"
    resolved_line, applicable_categories = _normalize_line_and_category(product_line, sub_category)
    resolved_scene = (
        (normalize_scene_tag(scene_tag) or _nfc(scene_tag)[:120]) if scene_tag else None
    )
    usage_priority = _resolve_usage_priority(product_line=resolved_line)

    actual_calls = 0
    actual_cost = 0.0
    total_videos_fetched = 0
    in_window_videos: list[dict[str, Any]] = []
    in_window_plays: list[int] = []
    warnings: list[str] = []
    last_transport = "monid_proxy" if "monid" in transport_mode else "tikhub_direct"

    tag_stats: dict[str, dict[str, Any]] = {}

    def _accumulate_tag(
        tag: str,
        *,
        source_kw: str,
        play_count: int,
        sample_post: dict[str, Any] | None,
        from_trends_90d: bool = False,
        trends_publish_cnt: int = 0,
    ) -> None:
        key = normalize_topic_key(tag)
        bucket = tag_stats.get(key)
        if bucket is None:
            bucket = {
                "hashtag": tag,
                "keyword": tag,
                "normalized_key": key,
                "source_search_keyword": source_kw,
                "source_video_count": 0,
                "cumulative_play_count": 0,
                "play_counts": [],
                "sample_posts": [],
                "trends_90d_supplement": False,
                "trends_publish_cnt": 0,
            }
            tag_stats[key] = bucket
        if from_trends_90d:
            bucket["trends_90d_supplement"] = True
            bucket["trends_publish_cnt"] = max(
                int(bucket["trends_publish_cnt"]), max(0, trends_publish_cnt)
            )
            if play_count > 0:
                bucket["cumulative_play_count"] = max(
                    int(bucket["cumulative_play_count"]), play_count
                )
        else:
            bucket["source_video_count"] += 1
            bucket["cumulative_play_count"] += max(0, play_count)
            bucket["play_counts"].append(max(0, play_count))
            if sample_post is not None:
                bucket["sample_posts"].append(sample_post)

    for kw in cleaned_keywords:
        for page in range(clamped_pages):
            result: TikHubTransportResult = await call_tikhub_endpoint(
                ENDPOINT_TIKTOK_VIDEO_SEARCH,
                method="GET",
                query_params={
                    "keyword": kw,
                    "sort_type": 1,
                    "publish_time": 0,
                    "count": 20,
                    "offset": page * 20,
                    "region": api_region,
                },
                platform="tiktok",
                operation="tiktok_2y_top_videos",
                estimated_cost_usd=COST_TIKTOK_SEARCH_USD,
                max_cost_usd=MAX_PROXY_SINGLE_CALL_COST_USD,
                settings=resolved_settings,
                session=session,
                workspace_id=workspace_id,
            )
            actual_calls += 1
            actual_cost += float(result.cost_usd or 0.0)
            last_transport = result.transport_used
            if not result.ok:
                warnings.append(
                    f"TT 2年爆款搜索失败（{kw}, page={page + 1}）："
                    f"{result.error_code or 'unknown'}"
                )
                continue
            for video in result.items:
                if not isinstance(video, dict):
                    continue
                total_videos_fetched += 1
                created_dt = _to_utc_datetime(video.get("create_time"))
                if created_dt is None or created_dt < cutoff or created_dt > max_future:
                    continue
                stats = _as_dict(video.get("statistics"))
                play_count = _safe_int(stats.get("play_count") or video.get("play_count"))
                in_window_videos.append(video)
                in_window_plays.append(play_count)
                tags = extract_tiktok_hashtags(video)
                sample = _tiktok_sample_post(video, tags)
                for tag in tags:
                    _accumulate_tag(
                        tag,
                        source_kw=kw,
                        play_count=play_count,
                        sample_post=sample,
                    )

    if include_90d_trends:
        trends_result = await call_tikhub_endpoint(
            ENDPOINT_TIKTOK_TRENDS_HASHTAG,
            method="POST",
            json_body={
                "industry_id": "12000000000",
                "time_range": "90",
                "country_code": api_region,
                "page": 1,
                "limit": 20,
            },
            platform="tiktok",
            operation="tiktok_trends_90d",
            estimated_cost_usd=COST_TIKTOK_TRENDS_USD,
            max_cost_usd=MAX_PROXY_SINGLE_CALL_COST_USD,
            settings=resolved_settings,
            session=session,
            workspace_id=workspace_id,
        )
        actual_calls += 1
        actual_cost += float(trends_result.cost_usd or 0.0)
        last_transport = trends_result.transport_used
        if not trends_result.ok:
            warnings.append(
                f"TT 90天趋势补充失败：{trends_result.error_code or 'unknown'}"
            )
        else:
            seen_trend: set[str] = set()
            trend_tags: list[str] = []
            stopwords_norm = _normalized_stopwords(DEFAULT_HASHTAG_STOPWORDS)
            for item in trends_result.items:
                if not isinstance(item, dict):
                    continue
                raw_name = item.get("hashtag_name") or item.get("name") or item.get("title")
                prev_len = len(trend_tags)
                _register_tag(
                    raw_name,
                    seen_keys=seen_trend,
                    output=trend_tags,
                    stopwords_norm=stopwords_norm,
                )
                if len(trend_tags) > prev_len:
                    tag = trend_tags[-1]
                    _accumulate_tag(
                        tag,
                        source_kw=cleaned_keywords[0],
                        play_count=_safe_int(
                            item.get("video_views") or item.get("view_count")
                        ),
                        sample_post=None,
                        from_trends_90d=True,
                        trends_publish_cnt=_safe_int(
                            item.get("publish_cnt") or item.get("video_count")
                        ),
                    )

    median_overall = (
        round(float(statistics.median(in_window_plays)), 2)
        if in_window_plays
        else None
    )

    items_created = 0
    items_updated = 0
    candidates: list[dict[str, Any]] = []

    ranked_buckets = sorted(
        tag_stats.values(),
        key=lambda b: (
            int(b["source_video_count"]),
            int(b["cumulative_play_count"]),
            int(b["trends_publish_cnt"]),
        ),
        reverse=True,
    )

    for bucket in ranked_buckets:
        play_list: list[int] = bucket["play_counts"]
        median_tag_play = (
            int(round(statistics.median(play_list))) if play_list else 0
        )
        top_samples = _merge_sample_posts([], bucket["sample_posts"], limit=3)
        primary_vol = int(bucket["cumulative_play_count"])
        secondary_vol = max(int(bucket["source_video_count"]), int(bucket["trends_publish_cnt"]))
        compact_tag = ensure_compact_hashtag(bucket["hashtag"])
        scene_info = infer_scenes_from_posts(top_samples)
        caliber_note = (
            f"TT样本累计播放量（近{clamped_months}月爆款 {bucket['source_video_count']} 条视频，"
            f"累计播放 {primary_vol:,}，中位播放 {median_tag_play:,}，严禁跨平台混加）"
        )
        raw_metrics: dict[str, Any] = {
            "window_months": clamped_months,
            "region": normalized_region,
            "in_window_video_count": bucket["source_video_count"],
            "cumulative_play_count": primary_vol,
            "median_play_count": median_tag_play,
            "trends_90d_supplement": bool(bucket["trends_90d_supplement"]),
            "increment_source": INCREMENT_SOURCE_TK_2Y,
            "volume_caliber_type": "tt_sample_cumulative_plays",
            "local_validation_status": (
                "美国跨市场参考（需本土化变体）" if is_us_ref else "实网共现待业务复核"
            ),
            "inferred_scenes": scene_info["inferred_scenes"],
            "scene_evidence_counts": scene_info["scene_evidence_counts"],
        }
        if resolved_scene == "Working Moms" or "Working Moms" in scene_info["inferred_scenes"]:
            wm_lines = set(scene_info["related_product_lines"]) | set(
                infer_working_moms_related_product_lines(
                    f"{bucket['source_search_keyword']} {compact_tag}"
                )
            )
            raw_metrics["related_product_lines"] = [
                ln for ln in PRODUCT_LINES if ln in wm_lines
            ]
        if classify_cross_domain_viral_noise(
            compact_tag,
            source_video_count=int(bucket["source_video_count"]),
            primary_volume=primary_vol,
            discovery_track="tk_category_2y_top_videos",
        )[0]:
            continue
        item_id, action = await _upsert_expanded_item(
            session,
            workspace_id,
            platform="tiktok",
            locale=locale,
            country_code=target_mkt,
            keyword=compact_tag,
            product_line=resolved_line,
            applicable_categories=applicable_categories,
            scene_tag=resolved_scene or scene_info["primary_scene"],
            discovery_track="tk_category_2y_top_videos",
            source_search_keyword=bucket["source_search_keyword"],
            source_video_count=int(bucket["source_video_count"]),
            primary_volume=primary_vol,
            secondary_volume=secondary_vol,
            reference_market="US" if is_us_ref else None,
            needs_market_variant=is_us_ref,
            sample_posts=top_samples,
            raw_metrics=raw_metrics,
            volume_caliber_note=caliber_note,
            usage_priority=usage_priority,
            transport_used=last_transport,
            has_native_observation=not is_us_ref,
            has_authoritative_primary_volume=True,
            now=current_now,
        )
        if action == "created":
            items_created += 1
        else:
            items_updated += 1
        candidates.append(
            {
                "item_id": str(item_id),
                "action": action,
                "hashtag": compact_tag,
                "keyword": compact_tag,
                "normalized_key": bucket["normalized_key"],
                "platform": "tiktok",
                "locale": locale,
                "country_code": target_mkt,
                "product_line": resolved_line,
                "sub_category": applicable_categories[0] if applicable_categories else None,
                "scene_tag": resolved_scene or scene_info["primary_scene"],
                "discovery_track": "tk_category_2y_top_videos",
                "source_search_keyword": bucket["source_search_keyword"],
                "source_video_count": int(bucket["source_video_count"]),
                "primary_volume": primary_vol,
                "volume_primary": primary_vol,
                "secondary_volume": secondary_vol,
                "cumulative_play_count": primary_vol,
                "median_play_count": median_tag_play,
                "volume_caliber_type": "tt_sample_cumulative_plays",
                "increment_source": INCREMENT_SOURCE_TK_2Y,
                "reference_market": "US" if is_us_ref else None,
                "needs_market_variant": is_us_ref,
                "sample_posts": top_samples,
                "trends_90d_supplement": bool(bucket["trends_90d_supplement"]),
            }
        )

    await session.commit()
    transport_mode, rem_calls, rem_budget = await _budget_snapshot(session, resolved_settings)
    return {
        "dry_run": False,
        "estimated_calls": estimated_calls,
        "estimated_cost_usd": estimated_cost,
        "actual_calls": actual_calls,
        "actual_cost_usd": round(actual_cost, 6),
        "remaining_daily_calls": rem_calls,
        "remaining_daily_budget_usd": rem_budget,
        "transport_mode": transport_mode,
        "total_videos_fetched": total_videos_fetched,
        "in_window_video_count": len(in_window_videos),
        "median_play_count": median_overall,
        "items_created": items_created,
        "items_updated": items_updated,
        "candidates": candidates,
        "warnings": warnings,
    }


def _normalize_seed_entry(
    raw: dict[str, Any],
    *,
    default_platforms: list[str],
    default_country: str | None = None,
    default_product_line: str | None = None,
    default_scene_tag: str | None = None,
) -> dict[str, Any] | None:
    search_kw = _nfc(
        raw.get("search_keyword") or raw.get("source_search_keyword") or raw.get("keyword")
    )
    if not search_kw:
        return None
    market, locale = _resolve_market_and_locale(
        raw.get("target_market") or raw.get("country_code") or default_country or "FR",
        fallback="FR",
    )
    raw_platforms = raw.get("target_platforms") or raw.get("platforms") or default_platforms
    platforms: list[str] = []
    for p in raw_platforms:
        try:
            canonical = normalize_platform(str(p))
        except ValueError:
            continue
        if canonical in AUTO_COLLECT_PLATFORMS and canonical not in platforms:
            platforms.append(canonical)
    if not platforms:
        platforms = list(AUTO_COLLECT_PLATFORMS)
    return {
        "search_keyword": search_kw,
        "target_market": market,
        "locale": locale,
        "target_platforms": platforms,
        "product_line": raw.get("product_line") or default_product_line,
        "sub_category": raw.get("sub_category"),
        "scene_tag": raw.get("scene_tag") or default_scene_tag,
        "priority_hint": raw.get("priority_hint") or "",
        "usage_priority": raw.get("usage_priority") or "",
    }


async def _load_seeds_from_db(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    product_line: str | None,
    country_code: str | None,
    priority: str | None,
    scene_tag: str | None,
    default_platforms: list[str],
    max_batch_size: int,
) -> list[dict[str, Any]]:
    stmt = select(TopicRadarItem).where(
        TopicRadarItem.workspace_id == workspace_id,
        TopicRadarItem.status != "archived",
    )
    if country_code:
        norm_country = _nfc(country_code).upper()
        if norm_country == "GB":
            norm_country = "UK"
        stmt = stmt.where(TopicRadarItem.country_code == norm_country)
    if scene_tag:
        norm_scene = normalize_scene_tag(scene_tag) or _nfc(scene_tag)
        stmt = stmt.where(TopicRadarItem.scene_tag == norm_scene)
    if priority:
        p_norm = _nfc(priority).upper()
        if p_norm in {"P0", "P1", "P2", "P3"}:
            stmt = stmt.where(TopicRadarItem.usage_priority.like(f"{p_norm}%"))
        else:
            stmt = stmt.where(TopicRadarItem.usage_priority == _nfc(priority))
    if product_line:
        pl = _nfc(product_line)
        if pl == "家纺与出行(P1)":
            stmt = stmt.where(TopicRadarItem.product_line.in_(["家纺与出行(P1)", "家居"]))
        else:
            stmt = stmt.where(TopicRadarItem.product_line == pl)

    rows = list((await session.execute(stmt.order_by(TopicRadarItem.created_at.asc()))).scalars())
    seen_keys: set[tuple[str, str]] = set()
    seeds: list[dict[str, Any]] = []
    for row in rows:
        if row.status == "archived":
            continue
        rm = row.raw_metrics or {}
        if rm.get("out_of_scope_minor_line") is True:
            continue
        if rm.get("excluded_no_content") is True:
            continue
        kw = _nfc(row.source_search_keyword or row.keyword)
        if not kw:
            continue
        market = _nfc(row.country_code).upper() or "FR"
        dedupe = (kw.lower(), market)
        if dedupe in seen_keys:
            continue
        seen_keys.add(dedupe)
        sub_cat = row.applicable_categories[0] if row.applicable_categories else None
        seeds.append(
            {
                "search_keyword": kw,
                "target_market": market,
                "locale": _resolve_market_and_locale(market, fallback="FR")[1],
                "target_platforms": list(default_platforms),
                "product_line": row.product_line,
                "sub_category": sub_cat,
                "scene_tag": row.scene_tag,
                "priority_hint": (row.usage_priority or "")[:2],
                "usage_priority": row.usage_priority or "",
            }
        )
        if len(seeds) >= max_batch_size:
            break
    return seeds


def _estimate_track_b_calls(
    seeds: list[dict[str, Any]],
    *,
    enrich_yt_details: bool,
    enrich_yt_p0_cap: int,
) -> tuple[int, float]:
    calls = 0
    cost = 0.0
    for seed in seeds:
        platforms = seed["target_platforms"]
        if "instagram" in platforms:
            calls += 1
            cost += COST_INSTAGRAM_SEARCH_USD
        if "tiktok" in platforms:
            calls += 1
            cost += COST_TIKTOK_SEARCH_USD
        if "youtube" in platforms:
            calls += 1
            cost += COST_YOUTUBE_SEARCH_USD
            if enrich_yt_details and enrich_yt_p0_cap > 0 and _is_p0_seed(seed):
                calls += enrich_yt_p0_cap
                cost += enrich_yt_p0_cap * COST_YOUTUBE_VIDEO_INFO_USD
    return calls, round(cost, 6)


async def expand_keyword_cooccurrence(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    items: list[dict[str, Any]] | None = None,
    *,
    seeds: list[dict[str, Any]] | None = None,
    product_line: str | None = None,
    country_code: str | None = None,
    priority: str | None = None,
    scene_tag: str | None = None,
    target_platforms: list[str] | None = None,
    enrich_yt_details: bool = False,
    enrich_yt_p0_top_n: int = 3,
    max_batch_size: int = 10,
    dry_run: bool = False,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Track B：基于业务种子词执行 IG / TT / YT 三平台共现 Hashtag 扩词与护栏隔离。"""
    resolved_settings = settings or get_settings()
    batch_cap = max(1, min(int(max_batch_size), 50))
    yt_p0_cap = max(0, min(int(enrich_yt_p0_top_n), 3))
    default_platforms = [
        p
        for p in (
            normalize_platform(str(raw))
            for raw in (target_platforms or list(AUTO_COLLECT_PLATFORMS))
        )
        if p in AUTO_COLLECT_PLATFORMS
    ] or list(AUTO_COLLECT_PLATFORMS)

    explicit_list = items if items is not None else seeds
    normalized_seeds: list[dict[str, Any]] = []
    if explicit_list is not None and len(explicit_list) > 0:
        for raw_seed in explicit_list:
            if not isinstance(raw_seed, dict):
                continue
            entry = _normalize_seed_entry(
                raw_seed,
                default_platforms=default_platforms,
                default_country=country_code,
                default_product_line=product_line,
                default_scene_tag=scene_tag,
            )
            if entry is not None:
                normalized_seeds.append(entry)
            if len(normalized_seeds) >= batch_cap:
                break
    else:
        normalized_seeds = await _load_seeds_from_db(
            session,
            workspace_id,
            product_line=product_line,
            country_code=country_code,
            priority=priority,
            scene_tag=scene_tag,
            default_platforms=default_platforms,
            max_batch_size=batch_cap,
        )

    estimated_calls, estimated_cost = _estimate_track_b_calls(
        normalized_seeds,
        enrich_yt_details=enrich_yt_details,
        enrich_yt_p0_cap=yt_p0_cap,
    )
    transport_mode, rem_calls, rem_budget = await _budget_snapshot(session, resolved_settings)

    if dry_run or not normalized_seeds:
        return {
            "dry_run": dry_run,
            "estimated_calls": estimated_calls,
            "estimated_cost_usd": estimated_cost,
            "actual_calls": 0,
            "actual_cost_usd": 0.0,
            "remaining_daily_calls": rem_calls,
            "remaining_daily_budget_usd": rem_budget,
            "transport_mode": transport_mode,
            "seeds_processed": len(normalized_seeds) if dry_run else 0,
            "items_created": 0,
            "items_updated": 0,
            "candidates": [],
            "isolated_variant_candidates": [],
            "per_platform_stats": {},
            "warnings": [] if normalized_seeds else ["未找到可扩词的种子词条"],
        }

    current_now = datetime.now(UTC)
    actual_calls = 0
    actual_cost = 0.0
    items_created = 0
    items_updated = 0
    warnings: list[str] = []
    candidates: list[dict[str, Any]] = []
    isolated_variant_candidates: list[dict[str, Any]] = []

    platform_stats: dict[str, dict[str, Any]] = {
        "instagram": {"posts_fetched": 0, "unique_hashtags": 0, "code_missing_count": 0},
        "tiktok": {
            "videos_fetched": 0,
            "native_videos": 0,
            "leak_videos": 0,
            "unique_native_hashtags": 0,
            "isolated_variant_hashtags": 0,
        },
        "youtube": {
            "videos_fetched": 0,
            "unique_hashtags": 0,
            "detail_calls": 0,
            "native_phrases": [],
        },
    }

    def _build_wm_related_lines(
        scene_label: str | None,
        inferred_scenes: list[str],
        inferred_lines: list[str],
        fallback_text: str,
    ) -> list[str]:
        if scene_label != "Working Moms" and "Working Moms" not in inferred_scenes:
            return []
        combined = set(inferred_lines) | set(
            infer_working_moms_related_product_lines(fallback_text)
        )
        return [ln for ln in PRODUCT_LINES if ln in combined]

    async def _attach_seed_enrichment(
        *,
        platform_name: str,
        locale_val: str,
        search_phrase: str,
        supp_phrases: list[str],
        scene_info: dict[str, Any],
    ) -> None:
        if not supp_phrases and not scene_info["inferred_scenes"]:
            return
        seed_key = normalize_topic_key(search_phrase)
        compact_seed_key = normalize_topic_key(derive_compact_hashtag(search_phrase))
        candidate_keys = list({seed_key, compact_seed_key})
        seed_rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == workspace_id,
                        TopicRadarItem.platform == platform_name,
                        TopicRadarItem.locale == locale_val,
                        TopicRadarItem.normalized_key.in_(candidate_keys),
                        TopicRadarItem.status != "archived",
                    )
                )
            ).scalars()
        )
        for s_row in seed_rows:
            rm = dict(s_row.raw_metrics or {})
            if rm.get("out_of_scope_minor_line") is True or rm.get("excluded_no_content") is True:
                continue
            if supp_phrases:
                rm["supplemental_keywords"] = _merge_unique_strings(
                    list(rm.get("supplemental_keywords") or []), supp_phrases
                )
            if scene_info["inferred_scenes"]:
                rm["inferred_scenes"] = _merge_unique_strings(
                    list(rm.get("inferred_scenes") or []), scene_info["inferred_scenes"]
                )
                prev_cnts = rm.get("scene_evidence_counts") or {}
                merged_cnts = dict(prev_cnts) if isinstance(prev_cnts, dict) else {}
                for sc, cnt in scene_info["scene_evidence_counts"].items():
                    merged_cnts[sc] = max(_safe_int(merged_cnts.get(sc)), _safe_int(cnt))
                rm["scene_evidence_counts"] = merged_cnts
            wm_lines = _build_wm_related_lines(
                s_row.scene_tag,
                list(rm.get("inferred_scenes") or []),
                scene_info["related_product_lines"],
                f"{search_phrase} {s_row.keyword}",
            )
            if wm_lines:
                merged_lines = set(rm.get("related_product_lines") or []) | set(wm_lines)
                rm["related_product_lines"] = [ln for ln in PRODUCT_LINES if ln in merged_lines]
            if not s_row.scene_tag and scene_info["primary_scene"]:
                s_row.scene_tag = scene_info["primary_scene"]
            s_row.raw_metrics = rm

    for seed in normalized_seeds:
        search_kw = seed["search_keyword"]
        target_market = seed["target_market"]
        api_region = "GB" if target_market == "UK" else target_market
        locale = seed["locale"]
        resolved_line, applicable_categories = _normalize_line_and_category(
            seed.get("product_line"), seed.get("sub_category")
        )
        raw_scene = seed.get("scene_tag")
        resolved_scene = (
            (normalize_scene_tag(raw_scene) or _nfc(raw_scene)[:120]) if raw_scene else None
        )
        usage_priority = _resolve_usage_priority(
            priority_hint=seed.get("priority_hint"),
            usage_priority=seed.get("usage_priority"),
            product_line=resolved_line,
        )
        platforms: list[str] = seed["target_platforms"]

        # IG Channel (NEVER call v3!)
        if "instagram" in platforms:
            ig_res = await call_tikhub_endpoint(
                ENDPOINT_INSTAGRAM_GENERAL_SEARCH,
                method="GET",
                query_params={"keyword": search_kw},
                platform="instagram",
                operation="instagram_general_search",
                estimated_cost_usd=COST_INSTAGRAM_SEARCH_USD,
                max_cost_usd=MAX_PROXY_SINGLE_CALL_COST_USD,
                settings=resolved_settings,
                session=session,
                workspace_id=workspace_id,
            )
            actual_calls += 1
            actual_cost += float(ig_res.cost_usd or 0.0)
            if not ig_res.ok:
                warnings.append(f"IG 搜索失败（{search_kw}）：{ig_res.error_code or 'unknown'}")
            else:
                ig_tags: dict[str, dict[str, Any]] = {}
                ig_all_samples: list[dict[str, Any]] = []
                for post in ig_res.items:
                    if not isinstance(post, dict):
                        continue
                    platform_stats["instagram"]["posts_fetched"] += 1
                    tags = extract_instagram_hashtags(post)
                    sample = _instagram_sample_post(post, tags)
                    ig_all_samples.append(sample)
                    if sample["url"] is None:
                        platform_stats["instagram"]["code_missing_count"] += 1
                    engagement = int(sample["like_count"]) + int(sample["comment_count"])
                    for tag in tags:
                        compact_tag = ensure_compact_hashtag(tag)
                        key = normalize_topic_key(compact_tag)
                        bucket = ig_tags.setdefault(
                            key,
                            {
                                "hashtag": compact_tag,
                                "count": 0,
                                "engagements": [],
                                "samples": [],
                            },
                        )
                        bucket["count"] += 1
                        bucket["engagements"].append(engagement)
                        bucket["samples"].append(sample)
                ig_seed_scene = infer_scenes_from_posts(ig_all_samples)
                ig_supplements = extract_supplemental_keywords(
                    ig_all_samples,
                    existing_seed_phrases=[search_kw],
                    market=target_market,
                    max_phrases=8,
                )
                ig_supp_phrases = [str(s["phrase"]) for s in ig_supplements if s.get("phrase")]
                platform_stats["instagram"]["unique_hashtags"] += len(ig_tags)
                for key, bucket in sorted(
                    ig_tags.items(),
                    key=lambda pair: (pair[1]["count"], sum(pair[1]["engagements"])),
                    reverse=True,
                ):
                    avg_eng = (
                        int(round(sum(bucket["engagements"]) / len(bucket["engagements"])))
                        if bucket["engagements"]
                        else 0
                    )
                    top_samples = _merge_sample_posts([], bucket["samples"], limit=3)
                    tag_scene = infer_scenes_from_posts(top_samples)
                    wm_lines = _build_wm_related_lines(
                        resolved_scene,
                        tag_scene["inferred_scenes"],
                        tag_scene["related_product_lines"],
                        f"{search_kw} {bucket['hashtag']}",
                    )
                    ig_metrics: dict[str, Any] = {
                        "source_search_keyword": search_kw,
                        "sample_post_count": int(bucket["count"]),
                        "avg_engagement": avg_eng,
                        "increment_source": INCREMENT_SOURCE_COOCCURRENCE,
                        "local_validation_status": "实网共现待业务复核",
                        "volume_caliber_type": "sample_window_cooccurrence",
                        "supplemental_keywords": ig_supp_phrases,
                        "inferred_scenes": tag_scene["inferred_scenes"],
                        "scene_evidence_counts": tag_scene["scene_evidence_counts"],
                    }
                    if wm_lines:
                        ig_metrics["related_product_lines"] = wm_lines
                    if classify_cross_domain_viral_noise(
                        bucket["hashtag"],
                        source_video_count=int(bucket["count"]),
                        primary_volume=0,
                        discovery_track="ig_post_expansion",
                    )[0]:
                        continue
                    item_id, action = await _upsert_expanded_item(
                        session,
                        workspace_id,
                        platform="instagram",
                        locale=locale,
                        country_code=target_market,
                        keyword=bucket["hashtag"],
                        product_line=resolved_line,
                        applicable_categories=applicable_categories,
                        scene_tag=resolved_scene or tag_scene["primary_scene"],
                        discovery_track="ig_post_expansion",
                        source_search_keyword=search_kw,
                        source_video_count=int(bucket["count"]),
                        primary_volume=0,
                        secondary_volume=avg_eng,
                        reference_market=None,
                        needs_market_variant=False,
                        sample_posts=top_samples,
                        raw_metrics=ig_metrics,
                        volume_caliber_note=(
                            f"样本窗口共现（IG样本 {bucket['count']} 帖，未获取全站总帖量）"
                        ),
                        usage_priority=usage_priority,
                        transport_used=ig_res.transport_used,
                        has_native_observation=True,
                        has_authoritative_primary_volume=False,
                        now=current_now,
                    )
                    items_created += 1 if action == "created" else 0
                    items_updated += 1 if action == "updated" else 0
                    candidates.append(
                        {
                            "item_id": str(item_id),
                            "action": action,
                            "hashtag": bucket["hashtag"],
                            "keyword": bucket["hashtag"],
                            "normalized_key": key,
                            "platform": "instagram",
                            "locale": locale,
                            "country_code": target_market,
                            "product_line": resolved_line,
                            "scene_tag": resolved_scene or tag_scene["primary_scene"],
                            "discovery_track": "ig_post_expansion",
                            "source_search_keyword": search_kw,
                            "source_video_count": int(bucket["count"]),
                            "native_video_count": int(bucket["count"]),
                            "primary_volume": 0,
                            "volume_primary": 0,
                            "secondary_volume": avg_eng,
                            "volume_caliber_type": "sample_window_cooccurrence",
                            "increment_source": INCREMENT_SOURCE_COOCCURRENCE,
                            "supplemental_keywords": ig_supp_phrases,
                            "reference_market": None,
                            "needs_market_variant": False,
                            "sample_posts": top_samples,
                        }
                    )
                for supp in ig_supplements[:2]:
                    supp_phrase = str(supp["phrase"])
                    if not is_domain_relevant_phrase(supp_phrase):
                        continue
                    supp_tag = ensure_compact_hashtag(str(supp["compact_hashtag"]))
                    supp_key = normalize_topic_key(supp_tag)
                    if supp_key in ig_tags:
                        continue
                    supp_tokens = supp_phrase.split()
                    matching_samples = [
                        s
                        for s in ig_all_samples
                        if all(tok in s["title"].lower() for tok in supp_tokens)
                    ]
                    top_supp_samples = _merge_sample_posts([], matching_samples, limit=3)
                    supp_scene = infer_scenes_from_posts(top_supp_samples)
                    wm_lines = _build_wm_related_lines(
                        resolved_scene or supp.get("inferred_scene"),
                        supp_scene["inferred_scenes"],
                        supp_scene["related_product_lines"],
                        f"{search_kw} {supp_phrase}",
                    )
                    supp_metrics: dict[str, Any] = {
                        "source_search_keyword": search_kw,
                        "sample_post_count": int(supp["post_count"]),
                        "supplemental_keywords": [supp_phrase],
                        "increment_source": INCREMENT_SOURCE_SCENE_SUPPLEMENT,
                        "is_scene_inferred_supplement": True,
                        "local_validation_status": "实网共现待业务复核",
                        "volume_caliber_type": "sample_window_cooccurrence",
                        "inferred_scenes": supp_scene["inferred_scenes"],
                        "scene_evidence_counts": supp_scene["scene_evidence_counts"],
                    }
                    if wm_lines:
                        supp_metrics["related_product_lines"] = wm_lines
                    if classify_cross_domain_viral_noise(
                        supp_tag,
                        source_video_count=int(supp["post_count"]),
                        primary_volume=0,
                        discovery_track="ig_post_expansion",
                    )[0]:
                        continue
                    s_id, s_action = await _upsert_expanded_item(
                        session,
                        workspace_id,
                        platform="instagram",
                        locale=locale,
                        country_code=target_market,
                        keyword=supp_tag,
                        product_line=resolved_line,
                        applicable_categories=applicable_categories,
                        scene_tag=resolved_scene or supp.get("inferred_scene"),
                        discovery_track="ig_post_expansion",
                        source_search_keyword=search_kw,
                        source_video_count=int(supp["post_count"]),
                        primary_volume=0,
                        secondary_volume=int(supp["total_engagement"]),
                        reference_market=None,
                        needs_market_variant=False,
                        sample_posts=top_supp_samples,
                        raw_metrics=supp_metrics,
                        volume_caliber_note=(
                            f"样本窗口共现（IG样本 {supp['post_count']} 帖，未获取全站总帖量）"
                        ),
                        usage_priority=usage_priority,
                        transport_used=ig_res.transport_used,
                        has_native_observation=True,
                        has_authoritative_primary_volume=False,
                        now=current_now,
                    )
                    items_created += 1 if s_action == "created" else 0
                    items_updated += 1 if s_action == "updated" else 0
                    candidates.append(
                        {
                            "item_id": str(s_id),
                            "action": s_action,
                            "hashtag": supp_tag,
                            "keyword": supp_tag,
                            "normalized_key": supp_key,
                            "platform": "instagram",
                            "locale": locale,
                            "country_code": target_market,
                            "product_line": resolved_line,
                            "scene_tag": resolved_scene or supp.get("inferred_scene"),
                            "discovery_track": "ig_post_expansion",
                            "source_search_keyword": search_kw,
                            "source_video_count": int(supp["post_count"]),
                            "native_video_count": int(supp["post_count"]),
                            "primary_volume": 0,
                            "volume_primary": 0,
                            "secondary_volume": int(supp["total_engagement"]),
                            "volume_caliber_type": "sample_window_cooccurrence",
                            "increment_source": INCREMENT_SOURCE_SCENE_SUPPLEMENT,
                            "supplemental_keywords": [supp_phrase],
                            "reference_market": None,
                            "needs_market_variant": False,
                            "sample_posts": top_supp_samples,
                        }
                    )
                await _attach_seed_enrichment(
                    platform_name="instagram",
                    locale_val=locale,
                    search_phrase=search_kw,
                    supp_phrases=ig_supp_phrases,
                    scene_info=ig_seed_scene,
                )

        # TT Channel (Soft-region & language purity guard)
        if "tiktok" in platforms:
            tt_res = await call_tikhub_endpoint(
                ENDPOINT_TIKTOK_VIDEO_SEARCH,
                method="GET",
                query_params={
                    "keyword": search_kw,
                    "sort_type": 0,
                    "publish_time": 0,
                    "count": 20,
                    "region": api_region,
                },
                platform="tiktok",
                operation="tiktok_keyword_expansion",
                estimated_cost_usd=COST_TIKTOK_SEARCH_USD,
                max_cost_usd=MAX_PROXY_SINGLE_CALL_COST_USD,
                settings=resolved_settings,
                session=session,
                workspace_id=workspace_id,
            )
            actual_calls += 1
            actual_cost += float(tt_res.cost_usd or 0.0)
            if not tt_res.ok:
                warnings.append(f"TT 搜索失败（{search_kw}）：{tt_res.error_code or 'unknown'}")
            else:
                tt_tags: dict[str, dict[str, Any]] = {}
                tt_native_samples: list[dict[str, Any]] = []
                for video in tt_res.items:
                    if not isinstance(video, dict):
                        continue
                    platform_stats["tiktok"]["videos_fetched"] += 1
                    is_native, leak_region = classify_tiktok_market_purity(video, target_market)
                    tags = extract_tiktok_hashtags(video)
                    sample = _tiktok_sample_post(video, tags)
                    if is_native:
                        platform_stats["tiktok"]["native_videos"] += 1
                        tt_native_samples.append(sample)
                    else:
                        platform_stats["tiktok"]["leak_videos"] += 1
                    for tag in tags:
                        compact_tag = ensure_compact_hashtag(tag)
                        key = normalize_topic_key(compact_tag)
                        bucket = tt_tags.setdefault(
                            key,
                            {
                                "hashtag": compact_tag,
                                "video_count": 0,
                                "native_video_count": 0,
                                "leak_regions": Counter(),
                                "cumulative_play": 0,
                                "samples": [],
                            },
                        )
                        bucket["video_count"] += 1
                        bucket["cumulative_play"] += int(sample["view_count"])
                        bucket["samples"].append(sample)
                        if is_native:
                            bucket["native_video_count"] += 1
                        elif leak_region:
                            bucket["leak_regions"][leak_region] += 1

                tt_seed_scene = infer_scenes_from_posts(tt_native_samples)
                tt_supplements = extract_supplemental_keywords(
                    tt_native_samples,
                    existing_seed_phrases=[search_kw],
                    market=target_market,
                    max_phrases=8,
                )
                tt_supp_phrases = [str(s["phrase"]) for s in tt_supplements if s.get("phrase")]

                for key, bucket in tt_tags.items():
                    is_isolated = int(bucket["native_video_count"]) == 0
                    if is_isolated:
                        top_leak = (
                            bucket["leak_regions"].most_common(1)[0][0]
                            if bucket["leak_regions"]
                            else None
                        )
                        ref_market = top_leak or "US"
                        track = "cross_market_variant"
                        platform_stats["tiktok"]["isolated_variant_hashtags"] += 1
                        val_status = (
                            "美国跨市场参考（需本土化变体）"
                            if ref_market == "US"
                            else "待当地业务方校验"
                        )
                    else:
                        ref_market = None
                        track = "tt_keyword_expansion"
                        platform_stats["tiktok"]["unique_native_hashtags"] += 1
                        val_status = "实网共现待业务复核"
                    top_samples = _merge_sample_posts([], bucket["samples"], limit=3)
                    tag_scene = infer_scenes_from_posts(top_samples)
                    wm_lines = _build_wm_related_lines(
                        resolved_scene,
                        tag_scene["inferred_scenes"],
                        tag_scene["related_product_lines"],
                        f"{search_kw} {bucket['hashtag']}",
                    )
                    caliber_note = (
                        f"TT样本累计播放量（跨市场泄露隔离，参考{ref_market}，"
                        f"样本{bucket['video_count']}条，严禁跨平台混加）"
                        if is_isolated
                        else (
                            f"TT样本累计播放量（原生样本 {bucket['native_video_count']}/"
                            f"{bucket['video_count']} 条，累计播放 {bucket['cumulative_play']:,}，"
                            "严禁跨平台混加）"
                        )
                    )
                    tt_metrics: dict[str, Any] = {
                        "source_search_keyword": search_kw,
                        "native_video_count": int(bucket["native_video_count"]),
                        "total_video_count": int(bucket["video_count"]),
                        "leak_regions": dict(bucket["leak_regions"]),
                        "increment_source": INCREMENT_SOURCE_COOCCURRENCE,
                        "local_validation_status": val_status,
                        "volume_caliber_type": "tt_sample_cumulative_plays",
                        "supplemental_keywords": [] if is_isolated else tt_supp_phrases,
                        "inferred_scenes": tag_scene["inferred_scenes"],
                        "scene_evidence_counts": tag_scene["scene_evidence_counts"],
                    }
                    if wm_lines:
                        tt_metrics["related_product_lines"] = wm_lines
                    if classify_cross_domain_viral_noise(
                        bucket["hashtag"],
                        source_video_count=int(bucket["video_count"]),
                        primary_volume=int(bucket["cumulative_play"]),
                        discovery_track=track,
                    )[0]:
                        continue
                    item_id, action = await _upsert_expanded_item(
                        session,
                        workspace_id,
                        platform="tiktok",
                        locale=locale,
                        country_code=target_market,
                        keyword=bucket["hashtag"],
                        product_line=resolved_line,
                        applicable_categories=applicable_categories,
                        scene_tag=resolved_scene or tag_scene["primary_scene"],
                        discovery_track=track,
                        source_search_keyword=search_kw,
                        source_video_count=int(bucket["video_count"]),
                        primary_volume=int(bucket["cumulative_play"]),
                        secondary_volume=int(bucket["native_video_count"]),
                        reference_market=ref_market,
                        needs_market_variant=is_isolated,
                        sample_posts=top_samples,
                        raw_metrics=tt_metrics,
                        volume_caliber_note=caliber_note,
                        usage_priority=usage_priority,
                        transport_used=tt_res.transport_used,
                        has_native_observation=not is_isolated,
                        has_authoritative_primary_volume=True,
                        now=current_now,
                    )
                    items_created += 1 if action == "created" else 0
                    items_updated += 1 if action == "updated" else 0
                    cand_dict = {
                        "item_id": str(item_id),
                        "action": action,
                        "hashtag": bucket["hashtag"],
                        "keyword": bucket["hashtag"],
                        "normalized_key": key,
                        "platform": "tiktok",
                        "locale": locale,
                        "country_code": target_market,
                        "product_line": resolved_line,
                        "scene_tag": resolved_scene or tag_scene["primary_scene"],
                        "discovery_track": track,
                        "source_search_keyword": search_kw,
                        "source_video_count": int(bucket["video_count"]),
                        "native_video_count": int(bucket["native_video_count"]),
                        "primary_volume": int(bucket["cumulative_play"]),
                        "volume_primary": int(bucket["cumulative_play"]),
                        "secondary_volume": int(bucket["native_video_count"]),
                        "volume_caliber_type": "tt_sample_cumulative_plays",
                        "increment_source": INCREMENT_SOURCE_COOCCURRENCE,
                        "reference_market": ref_market,
                        "needs_market_variant": is_isolated,
                        "sample_posts": top_samples,
                    }
                    if is_isolated:
                        isolated_variant_candidates.append(cand_dict)
                    else:
                        candidates.append(cand_dict)
                for supp in tt_supplements[:2]:
                    supp_phrase = str(supp["phrase"])
                    if not is_domain_relevant_phrase(supp_phrase):
                        continue
                    supp_tag = ensure_compact_hashtag(str(supp["compact_hashtag"]))
                    supp_key = normalize_topic_key(supp_tag)
                    if supp_key in tt_tags:
                        continue
                    supp_tokens = supp_phrase.split()
                    matching_samples = [
                        s
                        for s in tt_native_samples
                        if all(tok in s["title"].lower() for tok in supp_tokens)
                    ]
                    supp_plays = sum(int(s["view_count"]) for s in matching_samples)
                    top_supp_samples = _merge_sample_posts([], matching_samples, limit=3)
                    supp_scene = infer_scenes_from_posts(top_supp_samples)
                    wm_lines = _build_wm_related_lines(
                        resolved_scene or supp.get("inferred_scene"),
                        supp_scene["inferred_scenes"],
                        supp_scene["related_product_lines"],
                        f"{search_kw} {supp_phrase}",
                    )
                    supp_metrics = {
                        "source_search_keyword": search_kw,
                        "native_video_count": int(supp["post_count"]),
                        "total_video_count": int(supp["post_count"]),
                        "supplemental_keywords": [supp_phrase],
                        "increment_source": INCREMENT_SOURCE_SCENE_SUPPLEMENT,
                        "is_scene_inferred_supplement": True,
                        "local_validation_status": "实网共现待业务复核",
                        "volume_caliber_type": "tt_sample_cumulative_plays",
                        "inferred_scenes": supp_scene["inferred_scenes"],
                        "scene_evidence_counts": supp_scene["scene_evidence_counts"],
                    }
                    if wm_lines:
                        supp_metrics["related_product_lines"] = wm_lines
                    if classify_cross_domain_viral_noise(
                        supp_tag,
                        source_video_count=int(supp["post_count"]),
                        primary_volume=supp_plays,
                        discovery_track="tt_keyword_expansion",
                    )[0]:
                        continue
                    s_id, s_action = await _upsert_expanded_item(
                        session,
                        workspace_id,
                        platform="tiktok",
                        locale=locale,
                        country_code=target_market,
                        keyword=supp_tag,
                        product_line=resolved_line,
                        applicable_categories=applicable_categories,
                        scene_tag=resolved_scene or supp.get("inferred_scene"),
                        discovery_track="tt_keyword_expansion",
                        source_search_keyword=search_kw,
                        source_video_count=int(supp["post_count"]),
                        primary_volume=supp_plays,
                        secondary_volume=int(supp["post_count"]),
                        reference_market=None,
                        needs_market_variant=False,
                        sample_posts=top_supp_samples,
                        raw_metrics=supp_metrics,
                        volume_caliber_note=(
                            f"TT样本累计播放量（场景补充短语样本 {supp['post_count']} 条，"
                            f"累计播放 {supp_plays:,}，严禁跨平台混加）"
                        ),
                        usage_priority=usage_priority,
                        transport_used=tt_res.transport_used,
                        has_native_observation=True,
                        has_authoritative_primary_volume=True,
                        now=current_now,
                    )
                    items_created += 1 if s_action == "created" else 0
                    items_updated += 1 if s_action == "updated" else 0
                    candidates.append(
                        {
                            "item_id": str(s_id),
                            "action": s_action,
                            "hashtag": supp_tag,
                            "keyword": supp_tag,
                            "normalized_key": supp_key,
                            "platform": "tiktok",
                            "locale": locale,
                            "country_code": target_market,
                            "product_line": resolved_line,
                            "scene_tag": resolved_scene or supp.get("inferred_scene"),
                            "discovery_track": "tt_keyword_expansion",
                            "source_search_keyword": search_kw,
                            "source_video_count": int(supp["post_count"]),
                            "native_video_count": int(supp["post_count"]),
                            "primary_volume": supp_plays,
                            "volume_primary": supp_plays,
                            "secondary_volume": int(supp["post_count"]),
                            "volume_caliber_type": "tt_sample_cumulative_plays",
                            "increment_source": INCREMENT_SOURCE_SCENE_SUPPLEMENT,
                            "supplemental_keywords": [supp_phrase],
                            "reference_market": None,
                            "needs_market_variant": False,
                            "sample_posts": top_supp_samples,
                        }
                    )
                await _attach_seed_enrichment(
                    platform_name="tiktok",
                    locale_val=locale,
                    search_phrase=search_kw,
                    supp_phrases=tt_supp_phrases,
                    scene_info=tt_seed_scene,
                )

        # YT Channel (Multilingual viewCountText cleaner + P0 detail cap)
        if "youtube" in platforms:
            yt_res = await call_tikhub_endpoint(
                ENDPOINT_YOUTUBE_GENERAL_SEARCH,
                method="GET",
                query_params={
                    "search_query": search_kw,
                    "language_code": locale,
                    "country_code": api_region,
                    "time_zone": _MARKET_TIME_ZONES.get(target_market, "Europe/Paris"),
                },
                platform="youtube",
                operation="youtube_general_search",
                estimated_cost_usd=COST_YOUTUBE_SEARCH_USD,
                max_cost_usd=MAX_PROXY_SINGLE_CALL_COST_USD,
                settings=resolved_settings,
                session=session,
                workspace_id=workspace_id,
            )
            actual_calls += 1
            actual_cost += float(yt_res.cost_usd or 0.0)
            if not yt_res.ok:
                warnings.append(f"YT 搜索失败（{search_kw}）：{yt_res.error_code or 'unknown'}")
            else:
                yt_videos = [
                    _youtube_video_record(renderer)
                    for renderer in yt_res.items
                    if isinstance(renderer, dict)
                ]
                platform_stats["youtube"]["videos_fetched"] += len(yt_videos)

                # 护栏 (d2)：仅 P0 种子且显式开启时调用 get_video_info，硬顶 <= 3。
                if enrich_yt_details and yt_p0_cap > 0 and _is_p0_seed(seed):
                    eligible_for_detail = sorted(
                        (v for v in yt_videos if v["video_id"]),
                        key=lambda v: int(v["view_count"]),
                        reverse=True,
                    )[:yt_p0_cap]
                    for vid_rec in eligible_for_detail:
                        info_res = await call_tikhub_endpoint(
                            ENDPOINT_YOUTUBE_VIDEO_INFO,
                            method="GET",
                            query_params={
                                "video_id": vid_rec["video_id"],
                                "language_code": locale,
                            },
                            platform="youtube",
                            operation="youtube_video_info",
                            estimated_cost_usd=COST_YOUTUBE_VIDEO_INFO_USD,
                            max_cost_usd=MAX_PROXY_SINGLE_CALL_COST_USD,
                            settings=resolved_settings,
                            session=session,
                            workspace_id=workspace_id,
                        )
                        actual_calls += 1
                        actual_cost += float(info_res.cost_usd or 0.0)
                        platform_stats["youtube"]["detail_calls"] += 1
                        if not info_res.ok:
                            warnings.append(
                                f"YT 详情补全失败（{vid_rec['video_id']}）："
                                f"{info_res.error_code or 'unknown'}"
                            )
                            continue
                        full_desc, detail_views = _extract_yt_detail_text_and_views(
                            info_res.payload
                        )
                        vid_rec["full_description"] = full_desc
                        if detail_views > int(vid_rec["view_count"]):
                            vid_rec["view_count"] = detail_views

                yt_tags: dict[str, dict[str, Any]] = {}
                yt_all_samples: list[dict[str, Any]] = []
                for vid_rec in yt_videos:
                    tags = extract_youtube_hashtags(
                        (vid_rec["title"], vid_rec["snippet"], vid_rec["full_description"])
                    )
                    sample = {
                        "id": vid_rec["video_id"],
                        "title": vid_rec["title"][:400],
                        "author": vid_rec["author"][:120],
                        "url": vid_rec["url"],
                        "view_count": int(vid_rec["view_count"]),
                        "like_count": 0,
                        "comment_count": 0,
                        "published_at": vid_rec["published_at"],
                        "snippet": vid_rec["snippet"],
                        "full_description": vid_rec["full_description"],
                        "co_hashtags": tags[:12],
                    }
                    yt_all_samples.append(sample)
                    for tag in tags:
                        compact_tag = ensure_compact_hashtag(tag)
                        key = normalize_topic_key(compact_tag)
                        bucket = yt_tags.setdefault(
                            key,
                            {
                                "hashtag": compact_tag,
                                "video_count": 0,
                                "total_views": 0,
                                "samples": [],
                            },
                        )
                        bucket["video_count"] += 1
                        bucket["total_views"] += int(vid_rec["view_count"])
                        bucket["samples"].append(sample)

                # Precision Fix A：不再将带空格 YT 标题 bigram 塞入 yt_tags / keyword，
                # 统一经由场景推理提取为 non-# 自然短语写入 supplemental_keywords。
                yt_seed_scene = infer_scenes_from_posts(yt_all_samples)
                yt_supplements = extract_supplemental_keywords(
                    yt_all_samples,
                    existing_seed_phrases=[search_kw],
                    market=target_market,
                    max_phrases=8,
                )
                yt_supp_phrases = [str(s["phrase"]) for s in yt_supplements if s.get("phrase")]
                if yt_supp_phrases:
                    existing_phrases = list(platform_stats["youtube"]["native_phrases"])
                    for entry in yt_supplements[:8]:
                        existing_phrases.append(
                            {"phrase": entry["phrase"], "freq": entry["post_count"]}
                        )
                    platform_stats["youtube"]["native_phrases"] = existing_phrases[:15]

                platform_stats["youtube"]["unique_hashtags"] += len(yt_tags)
                for key, bucket in sorted(
                    yt_tags.items(),
                    key=lambda pair: (pair[1]["video_count"], pair[1]["total_views"]),
                    reverse=True,
                ):
                    top_samples = _merge_sample_posts([], bucket["samples"], limit=3)
                    tag_scene = infer_scenes_from_posts(top_samples)
                    wm_lines = _build_wm_related_lines(
                        resolved_scene,
                        tag_scene["inferred_scenes"],
                        tag_scene["related_product_lines"],
                        f"{search_kw} {bucket['hashtag']}",
                    )
                    yt_metrics: dict[str, Any] = {
                        "source_search_keyword": search_kw,
                        "sample_video_count": int(bucket["video_count"]),
                        "sample_total_views": int(bucket["total_views"]),
                        "increment_source": INCREMENT_SOURCE_COOCCURRENCE,
                        "local_validation_status": "实网共现待业务复核",
                        "volume_caliber_type": "sample_window_cooccurrence",
                        "supplemental_keywords": yt_supp_phrases,
                        "inferred_scenes": tag_scene["inferred_scenes"],
                        "scene_evidence_counts": tag_scene["scene_evidence_counts"],
                    }
                    if wm_lines:
                        yt_metrics["related_product_lines"] = wm_lines
                    if classify_cross_domain_viral_noise(
                        bucket["hashtag"],
                        source_video_count=int(bucket["video_count"]),
                        primary_volume=0,
                        discovery_track="yt_video_expansion",
                    )[0]:
                        continue
                    item_id, action = await _upsert_expanded_item(
                        session,
                        workspace_id,
                        platform="youtube",
                        locale=locale,
                        country_code=target_market,
                        keyword=bucket["hashtag"],
                        product_line=resolved_line,
                        applicable_categories=applicable_categories,
                        scene_tag=resolved_scene or tag_scene["primary_scene"],
                        discovery_track="yt_video_expansion",
                        source_search_keyword=search_kw,
                        source_video_count=int(bucket["video_count"]),
                        primary_volume=0,
                        secondary_volume=int(bucket["total_views"]),
                        reference_market=None,
                        needs_market_variant=False,
                        sample_posts=top_samples,
                        raw_metrics=yt_metrics,
                        volume_caliber_note=(
                            f"样本窗口共现（YT样本 {bucket['video_count']} 条视频，"
                            f"样本累计播放 {bucket['total_views']:,}，未获取全站总视频量）"
                        ),
                        usage_priority=usage_priority,
                        transport_used=yt_res.transport_used,
                        has_native_observation=True,
                        has_authoritative_primary_volume=False,
                        now=current_now,
                    )
                    items_created += 1 if action == "created" else 0
                    items_updated += 1 if action == "updated" else 0
                    candidates.append(
                        {
                            "item_id": str(item_id),
                            "action": action,
                            "hashtag": bucket["hashtag"],
                            "keyword": bucket["hashtag"],
                            "normalized_key": key,
                            "platform": "youtube",
                            "locale": locale,
                            "country_code": target_market,
                            "product_line": resolved_line,
                            "scene_tag": resolved_scene or tag_scene["primary_scene"],
                            "discovery_track": "yt_video_expansion",
                            "source_search_keyword": search_kw,
                            "source_video_count": int(bucket["video_count"]),
                            "native_video_count": int(bucket["video_count"]),
                            "primary_volume": 0,
                            "volume_primary": 0,
                            "secondary_volume": int(bucket["total_views"]),
                            "volume_caliber_type": "sample_window_cooccurrence",
                            "increment_source": INCREMENT_SOURCE_COOCCURRENCE,
                            "supplemental_keywords": yt_supp_phrases,
                            "reference_market": None,
                            "needs_market_variant": False,
                            "sample_posts": top_samples,
                        }
                    )
                for supp in yt_supplements[:2]:
                    supp_phrase = str(supp["phrase"])
                    if not is_domain_relevant_phrase(supp_phrase):
                        continue
                    supp_tag = ensure_compact_hashtag(str(supp["compact_hashtag"]))
                    supp_key = normalize_topic_key(supp_tag)
                    if supp_key in yt_tags:
                        continue
                    supp_tokens = supp_phrase.split()
                    matching_samples = [
                        s
                        for s in yt_all_samples
                        if all(
                            tok in f"{s['title']} {s['snippet']} {s['full_description']}".lower()
                            for tok in supp_tokens
                        )
                    ]
                    supp_views = sum(int(s["view_count"]) for s in matching_samples)
                    top_supp_samples = _merge_sample_posts([], matching_samples, limit=3)
                    supp_scene = infer_scenes_from_posts(top_supp_samples)
                    wm_lines = _build_wm_related_lines(
                        resolved_scene or supp.get("inferred_scene"),
                        supp_scene["inferred_scenes"],
                        supp_scene["related_product_lines"],
                        f"{search_kw} {supp_phrase}",
                    )
                    supp_metrics = {
                        "source_search_keyword": search_kw,
                        "sample_video_count": int(supp["post_count"]),
                        "sample_total_views": supp_views,
                        "supplemental_keywords": [supp_phrase],
                        "increment_source": INCREMENT_SOURCE_SCENE_SUPPLEMENT,
                        "is_scene_inferred_supplement": True,
                        "local_validation_status": "实网共现待业务复核",
                        "volume_caliber_type": "sample_window_cooccurrence",
                        "inferred_scenes": supp_scene["inferred_scenes"],
                        "scene_evidence_counts": supp_scene["scene_evidence_counts"],
                    }
                    if wm_lines:
                        supp_metrics["related_product_lines"] = wm_lines
                    if classify_cross_domain_viral_noise(
                        supp_tag,
                        source_video_count=int(supp["post_count"]),
                        primary_volume=0,
                        discovery_track="yt_video_expansion",
                    )[0]:
                        continue
                    s_id, s_action = await _upsert_expanded_item(
                        session,
                        workspace_id,
                        platform="youtube",
                        locale=locale,
                        country_code=target_market,
                        keyword=supp_tag,
                        product_line=resolved_line,
                        applicable_categories=applicable_categories,
                        scene_tag=resolved_scene or supp.get("inferred_scene"),
                        discovery_track="yt_video_expansion",
                        source_search_keyword=search_kw,
                        source_video_count=int(supp["post_count"]),
                        primary_volume=0,
                        secondary_volume=supp_views,
                        reference_market=None,
                        needs_market_variant=False,
                        sample_posts=top_supp_samples,
                        raw_metrics=supp_metrics,
                        volume_caliber_note=(
                            f"样本窗口共现（YT样本 {supp['post_count']} 条视频，"
                            f"样本累计播放 {supp_views:,}，未获取全站总视频量）"
                        ),
                        usage_priority=usage_priority,
                        transport_used=yt_res.transport_used,
                        has_native_observation=True,
                        has_authoritative_primary_volume=False,
                        now=current_now,
                    )
                    items_created += 1 if s_action == "created" else 0
                    items_updated += 1 if s_action == "updated" else 0
                    candidates.append(
                        {
                            "item_id": str(s_id),
                            "action": s_action,
                            "hashtag": supp_tag,
                            "keyword": supp_tag,
                            "normalized_key": supp_key,
                            "platform": "youtube",
                            "locale": locale,
                            "country_code": target_market,
                            "product_line": resolved_line,
                            "scene_tag": resolved_scene or supp.get("inferred_scene"),
                            "discovery_track": "yt_video_expansion",
                            "source_search_keyword": search_kw,
                            "source_video_count": int(supp["post_count"]),
                            "native_video_count": int(supp["post_count"]),
                            "primary_volume": 0,
                            "volume_primary": 0,
                            "secondary_volume": supp_views,
                            "volume_caliber_type": "sample_window_cooccurrence",
                            "increment_source": INCREMENT_SOURCE_SCENE_SUPPLEMENT,
                            "supplemental_keywords": [supp_phrase],
                            "reference_market": None,
                            "needs_market_variant": False,
                            "sample_posts": top_supp_samples,
                        }
                    )
                await _attach_seed_enrichment(
                    platform_name="youtube",
                    locale_val=locale,
                    search_phrase=search_kw,
                    supp_phrases=yt_supp_phrases,
                    scene_info=yt_seed_scene,
                )

    candidates.sort(
        key=lambda c: (
            0 if not c.get("needs_market_variant") else 1,
            -int(c.get("native_video_count") or 0),
            -int(c.get("source_video_count") or 0),
            -int(c.get("primary_volume") or 0),
        )
    )
    isolated_variant_candidates.sort(
        key=lambda c: (
            -int(c.get("source_video_count") or 0),
            -int(c.get("primary_volume") or 0),
        )
    )

    await session.commit()
    transport_mode, rem_calls, rem_budget = await _budget_snapshot(session, resolved_settings)
    return {
        "dry_run": False,
        "estimated_calls": estimated_calls,
        "estimated_cost_usd": estimated_cost,
        "actual_calls": actual_calls,
        "actual_cost_usd": round(actual_cost, 6),
        "remaining_daily_calls": rem_calls,
        "remaining_daily_budget_usd": rem_budget,
        "transport_mode": transport_mode,
        "seeds_processed": len(normalized_seeds),
        "items_created": items_created,
        "items_updated": items_updated,
        "candidates": candidates,
        "isolated_variant_candidates": isolated_variant_candidates,
        "per_platform_stats": platform_stats,
        "warnings": warnings,
    }


__all__ = [
    "COST_INSTAGRAM_SEARCH_USD",
    "COST_TIKTOK_SEARCH_USD",
    "COST_TIKTOK_TRENDS_USD",
    "COST_YOUTUBE_SEARCH_USD",
    "COST_YOUTUBE_VIDEO_INFO_USD",
    "DEFAULT_HASHTAG_STOPWORDS",
    "ENDPOINT_INSTAGRAM_GENERAL_SEARCH",
    "ENDPOINT_TIKTOK_TRENDS_HASHTAG",
    "ENDPOINT_TIKTOK_VIDEO_SEARCH",
    "ENDPOINT_YOUTUBE_GENERAL_SEARCH",
    "ENDPOINT_YOUTUBE_VIDEO_INFO",
    "build_safe_instagram_permalink",
    "classify_tiktok_market_purity",
    "clean_multilingual_view_count",
    "expand_keyword_cooccurrence",
    "expand_tk_2y_top_videos",
    "extract_instagram_hashtags",
    "extract_tiktok_hashtags",
    "extract_youtube_hashtags",
    "mark_item_excluded_no_content",
]
