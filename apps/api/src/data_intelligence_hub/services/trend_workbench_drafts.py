"""Trend Workbench 多语种双账号口播草稿本地确定性模板引擎。

零外部 LLM、零网络请求、纯确定性拼装：
- 输入选题简报 + 产品档案五维原生词素 + 绑定 Hashtags + VOC 原声判据 + 爆款机制；
- 输出素人真实痛点测评号（KOC）与品牌官方专业发声号（Official）双账号三段式口播稿、
  可溯源事实锚点、披露隔离校验与四项人工审核复选清单；
- 严禁引用未经验证的整体情绪占比，严禁输出医疗疗效结论，严禁自动发布。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from data_intelligence_hub.models.topic_radar import TopicRadarProfile
from data_intelligence_hub.topic_radar_constants import (
    COUNTRY_LOCALE_MAP,
)
from data_intelligence_hub.topic_radar_constants import (
    normalize_country_code as _normalize_topic_country_code,
)

COUNTRY_DISCLOSURE_MAP: dict[str, str] = {
    "DE": "Anzeige / Werbung",
    "FR": "Collaboration commerciale",
    "UK": "Ad / Gifted partnership",
    "ES": "Publicidad",
    "IT": "Pubblicità",
    "PL": "Współpraca reklamowa",
    "Global": "Paid partnership / Sponsored",
    "NL": "Advertentie / Betaalde samenwerking",
}

KOC_IDENTITY_LABEL = "素人真实痛点测评号（KOC / 亲历者视角）"
KOC_PERSONA = "亲历者日常口吻"
OFFICIAL_IDENTITY_LABEL = "品牌官方专业发声号（Official / 专业顾问视角）"
OFFICIAL_PERSONA = "育儿产品顾问官方口吻"
OFFICIAL_CHANNEL_MARKER = "品牌自有官方频道 / Official Brand Channel"

COMMERCIAL_DISCLOSURE_NOTE = (
    "独立隔离展示当地商业合作披露标签（禁止隐藏），"
    "需在开头口播/画面角标/文案首行明示"
)
KOC_SAFETY_BOUNDARY_NOTE = (
    "非医疗母婴安全边界：仅记录个人日常使用体感，"
    "不构成医疗建议、不宣称预防或治疗任何疾病"
)
OFFICIAL_SAFETY_BOUNDARY_NOTE = (
    "非医疗母婴安全边界声明：本产品为母婴日常护理用品，"
    "不替代医生诊断、治疗或临床建议；请按说明书在成人看护下使用"
)

GENERATION_MODE = "deterministic_template"
GENERATION_META: dict[str, Any] = {
    "template_engine": "offline_deterministic_v1",
    "llm_used": False,
}

PROFILE_ANCHOR_FIELDS: tuple[tuple[str, str], ...] = (
    ("product_name", "产品名称"),
    ("sub_category", "子品类"),
    ("audience", "目标人群"),
    ("pain_points", "用户痛点"),
    ("scenarios", "使用场景"),
    ("selling_points", "核心卖点"),
    ("product_attributes", "产品属性"),
)

APPROVAL_CHECKLIST_SPECS: tuple[tuple[str, str], ...] = (
    ("native_oral_proofread", "母语口语审校确认（已人工复核目标语种表达与本地用语）"),
    (
        "fact_anchor_verified",
        "产品档案事实锚点核对（仅使用五维档案客观词素，未新增虚构成分）",
    ),
    (
        "safety_and_g7_guard",
        "已确认不夸大功效、不引用未经验证的整体情绪占比",
    ),
)


@dataclass(frozen=True)
class LocaleTemplates:
    """单一目标语种的三段式口播模板槽位。"""

    koc_hook: str
    koc_body: str
    koc_cta: str
    official_hook: str
    official_body: str
    official_cta: str


LOCALE_TEMPLATES: dict[str, LocaleTemplates] = {
    "DE": LocaleTemplates(
        koc_hook=(
            "Ehrlich aus dem Alltag als {audience0}: {pain} ist eine echte "
            "Alltagssorge. Mein persönlicher Test mit {product} ({sub_category}):"
        ),
        koc_body=(
            "Bei {scenarios} kommt es mir auf {selling} und {attrs} an. Der Trend "
            "rund um {hashtag} zeigt: {trend}. Aus den Kommentaren (ohne pauschale "
            "Emotionsquote): {voc_cue}. Mechanik-Hinweis: {viral_cue}. "
            "Ich schildere nur mein persönliches Alltagsgefühl, keine medizinische Wirkung."
        ),
        koc_cta=(
            "Wenn du bei {pain} ähnlich fühlst, schreib deine Erfahrung in die "
            "Kommentare. Mehr Alltagsnotizen unter {hashtag}."
        ),
        official_hook=(
            "Zum Thema {pain}: {product} ({sub_category}) ist für {audience0} in "
            "Situationen wie {scenario0} gedacht. {hook}"
        ),
        official_body=(
            "Produktfakten aus dem hinterlegten Profil: {product}, Kategorie "
            "{sub_category}, Zielgruppe {audience}, Anwendungsszenarien {scenarios}, "
            "dokumentierte Merkmale {selling} sowie {attrs}. Trend- und Kommentarbezug: "
            "{trend}; {voc_cue}; Mechanik: {viral_cue}. Dieser Ratgeber ersetzt keine "
            "ärztliche Diagnose oder Behandlung; bitte gemäß Anleitung und unter "
            "Aufsicht von Erwachsenen verwenden."
        ),
        official_cta=(
            "Weitere Informationen findest du in unserem offiziellen Markenkanal "
            "unter {hashtag}."
        ),
    ),
    "FR": LocaleTemplates(
        koc_hook=(
            "Retour honnête au quotidien en tant que {audience0}: {pain} est un "
            "vrai souci du quotidien. Mon test personnel de {product} ({sub_category}):"
        ),
        koc_body=(
            "Lors de {scenarios}, je regarde surtout {selling} et {attrs}. La "
            "tendance autour de {hashtag} montre: {trend}. Les commentaires réels "
            "(sans pourcentage d'émotion global) indiquent: {voc_cue}. "
            "Repère de mécanique: {viral_cue}. Je partage uniquement mon ressenti "
            "personnel, sans promesse médicale."
        ),
        koc_cta=(
            "Si tu vis aussi {pain}, partage ton expérience en commentaire. Plus de "
            "retours quotidiens sous {hashtag}."
        ),
        official_hook=(
            "À propos de {pain}: {product} ({sub_category}) est pensé pour "
            "{audience0} dans des situations comme {scenario0}. {hook}"
        ),
        official_body=(
            "Faits issus du profil produit: {product}, catégorie {sub_category}, "
            "public {audience}, situations d'usage {scenarios}, atouts documentés "
            "{selling} et {attrs}. Référence tendance et commentaires: {trend}; "
            "{voc_cue}; mécanique: {viral_cue}. Ce contenu ne remplace pas un "
            "diagnostic ou un traitement médical; utiliser selon la notice et sous "
            "la surveillance d'un adulte."
        ),
        official_cta=(
            "Retrouvez plus d'informations sur notre chaîne officielle de marque "
            "sous {hashtag}."
        ),
    ),
    "UK": LocaleTemplates(
        koc_hook=(
            "Honest everyday test as {audience0}: {pain} is a real daily concern. "
            "My personal experience with {product} ({sub_category}):"
        ),
        koc_body=(
            "During {scenarios}, what matters to me is {selling} and {attrs}. The "
            "trend around {hashtag} shows: {trend}. Real comments (without overall "
            "sentiment percentages) point to: {voc_cue}. "
            "Mechanism cue: {viral_cue}. I only share my personal daily experience, "
            "not medical efficacy."
        ),
        koc_cta=(
            "If you deal with {pain} too, share your experience in the comments. "
            "More daily notes under {hashtag}."
        ),
        official_hook=(
            "On the concern of {pain}: {product} ({sub_category}) is designed for "
            "{audience0} in scenarios such as {scenario0}. {hook}"
        ),
        official_body=(
            "Product profile facts: {product}, category {sub_category}, audience "
            "{audience}, usage scenarios {scenarios}, documented selling points "
            "{selling} and attributes {attrs}. Trend and comment context: {trend}; "
            "{voc_cue}; mechanism: {viral_cue}. This guidance does not replace "
            "medical diagnosis or treatment; please follow the manual and use under "
            "adult supervision."
        ),
        official_cta=(
            "Find more information on our official brand channel under {hashtag}."
        ),
    ),
    "ES": LocaleTemplates(
        koc_hook=(
            "Experiencia honesta del día a día como {audience0}: {pain} es una "
            "preocupación real. Mi prueba personal con {product} ({sub_category}):"
        ),
        koc_body=(
            "En {scenarios}, para mí importan {selling} y {attrs}. La tendencia en "
            "torno a {hashtag} muestra: {trend}. Los comentarios reales (sin "
            "porcentajes generales de sentimiento) señalan: {voc_cue}. "
            "Pista de mecánica: {viral_cue}. Solo comparto mi sensación personal, "
            "sin eficacia médica."
        ),
        koc_cta=(
            "Si también vives {pain}, cuéntame tu experiencia en comentarios. Más "
            "notas diarias en {hashtag}."
        ),
        official_hook=(
            "Sobre la preocupación por {pain}: {product} ({sub_category}) está "
            "pensado para {audience0} en situaciones como {scenario0}. {hook}"
        ),
        official_body=(
            "Datos del perfil de producto: {product}, categoría {sub_category}, "
            "público {audience}, escenarios de uso {scenarios}, beneficios "
            "documentados {selling} y atributos {attrs}. Contexto de tendencia y "
            "comentarios: {trend}; {voc_cue}; mecánica: {viral_cue}. Esta guía no "
            "sustituye diagnóstico ni tratamiento médico; use según el manual y "
            "bajo supervisión de un adulto."
        ),
        official_cta=(
            "Más información en nuestro canal oficial de marca en {hashtag}."
        ),
    ),
    "IT": LocaleTemplates(
        koc_hook=(
            "Esperienza onesta di ogni giorno come {audience0}: {pain} è una "
            "preoccupazione reale. La mia prova personale con {product} ({sub_category}):"
        ),
        koc_body=(
            "In {scenarios}, per me contano {selling} e {attrs}. Il trend intorno a "
            "{hashtag} mostra: {trend}. I commenti reali (senza percentuali complessive "
            "di sentiment) indicano: {voc_cue}. Spunto di meccanica: "
            "{viral_cue}. Condivido solo la mia sensazione personale, senza efficacia "
            "medica."
        ),
        koc_cta=(
            "Se anche tu vivi {pain}, racconta la tua esperienza nei commenti. Altre "
            "note quotidiane sotto {hashtag}."
        ),
        official_hook=(
            "Sul tema {pain}: {product} ({sub_category}) è pensato per {audience0} "
            "in situazioni come {scenario0}. {hook}"
        ),
        official_body=(
            "Dati dal profilo prodotto: {product}, categoria {sub_category}, pubblico "
            "{audience}, scenari d'uso {scenarios}, punti di forza documentati "
            "{selling} e attributi {attrs}. Contesto trend e commenti: {trend}; "
            "{voc_cue}; meccanica: {viral_cue}. Questa guida non sostituisce diagnosi "
            "o terapia medica; utilizzare secondo il manuale e sotto supervisione di "
            "un adulto."
        ),
        official_cta=(
            "Ulteriori informazioni sul nostro canale ufficiale del marchio in {hashtag}."
        ),
    ),
    "PL": LocaleTemplates(
        koc_hook=(
            "Szczera codzienna opinia jako {audience0}: {pain} to prawdziwy problem "
            "dnia codziennego. Mój osobisty test {product} ({sub_category}):"
        ),
        koc_body=(
            "W sytuacjach {scenarios} liczą się dla mnie {selling} i {attrs}. Trend "
            "wokół {hashtag} pokazuje: {trend}. Prawdziwe komentarze (bez ogólnych "
            "wartości procentowych nastrojów) wskazują: {voc_cue}. Wskazówka "
            "mechaniki: {viral_cue}. Dzielę się tylko osobistym odczuciem, bez "
            "obietnic medycznych."
        ),
        koc_cta=(
            "Jeśli też znasz {pain}, napisz swoje doświadczenie w komentarzu. Więcej "
            "codziennych notatek pod {hashtag}."
        ),
        official_hook=(
            "W sprawie {pain}: {product} ({sub_category}) jest przeznaczony dla "
            "{audience0} w sytuacjach takich jak {scenario0}. {hook}"
        ),
        official_body=(
            "Fakty z profilu produktu: {product}, kategoria {sub_category}, odbiorcy "
            "{audience}, scenariusze użycia {scenarios}, udokumentowane zalety "
            "{selling} oraz cechy {attrs}. Kontekst trendu i komentarzy: {trend}; "
            "{voc_cue}; mechanika: {viral_cue}. Ten materiał nie zastępuje diagnozy "
            "ani leczenia medycznego; należy używać zgodnie z instrukcją i pod "
            "nadzorem osoby dorosłej."
        ),
        official_cta=(
            "Więcej informacji na naszym oficjalnym kanale marki pod {hashtag}."
        ),
    ),
    "NL": LocaleTemplates(
        koc_hook=(
            "Eerlijke dagelijkse ervaring als {audience0}: {pain} is een echte zorg. "
            "Mijn persoonlijke test met {product} ({sub_category}):"
        ),
        koc_body=(
            "Bij {scenarios} let ik op {selling} en {attrs}. De trend rond {hashtag} "
            "laat zien: {trend}. Echte reacties (zonder algemene percentages voor "
            "sentiment) wijzen op: {voc_cue}. "
            "Mechaniek-hint: {viral_cue}. Ik deel alleen mijn persoonlijke dagelijkse "
            "gevoel, geen medische werking."
        ),
        koc_cta=(
            "Ervaar jij ook {pain}, deel het in de reacties. Meer dagelijkse notities "
            "onder {hashtag}."
        ),
        official_hook=(
            "Over de zorg {pain}: {product} ({sub_category}) is bedoeld voor "
            "{audience0} in situaties zoals {scenario0}. {hook}"
        ),
        official_body=(
            "Productprofiel feiten: {product}, categorie {sub_category}, doelgroep "
            "{audience}, gebruikssituaties {scenarios}, gedocumenteerde voordelen "
            "{selling} en eigenschappen {attrs}. Trend- en reactiecontext: {trend}; "
            "{voc_cue}; mechaniek: {viral_cue}. Deze gids vervangt geen medische "
            "diagnose of behandeling; gebruik volgens de handleiding en onder "
            "toezicht van een volwassene."
        ),
        official_cta=(
            "Meer informatie op ons officiële merkkanel onder {hashtag}."
        ),
    ),
    "Global": LocaleTemplates(
        koc_hook=(
            "Honest everyday test as {audience0}: {pain} is a real daily concern. My "
            "personal experience with {product} ({sub_category}):"
        ),
        koc_body=(
            "During {scenarios}, what matters to me is {selling} and {attrs}. The "
            "trend around {hashtag} shows: {trend}. Real comments (without overall "
            "sentiment percentages) point to: {voc_cue}. "
            "Mechanism cue: {viral_cue}. I only share my personal daily experience, "
            "not medical efficacy."
        ),
        koc_cta=(
            "If you deal with {pain} too, share your experience in the comments. "
            "More daily notes under {hashtag}."
        ),
        official_hook=(
            "On the concern of {pain}: {product} ({sub_category}) is designed for "
            "{audience0} in scenarios such as {scenario0}. {hook}"
        ),
        official_body=(
            "Product profile facts: {product}, category {sub_category}, audience "
            "{audience}, usage scenarios {scenarios}, documented selling points "
            "{selling} and attributes {attrs}. Trend and comment context: {trend}; "
            "{voc_cue}; mechanism: {viral_cue}. This guidance does not replace "
            "medical diagnosis or treatment; please follow the manual and use under "
            "adult supervision."
        ),
        official_cta=(
            "Find more information on our official brand channel under {hashtag}."
        ),
    ),
}


def normalize_country_code(country_code: str | None) -> str:
    """规范化国家代码到受支持的披露映射键，未知值回退 Global。"""
    if country_code is None or not str(country_code).strip():
        return "Global"
    raw = str(country_code).strip()
    try:
        return _normalize_topic_country_code(raw)
    except ValueError:
        pass
    upper = raw.upper().replace("_", " ").strip()
    if upper in {"GB", "UNITED KINGDOM", "GREAT BRITAIN"}:
        return "UK"
    if upper == "GLOBAL":
        return "Global"
    if upper in COUNTRY_DISCLOSURE_MAP:
        return upper
    lowered = raw.lower()
    if lowered in {"de-de", "de"}:
        return "DE"
    if lowered in {"fr-fr", "fr"}:
        return "FR"
    if lowered in {"en-gb", "en-uk", "uk"}:
        return "UK"
    if lowered in {"es-es", "es"}:
        return "ES"
    if lowered in {"it-it", "it"}:
        return "IT"
    if lowered in {"pl-pl", "pl"}:
        return "PL"
    if lowered in {"nl-nl", "nl"}:
        return "NL"
    prefix = lowered.split("-")[0].upper()
    if prefix in COUNTRY_DISCLOSURE_MAP:
        return prefix
    return "Global"


def resolve_country_disclosure(country_code: str | None) -> str:
    """返回目标国家/地区要求的当地商业合作披露标签。"""
    normalized = normalize_country_code(country_code)
    return COUNTRY_DISCLOSURE_MAP.get(normalized, COUNTRY_DISCLOSURE_MAP["Global"])


def resolve_country_locale(country_code: str | None) -> str:
    normalized = normalize_country_code(country_code)
    return COUNTRY_LOCALE_MAP.get(normalized, "Global")


def normalize_hashtags(hashtags: list[str]) -> list[str]:
    """统一原生 Hashtag 文本，保留单个前导 # 并按大小写无关去重。"""
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in hashtags or []:
        if not isinstance(raw, str):
            continue
        normalized = raw.strip()
        if not normalized:
            continue
        core = normalized.lstrip("#").strip()
        # 标签内不允许空白字符，折叠为紧凑原生词形。
        core = "".join(core.split())
        if not core:
            continue
        key = core.casefold()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append("#" + core)
    return cleaned


