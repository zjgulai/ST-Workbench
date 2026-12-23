"""Exa 欧洲母语语境语义拓词服务。

根据产品档案的五维母语词根构造原生语种查询（绝不翻译成中文），调用
``POST https://api.exa.ai/search``（``numResults <= 8``，带 highlights），
从真实标题与高亮语料中提取原生 ``#Hashtag`` 与高频母语短语，并附带来源
标题、URL、域名与上下文片段；所有调用都走每日配额/美元预算账本。
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any
from urllib.parse import urlparse

from data_intelligence_hub.collectors.base import CollectorError
from data_intelligence_hub.collectors.exa_semantic_client import (
    EXA_TIMEOUT_SECONDS,
    fetch_exa_search,
)
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_EXA,
    ProviderQuotaExceededError,
    check_provider_quota,
    provider_api_key,
    record_provider_usage,
)
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key
from data_intelligence_hub.topic_radar_constants import (
    AUTO_COLLECT_PLATFORMS,
    LOCALIZED_CATEGORY_TERMS,
    normalize_locale,
)

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from data_intelligence_hub.models.topic_radar import TopicRadarProfile
    from data_intelligence_hub.models.workspace import Workspace
    from data_intelligence_hub.services.topic_radar_service import SubmissionOutcome

_HASHTAG_RE = re.compile(r"#([^\W_][\w]*)", re.UNICODE)
_TOKEN_RE = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*", re.UNICODE)
_CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")

_LOCALE_QUERY_HINTS: dict[str, str] = {
    "fr-FR": "forum avis témoignage",
    "de-DE": "Forum Erfahrungen Erfahrungsbericht",
    "es-ES": "foro opiniones experiencia",
    "it-IT": "forum recensioni esperienze",
    "pl-PL": "forum opinie doświadczenia",
    "en-GB": "forum reviews experiences",
    "nl-NL": "forum ervaringen reviews",
    "Global": "parenting forum reviews",
}

_STOPWORDS: dict[str, frozenset[str]] = {
    "fr-FR": frozenset(
        {
            "les", "des", "une", "un", "pour", "avec", "sans", "dans", "sur", "pas",
            "que", "qui", "est", "sont", "mais", "plus", "par", "aux", "via", "vers",
            "ses", "son", "sa", "mon", "mes", "nos", "vos", "leur", "leurs", "et",
            "ou", "de", "du", "la", "le", "en", "à", "au", "ce", "cet", "cette", "ces",
            "comme", "tout", "tous", "toute", "toutes", "être", "avoir", "fait",
        }
    ),
    "de-DE": frozenset(
        {
            "der", "die", "das", "und", "oder", "mit", "für", "auf", "von", "zu",
            "den", "dem", "des", "ein", "eine", "einer", "einem", "ist", "sind",
            "nicht", "auch", "bei", "nach", "aus", "als", "wie", "ich", "wir",
            "sie", "es", "man", "sehr", "mehr", "noch", "schon", "aber", "wird",
            "werden", "kann", "können", "haben", "hat", "über", "zum", "zur",
        }
    ),
    "es-ES": frozenset(
        {
            "los", "las", "una", "unos", "unas", "para", "con", "por", "del",
            "que", "como", "más", "pero", "sin", "sobre", "entre", "este", "esta",
            "estos", "estas", "ese", "esa", "esos", "esas", "muy", "todo", "todos",
            "toda", "todas", "cuando", "donde", "porque", "también", "puede",
            "pueden", "tiene", "tienen", "hacer", "desde", "hasta",
        }
    ),
    "it-IT": frozenset(
        {
            "gli", "una", "per", "con", "tra", "fra", "del", "della", "dei",
            "delle", "che", "come", "più", "ma", "non", "sono", "è", "anche",
            "molto", "tutto", "tutti", "questa", "questo", "questi", "queste",
            "quando", "dove", "perché", "essere", "avere", "fare",
            "dopo", "prima", "senza", "sulla", "sulle", "nel", "nella",
        }
    ),
    "pl-PL": frozenset(
        {
            "dla", "przez", "oraz", "lub", "ale", "nie", "jest", "są", "jak",
            "które", "który", "która", "tym", "tego", "tej", "ten", "ta", "to",
            "można", "bardzo", "także", "również", "przy", "bez", "po", "od",
            "do", "na", "za", "się", "ich", "jego", "jej", "już", "tylko",
        }
    ),
    "en-GB": frozenset(
        {
            "the", "and", "for", "with", "from", "that", "this", "these",
            "those", "are", "was", "were", "have", "has", "had", "but", "not",
            "you", "your", "our", "their", "its", "can", "will", "would",
            "could", "should", "about", "into", "over", "more", "most", "very",
            "when", "where", "what", "which", "who", "how", "all", "any", "some",
        }
    ),
    "nl-NL": frozenset(
        {
            "de", "het", "een", "van", "voor", "met", "dat", "die", "deze",
            "zijn", "niet", "maar", "ook", "als", "aan", "op", "bij", "door",
            "om", "te", "in", "is", "was", "worden", "wordt", "kan", "kunnen",
            "hebben", "heeft", "meer", "zeer", "nog", "wel", "naar", "over",
        }
    ),
}
_GENERIC_STOPWORDS = frozenset(
    {
        "www", "http", "https", "com", "html", "amp", "les", "des", "the",
        "and", "for", "with", "from", "this", "that", "plus", "best", "top",
        "forum", "forums", "thread", "threads", "topic", "topics", "review",
        "reviews", "guide", "guides", "avis", "temoignage", "temoignages",
        "commentaire", "commentaires", "discussion", "discussions", "page",
        "site", "article", "articles", "post", "posts", "reply", "replies",
        "home", "menu", "login", "signup", "community", "magicmaman",
    }
)

# 各语种高频 pronoun / 变位动词 / 口语填充词：不允许进入原生短语，避免抽出
# “je recherchais un tire-lait” 或 “nomade aniparentalité je” 这类无意义片段。
_LOCALE_NOISE_WORDS: dict[str, frozenset[str]] = {
    "fr-FR": frozenset(
        {
            "je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles",
            "me", "moi", "toi", "lui", "leur", "leurs", "son", "sa", "ses",
            "mon", "ma", "mes", "ton", "ta", "tes", "notre", "nos", "votre",
            "vos", "ce", "cet", "cette", "ces", "celui", "celle", "ceux",
            "celles", "cela", "ça", "recherchais", "cherchais", "souhaitai",
            "voulais", "voulant", "veux", "reprends", "reprend", "suis", "es",
            "est", "sommes", "etes", "sont", "ai", "as", "a", "avons", "avez",
            "ont", "avais", "avait", "aurais", "serait", "besoin", "conseils",
            "aide", "exactement", "toujours", "souvent", "afin", "propre",
            "aussi", "encore", "déjà", "deja", "alors", "quand", "comment",
            "pourquoi", "depuis", "pendant", "environ", "vraiment", "plutôt",
            "plutot", "enfin", "donc", "ici", "voila", "voilà", "tl",
            "arrive", "arrivent", "certaines", "certains", "certaine", "certain",
            "pump", "single", "comparez", "compare", "regardez", "voyez",
        }
    ),
    "de-DE": frozenset(
        {
            "ich", "du", "er", "sie", "es", "wir", "ihr", "mein", "meine",
            "meinen", "dein", "deine", "sein", "seine", "unser", "unsere",
            "habe", "hast", "hat", "haben", "hatte", "hatten", "bin", "bist",
            "ist", "sind", "war", "waren", "möchte", "moechte", "will",
            "kann", "können", "koennen", "sehr", "immer", "schon", "noch",
            "auch", "aber", "oder", "wenn", "weil", "damit", "eigentlich",
        }
    ),
    "es-ES": frozenset(
        {
            "yo", "tú", "tu", "él", "ella", "nosotros", "vosotros", "ellos",
            "mi", "mis", "tus", "su", "sus", "nuestro", "nuestra",
            "soy", "eres", "es", "somos", "son", "estoy", "está", "están",
            "tengo", "tienes", "tiene", "tenemos", "quiero", "buscaba",
            "necesito", "muy", "siempre", "todavía", "también", "pero",
            "cuando", "porque", "para", "desde", "durante",
        }
    ),
    "it-IT": frozenset(
        {
            "io", "tu", "lui", "lei", "noi", "voi", "loro", "mio", "mia",
            "miei", "mie", "tuo", "tua", "suo", "sua", "nostro", "nostra",
            "sono", "sei", "è", "siamo", "siete", "ho", "hai", "ha",
            "abbiamo", "avete", "hanno", "cerco", "cercavo", "voglio",
            "vorrei", "molto", "sempre", "ancora", "anche", "quando",
            "perché", "perche", "durante", "proprio",
        }
    ),
    "pl-PL": frozenset(
        {
            "ja", "ty", "on", "ona", "my", "wy", "oni", "one", "mój", "moja",
            "moje", "twój", "twoja", "jego", "jej", "nasz", "nasza", "szukam",
            "szukałam", "szukałem", "chcę", "potrzebuję", "jestem", "bardzo",
            "zawsze", "jeszcze", "także", "również", "kiedy", "ponieważ",
            "podczas", "właśnie", "proszę",
        }
    ),
    "en-GB": frozenset(
        {
            "i", "you", "he", "she", "it", "we", "they", "me", "him", "her",
            "my", "your", "his", "our", "their", "am", "is", "are", "was",
            "were", "have", "has", "had", "would", "could", "should", "want",
            "looking", "need", "really", "always", "still", "just", "very",
            "when", "because", "during", "while", "about", "honest", "anyone",
            "considering", "what", "expect",
        }
    ),
    "nl-NL": frozenset(
        {
            "ik", "jij", "je", "hij", "zij", "wij", "jullie", "mijn", "jouw",
            "zijn", "haar", "ons", "onze", "ben", "bent", "is",
            "was", "waren", "heb", "hebt", "heeft", "hebben", "wil", "zoek",
            "zoeken", "nodig", "heel", "altijd", "nog", "ook", "maar",
            "wanneer", "omdat", "tijdens", "eigenlijk",
        }
    ),
}

_FRENCH_PHRASE_REPLACEMENTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\btire[\s\-]+lait\b", re.IGNORECASE), "tire-lait"),
)
_ELISION_PREFIXES = ("qu'", "l'", "d'", "j'", "n'", "s'", "m'", "t'", "c'")
_CLAUSE_SPLIT_RE = re.compile(r"[.,;:!?()\[\]|/\n\r\u2022\u00b7]+")
_MIN_PHRASE_TOKENS = 2
_MAX_PHRASE_TOKENS = 4


class ExaExpandUnavailableError(Exception):
    def __init__(self, message: str = "当前离线模式未启用实网语义拓词") -> None:
        self.code = "exa_expand_unavailable"
        self.message = message
        super().__init__(message)


class ExaExpandUpstreamError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


@dataclass(frozen=True)
class ExaExpandOutcome:
    profile_id: Any
    locale: str
    country_code: str
    query: str
    num_results_requested: int
    results_count: int
    cost_usd: float
    candidates: list[dict[str, Any]]
    sources: list[dict[str, Any]]
    auto_collect: bool
    submitted_keywords: list[str]
    submission: SubmissionOutcome | None = None


def _nfc(value: Any) -> str:
    if value is None:
        return ""
    return unicodedata.normalize("NFC", str(value)).strip()


def _sanitize_snippet(value: Any, *, limit: int = 280) -> str:
    text = _nfc(value)
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def _host_domain(url: str) -> str:
    try:
        parsed = urlparse(url)
    except ValueError:
        return ""
    host = (parsed.hostname or "").lower()
    return host[4:] if host.startswith("www.") else host


def _strip_cjk(value: str) -> str:
    return _CJK_RE.sub(" ", value).strip()


def _strip_hash_prefix(value: str) -> str:
    text = _nfc(value)
    while text.startswith("#"):
        text = text[1:].strip()
    return text


def _native_query_hint(locale: str) -> str:
    try:
        canonical = normalize_locale(locale)
    except ValueError:
        canonical = locale
    return _LOCALE_QUERY_HINTS.get(canonical, _LOCALE_QUERY_HINTS["Global"])


def _profile_locale(profile: TopicRadarProfile) -> str:
    try:
        return normalize_locale(profile.target_locale)
    except ValueError:
        return profile.target_locale


def _profile_country(profile: TopicRadarProfile) -> str:
    return (
        (profile.country_code or "").strip()
        or _profile_locale(profile).split("-")[-1]
        or "Global"
    )


def _dimension_terms(profile: TopicRadarProfile) -> dict[str, list[str]]:
    locale = _profile_locale(profile)
    localized_category = (
        LOCALIZED_CATEGORY_TERMS.get(locale)
        or LOCALIZED_CATEGORY_TERMS["en-GB"]
    ).get(profile.category_line, profile.category_line)

    def clean_list(values: list[str] | None) -> list[str]:
        cleaned: list[str] = []
        for value in values or []:
            text = _strip_cjk(_strip_hash_prefix(value))
            text = " ".join(text.split())
            if text and text not in cleaned:
                cleaned.append(text)
        return cleaned

    product_terms = clean_list(
        [
            profile.product_name,
            profile.sub_category or "",
            localized_category,
            *list(getattr(profile, "product_attributes", []) or []),
        ]
    )
    return {
        "audience": clean_list(list(profile.audience or [])),
        "product": product_terms,
        "pain_point": clean_list(list(profile.pain_points or [])),
        "scenario": clean_list(list(profile.scenarios or [])),
        "selling_point": clean_list(list(profile.selling_points or [])),
    }


def build_exa_native_query(profile: TopicRadarProfile) -> str:
    """用档案母语词根构造 Exa 检索串，过滤掉任何中文片段。"""
    dims = _dimension_terms(profile)
    locale = _profile_locale(profile)
    hint = _native_query_hint(locale)
    selected: list[str] = []
    for dim in ("product", "audience", "pain_point", "scenario", "selling_point"):
        terms = dims.get(dim) or []
        if not terms:
            continue
        # 每个维度最多带入 1 个核心词根，保持查询紧凑且贴合母语语境。
        term = terms[0]
        if term and term not in selected:
            selected.append(term)
    if not selected:
        localized = (
            LOCALIZED_CATEGORY_TERMS.get(locale)
            or LOCALIZED_CATEGORY_TERMS["en-GB"]
        ).get(profile.category_line, "parents")
        selected.append(localized)
    query = " ".join([*selected, hint]).strip()
    return _sanitize_snippet(query, limit=400)


def _root_profiles(
    profile: TopicRadarProfile,
) -> tuple[dict[str, list[str]], list[tuple[str, frozenset[str], set[str]]]]:
    dims = _dimension_terms(profile)
    roots_by_dim: dict[str, list[str]] = {}
    indexed: list[tuple[str, frozenset[str], set[str]]] = []
    for dim in ("audience", "product", "pain_point", "scenario", "selling_point"):
        terms = dims.get(dim) or []
        cleaned: list[str] = []
        for term in terms:
            norm = term.lower()
            if len(norm) < 2:
                continue
            cleaned.append(norm)
            tokens = {
                token.lower()
                for token in _TOKEN_RE.findall(norm)
                if len(token) >= 3
            }
            compact_forms = {re.sub(r"[^\w]+", "", norm)}
            compact_forms.update(
                re.sub(r"[^\w]+", "", token)
                for token in tokens
                if len(token) >= 3
            )
            compact_forms.discard("")
            indexed.append(
                (
                    dim,
                    frozenset(tokens),
                    {form for form in compact_forms if len(form) >= 3},
                )
            )
        roots_by_dim[dim] = cleaned
    return roots_by_dim, indexed


def _match_dimensions(
    text_norm: str,
    roots_index: list[tuple[str, frozenset[str], set[str]]],
) -> list[str]:
    lowered = text_norm.lower()
    compact_text = re.sub(r"[^\w]+", "", lowered)
    matched: list[str] = []
    for dim, tokens, compact_forms in roots_index:
        hit = any(form in compact_text for form in compact_forms)
        if not hit and tokens:
            words = {word.lower() for word in _TOKEN_RE.findall(lowered)}
            hit = bool(words & tokens)
        if hit and dim not in matched:
            matched.append(dim)
    return matched


def _word_type_from_matches(matched_dims: list[str], default: str = "product") -> str:
    priority = (
        "audience",
        "product",
        "pain_point",
        "scenario",
        "selling_point",
    )
    for dim in priority:
        if dim in matched_dims:
            return dim
    return default


def _clean_evidence_title(value: Any) -> str:
    return _sanitize_snippet(value, limit=200)


def _extract_hashtags_from_text(text: str) -> list[tuple[str, str]]:
    normalized = unicodedata.normalize("NFC", text or "")
    found: list[tuple[str, str]] = []
    seen: set[str] = set()
    for match in _HASHTAG_RE.finditer(normalized):
        tag = f"#{match.group(1)}"
        if not 3 <= len(tag) <= 60:
            continue
        try:
            key = normalize_topic_key(tag)
        except ValueError:
            continue
        if key not in seen:
            seen.add(key)
            found.append((tag, key))
    return found


def _parse_exa_sources(results: list[Any]) -> list[dict[str, Any]]:
    sources: list[dict[str, Any]] = []
    for raw in results:
        if not isinstance(raw, dict):
            continue
        title = _clean_evidence_title(raw.get("title")) or "未标注标题"
        url = _nfc(raw.get("url"))[:500]
        domain = _host_domain(url)
        highlights_raw = raw.get("highlights")
        highlights: list[str] = []
        if isinstance(highlights_raw, list):
            highlights = [
                _sanitize_snippet(entry)
                for entry in highlights_raw
                if isinstance(entry, str) and entry.strip()
            ]
        elif isinstance(highlights_raw, str) and highlights_raw.strip():
            highlights = [_sanitize_snippet(highlights_raw)]
        if not highlights:
            fallback_text = raw.get("summary") or raw.get("text") or ""
            if isinstance(fallback_text, str) and fallback_text.strip():
                highlights = [_sanitize_snippet(fallback_text)]
        snippet = highlights[0] if highlights else ""
        sources.append(
            {
                "title": title,
                "url": url,
                "domain": domain or "未测",
                "snippet": snippet,
                "_full_text": " ".join([title, *highlights]),
            }
        )
    return sources


def _fold_ascii(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()


def _normalize_phrase_token(raw: str) -> str:
    token = raw.lower().strip("'’\"-")
    for prefix in _ELISION_PREFIXES:
        if token.startswith(prefix) and len(token) > len(prefix):
            token = token[len(prefix) :]
            break
    return token.strip("'’\"-")


def _domain_noise_tokens(domain: str) -> set[str]:
    labels: set[str] = set()
    for label in re.split(r"[.\-_]+", (domain or "").lower()):
        if len(label) >= 4 and label not in {"http", "https", "www"}:
            labels.add(label)
            labels.add(_fold_ascii(label))
    return labels


def _root_token_lexicon(roots_by_dim: dict[str, list[str]]) -> set[str]:
    lexicon: set[str] = set()
    for terms in roots_by_dim.values():
        for term in terms:
            lowered = unicodedata.normalize("NFC", term).lower()
            if "-" in lowered:
                lexicon.add(lowered)
            for raw_token in _TOKEN_RE.findall(lowered):
                token = _normalize_phrase_token(raw_token)
                if len(token) >= 3:
                    lexicon.add(token)
                if "-" in token:
                    for part in token.split("-"):
                        if len(part) >= 3:
                            lexicon.add(part)
    return lexicon


def _token_matches_root(token: str, root_tokens: set[str]) -> bool:
    lowered = token.lower()
    if lowered in root_tokens:
        return True
    if len(lowered) < 3:
        return False
    for root in root_tokens:
        if len(root) < 3:
            continue
        if lowered == root:
            return True
        if len(root) >= 4 and len(lowered) >= 4:
            shorter = min(len(lowered), len(root))
            if shorter >= 4 and (
                lowered.startswith(root) or root.startswith(lowered)
            ) and abs(len(lowered) - len(root)) <= 2:
                return True
    return False


def _extract_native_phrase_windows(
    text: str,
    *,
    stopwords: frozenset[str],
    noise_words: frozenset[str],
    domain_noise: set[str],
    root_tokens: set[str],
) -> list[str]:
    normalized = unicodedata.normalize("NFC", text or "").lower()
    normalized = normalized.replace("’", "'").replace("‘", "'")
    for pattern, replacement in _FRENCH_PHRASE_REPLACEMENTS[:1]:
        normalized = pattern.sub(replacement, normalized)
    normalized = _HASHTAG_RE.sub(" ", normalized)
    domain_noise_folded = {_fold_ascii(token) for token in domain_noise}

    def token_is_domain_noise(token: str) -> bool:
        return token in domain_noise or _fold_ascii(token) in domain_noise_folded

    def edge_bad(token: str) -> bool:
        return (
            len(token) < 2
            or token.isdigit()
            or token in stopwords
            or token in noise_words
            or token_is_domain_noise(token)
        )

    phrases: list[str] = []
    seen: set[str] = set()
    for clause in _CLAUSE_SPLIT_RE.split(normalized):
        tokens: list[str] = []
        for match in _TOKEN_RE.finditer(clause):
            token = _normalize_phrase_token(match.group(0))
            if token:
                tokens.append(token)
        total = len(tokens)
        for start in range(total):
            for size in range(_MIN_PHRASE_TOKENS, _MAX_PHRASE_TOKENS + 1):
                end = start + size
                if end > total:
                    break
                span = tokens[start:end]
                left = 0
                right = len(span)
                while left < right and edge_bad(span[left]):
                    left += 1
                while right > left and edge_bad(span[right - 1]):
                    right -= 1
                trimmed = span[left:right]
                if len(trimmed) < _MIN_PHRASE_TOKENS:
                    continue
                if any(
                    token in noise_words
                    or token_is_domain_noise(token)
                    or token.isdigit()
                    for token in trimmed
                ):
                    continue
                content_tokens = [
                    token for token in trimmed if token not in stopwords
                ]
                if len(content_tokens) < 2 or not any(
                    len(token) >= 3 for token in content_tokens
                ):
                    continue
                if any(
                    len(token) < 3
                    and not _token_matches_root(token, root_tokens)
                    for token in content_tokens
                ):
                    continue
                if any(
                    token in {"et", "ou", "and", "or", "via"}
                    for token in trimmed[1:-1]
                ):
                    continue
                if not any(
                    _token_matches_root(token, root_tokens) for token in trimmed
                ):
                    continue
                phrase = " ".join(trimmed)
                compact = re.sub(r"[^\w]+", "", phrase)
                if len(compact) < 4 or phrase in seen:
                    continue
                seen.add(phrase)
                phrases.append(phrase)
    return phrases


def extract_exa_candidates(
    results: list[Any],
    profile: TopicRadarProfile,
    *,
    max_candidates: int = 24,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """从 Exa 返回结果提取带来源证据的母语 Hashtag 与高频短语。"""
    sources_with_text = _parse_exa_sources(results)
    public_sources = [
        {
            "title": source["title"],
            "url": source["url"],
            "domain": source["domain"],
            "snippet": source["snippet"],
        }
        for source in sources_with_text
    ]
    roots_by_dim, roots_index = _root_profiles(profile)
    locale = _profile_locale(profile)
    stopwords = _STOPWORDS.get(locale, frozenset()) | _GENERIC_STOPWORDS
    noise_words = _LOCALE_NOISE_WORDS.get(locale, frozenset())
    root_tokens = _root_token_lexicon(roots_by_dim)

    hashtag_stats: dict[str, dict[str, Any]] = {}
    phrase_stats: dict[str, dict[str, Any]] = {}

    for source in sources_with_text:
        text = source["_full_text"]
        matched_dims = _match_dimensions(text, roots_index)
        if not matched_dims and roots_index:
            continue
        suggestion = _word_type_from_matches(matched_dims, default="product")
        evidence = {
            "title": source["title"],
            "url": source["url"],
            "domain": source["domain"],
            "snippet": source["snippet"],
        }

        for tag, key in _extract_hashtags_from_text(text):
            bucket = hashtag_stats.setdefault(
                key,
                {
                    "keyword": tag,
                    "kind": "hashtag",
                    "normalized_key": key,
                    "occurrences": 0,
                    "word_type": suggestion,
                    "evidence": [],
                    "_urls": set(),
                    "_token_count": 1,
                    "_dim_count": len(matched_dims),
                    "_root_hits": 1,
                },
            )
            if source["url"] in bucket["_urls"]:
                continue
            bucket["_urls"].add(source["url"])
            bucket["occurrences"] += 1
            if len(bucket["evidence"]) < 3:
                bucket["evidence"].append(evidence)

        domain_noise = _domain_noise_tokens(source["domain"])
        phrases = _extract_native_phrase_windows(
            text,
            stopwords=stopwords,
            noise_words=noise_words,
            domain_noise=domain_noise,
            root_tokens=root_tokens,
        )
        for phrase in phrases:
            try:
                key = normalize_topic_key(phrase)
            except ValueError:
                continue
            phrase_dims = _match_dimensions(phrase, roots_index)
            phrase_word_type = (
                _word_type_from_matches(phrase_dims, default=suggestion)
                if phrase_dims
                else suggestion
            )
            root_hits = sum(
                1
                for token in phrase.split()
                if _token_matches_root(token, root_tokens)
            )
            bucket = phrase_stats.setdefault(
                key,
                {
                    "keyword": phrase,
                    "kind": "phrase",
                    "normalized_key": key,
                    "occurrences": 0,
                    "word_type": phrase_word_type,
                    "evidence": [],
                    "_urls": set(),
                    "_token_count": len(phrase.split()),
                    "_dim_count": len(phrase_dims or matched_dims),
                    "_root_hits": root_hits,
                },
            )
            if source["url"] in bucket["_urls"]:
                continue
            bucket["_urls"].add(source["url"])
            bucket["occurrences"] += 1
            lower_existing = len(str(bucket["keyword"]).split())
            lower_new = len(phrase.split())
            if (lower_new, -root_hits) < (lower_existing, -int(bucket["_root_hits"])):
                bucket["keyword"] = phrase
                bucket["normalized_key"] = key
                bucket["_token_count"] = lower_new
                bucket["_root_hits"] = root_hits
            if len(bucket["evidence"]) < 3:
                bucket["evidence"].append(evidence)

    combined: list[dict[str, Any]] = []
    for stats in (*hashtag_stats.values(), *phrase_stats.values()):
        stats.pop("_urls", None)
        combined.append(stats)

    def _sort_key(item: dict[str, Any]) -> tuple[Any, ...]:
        kind_priority = 0 if item["kind"] == "hashtag" else 1
        token_count = int(item.get("_token_count") or 1)
        dim_count = int(item.get("_dim_count") or 0)
        root_hits = int(item.get("_root_hits") or 0)
        # Hashtag 优先且按出现域名数降序；短语优先 2-3 词的紧凑原生词根组合。
        return (
            kind_priority,
            -int(item["occurrences"]),
            token_count if item["kind"] == "phrase" else 0,
            -dim_count,
            -root_hits,
            str(item["normalized_key"]),
        )

    combined.sort(key=_sort_key)
    capped: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in combined:
        key = str(item["normalized_key"])
        if key in seen:
            continue
        seen.add(key)
        for internal_key in ("_token_count", "_dim_count", "_root_hits"):
            item.pop(internal_key, None)
        capped.append(item)
        if len(capped) >= max_candidates:
            break
    return capped, public_sources


def parse_exa_cost_usd(payload: dict[str, Any] | None) -> float:
    if not isinstance(payload, dict):
        return 0.0
    raw = payload.get("costDollars")
    if isinstance(raw, dict):
        for key in ("total", "value", "amount"):
            value = raw.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                return round(max(0.0, float(value)), 6)
            if isinstance(value, str):
                try:
                    return round(max(0.0, float(value)), 6)
                except ValueError:
                    continue
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        return round(max(0.0, float(raw)), 6)
    if isinstance(raw, str):
        try:
            return round(max(0.0, float(raw)), 6)
        except ValueError:
            return 0.0
    return 0.0


async def expand_profile_with_exa(
    session: AsyncSession,
    workspace: Workspace,
    profile: TopicRadarProfile,
    *,
    num_results: int = 5,
    auto_collect: bool = False,
    selected_keywords: list[str] | None = None,
    platforms: list[str] | None = None,
    top_n: int = 20,
    max_results: int = 8,
    word_type: str = "product",
    settings: Settings | None = None,
) -> ExaExpandOutcome:
    resolved = settings or get_settings()
    if resolved.effective_collection_network_mode != "restricted":
        raise ExaExpandUnavailableError("当前离线模式未启用实网语义拓词")
    api_key = provider_api_key(PROVIDER_EXA, resolved)
    if not api_key:
        raise ExaExpandUnavailableError("当前离线模式未启用实网语义拓词")

    try:
        await check_provider_quota(PROVIDER_EXA, session=session, settings=resolved)
    except ProviderQuotaExceededError:
        raise
    except CollectorError as exc:
        raise ExaExpandUnavailableError("当前离线模式未启用实网语义拓词") from exc

    clamped = max(1, min(8, int(num_results)))
    query = build_exa_native_query(profile)
    payload = {
        "query": query,
        "type": "auto",
        "numResults": clamped,
        "contents": {"highlights": True},
    }
    call = await fetch_exa_search(
        payload,
        settings=resolved,
        timeout_seconds=EXA_TIMEOUT_SECONDS,
    )
    http_status = call.http_status
    response_data = call.data
    error_code = call.error_code
    latency_ms = call.latency_ms
    cost_usd = parse_exa_cost_usd(response_data)
    await record_provider_usage(
        provider=PROVIDER_EXA,
        operation="exa_expand",
        platform=None,
        endpoint="/search",
        http_status=http_status,
        succeeded=response_data is not None,
        cost_usd=cost_usd,
        latency_ms=latency_ms,
        error_code=error_code,
        session=session,
        workspace_id=workspace.id,
        commit=True,
    )
    if response_data is None:
        raise ExaExpandUpstreamError(
            "exa_upstream_error", "Exa 语义拓词请求失败，请稍后重试"
        )

    results = response_data.get("results")
    result_list = results if isinstance(results, list) else []
    candidates, sources = extract_exa_candidates(result_list, profile)

    submitted_keywords: list[str] = []
    submission: SubmissionOutcome | None = None
    if auto_collect:
        if selected_keywords:
            submitted_keywords = list(selected_keywords)
        else:
            submitted_keywords = [
                str(candidate["keyword"]) for candidate in candidates[:5]
            ]
        if submitted_keywords:
            from data_intelligence_hub.services.topic_radar_service import (
                submit_keyword_batch,
            )

            chosen_platforms = (
                list(platforms)
                if platforms
                else list(AUTO_COLLECT_PLATFORMS)
            )
            submission = await submit_keyword_batch(
                session,
                workspace,
                keywords=submitted_keywords,
                platforms=chosen_platforms,
                locale=_profile_locale(profile),
                country_code=profile.country_code,
                category_line=profile.category_line,
                word_type=word_type,
                profile_id=profile.id,
                top_n=top_n,
                max_results=max_results,
            )
    return ExaExpandOutcome(
        profile_id=profile.id,
        locale=_profile_locale(profile),
        country_code=_profile_country(profile),
        query=query,
        num_results_requested=clamped,
        results_count=len(result_list),
        cost_usd=cost_usd,
        candidates=candidates,
        sources=sources,
        auto_collect=auto_collect,
        submitted_keywords=submitted_keywords,
        submission=submission,
    )


def exa_expand_disabled_message(
    settings: Settings | None = None,
) -> tuple[bool, str]:
    """返回 (是否启用, 诚实提示文案)，用于前端按钮与 meta 能力提示。"""
    resolved = settings or get_settings()
    enabled = (
        resolved.effective_collection_network_mode == "restricted"
        and bool(provider_api_key(PROVIDER_EXA, resolved))
    )
    if enabled:
        return True, ""
    return False, "当前离线模式未启用实网语义拓词"


__all__ = [
    "ExaExpandOutcome",
    "ExaExpandUnavailableError",
    "ExaExpandUpstreamError",
    "build_exa_native_query",
    "exa_expand_disabled_message",
    "expand_profile_with_exa",
    "extract_exa_candidates",
    "parse_exa_cost_usd",
]
