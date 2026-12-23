"""话题检索数据 Provider 抽象与离线确定性夹具。

扩展边界：
- 采集器只依赖 ``TopicDataProvider`` 协议；
- 默认 ``offline`` Provider 在本地生成确定性、贴合欧洲 6 国 + Global 原生语种场景的
  话题与指标，不发起任何外网请求；
- 后续接入真实上游时，在 ``register_topic_provider`` 注册新的 Provider 工厂，
  并在采集配置里传 ``provider`` 名称即可切换，业务路由与 Service 无需改动。

确定性约定：同一 (platform, locale, keyword, category_line, word_type,
max_results, snapshot_version) 输入必须产出完全一致的结果。
"""

from __future__ import annotations

import hashlib
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from data_intelligence_hub.services.topic_radar_metrics import (
    extract_platform_metrics,
    normalize_topic_key,
)
from data_intelligence_hub.topic_radar_constants import (
    CATEGORY_LINES,
    LOCALIZED_CATEGORY_TERMS,
)

__all__ = [
    "OfflineTopicDataProvider",
    "TopicCandidate",
    "TopicDataProvider",
    "TopicProviderNotFoundError",
    "TopicSearchQuery",
    "get_topic_provider",
    "register_topic_provider",
]


class TopicProviderNotFoundError(ValueError):
    """配置引用了未注册的 Provider。"""


@dataclass(frozen=True)
class TopicSearchQuery:
    platform: str
    keyword: str
    locale: str
    category_line: str
    word_type: str
    max_results: int = 8
    snapshot_version: int = 0
    top_n: int = 20


@dataclass(frozen=True)
class TopicCandidate:
    platform: str
    locale: str
    category_line: str
    word_type: str
    query_keyword: str
    keyword: str
    normalized_key: str
    raw_metrics: dict[str, Any]
    rank: int
    is_seed_keyword: bool
    data_origin: str = "offline_fixture"
    volume_caliber_note: str | None = None
    sample_posts: list[dict[str, Any]] = field(default_factory=list)


class TopicDataProvider(Protocol):
    name: str

    async def search(self, query: TopicSearchQuery) -> list[TopicCandidate]: ...