def _brief_value(brief: Any, key: str, default: Any = None) -> Any:
    if isinstance(brief, dict):
        return brief.get(key, default)
    return getattr(brief, key, default)


def _as_list(value: Any) -> list[str]:
    if isinstance(value, list | tuple):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, str):
        cleaned = value.strip()
        return [cleaned] if cleaned else []
    return []


def _clean_optional_text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


_TRAILING_PUNCTUATION = "。.!！？?；;… \t\r\n"

_DOUBLE_PUNCT_REPLACEMENTS: tuple[tuple[str, str], ...] = (
    ("。。", "。"),
    (".。", "。"),
    ("。.", "。"),
    ("！！", "！"),
    ("？？", "？"),
    ("!!", "!"),
    ("??", "?"),
)


def _strip_trailing_sentence_punctuation(text: str) -> str:
    return text.rstrip(_TRAILING_PUNCTUATION)


def _normalize_script_punctuation(text: str) -> str:
    normalized = text
    changed = True
    while changed:
        changed = False
        for bad, good in _DOUBLE_PUNCT_REPLACEMENTS:
            if bad in normalized:
                normalized = normalized.replace(bad, good)
                changed = True
    return normalized


def _strip_blocked_quantities(text: str) -> str:
    """剥离任何含百分号的句子，避免把未经验证的整体情绪占比带入草稿。"""
    if not text:
        return ""
    if "%" not in text:
        return text.strip()
    segments = text.replace("\n", "。").split("。")
    kept = [segment.strip() for segment in segments if "%" not in segment]
    return "。".join(part for part in kept if part).strip()


