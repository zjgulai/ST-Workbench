"""欧洲 6 国母语本土变体词典与实网 TikTok 核验服务。

设计约束：
- 严禁机器翻译：全部词条来自欧洲 6 国（UK/FR/DE/IT/ES/PL）母语表达；
- 核验通过词条统一标记 ``increment_source="欧站小语种变体"``，
  并强制 ``local_validation_status="待当地业务方校验"``，绝不越权自动转正；
- 检索成功但无有效母婴/目标市场内容的词条自动调用 ``mark_item_excluded_no_content``
  归档排除，关闭自动更新，避免消耗后续额度。
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.services.social_expansion_engine import (
    COST_TIKTOK_SEARCH_USD,
    ENDPOINT_TIKTOK_VIDEO_SEARCH,
    MAX_PROXY_SINGLE_CALL_COST_USD,
    _budget_snapshot,
    _merge_sample_posts,
    _normalize_line_and_category,
    _resolve_market_and_locale,
    _resolve_usage_priority,
    _tiktok_sample_post,
    _upsert_expanded_item,
    classify_tiktok_market_purity,
    extract_tiktok_hashtags,
    mark_item_excluded_no_content,
)
from data_intelligence_hub.services.social_scene_inference import (
    INCREMENT_SOURCE_EU_VARIANT,
    extract_supplemental_keywords,
    infer_scenes_from_posts,
)
from data_intelligence_hub.services.tikhub_transport import (
    TikHubTransportResult,
    call_tikhub_endpoint,
)
from data_intelligence_hub.topic_radar_constants import (
    PRODUCT_LINES,
    derive_compact_hashtag,
    infer_working_moms_related_product_lines,
    normalize_scene_tag,
)

# 欧洲 6 国母语变体词典：country -> category ("Working Moms" 或 5 大核心品线) -> native phrases
EU_6_COUNTRY_NATIVE_VARIANTS: dict[str, dict[str, tuple[str, ...]]] = {
    "UK": {
        "Working Moms": (
            "working mum",
            "return to work mum",
            "pumping at work",
            "nursery drop off",
            "mum guilt",
        ),
        "吸奶器(P0)": (
            "wearable breast pump",
            "hands free breast pump",
            "electric breast pump",
        ),
        "喂养(P0)": (
            "portable bottle warmer",
            "baby bottle washer",
            "baby bottle steriliser",
        ),
        "婴幼儿(P0)": (
            "baby monitor with camera",
            "white noise machine baby",
        ),
        "服纺(P1)": (
            "nursing bra",
            "maternity belly band",
        ),
        "家纺与出行(P1)": (
            "compact stroller",
            "baby carrier",
            "nappy bin",
        ),
    },
    "FR": {
        "Working Moms": (
            "maman active",
            "reprise du travail",
            "tirer son lait au travail",
            "charge mentale",
            "assmat",
            "équilibre vie pro vie perso",
            "culpabilité maternelle",
            "télétravail et bébé",
        ),
        "吸奶器(P0)": (
            "tire-lait mains libres",
            "tire-lait électrique",
            "tire-lait portable",
        ),
        "喂养(P0)": (
            "chauffe-biberon nomade",
            "lave-biberon",
            "stérilisateur biberon",
        ),
        "婴幼儿(P0)": (
            "babyphone caméra",
            "machine à bruit blanc bébé",
        ),
        "服纺(P1)": (
            "soutien-gorge allaitement",
            "ceinture de grossesse",
        ),
        "家纺与出行(P1)": (
            "poussette compacte",
            "porte-bébé",
            "poubelle à couches",
        ),
    },
    "DE": {
        "Working Moms": (
            "berufstätige Mama",
            "Vereinbarkeit",
            "Elternzeit Ende",
            "Kita-Eingewöhnung",
            "Abpumpen im Büro",
        ),
        "吸奶器(P0)": (
            "elektrische Milchpumpe",
            "freihändige Milchpumpe",
            "tragbare Milchpumpe",
        ),
        "喂养(P0)": (
            "tragbarer Flaschenwärmer",
            "Flaschenreiniger Baby",
            "Flaschensterilisator",
        ),
        "婴幼儿(P0)": (
            "Babyphone mit Kamera",
            "weißes Rauschen Baby",
        ),
        "服纺(P1)": (
            "Still-BH",
            "Schwangerschaftsgürtel",
        ),
        "家纺与出行(P1)": (
            "kompakter Kinderwagen",
            "Babytrage",
            "Windeleimer",
        ),
    },
    "IT": {
        "Working Moms": (
            "mamma lavoratrice",
            "rientro al lavoro",
            "asilo nido",
            "conciliazione lavoro famiglia",
        ),
        "吸奶器(P0)": (
            "tiralatte elettrico",
            "tiralatte mani libere",
            "tiralatte portatile",
        ),
        "喂养(P0)": (
            "scaldabiberon portatile",
            "lavabiberon",
            "sterilizzatore biberon",
        ),
        "婴幼儿(P0)": (
            "baby monitor con telecamera",
            "rumore bianco neonati",
        ),
        "服纺(P1)": (
            "reggiseno allattamento",
            "fascia gravidanza",
        ),
        "家纺与出行(P1)": (
            "passeggino leggero",
            "marsupio neonato",
            "mangiapannolini",
        ),
    },
    "ES": {
        "Working Moms": (
            "mamá trabajadora",
            "conciliación familiar",
            "vuelta al trabajo",
            "banco de leche",
            "vuelta a la guardería",
        ),
        "吸奶器(P0)": (
            "sacaleches eléctrico",
            "sacaleches manos libres",
            "sacaleches portátil",
        ),
        "喂养(P0)": (
            "calientabiberones portátil",
            "lavabiberones",
            "esterilizador de biberones",
        ),
        "婴幼儿(P0)": (
            "vigilabebés cámara",
            "ruido blanco bebé",
        ),
        "服纺(P1)": (
            "sujetador lactancia",
            "faja embarazo",
        ),
        "家纺与出行(P1)": (
            "silla de paseo ligera",
            "portabebés ergonómico",
            "contenedor de pañales",
        ),
    },
    "PL": {
        "Working Moms": (
            "pracująca mama",
            "powrót do pracy po macierzyńskim",
            "żłobek",
            "odciąganie pokarmu w pracy",
        ),
        "吸奶器(P0)": (
            "laktator elektryczny",
            "laktator bezprzewodowy",
            "laktator muszlowy",
        ),
        "喂养(P0)": (
            "podgrzewacz do butelek przenośny",
            "myjka do butelek",
            "sterylizator do butelek",
        ),
        "婴幼儿(P0)": (
            "niania elektroniczna z kamerą",
            "biały szum dla niemowląt",
        ),
        "服纺(P1)": (
            "biustonosz do karmienia",
            "pas ciążowy",
        ),
        "家纺与出行(P1)": (
            "lekki wózek spacerowy",
            "nosidełko ergonomiczne",
            "kosz na pieluchy",
        ),
    },
}

LOCAL_VALIDATION_PENDING = "待当地业务方校验"
_TOKEN_RE = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)*", re.UNICODE)
_ALNUM_TOKEN_RE = re.compile(r"[\w]+(?:-[\w]+)*", re.UNICODE)
_UNIT_ALNUM_RE = re.compile(
    r"^\d+(?:ml|cl|dl|l|g|kg|mg|cm|mm|m|oz|h|hr|hrs|d|w|v|fps|db|k|x)$",
    re.IGNORECASE,
)
_QUERY_STOPWORDS: frozenset[str] = frozenset(
    {
        # EN
        "the", "and", "or", "for", "with", "to", "of", "at", "in", "on", "by", "a", "an",
        # FR
        "le", "la", "les", "de", "du", "des", "et", "ou", "au", "aux", "en", "à", "pour",
        "dans", "avec", "sur", "par", "son", "sa", "ses", "vie",
        # DE
        "der", "die", "das", "und", "oder", "mit", "für", "fur", "im", "am", "zu", "von",
        # IT
        "il", "lo", "gli", "al", "del", "di", "da", "con", "per", "una", "un",
        # ES
        "el", "los", "las", "y", "o", "por", "para",
        # PL
        "w", "we", "z", "ze", "i", "oraz", "do", "od", "po", "na", "dla", "lub",
    }
)

_MATERNAL_BABY_MARKERS: frozenset[str] = frozenset(
    {
        # EN
        "baby", "newborn", "infant", "toddler", "mum", "mom", "mother", "maternity",
        "pregnancy", "pregnant", "postpartum", "breastfeeding", "breastmilk", "pump",
        "pumping", "nursing", "bottle", "warmer", "washer", "sterilizer", "steriliser",
        "nursery", "daycare", "monitor", "stroller", "pram", "carrier", "diaper", "nappy",
        "workingmum", "workingmom", "mumguilt", "momguilt", "momcozy",
        # FR
        "bébé", "bebe", "maman", "allaitement", "allaiter", "lait", "tire-lait", "tirelait",
        "biberon", "chauffe-biberon", "lave-biberon", "maternité", "maternite", "grossesse",
        "enceinte", "poussette", "porte-bébé", "portebebe", "couche", "couches", "langer",
        "babyphone", "crèche", "creche", "assmat", "nounou", "post-partum", "charge",
        "mentale", "télétravail", "teletravail", "culpabilité",
        # DE
        "mama", "milchpumpe", "abpumpen", "stillen", "still-bh", "flaschenwärmer",
        "flaschenreiniger", "kinderwagen", "wickeltasche", "windeleimer", "windel", "windeln",
        "babytrage", "elternzeit", "kita", "vereinbarkeit", "berufstätige", "schwanger",
        "schwangerschaft", "wochenbett", "neugeborenes", "fläschchen",
        # IT
        "mamma", "neonato", "bambino", "allattamento", "tiralatte", "scaldabiberon",
        "lavabiberon", "passeggino", "marsupio", "fasciatoio", "pannolini", "reggiseno",
        "asilo", "nido", "conciliazione", "gravidanza", "incinta", "mangiapannolini",
        # ES
        "mamá", "lactancia", "sacaleches", "biberón", "vigilabebés", "carrito",
        "portabebés", "pañales", "pañalera", "guardería", "conciliación", "embarazo",
        "embarazada", "sujetador", "faja", "crianza", "maternidad",
        # PL
        "niemowlę", "niemowle", "dziecko", "laktator", "laktacja", "karmienie", "odciąganie",
        "pokarmu", "podgrzewacz", "butelek", "butelka", "niania", "biustonosz", "wózek",
        "wozek", "nosidełko", "pieluchy", "pieluszki", "żłobek", "zlobek", "ciąża", "ciaza",
        "wyprawka", "macierzyństwo", "macierzyńskim", "pracująca",
    }
)


def _nfc(value: Any) -> str:
    if value is None:
        return ""
    return unicodedata.normalize("NFC", str(value)).strip()


def _strip_accents(value: str) -> str:
    decomposed = unicodedata.normalize("NFD", value)
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return stripped.replace("ł", "l").replace("Ł", "L")


def _extract_video_search_text(video: Mapping[str, Any]) -> tuple[str, list[str]]:
    chunks: list[str] = []
    for key in ("desc", "title"):
        val = video.get(key)
        if isinstance(val, str) and val:
            chunks.append(_nfc(val))
    tags = extract_tiktok_hashtags(dict(video), stopwords=frozenset())
    tag_stems = [tag.lstrip("#").lower() for tag in tags if tag.lstrip("#")]
    chunks.extend(tag_stems)
    return " ".join(chunks).lower(), tag_stems


def _is_high_entropy_probe_token(token: str) -> bool:
    if len(token) < 4 or _UNIT_ALNUM_RE.match(token):
        return False
    has_alpha = any(ch.isalpha() for ch in token)
    has_digit = any(ch.isdigit() for ch in token)
    return has_alpha and has_digit


def _token_hits_video(
    token: str,
    haystack_raw: str,
    haystack_ascii: str,
    hashtag_compacts: list[str],
) -> bool:
    tok_raw = _nfc(token).lower()
    tok_ascii = _strip_accents(tok_raw)
    tok_compact = tok_ascii.replace("-", "")
    if re.search(rf"(?<!\w){re.escape(tok_raw)}(?!\w)", haystack_raw):
        return True
    if tok_ascii != tok_raw and re.search(rf"(?<!\w){re.escape(tok_ascii)}(?!\w)", haystack_ascii):
        return True
    if len(tok_compact) >= 3:
        if any(tok_compact in h for h in hashtag_compacts):
            return True
        if "-" in tok_raw and re.search(rf"(?<!\w){re.escape(tok_compact)}(?!\w)", haystack_ascii):
            return True
    return False


def _video_matches_variant_query(video: Mapping[str, Any], native_phrase: str) -> bool:
    """检索词显著词素与探针词命中校验：拦截 TikTok 模糊搜索回退伪命中。"""
    phrase_lower = _nfc(native_phrase).lower()
    if not phrase_lower:
        return False
    raw_tokens = [tok.lower() for tok in _ALNUM_TOKEN_RE.findall(phrase_lower)]
    sig_tokens: list[str] = []
    seen_stems: set[str] = set()
    for tok in raw_tokens:
        if len(tok) < 2 or tok in _QUERY_STOPWORDS:
            continue
        stem = _strip_accents(tok).replace("-", "")
        if stem in seen_stems:
            continue
        seen_stems.add(stem)
        sig_tokens.append(tok)
    if not sig_tokens:
        sig_tokens = [tok for tok in raw_tokens if len(tok) >= 2]
    if not sig_tokens:
        return False

    haystack_raw, tag_stems = _extract_video_search_text(video)
    if not haystack_raw:
        return False
    haystack_ascii = _strip_accents(haystack_raw)
    hashtag_compacts = [_strip_accents(t).replace("-", "") for t in tag_stems]
    video_compact_ascii = re.sub(r"[\s\-]+", "", haystack_ascii)

    # 1) 含字母+数字且非计量单位的高熵探针词（如 zx99q/xz88q）必须逐字命中
    for tok in sig_tokens:
        if _is_high_entropy_probe_token(tok) and not _token_hits_video(
            tok, haystack_raw, haystack_ascii, hashtag_compacts
        ):
            return False

    # 2) 紧凑整短语命中（len >= 6，覆盖如 #workingmum / #babyphonekamera）
    phrase_compact = re.sub(r"[\s\-]+", "", _strip_accents(phrase_lower))
    if len(phrase_compact) >= 6 and phrase_compact in video_compact_ascii:
        return True

    # 3) 显著词素覆盖门槛：单词须命中；2+ 词至少命中 2 个显著词素，防单高频词回退误判
    matched = sum(
        1
        for tok in sig_tokens
        if _token_hits_video(tok, haystack_raw, haystack_ascii, hashtag_compacts)
    )
    required = 1 if len(sig_tokens) == 1 else min(2, len(sig_tokens))
    return matched >= required


def _has_maternal_baby_marker(video: Mapping[str, Any]) -> bool:
    combined, _tags = _extract_video_search_text(video)
    tokens = {tok.lower() for tok in _TOKEN_RE.findall(combined)}
    if tokens & _MATERNAL_BABY_MARKERS:
        return True
    return any(len(marker) >= 6 and marker in combined for marker in _MATERNAL_BABY_MARKERS)


def _build_default_variant_entries(
    *,
    countries: Sequence[str] | None,
    product_lines: Sequence[str] | None,
    include_working_moms: bool,
) -> list[dict[str, Any]]:
    wanted_countries: list[str] = []
    if countries:
        for raw in countries:
            code = _nfc(raw).upper()
            if code == "GB":
                code = "UK"
            if code in EU_6_COUNTRY_NATIVE_VARIANTS and code not in wanted_countries:
                wanted_countries.append(code)
    else:
        wanted_countries = list(EU_6_COUNTRY_NATIVE_VARIANTS.keys())

    wanted_lines = set(product_lines) if product_lines else set(PRODUCT_LINES)
    entries: list[dict[str, Any]] = []
    for country in wanted_countries:
        bucket = EU_6_COUNTRY_NATIVE_VARIANTS[country]
        if include_working_moms and "Working Moms" in bucket:
            for phrase in bucket["Working Moms"]:
                entries.append(
                    {
                        "country_code": country,
                        "native_phrase": phrase,
                        "product_line": "跨品线",
                        "scene_tag": "Working Moms",
                        "sub_category": None,
                    }
                )
        for line in PRODUCT_LINES:
            if line not in wanted_lines:
                continue
            for phrase in bucket.get(line, ()):
                entries.append(
                    {
                        "country_code": country,
                        "native_phrase": phrase,
                        "product_line": line,
                        "scene_tag": None,
                        "sub_category": None,
                    }
                )
    return entries


def _normalize_variant_entry(raw: Mapping[str, Any]) -> dict[str, Any] | None:
    native_phrase = _nfc(
        raw.get("native_phrase")
        or raw.get("search_keyword")
        or raw.get("keyword")
        or raw.get("phrase")
    )
    if not native_phrase:
        return None
    raw_country = raw.get("country_code") or raw.get("country") or raw.get("target_market") or "FR"
    market, locale = _resolve_market_and_locale(str(raw_country), fallback="FR")
    raw_scene = raw.get("scene_tag")
    resolved_scene = (
        (normalize_scene_tag(str(raw_scene)) or _nfc(raw_scene)[:120])
        if raw_scene
        else None
    )
    product_line = raw.get("product_line")
    if not product_line and resolved_scene == "Working Moms":
        product_line = "跨品线"
    return {
        "country_code": market,
        "locale": locale,
        "native_phrase": native_phrase,
        "product_line": _nfc(product_line) or None,
        "sub_category": _nfc(raw.get("sub_category")) or None,
        "scene_tag": resolved_scene,
    }


async def expand_eu_locale_variants(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    variants: Sequence[Mapping[str, Any]] | None = None,
    countries: Sequence[str] | None = None,
    product_lines: Sequence[str] | None = None,
    include_working_moms: bool = True,
    max_calls: int = 40,
    dry_run: bool = False,
    settings: Settings | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """按欧洲 6 国母语变体发起 TikTok 实网核验，并隔离零有效内容词条。"""
    resolved_settings = settings or get_settings()
    call_cap = max(0, int(max_calls))
    raw_entries = (
        list(variants)
        if variants is not None
        else _build_default_variant_entries(
            countries=countries,
            product_lines=product_lines,
            include_working_moms=include_working_moms,
        )
    )
    planned: list[dict[str, Any]] = []
    for raw in raw_entries:
        if not isinstance(raw, Mapping):
            continue
        norm = _normalize_variant_entry(raw)
        if norm is not None:
            planned.append(norm)
        if call_cap > 0 and len(planned) >= call_cap:
            break
    if call_cap == 0:
        planned = []

    estimated_calls = len(planned)
    estimated_cost = round(estimated_calls * COST_TIKTOK_SEARCH_USD, 6)
    transport_mode, rem_calls, rem_budget = await _budget_snapshot(session, resolved_settings)

    if dry_run or not planned:
        return {
            "dry_run": dry_run,
            "variants_planned": len(planned),
            "variants_processed": 0,
            "estimated_calls": estimated_calls,
            "estimated_cost_usd": estimated_cost,
            "actual_calls": 0,
            "actual_cost_usd": 0.0,
            "remaining_daily_calls": rem_calls,
            "remaining_daily_budget_usd": rem_budget,
            "transport_mode": transport_mode,
            "items_created": 0,
            "items_updated": 0,
            "items_excluded": 0,
            "verified_items": [],
            "excluded_items": [],
            "failed_items": [],
            "warnings": [] if planned else ["未找到待核验的欧洲本土变体词"],
        }

    current_now = now or datetime.now(UTC)
    actual_calls = 0
    actual_cost = 0.0
    items_created = 0
    items_updated = 0
    items_excluded = 0
    verified_items: list[dict[str, Any]] = []
    excluded_items: list[dict[str, Any]] = []
    failed_items: list[dict[str, Any]] = []
    warnings: list[str] = []

    for entry in planned:
        market = entry["country_code"]
        locale = entry["locale"]
        api_region = "GB" if market == "UK" else market
        native_phrase = entry["native_phrase"]
        compact_tag = derive_compact_hashtag(native_phrase)
        resolved_line, applicable_categories = _normalize_line_and_category(
            entry.get("product_line"), entry.get("sub_category")
        )
        resolved_scene = entry.get("scene_tag")
        usage_priority = _resolve_usage_priority(product_line=resolved_line)

        tt_res: TikHubTransportResult = await call_tikhub_endpoint(
            ENDPOINT_TIKTOK_VIDEO_SEARCH,
            method="GET",
            query_params={
                "keyword": native_phrase,
                "sort_type": 0,
                "publish_time": 0,
                "count": 20,
                "region": api_region,
            },
            platform="tiktok",
            operation="eu_locale_variant_verify",
            estimated_cost_usd=COST_TIKTOK_SEARCH_USD,
            max_cost_usd=MAX_PROXY_SINGLE_CALL_COST_USD,
            settings=resolved_settings,
            session=session,
            workspace_id=workspace_id,
        )
        actual_calls += 1
        actual_cost += float(tt_res.cost_usd or 0.0)

        if not tt_res.ok:
            err_code = tt_res.error_code or "unknown"
            warnings.append(f"EU变体核验失败（{market} / {native_phrase}）：{err_code}")
            failed_items.append(
                {
                    "country_code": market,
                    "native_phrase": native_phrase,
                    "hashtag": compact_tag,
                    "error_code": err_code,
                }
            )
            continue

        valid_samples: list[dict[str, Any]] = []
        valid_plays = 0
        for video in tt_res.items:
            if not isinstance(video, dict):
                continue
            is_native, _leak_region = classify_tiktok_market_purity(video, market)
            if not is_native:
                continue
            if not _has_maternal_baby_marker(video):
                continue
            if not _video_matches_variant_query(video, native_phrase):
                continue
            tags = extract_tiktok_hashtags(video)
            sample = _tiktok_sample_post(video, tags)
            valid_samples.append(sample)
            valid_plays += int(sample["view_count"])

        if not valid_samples:
            reason = (
                "检索返回0条视频内容"
                if not tt_res.items
                else (
                    f"检索返回{len(tt_res.items)}条视频但无有效母婴/目标市场"
                    "或未命中检索词显著词素内容"
                )
            )
            exc_id, exc_action = await mark_item_excluded_no_content(
                session,
                workspace_id,
                keyword=compact_tag,
                platform="tiktok",
                country_code=market,
                product_line=resolved_line,
                sub_category=applicable_categories[0] if applicable_categories else None,
                scene_tag=resolved_scene,
                source_search_keyword=native_phrase,
                source_track="eu_variants",
                reason=reason,
                now=current_now,
            )
            items_excluded += 1
            excluded_items.append(
                {
                    "item_id": str(exc_id),
                    "action": exc_action,
                    "country_code": market,
                    "native_phrase": native_phrase,
                    "hashtag": compact_tag,
                    "platform": "tiktok",
                    "reason": reason,
                    "local_validation_status": "无有效内容已自动排除",
                    "excluded_no_content": True,
                }
            )
            continue

        top_samples = _merge_sample_posts([], valid_samples, limit=3)
        scene_info = infer_scenes_from_posts(valid_samples)
        supplements = extract_supplemental_keywords(
            valid_samples,
            existing_seed_phrases=[native_phrase],
            market=market,
            max_phrases=6,
        )
        supp_phrases = [str(s["phrase"]) for s in supplements if s.get("phrase")]
        is_wm = (
            resolved_scene == "Working Moms"
            or "Working Moms" in scene_info["inferred_scenes"]
        )
        related_lines: list[str] = []
        if is_wm:
            wm_text = " ".join(
                [native_phrase, *(str(s.get("title") or "") for s in top_samples)]
            )
            combined_lines = [
                *scene_info["related_product_lines"],
                *infer_working_moms_related_product_lines(wm_text),
            ]
            allowed = set(PRODUCT_LINES)
            related_lines = [ln for ln in PRODUCT_LINES if ln in set(combined_lines) & allowed]

        raw_metrics: dict[str, Any] = {
            "increment_source": INCREMENT_SOURCE_EU_VARIANT,
            "local_validation_status": LOCAL_VALIDATION_PENDING,
            "volume_caliber_type": "tt_sample_cumulative_plays",
            "native_phrase": native_phrase,
            "valid_video_count": len(valid_samples),
            "total_returned_videos": len(tt_res.items),
            "supplemental_keywords": supp_phrases,
            "inferred_scenes": scene_info["inferred_scenes"],
            "scene_evidence_counts": scene_info["scene_evidence_counts"],
        }
        if related_lines:
            raw_metrics["related_product_lines"] = related_lines

        caliber_note = (
            f"TT样本累计播放量（欧站变体有效样本 {len(valid_samples)} 条，"
            f"累计播放 {valid_plays:,}，严禁跨平台混加；待当地业务方校验）"
        )
        item_id, action = await _upsert_expanded_item(
            session,
            workspace_id,
            platform="tiktok",
            locale=locale,
            country_code=market,
            keyword=compact_tag,
            product_line=resolved_line,
            applicable_categories=applicable_categories,
            scene_tag=resolved_scene or scene_info["primary_scene"],
            discovery_track="cross_market_variant",
            source_search_keyword=native_phrase,
            source_video_count=len(valid_samples),
            primary_volume=valid_plays,
            secondary_volume=len(valid_samples),
            reference_market=None,
            needs_market_variant=True,
            sample_posts=top_samples,
            raw_metrics=raw_metrics,
            volume_caliber_note=caliber_note,
            usage_priority=usage_priority,
            transport_used=tt_res.transport_used,
            has_native_observation=False,
            has_authoritative_primary_volume=True,
            now=current_now,
        )
        if action == "created":
            items_created += 1
        else:
            items_updated += 1
        verified_items.append(
            {
                "item_id": str(item_id),
                "action": action,
                "country_code": market,
                "locale": locale,
                "native_phrase": native_phrase,
                "hashtag": compact_tag,
                "platform": "tiktok",
                "product_line": resolved_line,
                "scene_tag": resolved_scene or scene_info["primary_scene"],
                "discovery_track": "cross_market_variant",
                "increment_source": INCREMENT_SOURCE_EU_VARIANT,
                "local_validation_status": LOCAL_VALIDATION_PENDING,
                "valid_video_count": len(valid_samples),
                "primary_volume": valid_plays,
                "volume_caliber_type": "tt_sample_cumulative_plays",
                "related_product_lines": related_lines,
                "supplemental_keywords": supp_phrases,
                "sample_posts": top_samples,
            }
        )

    await session.commit()
    transport_mode, rem_calls, rem_budget = await _budget_snapshot(session, resolved_settings)
    return {
        "dry_run": False,
        "variants_planned": len(planned),
        "variants_processed": actual_calls,
        "estimated_calls": estimated_calls,
        "estimated_cost_usd": estimated_cost,
        "actual_calls": actual_calls,
        "actual_cost_usd": round(actual_cost, 6),
        "remaining_daily_calls": rem_calls,
        "remaining_daily_budget_usd": rem_budget,
        "transport_mode": transport_mode,
        "items_created": items_created,
        "items_updated": items_updated,
        "items_excluded": items_excluded,
        "verified_items": verified_items,
        "excluded_items": excluded_items,
        "failed_items": failed_items,
        "warnings": warnings,
    }


__all__ = [
    "EU_6_COUNTRY_NATIVE_VARIANTS",
    "LOCAL_VALIDATION_PENDING",
    "expand_eu_locale_variants",
]
