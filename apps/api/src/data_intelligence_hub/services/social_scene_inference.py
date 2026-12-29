"""确定性社媒帖子场景推理与补充自然短语提取（零 LLM 成本）。

职责：
- 从帖子标题/文案/描述/共现 Hashtag 中识别 5 大核心母婴场景并统计不重复命中的证据帖数；
- 提取未被既有业务种子词覆盖的 2–4 词原生自然短语（FR/EN/DE/IT/ES/PL），
  输出紧凑 ``#Hashtag`` 候选与 ``increment_source="帖子场景推理补充"`` 标签；
- 按统一 5 类增量来源口径归类条目，并为工作区活跃条目回填场景推理与补充短语。
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from collections import Counter
from collections.abc import Mapping, Sequence
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.topic_radar_constants import (
    INCREMENT_SOURCES_V5,
    PRODUCT_LINES,
    derive_compact_hashtag,
    infer_working_moms_related_product_lines,
)

INCREMENT_SOURCE_SEED = "业务原表存量验证"
INCREMENT_SOURCE_COOCCURRENCE = "三平台共现新发现"
INCREMENT_SOURCE_SCENE_SUPPLEMENT = "帖子场景推理补充"
INCREMENT_SOURCE_TK_2Y = "TK两年爆款聚合"
INCREMENT_SOURCE_EU_VARIANT = "欧站小语种变体"

SCENE_ORDER: tuple[str, ...] = (
    "Working Moms",
    "夜间育儿",
    "待产包",
    "外出通勤",
    "产后恢复",
)

SCENE_KEYWORD_RULES: dict[str, tuple[str, ...]] = {
    "Working Moms": (
        "reprise du travail",
        "retour au travail",
        "au bureau",
        "crèche",
        "creche",
        "assmat",
        "assistante maternelle",
        "nounou",
        "charge mentale",
        "télétravail",
        "teletravail",
        "working mum",
        "working mom",
        "pumping at work",
        "return to work",
        "nursery drop off",
        "mum guilt",
        "berufstätige mama",
        "elternzeit",
        "kita",
        "abpumpen im büro",
        "mamma lavoratrice",
        "rientro al lavoro",
        "asilo nido",
        "mamá trabajadora",
        "vuelta al trabajo",
        "guardería",
        "pracująca mama",
        "żłobek",
        "powrót do pracy",
    ),
    "夜间育儿": (
        "nuit",
        "nocturne",
        "réveil",
        "reveil",
        "23h",
        "cododo",
        "biberon de nuit",
        "night feed",
        "nachtstillen",
        "notte",
        "noche",
        "nocne",
    ),
    "待产包": (
        "valise de maternité",
        "valise maternité",
        "accouchement",
        "naissance",
        "liste de naissance",
        "hospital bag",
        "kliniktasche",
        "borsa ospedale",
        "bolsa hospital",
        "wyprawka",
    ),
    "外出通勤": (
        "sortie",
        "voyage",
        "sac à langer",
        "sac a langer",
        "poussette",
        "voiture",
        "balade",
        "promenade",
        "stroller",
        "pram",
        "kinderwagen",
        "wickeltasche",
        "passeggino",
        "carrito",
        "wózek",
    ),
    "产后恢复": (
        "post-partum",
        "postpartum",
        "récupération",
        "recuperation",
        "périnée",
        "perinee",
        "suites de couches",
        "wochenbett",
        "rückbildung",
        "połóg",
    ),
}

_URL_RE = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
_HASHTAG_RE = re.compile(r"#[\w\u00C0-\u024F\u1E00-\u1EFF]+", re.UNICODE)
_MENTION_RE = re.compile(r"@[\w.\u00C0-\u024F\u1E00-\u1EFF]+", re.UNICODE)
_ELISION_RE = re.compile(r"\b(?:l|d|j|m|t|s|c|n|qu)['’]", re.IGNORECASE)
_CLAUSE_SPLIT_RE = re.compile(r"[\n\r|•·/\\.,!?;:()\[\]{}<>\"“”„]+")
_TOKEN_RE = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)*", re.UNICODE)
_SPACES_RE = re.compile(r"\s+")

_BOILERPLATE_PHRASES: tuple[str, ...] = (
    "lien en bio",
    "link in bio",
    "link in der bio",
    "enlace en bio",
    "link w bio",
    "abonnez vous",
    "abonnez-vous",
    "code promo",
    "partenariat",
    "produit offert",
    "produits offerts",
    "collaboration commerciale",
    "rabattcode",
    "codice sconto",
    "kod rabatowy",
    "współpraca",
    "follow for more",
    "tap the link",
    "check the link",
    "click the link",
    "subscribe",
    "werbung",
    "anzeige",
)

_PHRASE_STOPWORDS: frozenset[str] = frozenset(
    {
        # FR
        "le", "la", "les", "un", "une", "des", "du", "de", "d", "l", "et", "ou",
        "au", "aux", "en", "à", "a", "pour", "dans", "avec", "sans", "sur", "par",
        "sous", "chez", "vers", "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa",
        "ses", "nos", "vos", "leur", "leurs", "ce", "cet", "cette", "ces", "qui",
        "que", "quoi", "dont", "où", "est", "sont", "être", "avoir", "faire", "fait",
        "plus", "moins", "très", "tres", "tout", "tous", "toute", "toutes", "bien",
        "pas", "ne", "se", "je", "tu", "il", "elle", "on", "nous", "vous", "ils",
        "elles", "moi", "toi", "lui", "comment", "quand", "pourquoi", "mais", "donc",
        "car", "ni", "si", "y", "c", "j", "m", "n", "s", "t", "qu", "voici", "voilà",
        "description", "extrait", "complète", "complete",
        "avis", "test", "guide", "tuto", "vlog", "video", "vidéo", "merci", "bonjour",
        "coucou", "hello", "partage", "abonnez", "abonne", "lien", "bio", "promo",
        "code", "offert", "offerts", "partenariat", "nouveau", "nouvelle", "petit",
        "petite", "grand", "grande", "meilleur", "meilleure", "monde", "jour", "jours",
        # EN
        "the", "and", "or", "for", "with", "without", "from", "that", "this", "these",
        "those", "your", "my", "our", "his", "her", "its", "their", "you", "me", "we",
        "they", "it", "in", "at", "to", "of", "by", "as", "is", "are", "was",
        "were", "be", "been", "have", "has", "had", "do", "does", "did", "can", "will",
        "just", "very", "more", "most", "best", "how", "what", "when", "where", "why",
        "here", "there", "out", "about", "into", "over", "after", "all", "new", "day",
        "days", "time", "tips", "review", "haul", "link", "follow", "like", "share",
        # DE
        "der", "die", "das", "den", "dem", "ein", "eine", "einen", "einem",
        "einer", "und", "oder", "für", "fur", "mit", "ohne", "bei", "von", "zu", "zum",
        "zur", "im", "am", "an", "auf", "aus", "wie", "wer", "wenn",
        "aber", "nicht", "auch", "noch", "mein", "meine", "dein", "deine", "ist", "sind",
        # IT
        "lo", "gli", "uno", "una", "del", "dello", "della", "dei", "degli",
        "delle", "al", "allo", "alla", "ai", "agli", "alle", "con", "senza", "per",
        "su", "tra", "fra", "di", "da", "e", "o", "che", "chi", "come", "quando",
        "dove", "più", "piu", "mio", "mia", "tuo", "tua", "sono", "fare", "non",
        # ES
        "el", "los", "las", "unos", "unas", "sin",
        "por", "para", "como", "cómo", "qué", "cuando", "donde", "mi", "mis",
        "tus", "sus", "más", "mas", "muy", "es", "no", "sí",
        # PL
        "dla", "jak", "nie", "jest", "oraz", "lub", "ale", "czy", "też", "tez", "się",
        "sie", "na", "od", "po", "ze", "za", "w", "z", "i", "moje",
        "moja", "mój", "moj", "kiedy", "gdzie", "co", "bardzo", "tylko", "już", "juz",
    }
)

_SHORT_ALLOWED_TOKENS: frozenset[str] = frozenset(
    {"sac", "lit", "mom", "mum", "vie", "pro", "dos", "kit", "23h"}
)

_DOMAIN_ROOTS: frozenset[str] = frozenset(
    {
        # FR
        "bébé", "bebe", "maman", "mama", "allaitement", "allaiter", "lait", "tire-lait",
        "tirelait", "biberon", "chauffe-biberon", "lave-biberon", "stérilisateur",
        "sterilisateur", "maternité", "maternite", "valise", "accouchement", "naissance",
        "grossesse", "enceinte", "poussette", "porte-bébé", "portebebe", "couche",
        "couches", "langer", "sac", "babyphone", "veilleuse", "mouche-bébé", "gigoteuse",
        "transat", "chaise", "berceau", "cododo", "nuit", "nocturne", "réveil", "reveil",
        "sommeil", "post-partum", "postpartum", "périnée", "perinee", "récupération",
        "recuperation", "reprise", "retour", "travail", "bureau", "crèche", "creche",
        "assmat", "assistante", "maternelle", "nounou", "charge", "mentale",
        "télétravail", "teletravail", "balade", "promenade", "sortie", "voyage",
        "voiture", "conservation", "stockage", "sevrage", "colique", "fièvre", "fievre",
        "rhume", "soutien-gorge", "brassière", "culpabilité", "équilibre", "organisation",
        "familiale", "matin", "routine", "fatigue", "épuisée", "débordée",
        # EN
        "baby", "newborn", "infant", "toddler", "breastmilk", "breastfeeding", "pump",
        "pumping", "wearable", "bottle", "warmer", "washer", "sterilizer", "steriliser",
        "nursery", "daycare", "drop-off", "guilt", "working", "return", "work",
        "night", "feed", "feeding", "sleep", "hospital", "bag", "birth", "delivery",
        "stroller", "pram", "carrier", "diaper", "nappy", "monitor", "noise", "bra",
        "belly", "pregnancy", "pregnant", "recovery", "pelvic", "freezer", "storage",
        # DE
        "milchpumpe", "abpumpen", "stillen", "still-bh", "flaschenwärmer", "flaschenreiniger",
        "fläschchen", "kinderwagen", "wickeltasche", "windeleimer", "windel",
        "babytrage", "elternzeit", "kita", "eingewöhnung", "büro", "berufstätige",
        "vereinbarkeit", "kliniktasche", "geburt", "erstausstattung", "wochenbett",
        "rückbildung", "nachtstillen", "schlaf", "schwangerschaft", "schwanger",
        # IT
        "neonato", "bambino", "allattamento", "tiralatte", "scaldabiberon", "lavabiberon",
        "passeggino", "marsupio", "fasciatoio", "pannolini", "reggiseno", "asilo",
        "nido", "lavoratrice", "rientro", "lavoro", "conciliazione", "ospedale", "parto",
        "gravidanza", "notte", "sonno", "post-parto",
        # ES
        "bebé", "lactancia", "sacaleches", "banco", "biberón", "vigilabebés",
        "silla", "paseo", "carrito", "portabebés", "pañales", "pañalera", "guardería",
        "trabajadora", "vuelta", "trabajo", "conciliación", "embarazo", "noche",
        "sueño", "sujetador", "faja",
        # PL
        "niemowlę", "dziecko", "laktator", "laktacja", "karmienie", "odciąganie",
        "pokarmu", "podgrzewacz", "myjka", "butelek", "niania", "szum", "biustonosz",
        "wózek", "wozek", "nosidełko", "pieluchy", "żłobek", "zlobek", "pracująca",
        "powrót", "macierzyńskim", "wyprawka", "poród", "ciąża", "ciaza", "połóg",
        "nocne",
    }
)


def _nfc(value: Any) -> str:
    if value is None:
        return ""
    return unicodedata.normalize("NFC", str(value)).strip()


def _strip_accents(value: str) -> str:
    decomposed = unicodedata.normalize("NFD", value)
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def _safe_int(value: Any) -> int:
    if isinstance(value, bool) or value is None:
        return 0
    if isinstance(value, (int, float)):
        return max(0, int(round(float(value))))
    return 0


def _compile_scene_patterns() -> dict[str, tuple[tuple[str, re.Pattern[str], str], ...]]:
    compiled: dict[str, tuple[tuple[str, re.Pattern[str], str], ...]] = {}
    for scene, terms in SCENE_KEYWORD_RULES.items():
        entries: list[tuple[str, re.Pattern[str], str]] = []
        for raw_term in terms:
            term = _nfc(raw_term).lower()
            if term == "23h":
                pattern = re.compile(r"(?<!\w)23h(?:\d{2})?(?!\w)", re.UNICODE)
            else:
                pattern = re.compile(rf"(?<!\w){re.escape(term)}(?!\w)", re.UNICODE)
            compact = _SPACES_RE.sub("", term.replace("-", ""))
            entries.append((term, pattern, compact))
        compiled[scene] = tuple(entries)
    return compiled


_COMPILED_SCENE_PATTERNS = _compile_scene_patterns()


def _post_raw_text_fields(post: Mapping[str, Any]) -> tuple[str, list[str]]:
    chunks: list[str] = []
    for key in ("title", "desc", "snippet", "full_description"):
        val = post.get(key)
        if isinstance(val, str) and val.strip():
            chunks.append(_nfc(val))
    caption = post.get("caption")
    if isinstance(caption, str) and caption.strip():
        chunks.append(_nfc(caption))
    elif isinstance(caption, Mapping):
        cap_text = caption.get("text")
        if isinstance(cap_text, str) and cap_text.strip():
            chunks.append(_nfc(cap_text))
    tags: list[str] = []
    raw_tags = post.get("co_hashtags")
    if isinstance(raw_tags, Sequence) and not isinstance(raw_tags, (str, bytes)):
        for tag in raw_tags:
            cleaned = _nfc(tag)
            if cleaned:
                tags.append(cleaned)
    return "\n".join(chunks), tags


def _post_engagement(post: Mapping[str, Any]) -> int:
    views = _safe_int(post.get("view_count"))
    likes = _safe_int(post.get("like_count"))
    comments = _safe_int(post.get("comment_count"))
    if likes or comments:
        return likes + comments + (views // 100)
    return views


def _matches_scene(
    prose_lower: str,
    hashtag_lower_tokens: list[str],
    hashtag_compact_tokens: list[str],
    patterns: tuple[tuple[str, re.Pattern[str], str], ...],
) -> bool:
    for _term, pattern, compact in patterns:
        if pattern.search(prose_lower):
            return True
        for h_tok, h_compact in zip(hashtag_lower_tokens, hashtag_compact_tokens, strict=False):
            if pattern.search(h_tok):
                return True
            if len(compact) >= 6 and compact in h_compact:
                return True
    return False


def _ordered_product_lines(lines: Sequence[str]) -> list[str]:
    allowed = set(PRODUCT_LINES)
    seen = {line for line in lines if line in allowed}
    return [line for line in PRODUCT_LINES if line in seen]


def infer_scenes_from_posts(posts: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """扫描帖子集合，确定性识别 5 大母婴场景并统计证据帖数。"""
    scene_counts: dict[str, int] = dict.fromkeys(SCENE_ORDER, 0)
    wm_matched_texts: list[str] = []

    for post in posts:
        if not isinstance(post, Mapping):
            continue
        prose, tags = _post_raw_text_fields(post)
        prose_lower = prose.lower()
        tag_lower = [t.lstrip("#").lower() for t in tags]
        tag_compact = [_SPACES_RE.sub("", t.replace("-", "")) for t in tag_lower]

        matched_wm = False
        for scene in SCENE_ORDER:
            if _matches_scene(
                prose_lower,
                tag_lower,
                tag_compact,
                _COMPILED_SCENE_PATTERNS[scene],
            ):
                scene_counts[scene] += 1
                if scene == "Working Moms":
                    matched_wm = True
        if matched_wm:
            wm_matched_texts.append(f"{prose} {' '.join(tag_lower)}")

    evidence_counts = {
        scene: count for scene, count in scene_counts.items() if count > 0
    }
    inferred_scenes = sorted(
        evidence_counts.keys(),
        key=lambda sc: (-evidence_counts[sc], SCENE_ORDER.index(sc)),
    )
    primary_scene = inferred_scenes[0] if inferred_scenes else None
    related_product_lines: list[str] = []
    if "Working Moms" in evidence_counts:
        combined_wm = " ".join(wm_matched_texts)
        related_product_lines = _ordered_product_lines(
            infer_working_moms_related_product_lines(combined_wm)
        )

    return {
        "inferred_scenes": inferred_scenes,
        "scene_evidence_counts": evidence_counts,
        "primary_scene": primary_scene,
        "related_product_lines": related_product_lines,
    }


def _strip_noise_for_phrases(text: str) -> str:
    cleaned = _nfc(text)
    cleaned = _URL_RE.sub(" ", cleaned)
    cleaned = _HASHTAG_RE.sub(" ", cleaned)
    cleaned = _MENTION_RE.sub(" ", cleaned)
    cleaned = _ELISION_RE.sub(" ", cleaned)
    lowered = cleaned.lower()
    for phrase in _BOILERPLATE_PHRASES:
        if phrase in lowered:
            cleaned = re.sub(re.escape(phrase), " ", cleaned, flags=re.IGNORECASE)
            lowered = cleaned.lower()
    return cleaned


def _normalize_phrase_key(phrase: str) -> str:
    cleaned = _nfc(phrase).lstrip("#").lower()
    return _SPACES_RE.sub(" ", cleaned).strip()


def _ascii_stem(phrase: str) -> str:
    return _SPACES_RE.sub("", _strip_accents(_normalize_phrase_key(phrase)).replace("-", ""))


def _has_domain_root(tokens: Sequence[str]) -> bool:
    for tok in tokens:
        if tok in _DOMAIN_ROOTS:
            return True
        if len(tok) >= 5 and _strip_accents(tok) in _DOMAIN_ROOTS:
            return True
    return False


def is_domain_relevant_phrase(phrase: str) -> bool:
    """判定自然短语是否命中母婴/核心品线/核心场景词根（防止通用描述词误升格为补充标签）。"""
    cleaned = _ELISION_RE.sub(" ", _nfc(phrase).lower())
    tokens = [tok for tok in _TOKEN_RE.findall(cleaned) if tok]
    if not tokens:
        return False
    if _has_domain_root(tokens):
        return True
    return _infer_phrase_scene(" ".join(tokens)) is not None


def _is_covered_by_seeds(
    phrase_norm: str,
    phrase_tokens: tuple[str, ...],
    seed_records: list[tuple[str, str, tuple[str, ...]]],
) -> bool:
    phrase_stem = _ascii_stem(phrase_norm)
    phrase_ascii_tokens = tuple(_strip_accents(t) for t in phrase_tokens)
    for seed_norm, seed_stem, seed_tokens in seed_records:
        if not seed_norm:
            continue
        if phrase_norm == seed_norm or phrase_stem == seed_stem:
            return True
        if phrase_norm in seed_norm:
            return True
        if len(seed_tokens) >= 2:
            seed_ascii_tokens = tuple(_strip_accents(t) for t in seed_tokens)
            win = len(seed_ascii_tokens)
            for idx in range(len(phrase_ascii_tokens) - win + 1):
                if phrase_ascii_tokens[idx : idx + win] == seed_ascii_tokens:
                    return True
    return False


def _infer_phrase_scene(phrase_lower: str) -> str | None:
    for scene in SCENE_ORDER:
        if _matches_scene(phrase_lower, [], [], _COMPILED_SCENE_PATTERNS[scene]):
            return scene
    return None


def extract_supplemental_keywords(
    posts: Sequence[Mapping[str, Any]],
    *,
    existing_seed_phrases: Sequence[str] | None = None,
    market: str = "FR",
    max_phrases: int = 8,
) -> list[dict[str, Any]]:
    """从帖子文案与 YT 标题提取未被种子覆盖的 2–4 词原生自然短语。"""
    _ = market  # 保留市场参数契约，后续可按语种扩展停用词。
    limit = max(1, min(int(max_phrases), 30))
    seed_records: list[tuple[str, str, tuple[str, ...]]] = []
    for raw_seed in existing_seed_phrases or ():
        s_norm = _normalize_phrase_key(raw_seed)
        if not s_norm:
            continue
        s_tokens = tuple(t.lower() for t in _TOKEN_RE.findall(_ELISION_RE.sub(" ", s_norm)))
        seed_records.append((s_norm, _ascii_stem(s_norm), s_tokens))

    phrase_posts: dict[str, set[int]] = {}
    phrase_engagement: Counter[str] = Counter()
    phrase_display: dict[str, str] = {}
    phrase_tokens_map: dict[str, tuple[str, ...]] = {}

    for post_idx, post in enumerate(posts):
        if not isinstance(post, Mapping):
            continue
        prose, _tags = _post_raw_text_fields(post)
        cleaned = _strip_noise_for_phrases(prose)
        if not cleaned.strip():
            continue
        engagement = _post_engagement(post)
        seen_in_post: set[str] = set()

        for clause in _CLAUSE_SPLIT_RE.split(cleaned):
            raw_tokens = [tok.lower() for tok in _TOKEN_RE.findall(clause)]
            if len(raw_tokens) < 2:
                continue
            for n_len in (2, 3, 4):
                if len(raw_tokens) < n_len:
                    continue
                for start in range(len(raw_tokens) - n_len + 1):
                    gram = tuple(raw_tokens[start : start + n_len])
                    first_tok, last_tok = gram[0], gram[-1]
                    if first_tok in _PHRASE_STOPWORDS or last_tok in _PHRASE_STOPWORDS:
                        continue
                    if len(first_tok) < 3 and first_tok not in _SHORT_ALLOWED_TOKENS:
                        continue
                    if len(last_tok) < 3 and last_tok not in _SHORT_ALLOWED_TOKENS:
                        continue
                    content_tokens = [t for t in gram if t not in _PHRASE_STOPWORDS]
                    if len(content_tokens) < 2:
                        continue
                    if any(len(t) < 2 and t not in {"à", "a", "w", "z", "o", "i"} for t in gram):
                        continue
                    phrase = " ".join(gram)
                    if _is_covered_by_seeds(phrase, gram, seed_records):
                        continue
                    if phrase not in seen_in_post:
                        seen_in_post.add(phrase)
                        phrase_posts.setdefault(phrase, set()).add(post_idx)
                        phrase_engagement[phrase] += engagement
                        phrase_display.setdefault(phrase, phrase)
                        phrase_tokens_map.setdefault(phrase, gram)

    scored: list[tuple[tuple[int, int, int, int, int], dict[str, Any]]] = []
    for phrase, post_ids in phrase_posts.items():
        tokens = phrase_tokens_map[phrase]
        post_count = len(post_ids)
        domain_hit = _has_domain_root(tokens)
        inferred_scene = _infer_phrase_scene(phrase)
        if not domain_hit and post_count < 2 and inferred_scene is None:
            continue
        score = (
            post_count,
            1 if domain_hit else 0,
            1 if inferred_scene is not None else 0,
            int(phrase_engagement[phrase]),
            len(tokens),
        )
        scored.append(
            (
                score,
                {
                    "phrase": phrase_display[phrase],
                    "compact_hashtag": derive_compact_hashtag(phrase_display[phrase]),
                    "post_count": post_count,
                    "total_engagement": int(phrase_engagement[phrase]),
                    "inferred_scene": inferred_scene,
                    "increment_source": INCREMENT_SOURCE_SCENE_SUPPLEMENT,
                },
            )
        )

    scored.sort(key=lambda item: item[0], reverse=True)
    selected: list[dict[str, Any]] = []
    selected_norms: list[str] = []
    for _score, cand in scored:
        p_norm = cand["phrase"]
        # 跳过被已选更高分短语完全覆盖或覆盖其且同频的冗余子/超串
        if any(p_norm in chosen or chosen in p_norm for chosen in selected_norms):
            continue
        if not cand["compact_hashtag"].startswith("#") or " " in cand["compact_hashtag"]:
            continue
        selected.append(cand)
        selected_norms.append(p_norm)
        if len(selected) >= limit:
            break
    return selected


def classify_increment_source(item_or_dict: TopicRadarItem | Mapping[str, Any]) -> str:
    """将条目归类为唯一合法的 5 类增量来源之一。"""
    if isinstance(item_or_dict, Mapping):
        raw_metrics = item_or_dict.get("raw_metrics") or {}
        discovery_track = _nfc(item_or_dict.get("discovery_track"))
        source_type = _nfc(item_or_dict.get("source_type"))
    else:
        raw_metrics = item_or_dict.raw_metrics or {}
        discovery_track = _nfc(item_or_dict.discovery_track)
        source_type = _nfc(item_or_dict.source_type)

    if isinstance(raw_metrics, Mapping):
        explicit = _nfc(raw_metrics.get("increment_source"))
        if explicit in INCREMENT_SOURCES_V5:
            return explicit
        if raw_metrics.get("is_scene_inferred_supplement") or (
            raw_metrics.get("source_kind") == "scene_supplement"
        ):
            return INCREMENT_SOURCE_SCENE_SUPPLEMENT

    if discovery_track == "tk_category_2y_top_videos":
        return INCREMENT_SOURCE_TK_2Y
    if discovery_track == "cross_market_variant":
        return INCREMENT_SOURCE_EU_VARIANT
    if discovery_track in {"ig_post_expansion", "yt_video_expansion", "tt_keyword_expansion"}:
        return INCREMENT_SOURCE_COOCCURRENCE
    if discovery_track in {"business_seed", "offline_seed"} or source_type == "import":
        return INCREMENT_SOURCE_SEED
    return INCREMENT_SOURCE_COOCCURRENCE


def _merge_unique_str_list(existing: Any, incoming: Sequence[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    if isinstance(existing, Sequence) and not isinstance(existing, (str, bytes)):
        for val in existing:
            cleaned = _nfc(val)
            if cleaned and cleaned.lower() not in seen:
                out.append(cleaned)
                seen.add(cleaned.lower())
    for val in incoming:
        cleaned = _nfc(val)
        if cleaned and cleaned.lower() not in seen:
            out.append(cleaned)
            seen.add(cleaned.lower())
    return out


async def run_scene_inference_on_workspace(
    session: AsyncSession,
    workspace_id: uuid.UUID,
) -> dict[str, Any]:
    """扫描工作区活跃且有样本帖的条目，确定性回填场景推理与补充短语。"""
    rows = list(
        (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == workspace_id,
                    TopicRadarItem.status != "archived",
                )
            )
        ).scalars()
    )

    items_scanned = 0
    items_enriched = 0
    working_moms_inferred = 0
    supplemental_phrases_added = 0
    by_scene: dict[str, int] = {}

    for item in rows:
        raw_metrics = dict(item.raw_metrics or {})
        if raw_metrics.get("out_of_scope_minor_line") is True:
            continue
        if raw_metrics.get("excluded_no_content") is True:
            continue
        posts = item.sample_posts or []
        if not posts:
            continue

        items_scanned += 1
        scene_info = infer_scenes_from_posts(posts)
        existing_seeds = [
            s
            for s in (item.source_search_keyword, item.seed_keyword, item.keyword)
            if isinstance(s, str) and s.strip()
        ]
        supplements = extract_supplemental_keywords(
            posts,
            existing_seed_phrases=existing_seeds,
            market=item.country_code or "FR",
            max_phrases=8,
        )
        new_phrases = [str(entry["phrase"]) for entry in supplements if entry.get("phrase")]

        changed = False
        inferred_scenes: list[str] = scene_info["inferred_scenes"]
        if inferred_scenes:
            merged_scenes = _merge_unique_str_list(
                raw_metrics.get("inferred_scenes"), inferred_scenes
            )
            if merged_scenes != raw_metrics.get("inferred_scenes"):
                raw_metrics["inferred_scenes"] = merged_scenes
                changed = True
            prev_counts = raw_metrics.get("scene_evidence_counts")
            merged_counts = dict(prev_counts) if isinstance(prev_counts, Mapping) else {}
            for sc, cnt in scene_info["scene_evidence_counts"].items():
                if int(merged_counts.get(sc, 0)) < int(cnt):
                    merged_counts[sc] = int(cnt)
                    changed = True
            raw_metrics["scene_evidence_counts"] = merged_counts
            for sc in inferred_scenes:
                by_scene[sc] = by_scene.get(sc, 0) + 1
            if "Working Moms" in inferred_scenes:
                working_moms_inferred += 1

        if new_phrases:
            prev_supps = raw_metrics.get("supplemental_keywords")
            prev_list = (
                [str(x) for x in prev_supps]
                if isinstance(prev_supps, Sequence) and not isinstance(prev_supps, (str, bytes))
                else []
            )
            merged_supps = _merge_unique_str_list(prev_list, new_phrases)
            added_cnt = len(merged_supps) - len(prev_list)
            if added_cnt > 0:
                raw_metrics["supplemental_keywords"] = merged_supps
                supplemental_phrases_added += added_cnt
                changed = True

        if "Working Moms" in inferred_scenes or item.scene_tag == "Working Moms":
            fallback_lines = infer_working_moms_related_product_lines(
                f"{item.source_search_keyword or ''} {item.keyword or ''}"
            )
            merged_lines = _ordered_product_lines(
                [
                    *(raw_metrics.get("related_product_lines") or []),
                    *scene_info["related_product_lines"],
                    *fallback_lines,
                ]
            )
            if merged_lines and merged_lines != raw_metrics.get("related_product_lines"):
                raw_metrics["related_product_lines"] = merged_lines
                changed = True

        if not item.scene_tag and scene_info["primary_scene"]:
            item.scene_tag = scene_info["primary_scene"]
            changed = True

        if changed:
            item.raw_metrics = raw_metrics
            items_enriched += 1

    await session.commit()
    return {
        "items_scanned": items_scanned,
        "items_enriched": items_enriched,
        "working_moms_inferred": working_moms_inferred,
        "supplemental_phrases_added": supplemental_phrases_added,
        "by_scene": by_scene,
    }


__all__ = [
    "INCREMENT_SOURCE_COOCCURRENCE",
    "INCREMENT_SOURCE_EU_VARIANT",
    "INCREMENT_SOURCE_SCENE_SUPPLEMENT",
    "INCREMENT_SOURCE_SEED",
    "INCREMENT_SOURCE_TK_2Y",
    "SCENE_KEYWORD_RULES",
    "SCENE_ORDER",
    "classify_increment_source",
    "extract_supplemental_keywords",
    "infer_scenes_from_posts",
    "is_domain_relevant_phrase",
    "run_scene_inference_on_workspace",
]