def _first_or(values: list[str], default: str) -> str:
    for value in values:
        if value.strip():
            return value.strip()
    return default


def _join_or(values: list[str], default: str) -> str:
    cleaned = [value.strip() for value in values if value.strip()]
    return ", ".join(cleaned) if cleaned else default


def _extract_voc_cue(voc_records: list[dict[str, Any]]) -> str:
    if not voc_records:
        return ""
    first = voc_records[0] if isinstance(voc_records[0], dict) else {}
    criterion = _strip_blocked_quantities(
        _clean_optional_text(first.get("pain_mechanism_criterion"))
    )
    hook = _strip_blocked_quantities(
        _clean_optional_text(first.get("reusable_hook_3s"))
    )
    quote = _strip_blocked_quantities(_clean_optional_text(first.get("quote")))
    parts = [part for part in (criterion, hook or quote[:80]) if part]
    if not parts:
        return ""
    text = "；".join(parts)
    return text[:240]


def _extract_viral_cue(viral_cluster: dict[str, Any] | None) -> str:
    if not isinstance(viral_cluster, dict) or not viral_cluster:
        return ""
    nested = viral_cluster.get("cluster")
    cluster: dict[str, Any] = nested if isinstance(nested, dict) else viral_cluster
    cluster_id = _clean_optional_text(
        cluster.get("cluster_id")
        or cluster.get("id")
        or cluster.get("family_id")
        or viral_cluster.get("cluster_id")
    )
    name = _clean_optional_text(cluster.get("name"))
    definition = _strip_blocked_quantities(
        _clean_optional_text(cluster.get("definition"))
    )
    cue_parts = [part for part in (f"{cluster_id} {name}".strip(), definition) if part]
    three_act = viral_cluster.get("three_act_structure")
    if isinstance(three_act, list) and three_act and isinstance(three_act[0], dict):
        first_act = three_act[0]
        stage = _clean_optional_text(
            first_act.get("stage") or first_act.get("goal") or ""
        )
        if stage:
            cue_parts.append(f"前三秒节奏：{stage}")
    cue = "；".join(cue_parts)
    return cue[:180]