# 欧洲 6 国 + Global + NL 原生语种的标签词干、关联话题词库与母婴核心词库。
# 所有字符串均为原生语言，不做翻译。
_LOCALE_VOCAB: dict[str, dict[str, tuple[str, ...]]] = {
    "de-DE": {
        "suffixes": (
            "Tipps",
            "Routine",
            "Pflege",
            "Trends",
            "Erfahrungen",
            "Produkte",
            "Test",
            "Vergleich",
        ),
        "related": (
            "#Naturkosmetik",
            "#Nachhaltigkeit",
            "#Qualität",
            "#Pflegeroutine",
            "#Erfahrungsbericht",
            "#Alltagstauglich",
            "#Umweltfreundlich",
            "#TrockeneHaut",
        ),
        "mother_baby": (
            "#StillenMama",
            "#Milchpumpe",
            "#Flaschenwärmer",
            "#BabyphoneTest",
            "#KinderwagenTipps",
            "#StillkissenMama",
            "#BabytrageAlltag",
            "#WhiteNoiseBaby",
            "#ElternAlltag",
            "#BabyErstausstattung",
            "#Nachtfütterung",
            "#MutterKindBindung",
        ),
    },
    "fr-FR": {
        "suffixes": (
            "Conseils",
            "Routine",
            "Soin",
            "Tendances",
            "Avis",
            "Produits",
            "Test",
            "Comparatif",
        ),
        "related": (
            "#CosmétiqueNaturelle",
            "#BeautéDurable",
            "#RoutineBeauté",
            "#ConseilsBeauté",
            "#AvisClient",
            "#QualitéFrançaise",
            "#ÉcoResponsable",
            "#PeauSensible",
        ),
        "mother_baby": (
            "#MamanAllaitante",
            "#BiberonChauffe",
            "#PoussetteBebeEurope",
            "#TireLaitMaman",
            "#BabyphoneMaison",
            "#CoussinAllaitement",
            "#PorteBebePromenade",
            "#BruitBlancBebe",
            "#PuéricultureMaman",
            "#NuitBebeCalme",
            "#AllaitementConseils",
            "#NaissanceBebe",
        ),
    },
    "es-ES": {
        "suffixes": (
            "Consejos",
            "Rutina",
            "Cuidado",
            "Tendencias",
            "Opiniones",
            "Productos",
            "Test",
            "Comparativa",
        ),
        "related": (
            "#CosméticaNatural",
            "#BellezaSostenible",
            "#RutinaDiaria",
            "#ConsejosDeBelleza",
            "#OpinionesReales",
            "#Calidad",
            "#EcoFriendly",
            "#CabelloRizo",
        ),
        "mother_baby": (
            "#LactanciaMaterna",
            "#SacalechesElectrico",
            "#CalientaBiberones",
            "#IntercomunicadorBebe",
            "#CochecitoBebe",
            "#CojinLactancia",
            "#PortabebesErgonomico",
            "#RuidoBlancoBebe",
            "#MaternidadReal",
            "#CuidadoRecienNacido",
            "#NocheDeLactancia",
            "#CrianzaRespetuosa",
        ),
    },
    "it-IT": {
        "suffixes": (
            "Consigli",
            "Routine",
            "Cura",
            "Tendenze",
            "Recensioni",
            "Prodotti",
            "Test",
            "Confronto",
        ),
        "related": (
            "#CosmeticaNaturale",
            "#BellezzaSostenibile",
            "#RoutineQuotidiana",
            "#ConsigliBellezza",
            "#Recensione",
            "#QualitàItaliana",
            "#EcoFriendly",
            "#PelleSensibile",
        ),
        "mother_baby": (
            "#AllattamentoMamma",
            "#TiralatteElettrico",
            "#Scaldabiberon",
            "#BabyMonitorCasa",
            "#PassegginoBebe",
            "#CuscinoAllattamento",
            "#MarsupioBebe",
            "#RumoreBiancoBebe",
            "#NeomammaItalia",
            "#NotteSenzaFine",
            "#CuraDelNeonato",
            "#MammaPratica",
        ),
    },
    "pl-PL": {
        "suffixes": (
            "Porady",
            "Rutyna",
            "Pielęgnacja",
            "Trendy",
            "Opinie",
            "Produkty",
            "Test",
            "Porównanie",
        ),
        "related": (
            "#PolskaMama",
            "#Macierzyństwo",
            "#ZdrowieDziecka",
            "#WyprawkaDlaDzieci",
            "#PoradyMamy",
            "#PolskieMarki",
            "#OpiekaNadDzieckiem",
            "#BezpieczeństwoDziecka",
        ),
        "mother_baby": (
            "#KarmieniePiersią",
            "#Laktator",
            "#PodgrzewaczDoButelek",
            "#NianiaElektroniczna",
            "#WózekDziecięcy",
            "#RogalDoKarmienia",
            "#NosidłoDlaDzieci",
            "#BiałySzum",
            "#MamaPolka",
            "#NocneKarmienie",
            "#PierwszeDniZMaluszkiem",
            "#PielęgnacjaNiemowlaka",
        ),
    },
    "en-GB": {
        "suffixes": (
            "Tips",
            "Routine",
            "Care",
            "Trends",
            "Reviews",
            "Products",
            "Guide",
            "Comparison",
        ),
        "related": (
            "#CleanBeauty",
            "#SustainableBeauty",
            "#DailyRoutine",
            "#BeautyTips",
            "#CustomerReview",
            "#Quality",
            "#EcoFriendly",
            "#SensitiveSkin",
        ),
        "mother_baby": (
            "#BreastfeedingMom",
            "#BreastPumpUK",
            "#BottleWarmerTips",
            "#BabyMonitorUK",
            "#PramLife",
            "#NursingPillow",
            "#BabyCarrierGuide",
            "#WhiteNoiseMachine",
            "#NewMumDiaries",
            "#NightFeeds",
            "#PostpartumSupport",
            "#BabyEssentialsUK",
        ),
    },
    "nl-NL": {
        "suffixes": (
            "Tips",
            "Routine",
            "Verzorging",
            "Trends",
            "Ervaringen",
            "Producten",
            "Test",
            "Vergelijking",
        ),
        "related": (
            "#NatuurlijkeCosmetica",
            "#DuurzameSchoonheid",
            "#DagelijkseRoutine",
            "#Schoonheidstips",
            "#Klantbeoordeling",
            "#Kwaliteit",
            "#Milieuvriendelijk",
            "#GevoeligeHuid",
        ),
        "mother_baby": (
            "#BorstvoedingMoeder",
            "#Kolfmachine",
            "#Flesopwarmer",
            "#BabyfoonTest",
            "#KinderwagenNL",
            "#Voedingskussen",
            "#DraagzakBebe",
            "#WitteRuismachine",
            "#JongeOuders",
            "#Babyverzorging",
        ),
    },
    "Global": {
        "suffixes": (
            "Tips",
            "Routine",
            "Care",
            "Trends",
            "Reviews",
            "Products",
            "Guide",
            "Comparison",
        ),
        "related": (
            "#GlobalParenting",
            "#MotherhoodCommunity",
            "#ParentingTips",
            "#BabyTech",
            "#SustainableParenting",
            "#NewParents",
            "#PostpartumCare",
            "#FamilyLife",
        ),
        "mother_baby": (
            "#BreastfeedingJourney",
            "#DoublePumpLife",
            "#BottleWarmingHack",
            "#SmartBabyMonitor",
            "#TravelStroller",
            "#NursingComfort",
            "#BabywearingLove",
            "#WhiteNoiseSleep",
            "#NewMomTips",
            "#NightShiftParenting",
            "#BabyGearEssentials",
            "#MotherBabyCare",
        ),
    },
}