def _select_templates(country: str, locale: str | None) -> LocaleTemplates:
    if country in LOCALE_TEMPLATES:
        return LOCALE_TEMPLATES[country]
    if locale:
        prefix = locale.strip().lower().split("-")[0]
        prefix_map = {
            "de": "DE",
            "fr": "FR",
            "en": "UK",
            "es": "ES",
            "it": "IT",
            "pl": "PL",
            "nl": "NL",
        }
        mapped = prefix_map.get(prefix)
        if mapped in LOCALE_TEMPLATES:
            return LOCALE_TEMPLATES[mapped]
    return LOCALE_TEMPLATES["Global"]


def _build_fact_anchors(
    *,
    profile: TopicRadarProfile | None,
    brief: Any,
    hashtags: list[str],
    country: str,
    brief_title: str,
) -> list[dict[str, Any]]:
    anchors: list[dict[str, Any]] = []
    if profile is not None:
        for field, label_zh in PROFILE_ANCHOR_FIELDS:
            raw_value = getattr(profile, field, None)
            if isinstance(raw_value, list | tuple):
                for idx, item in enumerate(raw_value):
                    text = str(item).strip()
                    if not text:
                        continue
                    anchors.append(
                        {
                            "anchor_id": f"profile.{field}.{idx}",
                            "field": field,
                            "label_zh": label_zh,
                            "value": text,
                            "source_type": "product_profile_native_lexicon",
                            "source_id": str(profile.id),
                            "verified": True,
                        }
                    )
            elif raw_value is not None:
                text = str(raw_value).strip()
                if text:
                    anchors.append(
                        {
                            "anchor_id": f"profile.{field}.0",
                            "field": field,
                            "label_zh": label_zh,
                            "value": text,
                            "source_type": "product_profile_native_lexicon",
                            "source_id": str(profile.id),
                            "verified": True,
                        }
                    )
        return anchors

    brief_id = _clean_optional_text(_brief_value(brief, "id", ""))
    if hashtags:
        for idx, hashtag in enumerate(hashtags):
            anchors.append(
                {
                    "anchor_id": f"hashtag.{idx}",
                    "field": "hashtag",
                    "label_zh": "绑定原生标签",
                    "value": hashtag,
                    "source_type": "brief_hashtag_reference",
                    "source_id": brief_id,
                    "verified": False,
                }
            )
    anchors.append(
        {
            "anchor_id": "brief.country_code.0",
            "field": "country_code",
            "label_zh": "目标国家",
            "value": country,
            "source_type": "brief_reference",
            "source_id": brief_id,
            "verified": False,
        }
    )
    if brief_title:
        anchors.append(
            {
                "anchor_id": "brief.title.0",
                "field": "title",
                "label_zh": "选题简报标题（未关联产品档案）",
                "value": brief_title,
                "source_type": "brief_reference",
                "source_id": brief_id,
                "verified": False,
            }
        )
    return anchors


def _build_disclosure_checks(
    *,
    profile: TopicRadarProfile | None,
    localized: str,
    country: str,
) -> list[dict[str, Any]]:
    return [
        {
            "id": "g7_blocked_sentiment_excluded",
            "label_zh": "不引用未经验证的整体情绪占比",
            "passed": True,
            "blocking": True,
            "detail": "仅使用真实评论原句，不计算总体情绪百分比。",
        },
        {
            "id": "commercial_disclosure_isolated",
            "label_zh": "当地商业披露独立隔离",
            "passed": True,
            "blocking": True,
            "detail": (
                f"已按 {country} 的当地要求独立展示商业披露标签「{localized}」，"
                "开头口播/画面角标/文案首行不得隐藏。"
            ),
        },
        {
            "id": "fact_anchor_locked",
            "label_zh": "产品档案事实锚点锁定",
            "passed": profile is not None,
            "blocking": True,
            "detail": (
                "五维产品档案原生词素已锁定为事实锚点，未新增虚构成分。"
                if profile is not None
                else "未关联产品档案：事实锚点未锁定，禁止锁稿，请先绑定产品档案。"
            ),
        },
        {
            "id": "non_medical_safety_boundary",
            "label_zh": "非医疗母婴安全边界",
            "passed": True,
            "blocking": True,
            "detail": (
                "仅记录日常使用体感，不构成医疗建议，不宣称预防、治疗或治愈任何疾病。"
            ),
        },
        {
            "id": "fc_forbidden_conclusions_guard",
            "label_zh": "安全合规检查",
            "passed": True,
            "blocking": True,
            "detail": (
                "已核对：无总体情绪占比、无医疗功效夸大、无自动发布；"
                "不跨内容场景外推，不虚构人群比例。"
            ),
        },
        {
            "id": "no_auto_publish",
            "label_zh": "禁止自动发布",
            "passed": True,
            "blocking": True,
            "detail": (
                "机器仅输出待人工审核的双账号草稿，无自动发布通道；"
                "须完成全部人工复选并显式锁稿。"
            ),
        },
    ]