# 存量语种别名共享标准语种词库。
for _alias, _canonical in (
    ("DE-de", "de-DE"),
    ("FR-fr", "fr-FR"),
    ("ES-es", "es-ES"),
    ("IT-it", "it-IT"),
    ("NL-nl", "nl-NL"),
    ("UK-en", "en-GB"),
):
    _LOCALE_VOCAB[_alias] = _LOCALE_VOCAB[_canonical]


def _hash_int(*parts: object) -> int:
    payload = "\x1f".join(str(part) for part in parts).encode("utf-8")
    digest = hashlib.sha256(payload).digest()
    return int.from_bytes(digest[:8], "big")


def _compact_hashtag(keyword: str) -> str:
    text = unicodedata.normalize("NFC", keyword).strip()
    while text.startswith("#"):
        text = text[1:].strip()
    return "".join(text.split())


def _raw_metrics_for(
    platform: str,
    locale: str,
    normalized_key: str,
    category_line: str,
    word_type: str,
    weight: float,
    snapshot_version: int,
) -> dict[str, Any]:
    seed = (platform, locale, normalized_key, category_line, word_type)
    # 每次增量刷新按版本号平滑放大，既保持确定性又能产生可验证的热度差值。
    composite = weight * (1.0 + 0.04 * snapshot_version)

    def scaled(base: int, salt: int) -> int:
        return max(1, int(base * composite))

    if platform == "instagram":
        post_count = scaled(800 + _hash_int(*seed, 1) % 3_000_000, 1)
        avg_likes = scaled(40 + _hash_int(*seed, 2) % 60_000, 2)
        avg_comments = scaled(3 + _hash_int(*seed, 3) % 4_000, 3)
        recent_7d_posts = min(
            post_count,
            max(1, post_count // 45 + _hash_int(*seed, 4) % 900),
        )
        return {
            "post_count": post_count,
            "avg_likes": avg_likes,
            "avg_comments": avg_comments,
            "recent_7d_posts": recent_7d_posts,
        }
    if platform == "youtube":
        view_count = scaled(40_000 + _hash_int(*seed, 1) % 600_000_000, 1)
        video_count = scaled(15 + _hash_int(*seed, 2) % 60_000, 2)
        avg_likes = scaled(80 + _hash_int(*seed, 3) % 120_000, 3)
        avg_comments = scaled(5 + _hash_int(*seed, 4) % 12_000, 4)
        return {
            "view_count": view_count,
            "video_count": video_count,
            "avg_likes": avg_likes,
            "avg_comments": avg_comments,
        }
    if platform == "tiktok":
        view_count = scaled(150_000 + _hash_int(*seed, 1) % 2_500_000_000, 1)
        publish_count = scaled(40 + _hash_int(*seed, 2) % 220_000, 2)
        avg_likes = scaled(120 + _hash_int(*seed, 3) % 250_000, 3)
        avg_shares = scaled(15 + _hash_int(*seed, 4) % 60_000, 4)
        return {
            "view_count": view_count,
            "publish_count": publish_count,
            "avg_likes": avg_likes,
            "avg_shares": avg_shares,
        }
    raise ValueError(f"unsupported platform: {platform}")


def _candidate(
    query: TopicSearchQuery,
    display_keyword: str,
    *,
    weight: float,
    rank: int,
    is_seed_keyword: bool,
) -> TopicCandidate:
    normalized_key = normalize_topic_key(display_keyword)
    raw_metrics = _raw_metrics_for(
        query.platform,
        query.locale,
        normalized_key,
        query.category_line,
        query.word_type,
        weight,
        query.snapshot_version,
    )
    # 校验夹具自身产出的指标满足平台口径，防止口径漂移。
    extract_platform_metrics(query.platform, raw_metrics)
    return TopicCandidate(
        platform=query.platform,
        locale=query.locale,
        category_line=query.category_line,
        word_type=query.word_type,
        query_keyword=query.keyword,
        keyword=display_keyword,
        normalized_key=normalized_key,
        raw_metrics=raw_metrics,
        rank=rank,
        is_seed_keyword=is_seed_keyword,
    )


class OfflineTopicDataProvider:
    """离线确定性话题数据 Provider。

    输出包含：
    - 主种子话题（带 #）；
    - 一个大小写/无 # 变体，用于验证多语种安全去重合并；
    - 原生语言后缀扩展话题；
    - 原生语言关联 Hashtag（母婴品类优先注入核心原生语种词条）。
    """

    name = "offline"

    async def search(self, query: TopicSearchQuery) -> list[TopicCandidate]:
        vocab = _LOCALE_VOCAB.get(query.locale) or _LOCALE_VOCAB["en-GB"]
        compact = _compact_hashtag(query.keyword)
        seed_hashtag = f"#{compact}"
        category_terms = LOCALIZED_CATEGORY_TERMS.get(query.locale) or (
            LOCALIZED_CATEGORY_TERMS["en-GB"]
        )
        category_word = category_terms.get(query.category_line, query.category_line)

        entries: list[tuple[str, float, bool]] = [(seed_hashtag, 1.0, True)]
        if query.max_results >= 2:
            # 与主种子规范化后相同的变体：无 #、全小写。
            entries.append((compact.lower(), 0.72, True))

        secondary_pool: list[str] = []
        suffixes = vocab["suffixes"]
        related = vocab["related"]
        mother_baby_terms = vocab["mother_baby"]

        if query.category_line == "mother_baby":
            # 母婴场景优先注入原生语种核心母婴 Hashtag，再补词干组合与品类词。
            for term in mother_baby_terms:
                secondary_pool.append(term)
            for suffix in suffixes:
                secondary_pool.append(f"#{compact}{suffix}")
            secondary_pool.append(f"#{category_word}")
        else:
            for index in range(max(len(suffixes), len(related))):
                if index < len(suffixes):
                    secondary_pool.append(f"#{compact}{suffixes[index]}")
                if index < len(related):
                    secondary_pool.append(related[index])
            if query.category_line in CATEGORY_LINES:
                secondary_pool.append(f"#{category_word}")

        taken_keys = {normalize_topic_key(entries[0][0])}
        for index, candidate_keyword in enumerate(secondary_pool):
            if len(entries) >= query.max_results:
                break
            try:
                key = normalize_topic_key(candidate_keyword)
            except ValueError:
                continue
            if key in taken_keys:
                continue
            taken_keys.add(key)
            weight = round(0.45 + (index % 5) * 0.07, 2)
            entries.append((candidate_keyword, weight, False))

        candidates: list[TopicCandidate] = []
        for index, (display_keyword, weight, is_seed) in enumerate(entries):
            if index >= query.max_results:
                break
            candidates.append(
                _candidate(
                    query,
                    display_keyword,
                    weight=weight,
                    rank=index + 1,
                    is_seed_keyword=is_seed,
                )
            )
        return candidates


_PROVIDER_FACTORIES: dict[str, Callable[[], TopicDataProvider]] = {
    "offline": OfflineTopicDataProvider,
}


def register_topic_provider(
    name: str,
    factory: Callable[[], TopicDataProvider],
) -> None:
    """注册外部 Provider 工厂，供可插拔扩展使用。"""
    if not name or not name.strip():
        raise ValueError("provider name must not be blank")
    _PROVIDER_FACTORIES[name.strip()] = factory


def get_topic_provider(name: str) -> TopicDataProvider:
    factory = _PROVIDER_FACTORIES.get(name)
    if factory is None:
        raise TopicProviderNotFoundError(f"unknown topic provider: {name}")
    return factory()


def _build_tikhub_provider() -> TopicDataProvider:
    from data_intelligence_hub.collectors.live_topic_providers import (
        TikHubTopicDataProvider,
    )

    return TikHubTopicDataProvider()


def _build_monid_provider() -> TopicDataProvider:
    from data_intelligence_hub.collectors.live_topic_providers import (
        MonidTopicDataProvider,
    )

    return MonidTopicDataProvider()


def _build_live_hybrid_provider() -> TopicDataProvider:
    from data_intelligence_hub.collectors.live_topic_providers import (
        LiveHybridTopicDataProvider,
    )

    return LiveHybridTopicDataProvider()


_PROVIDER_FACTORIES.setdefault("tikhub", _build_tikhub_provider)
_PROVIDER_FACTORIES.setdefault("monid", _build_monid_provider)
_PROVIDER_FACTORIES.setdefault("live_hybrid", _build_live_hybrid_provider)

_LIVE_PROVIDER_CLASSES = frozenset(
    {
        "LiveHybridTopicDataProvider",
        "MonidTopicDataProvider",
        "TikHubTopicDataProvider",
    }
)


def __getattr__(name: str) -> Any:
    if name in _LIVE_PROVIDER_CLASSES:
        from data_intelligence_hub.collectors import live_topic_providers

        return getattr(live_topic_providers, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