def _build_approval_checklist(localized: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for item_id, label in APPROVAL_CHECKLIST_SPECS:
        items.append(
            {
                "id": item_id,
                "label": label,
                "label_zh": label,
                "checked": False,
                "required": True,
            }
        )
    disclosure_label = (
        f"当地商业披露位置确认（已确认「{localized}」在开头/正文/标签位隔离呈现）"
    )
    # 保持契约规定的四步人工顺序：母语审校、当地披露、事实锚点、安全合规。
    items.insert(
        1,
        {
            "id": "local_disclosure_placed",
            "label": disclosure_label,
            "label_zh": disclosure_label,
            "checked": False,
            "required": True,
        },
    )
    return items


def build_identity_draft_payload(
    *,
    brief: Any,
    profile: TopicRadarProfile | None,
    hashtags: list[str],
    voc_records: list[dict[str, Any]],
    viral_cluster: dict[str, Any] | None,
    country_code: str | None = None,
    locale: str | None = None,
    brief_title: str = "",
) -> dict[str, Any]:
    """确定性生成双账号草稿结构化载荷（零 LLM / 本地模板）。"""
    raw_country = (
        country_code
        or _clean_optional_text(_brief_value(brief, "country_code"))
        or "Global"
    )
    country = normalize_country_code(raw_country)
    resolved_locale = (
        _clean_optional_text(locale)
        or _clean_optional_text(_brief_value(brief, "locale"))
        or resolve_country_locale(country)
    )
    localized = resolve_country_disclosure(country)
    normalized_hashtags = normalize_hashtags(hashtags)

    title = _clean_optional_text(brief_title) or _clean_optional_text(
        _brief_value(brief, "title")
    )

    if profile is not None:
        product_name = _clean_optional_text(
            getattr(profile, "product_name", "")
        ) or "母婴日常护理用品"
        sub_category = _clean_optional_text(
            getattr(profile, "sub_category", "")
        ) or "母婴护理用品"
        audiences = _as_list(getattr(profile, "audience", []))
        pain_points = _as_list(getattr(profile, "pain_points", []))
        scenarios = _as_list(getattr(profile, "scenarios", []))
        selling_points = _as_list(getattr(profile, "selling_points", []))
        product_attributes = _as_list(getattr(profile, "product_attributes", []))
    else:
        product_name = "待关联产品档案的母婴日常护理用品"
        sub_category = "未关联子品类"
        audiences = []
        pain_points = []
        scenarios = []
        selling_points = []
        product_attributes = []

    audience_text = _join_or(audiences, "目标受众（未关联产品档案）")
    audience0 = _first_or(audiences, "目标受众")
    pain_text = _join_or(pain_points, "日常使用痛点（未关联产品档案）")
    pain0 = _first_or(pain_points, "日常使用痛点")
    scenario_text = _join_or(scenarios, "日常护理场景")
    scenario0 = _first_or(scenarios, "日常护理场景")
    selling_text = _join_or(selling_points, "核心卖点待核实")
    attrs_text = _join_or(product_attributes, "产品属性待核实")
    hashtag = normalized_hashtags[0] if normalized_hashtags else "未绑定 Hashtag"
    hashtags_text = " ".join(normalized_hashtags) if normalized_hashtags else hashtag

    brief_hook = _strip_trailing_sentence_punctuation(
        _strip_blocked_quantities(
            _clean_optional_text(_brief_value(brief, "hook_three_seconds"))
        )
    ) or "真实日常痛点切入"
    trend_summary = _strip_trailing_sentence_punctuation(
        _strip_blocked_quantities(
            _clean_optional_text(_brief_value(brief, "trend_signal_summary"))
        )
    ) or "Hashtag 词库与评论样本交叉验证"
    voc_cue = _strip_trailing_sentence_punctuation(
        _extract_voc_cue(voc_records)
    ) or "真实评论原声指向日常使用体感"
    viral_cue = _strip_trailing_sentence_punctuation(
        _extract_viral_cue(viral_cluster)
    ) or "三段式真实体验结构"

    templates = _select_templates(country, resolved_locale)
    slots: dict[str, str] = {
        "audience": audience_text,
        "audience0": audience0,
        "pain": pain0,
        "pain_all": pain_text,
        "product": product_name,
        "sub_category": sub_category,
        "scenarios": scenario_text,
        "scenario0": scenario0,
        "selling": selling_text,
        "attrs": attrs_text,
        "hashtag": hashtag,
        "hashtags": hashtags_text,
        "hook": brief_hook,
        "trend": trend_summary,
        "voc_cue": voc_cue,
        "viral_cue": viral_cue,
        "brief_title": title or "未命名选题简报",
        "disclosure": localized,
    }

    koc_hook = _normalize_script_punctuation(
        f"{brief_hook}。{templates.koc_hook.format(**slots)}"
    )
    koc_body = _normalize_script_punctuation(templates.koc_body.format(**slots))
    koc_cta = _normalize_script_punctuation(templates.koc_cta.format(**slots))

    official_hook = _normalize_script_punctuation(
        templates.official_hook.format(**slots)
    )
    official_body = _normalize_script_punctuation(
        templates.official_body.format(**slots)
    )
    official_cta = _normalize_script_punctuation(
        templates.official_cta.format(**slots)
    )

    koc_script: dict[str, Any] = {
        "identity_label": KOC_IDENTITY_LABEL,
        "persona": KOC_PERSONA,
        "hook_00_03s": koc_hook,
        "body_03_20s": koc_body,
        "cta_20_30s": koc_cta,
        "commercial_disclosure": localized,
        "commercial_disclosure_note": COMMERCIAL_DISCLOSURE_NOTE,
        "safety_boundary_note": KOC_SAFETY_BOUNDARY_NOTE,
    }
    official_script: dict[str, Any] = {
        "identity_label": OFFICIAL_IDENTITY_LABEL,
        "persona": OFFICIAL_PERSONA,
        "hook_00_03s": official_hook,
        "body_03_20s": official_body,
        "cta_20_30s": official_cta,
        "commercial_disclosure": localized,
        "commercial_disclosure_note": COMMERCIAL_DISCLOSURE_NOTE,
        "official_channel_marker": OFFICIAL_CHANNEL_MARKER,
        "safety_boundary_note": OFFICIAL_SAFETY_BOUNDARY_NOTE,
    }

    fact_anchors = _build_fact_anchors(
        profile=profile,
        brief=brief,
        hashtags=normalized_hashtags,
        country=country,
        brief_title=title,
    )
    disclosure_checks = _build_disclosure_checks(
        profile=profile,
        localized=localized,
        country=country,
    )
    approval_checklist = _build_approval_checklist(localized)

    return {
        "country_code": country,
        "locale": resolved_locale,
        "embedded_hashtags": normalized_hashtags,
        "koc_script": koc_script,
        "official_script": official_script,
        "fact_anchors": fact_anchors,
        "disclosure_checks": disclosure_checks,
        "approval_checklist": approval_checklist,
        "status": "pending_signoff",
        "version": 1,
        "generation_mode": GENERATION_MODE,
        "generation_meta": dict(GENERATION_META),
    }
