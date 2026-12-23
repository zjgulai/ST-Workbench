"""一键生成欧洲 6 国 + Global 母婴核心品类产品档案与 15 列 Hashtag 地图底表种子数据。

用法（在 apps/api 目录）：
    uv run python -m data_intelligence_hub.scripts.seed_topic_radar
    uv run python -m data_intelligence_hub.scripts.seed_topic_radar --no-collect

默认在 COLLECTION_NETWORK_MODE=offline 下也能完成采集：
三个平台采集器按确定性离线夹具产出 RawRecord 并聚合为监测清单，
同时沉淀覆盖欧洲 6 国 + Global 的 15 列标准底表（含 FB 手工维护边界与完整治理属性）。
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.database import async_session_factory
from data_intelligence_hub.core.security import hash_password
from data_intelligence_hub.models.project import Project
from data_intelligence_hub.models.topic_radar import TopicRadarItem, TopicRadarProfile
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.users import get_user_by_email
from data_intelligence_hub.repositories.workspaces import (
    DEMO_WORKSPACE_SLUG,
    get_demo_workspace,
)
from data_intelligence_hub.services.topic_radar_metrics import (
    compute_heat_score,
    normalize_native_text,
    normalize_topic_key,
)
from data_intelligence_hub.services.topic_radar_service import (
    batch_classify_items,
    create_profile,
    generate_exploration_themes,
    submit_profile_exploration,
)
from data_intelligence_hub.topic_radar_constants import (
    DATA_ORIGIN_OFFLINE_FIXTURE,
    SOURCE_TYPE_MANUAL,
    platform_default_stat_caliber,
    tag_type_to_word_type,
)

DEMO_PROFILES: tuple[dict[str, Any], ...] = (
    {
        "name": "德国 · 电动吸奶器 StillenMama 档案",
        "target_locale": "de-DE",
        "country_code": "DE",
        "category_line": "mother_baby",
        "sub_category": "吸奶器",
        "product_name": "Elektrische Milchpumpe",
        "audience": ["Frauen über 30", "Berufstätige Mütter", "Erstmamas"],
        "pain_points": ["wunde Brustwarzen", "zu wenig Zeit zum Abpumpen"],
        "scenarios": ["Nachtfütterung", "Rückkehr zur Arbeit"],
        "selling_points": ["leise", "Akku-Betrieb", "BPA-frei"],
        "product_attributes": ["Doppelpumpe", "LED-Display"],
    },
    {
        "name": "德国 · 暖奶器 Flaschenwärmer 档案",
        "target_locale": "de-DE",
        "country_code": "DE",
        "category_line": "mother_baby",
        "sub_category": "暖奶器",
        "product_name": "Flaschenwärmer Pro",
        "audience": ["StillenMama", "Neue Eltern"],
        "pain_points": ["kaltes Fläschchen nachts", "zu lange Aufwärmzeit"],
        "scenarios": ["Nachtfütterung", "Unterwegs mit Baby"],
        "selling_points": ["schnelles Aufwärmen", "präzise Temperatur", "ohne Plastik"],
        "product_attributes": ["Wasserbad-Technologie", "Timer"],
    },
    {
        "name": "法国 · 温奶器 Biberon Chauffe 档案",
        "target_locale": "fr-FR",
        "country_code": "FR",
        "category_line": "mother_baby",
        "sub_category": "暖奶器",
        "product_name": "Biberon Chauffe-Lait",
        "audience": ["MamanAllaitante", "Jeunes parents"],
        "pain_points": ["réchauffage trop lent", "biberon tiède la nuit"],
        "scenarios": ["tétée de nuit", "promenade"],
        "selling_points": ["chauffe rapide", "sans plastique", "silencieux"],
        "product_attributes": ["Double allaitement", "Température précise"],
    },
    {
        "name": "英国 · 便携婴儿推车 PramLife 档案",
        "target_locale": "en-GB",
        "country_code": "UK",
        "category_line": "mother_baby",
        "sub_category": "婴儿推车",
        "product_name": "Compact Travel Pram",
        "audience": ["NewMums", "WorkingParents"],
        "pain_points": ["heavy pram on public transport", "small car boot space"],
        "scenarios": ["city commute", "weekend park walk"],
        "selling_points": ["one-hand fold", "lightweight", "weatherproof"],
        "product_attributes": ["Compact fold", "Cabin friendly"],
    },
    {
        "name": "意大利 · 婴儿监视器 Baby Monitor 档案",
        "target_locale": "it-IT",
        "country_code": "IT",
        "category_line": "mother_baby",
        "sub_category": "婴儿监视器",
        "product_name": "Baby Monitor HD",
        "audience": ["Neomamma", "Genitori al lavoro"],
        "pain_points": ["ansia durante la nanna", "connessione instabile"],
        "scenarios": ["pisolino", "camera da letto"],
        "selling_points": ["video notturno", "audio bidirezionale", "Wi-Fi sicuro"],
        "product_attributes": ["Visione notturna HD", "Notifiche smart"],
    },
    {
        "name": "西班牙 · 餐具清洗机 Lavadora Biberones 档案",
        "target_locale": "es-ES",
        "country_code": "ES",
        "category_line": "mother_baby",
        "sub_category": "餐具清洗机",
        "product_name": "Lavadora de Biberones",
        "audience": ["Madres primerizas", "Familias ocupadas"],
        "pain_points": ["esterilizar todos los días", "restos de leche en biberones"],
        "scenarios": ["rutina diaria", "guardería"],
        "selling_points": ["vapor esterilizante", "lavado automático", "ahorro de tiempo"],
        "product_attributes": ["Esterilización automática", "Bajo consumo"],
    },
    {
        "name": "波兰 · 婴儿背带 Nosidło Ergonomiczne 档案",
        "target_locale": "pl-PL",
        "country_code": "PL",
        "category_line": "mother_baby",
        "sub_category": "婴儿背带",
        "product_name": "Nosidło Ergonomiczne",
        "audience": ["Mamy karmiące piersią", "Młode rodzice"],
        "pain_points": ["bolący kręgosłup podczas noszenia", "brak wygodnego wiązania"],
        "scenarios": ["spacer z dzieckiem", "podróż samochodem"],
        "selling_points": ["ergonomiczne wsparcie", "oddychająca tkanina", "bezpieczne nosidło"],
        "product_attributes": ["Karmienie piersią na żądanie", "Szybkie usypianie"],
    },
    {
        "name": "西班牙 · 孕妇枕 Cojín Lactancia 档案",
        "target_locale": "es-ES",
        "country_code": "ES",
        "category_line": "mother_baby",
        "sub_category": "孕妇枕",
        "product_name": "Cojín de Lactancia",
        "audience": ["Embarazadas", "Madres lactantes"],
        "pain_points": ["dolor de espalda al amamantar", "mal descanso nocturno"],
        "scenarios": ["lactancia nocturna", "descanso embarazo"],
        "selling_points": ["soporte ergonómico", "funda lavable", "relleno transpirable"],
        "product_attributes": ["Doble uso embarazo y lactancia", "Forma ergonómica"],
    },
    {
        "name": "全球 · 白噪音安抚机 White Noise 档案",
        "target_locale": "Global",
        "country_code": "Global",
        "category_line": "mother_baby",
        "sub_category": "白噪音机",
        "product_name": "Portable White Noise Machine",
        "audience": ["NewParents", "FirstTimeMums"],
        "pain_points": ["baby wakes up every hour", "parents sleep deprived"],
        "scenarios": ["bedtime routine", "travel and hotel"],
        "selling_points": ["soothing sounds", "night light", "long battery life"],
        "product_attributes": ["32 soothing sounds", "Rechargeable battery"],
    },
)

# 覆盖欧洲 6 国 + Global 的 15 列标准底表核心原生语种词条。
DEMO_HASHTAGS: tuple[dict[str, Any], ...] = (
    # 法国 (FR)
    {
        "keyword": "#MamanAllaitante",
        "platform": "instagram",
        "locale": "fr-FR",
        "country_code": "FR",
        "meaning_zh": "哺乳期妈妈",
        "tag_type": "人群标签",
        "applicable_categories": ["吸奶器", "暖奶器"],
        "target_audiences": ["哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["红人营销", "UGC", "官方社媒"],
        "owner_name": "Camille",
        "stat_caliber": "帖子量",
        "heat_trend": "快速上升",
        "primary_volume": 12_800,
        "secondary_volume": 460,
        "age_hours": 3,
    },
    {
        "keyword": "#BiberonChauffe",
        "platform": "tiktok",
        "locale": "fr-FR",
        "country_code": "FR",
        "meaning_zh": "温奶器（原生法语常见标签）",
        "tag_type": "产品词",
        "applicable_categories": ["暖奶器"],
        "target_audiences": ["新手妈妈", "父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["社媒广告", "红人营销"],
        "owner_name": "Camille",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定上升",
        "primary_volume": 45_600,
        "secondary_volume": 1_280,
        "age_hours": 6,
    },
    {
        "keyword": "#PoussetteBebeEurope",
        "platform": "instagram",
        "locale": "fr-FR",
        "country_code": "FR",
        "meaning_zh": "欧洲婴儿推车",
        "tag_type": "产品词",
        "applicable_categories": ["婴儿推车"],
        "target_audiences": ["父母及家庭", "孕期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["官方社媒", "Campaign", "PR传播"],
        "owner_name": "Lucas",
        "stat_caliber": "帖子量",
        "heat_trend": "快速上升",
        "primary_volume": 88_400,
        "secondary_volume": 2_900,
        "age_hours": 8,
    },
    {
        "keyword": "#CoussinAllaitement",
        "platform": "youtube",
        "locale": "fr-FR",
        "country_code": "FR",
        "meaning_zh": "哺乳孕妇枕",
        "tag_type": "产品词",
        "applicable_categories": ["孕妇枕"],
        "target_audiences": ["孕期妈妈", "哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "Lucas",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定",
        "primary_volume": 19_200,
        "secondary_volume": 320,
        "age_hours": 30,
    },
    {
        "keyword": "#TireLaitMaman",
        "platform": "facebook",
        "locale": "fr-FR",
        "country_code": "FR",
        "meaning_zh": "妈妈吸奶器",
        "tag_type": "产品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["职场妈妈", "哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "Camille",
        "stat_caliber": "帖子量",
        "heat_trend": "待观察",
        "primary_volume": 5_400,
        "age_hours": None,
    },
    # 德国 (DE)
    {
        "keyword": "#StillenMama",
        "platform": "instagram",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "哺乳妈妈",
        "tag_type": "人群标签",
        "applicable_categories": ["吸奶器", "婴儿背带"],
        "target_audiences": ["哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["红人营销", "UGC", "官方社媒"],
        "owner_name": "Lena",
        "stat_caliber": "帖子量",
        "heat_trend": "快速上升",
        "primary_volume": 34_200,
        "secondary_volume": 1_150,
        "age_hours": 2,
    },
    {
        "keyword": "#Milchpumpe",
        "platform": "tiktok",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "吸奶器",
        "tag_type": "产品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["哺乳期妈妈", "职场妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["社媒广告", "红人营销"],
        "owner_name": "Lena",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定上升",
        "primary_volume": 102_000,
        "secondary_volume": 3_400,
        "age_hours": 5,
    },
    {
        "keyword": "#BabyphoneTest",
        "platform": "youtube",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "婴儿监视器测评",
        "tag_type": "用户需求词",
        "applicable_categories": ["婴儿监视器"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["PR传播", "红人营销"],
        "owner_name": "Lena",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定",
        "primary_volume": 26_500,
        "secondary_volume": 280,
        "age_hours": 12,
    },
    {
        "keyword": "#KinderwagenTipps",
        "platform": "instagram",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "婴儿推车选购攻略",
        "tag_type": "使用场景词",
        "applicable_categories": ["婴儿推车"],
        "target_audiences": ["新手妈妈", "父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["UGC", "官方社媒"],
        "owner_name": "Jonas",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定",
        "primary_volume": 15_600,
        "secondary_volume": 520,
        "age_hours": 36,
    },
    {
        "keyword": "#Flaschenwärmer",
        "platform": "instagram",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "暖奶器",
        "tag_type": "产品词",
        "applicable_categories": ["暖奶器"],
        "target_audiences": ["新手妈妈", "父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["红人营销", "社媒广告"],
        "owner_name": "Jonas",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定上升",
        "primary_volume": 22_800,
        "secondary_volume": 740,
        "age_hours": 10,
    },
    {
        "keyword": "#Muttertag2026",
        "platform": "instagram",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "2026 母亲节营销活动标签",
        "tag_type": "Campaign词",
        "applicable_categories": ["吸奶器", "暖奶器", "孕妇枕"],
        "target_audiences": ["哺乳期妈妈", "孕期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["Campaign", "官方社媒"],
        "owner_name": "Lena",
        "stat_caliber": "帖子量",
        "heat_trend": "快速上升",
        "primary_volume": 18_900,
        "secondary_volume": 610,
        "age_hours": 4,
    },
    {
        "keyword": "#StillenMarke",
        "platform": "instagram",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "哺乳用品品牌心智词",
        "tag_type": "品牌词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["哺乳期妈妈"],
        "relevance_level": "中",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["官方社媒", "PR传播"],
        "owner_name": "Jonas",
        "stat_caliber": "帖子量",
        "heat_trend": "待观察",
        "primary_volume": 6_300,
        "secondary_volume": 190,
        "age_hours": 20,
    },
    {
        "keyword": "#PumpenVergleich",
        "platform": "youtube",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "吸奶器横向竞品对比",
        "tag_type": "竞品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["职场妈妈"],
        "relevance_level": "高",
        "usage_priority": "P3观察研究",
        "marketing_channels": ["PR传播"],
        "owner_name": "Lena",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定",
        "primary_volume": 14_200,
        "secondary_volume": 95,
        "age_hours": 18,
    },
    {
        "keyword": "#ElternTipps2026",
        "platform": "tiktok",
        "locale": "de-DE",
        "country_code": "DE",
        "meaning_zh": "2026 父母育儿热点话题",
        "tag_type": "热点趋势词",
        "applicable_categories": ["婴儿监视器", "白噪音机"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "中",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["社媒广告", "UGC"],
        "owner_name": "Jonas",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定上升",
        "primary_volume": 64_500,
        "secondary_volume": 1_920,
        "age_hours": 7,
    },
    # 波兰 (PL)
    {
        "keyword": "#Laktator",
        "platform": "tiktok",
        "locale": "pl-PL",
        "country_code": "PL",
        "meaning_zh": "吸奶器",
        "tag_type": "产品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["哺乳期妈妈", "职场妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["红人营销", "社媒广告"],
        "owner_name": "Kasia",
        "stat_caliber": "浏览量",
        "heat_trend": "快速上升",
        "primary_volume": 72_300,
        "secondary_volume": 2_150,
        "age_hours": 3,
    },
    {
        "keyword": "#KarmieniePiersią",
        "platform": "instagram",
        "locale": "pl-PL",
        "country_code": "PL",
        "meaning_zh": "母乳喂养",
        "tag_type": "使用场景词",
        "applicable_categories": ["吸奶器", "暖奶器"],
        "target_audiences": ["哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["红人营销", "UGC", "PR传播"],
        "owner_name": "Kasia",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定上升",
        "primary_volume": 41_800,
        "secondary_volume": 1_320,
        "age_hours": 9,
    },
    {
        "keyword": "#RogalDoKarmienia",
        "platform": "instagram",
        "locale": "pl-PL",
        "country_code": "PL",
        "meaning_zh": "哺乳枕",
        "tag_type": "产品词",
        "applicable_categories": ["孕妇枕"],
        "target_audiences": ["孕期妈妈", "哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "Kasia",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定",
        "primary_volume": 9_700,
        "secondary_volume": 280,
        "age_hours": 14,
    },
    {
        "keyword": "#NosidłoDlaDzieci",
        "platform": "tiktok",
        "locale": "pl-PL",
        "country_code": "PL",
        "meaning_zh": "婴儿背带",
        "tag_type": "产品词",
        "applicable_categories": ["婴儿背带"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["Campaign", "红人营销"],
        "owner_name": "Piotr",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定上升",
        "primary_volume": 28_400,
        "secondary_volume": 810,
        "age_hours": 11,
    },
    {
        "keyword": "#BiałySzum",
        "platform": "youtube",
        "locale": "pl-PL",
        "country_code": "PL",
        "meaning_zh": "白噪音安抚",
        "tag_type": "功能卖点词",
        "applicable_categories": ["白噪音机"],
        "target_audiences": ["新手妈妈", "父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["官方社媒", "PR传播"],
        "owner_name": "Piotr",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定",
        "primary_volume": 14_100,
        "secondary_volume": 160,
        "age_hours": 26,
    },
    # 英国 (UK)
    {
        "keyword": "#BreastfeedingMom",
        "platform": "instagram",
        "locale": "en-GB",
        "country_code": "UK",
        "meaning_zh": "母乳喂养妈妈",
        "tag_type": "人群标签",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "Emma",
        "stat_caliber": "帖子量",
        "heat_trend": "快速上升",
        "primary_volume": 52_000,
        "secondary_volume": 1_640,
        "age_hours": 4,
    },
    {
        "keyword": "#BreastPumpUK",
        "platform": "tiktok",
        "locale": "en-GB",
        "country_code": "UK",
        "meaning_zh": "英国吸奶器",
        "tag_type": "产品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["职场妈妈", "哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["社媒广告", "红人营销"],
        "owner_name": "Emma",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定上升",
        "primary_volume": 38_500,
        "secondary_volume": 1_120,
        "age_hours": 6,
    },
    {
        "keyword": "#PramLife",
        "platform": "instagram",
        "locale": "en-GB",
        "country_code": "UK",
        "meaning_zh": "推车育儿日常",
        "tag_type": "情感价值词",
        "applicable_categories": ["婴儿推车"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "中",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["UGC", "官方社媒"],
        "owner_name": "Oliver",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定",
        "primary_volume": 21_300,
        "secondary_volume": 730,
        "age_hours": 15,
    },
    {
        "keyword": "#BottleWarmerTips",
        "platform": "youtube",
        "locale": "en-GB",
        "country_code": "UK",
        "meaning_zh": "温奶器使用技巧",
        "tag_type": "使用场景词",
        "applicable_categories": ["暖奶器"],
        "target_audiences": ["新手妈妈"],
        "relevance_level": "中",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["红人营销", "PR传播"],
        "owner_name": "Oliver",
        "stat_caliber": "浏览量",
        "heat_trend": "待观察",
        "primary_volume": 8_900,
        "secondary_volume": 84,
        "age_hours": 40,
    },
    {
        "keyword": "#WhiteNoiseMachine",
        "platform": "facebook",
        "locale": "en-GB",
        "country_code": "UK",
        "meaning_zh": "白噪音安抚机",
        "tag_type": "产品词",
        "applicable_categories": ["白噪音机"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["官方社媒", "PR传播"],
        "owner_name": "Emma",
        "stat_caliber": "不可获取",
        "heat_trend": "待观察",
        "primary_volume": 0,
        "age_hours": None,
    },
    # 意大利 (IT)
    {
        "keyword": "#AllattamentoMamma",
        "platform": "instagram",
        "locale": "it-IT",
        "country_code": "IT",
        "meaning_zh": "母亲哺乳期",
        "tag_type": "人群标签",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "Giulia",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定上升",
        "primary_volume": 24_700,
        "secondary_volume": 820,
        "age_hours": 5,
    },
    {
        "keyword": "#TiralatteElettrico",
        "platform": "tiktok",
        "locale": "it-IT",
        "country_code": "IT",
        "meaning_zh": "电动吸奶器",
        "tag_type": "产品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["职场妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["社媒广告", "红人营销"],
        "owner_name": "Giulia",
        "stat_caliber": "浏览量",
        "heat_trend": "快速上升",
        "primary_volume": 33_900,
        "secondary_volume": 940,
        "age_hours": 8,
    },
    {
        "keyword": "#Scaldabiberon",
        "platform": "instagram",
        "locale": "it-IT",
        "country_code": "IT",
        "meaning_zh": "暖奶器",
        "tag_type": "产品词",
        "applicable_categories": ["暖奶器"],
        "target_audiences": ["新手妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "Marco",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定",
        "primary_volume": 17_400,
        "secondary_volume": 560,
        "age_hours": 16,
    },
    {
        "keyword": "#BabyMonitorCasa",
        "platform": "youtube",
        "locale": "it-IT",
        "country_code": "IT",
        "meaning_zh": "家用婴儿监视器",
        "tag_type": "产品词",
        "applicable_categories": ["婴儿监视器"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["官方社媒", "PR传播"],
        "owner_name": "Marco",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定",
        "primary_volume": 12_600,
        "secondary_volume": 130,
        "age_hours": 22,
    },
    {
        "keyword": "#PassegginoBebe",
        "platform": "instagram",
        "locale": "it-IT",
        "country_code": "IT",
        "meaning_zh": "婴儿推车",
        "tag_type": "产品词",
        "applicable_categories": ["婴儿推车"],
        "target_audiences": ["孕期妈妈", "父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["红人营销", "Campaign"],
        "owner_name": "Giulia",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定上升",
        "primary_volume": 29_800,
        "secondary_volume": 960,
        "age_hours": 9,
    },
    # 西班牙 (ES)
    {
        "keyword": "#LactanciaMaterna",
        "platform": "instagram",
        "locale": "es-ES",
        "country_code": "ES",
        "meaning_zh": "母乳喂养",
        "tag_type": "人群标签",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["哺乳期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "Lucía",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定上升",
        "primary_volume": 31_500,
        "secondary_volume": 1_020,
        "age_hours": 4,
    },
    {
        "keyword": "#SacalechesElectrico",
        "platform": "tiktok",
        "locale": "es-ES",
        "country_code": "ES",
        "meaning_zh": "电动吸奶器",
        "tag_type": "产品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": ["职场妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["社媒广告", "红人营销"],
        "owner_name": "Lucía",
        "stat_caliber": "浏览量",
        "heat_trend": "快速上升",
        "primary_volume": 27_600,
        "secondary_volume": 860,
        "age_hours": 7,
    },
    {
        "keyword": "#CalientaBiberones",
        "platform": "instagram",
        "locale": "es-ES",
        "country_code": "ES",
        "meaning_zh": "温奶器",
        "tag_type": "产品词",
        "applicable_categories": ["暖奶器"],
        "target_audiences": ["新手妈妈"],
        "relevance_level": "高",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["红人营销", "官方社媒"],
        "owner_name": "Diego",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定",
        "primary_volume": 11_200,
        "secondary_volume": 340,
        "age_hours": 20,
    },
    {
        "keyword": "#IntercomunicadorBebe",
        "platform": "youtube",
        "locale": "es-ES",
        "country_code": "ES",
        "meaning_zh": "婴儿对讲监视器",
        "tag_type": "产品词",
        "applicable_categories": ["婴儿监视器"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["PR传播", "红人营销"],
        "owner_name": "Diego",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定上升",
        "primary_volume": 13_800,
        "secondary_volume": 145,
        "age_hours": 13,
    },
    {
        "keyword": "#LavadoraBiberones",
        "platform": "facebook",
        "locale": "es-ES",
        "country_code": "ES",
        "meaning_zh": "奶瓶餐具清洗机",
        "tag_type": "产品词",
        "applicable_categories": ["餐具清洗机"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["官方社媒", "Campaign"],
        "owner_name": "Lucía",
        "stat_caliber": "帖子量",
        "heat_trend": "待观察",
        "primary_volume": 4_900,
        "age_hours": None,
    },
    {
        "keyword": "#CojinLactancia",
        "platform": "instagram",
        "locale": "es-ES",
        "country_code": "ES",
        "meaning_zh": "哺乳孕妇枕",
        "tag_type": "产品词",
        "applicable_categories": ["孕妇枕"],
        "target_audiences": ["孕期妈妈"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "Diego",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定",
        "primary_volume": 9_300,
        "secondary_volume": 290,
        "age_hours": 17,
    },
    {
        "keyword": "#PortabebesErgonomico",
        "platform": "tiktok",
        "locale": "es-ES",
        "country_code": "ES",
        "meaning_zh": "人体工学婴儿背带",
        "tag_type": "功能卖点词",
        "applicable_categories": ["婴儿背带"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["红人营销", "Campaign"],
        "owner_name": "Diego",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定上升",
        "primary_volume": 16_400,
        "secondary_volume": 470,
        "age_hours": 11,
    },
    {
        "keyword": "#RuidoBlancoBebe",
        "platform": "instagram",
        "locale": "es-ES",
        "country_code": "ES",
        "meaning_zh": "婴儿白噪音安抚",
        "tag_type": "产品词",
        "applicable_categories": ["白噪音机"],
        "target_audiences": ["新手妈妈"],
        "relevance_level": "高",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["官方社媒", "UGC"],
        "owner_name": "Lucía",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定",
        "primary_volume": 8_600,
        "secondary_volume": 260,
        "age_hours": 24,
    },
    # 全球 (Global)
    {
        "keyword": "#MotherBabyCare",
        "platform": "instagram",
        "locale": "Global",
        "country_code": "Global",
        "meaning_zh": "母婴护理核心大词",
        "tag_type": "品类词",
        "applicable_categories": ["吸奶器", "暖奶器", "婴儿背带"],
        "target_audiences": ["父母及家庭", "新手妈妈"],
        "relevance_level": "高",
        "usage_priority": "P0必须使用",
        "marketing_channels": ["Campaign", "官方社媒", "PR传播"],
        "owner_name": "GlobalOps",
        "stat_caliber": "帖子量",
        "heat_trend": "快速上升",
        "primary_volume": 45_000,
        "secondary_volume": 1_480,
        "age_hours": 3,
    },
    {
        "keyword": "#SmartBabyMonitor",
        "platform": "tiktok",
        "locale": "Global",
        "country_code": "Global",
        "meaning_zh": "智能婴儿监视器",
        "tag_type": "产品词",
        "applicable_categories": ["婴儿监视器"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["社媒广告", "红人营销"],
        "owner_name": "GlobalOps",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定上升",
        "primary_volume": 63_200,
        "secondary_volume": 1_860,
        "age_hours": 6,
    },
    {
        "keyword": "#TravelStroller",
        "platform": "instagram",
        "locale": "Global",
        "country_code": "Global",
        "meaning_zh": "旅行便携婴儿推车",
        "tag_type": "使用场景词",
        "applicable_categories": ["婴儿推车"],
        "target_audiences": ["父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["红人营销", "UGC"],
        "owner_name": "GlobalOps",
        "stat_caliber": "帖子量",
        "heat_trend": "稳定上升",
        "primary_volume": 39_100,
        "secondary_volume": 1_240,
        "age_hours": 10,
    },
    {
        "keyword": "#WhiteNoiseSleep",
        "platform": "youtube",
        "locale": "Global",
        "country_code": "Global",
        "meaning_zh": "白噪音助眠安抚",
        "tag_type": "情感价值词",
        "applicable_categories": ["白噪音机"],
        "target_audiences": ["新手妈妈", "父母及家庭"],
        "relevance_level": "高",
        "usage_priority": "P1重点推荐",
        "marketing_channels": ["官方社媒", "UGC"],
        "owner_name": "GlobalOps",
        "stat_caliber": "浏览量",
        "heat_trend": "稳定",
        "primary_volume": 18_500,
        "secondary_volume": 175,
        "age_hours": 15,
    },
    {
        "keyword": "#BabyGearEssentials",
        "platform": "facebook",
        "locale": "Global",
        "country_code": "Global",
        "meaning_zh": "母婴必备装备清单",
        "tag_type": "品类词",
        "applicable_categories": [
            "吸奶器",
            "暖奶器",
            "婴儿监视器",
            "婴儿推车",
            "婴儿背带",
        ],
        "target_audiences": ["新手妈妈", "父母及家庭"],
        "relevance_level": "中",
        "usage_priority": "P2灵活选用",
        "marketing_channels": ["PR传播", "官方社媒"],
        "owner_name": "GlobalOps",
        "stat_caliber": "不可获取",
        "heat_trend": "待观察",
        "primary_volume": 0,
        "age_hours": None,
    },
    # 未刷新候选样本：验证「未测 / 待首次刷新 / 待观察」展示口径
    {
        "keyword": "#ElternVorsorge",
        "platform": "instagram",
        "locale": "Global",
        "country_code": "Global",
        "meaning_zh": "父母育儿准备与待产清单",
        "tag_type": "用户需求词",
        "applicable_categories": ["餐具清洗机", "孕妇枕"],
        "target_audiences": ["孕期妈妈", "待产家庭"],
        "relevance_level": "中",
        "usage_priority": "P3观察研究",
        "marketing_channels": [],
        "owner_name": None,
        "stat_caliber": "帖子量",
        "heat_trend": "待观察",
        "primary_volume": 0,
        "age_hours": None,
        "status": "candidate",
    },
)

DEMO_PLATFORMS = ["instagram", "youtube", "tiktok"]
DEFAULT_DEMO_EMAIL = "topic-radar-demo@example.com"
DEFAULT_DEMO_PASSWORD = "DemoPass123!"


def _env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


async def _ensure_demo_workspace(
    session: AsyncSession,
    *,
    email: str | None = None,
    password: str | None = None,
    force_reset_password: bool | None = None,
) -> Workspace:
    demo_email = (
        email
        if email is not None
        else (os.environ.get("SEED_DEMO_EMAIL", "").strip() or DEFAULT_DEMO_EMAIL)
    ).strip().lower()
    demo_password = (
        password
        if password is not None
        else (os.environ.get("SEED_DEMO_PASSWORD") or DEFAULT_DEMO_PASSWORD)
    )
    should_reset = (
        force_reset_password
        if force_reset_password is not None
        else _env_flag("SEED_FORCE_RESET_PASSWORD")
    )

    workspace = await get_demo_workspace(session)
    if workspace is not None:
        owner = await session.get(User, workspace.owner_id)
        existing_by_email = await get_user_by_email(session, demo_email)
        if owner is None:
            owner = existing_by_email or User(
                email=demo_email,
                password_hash=hash_password(demo_password),
                name="Topic Radar Demo",
                status="active",
            )
            if owner.id is None:
                session.add(owner)
                await session.flush()
            workspace.owner_id = owner.id
        else:
            # 目标邮箱未被其他账号占用时同步管理员邮箱；已被占用则保留原邮箱避免冲突。
            if (
                (existing_by_email is None or existing_by_email.id == owner.id)
                and owner.email != demo_email
            ):
                owner.email = demo_email
            if should_reset:
                owner.password_hash = hash_password(demo_password)
        member_result = await session.execute(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace.id,
                WorkspaceMember.user_id == owner.id,
            )
        )
        if member_result.scalar_one_or_none() is None:
            session.add(
                WorkspaceMember(
                    workspace_id=workspace.id,
                    user_id=owner.id,
                    role="owner",
                )
            )
        await session.commit()
        await session.refresh(workspace)
        return workspace

    owner = await get_user_by_email(session, demo_email)
    if owner is None:
        owner = User(
            email=demo_email,
            password_hash=hash_password(demo_password),
            name="Topic Radar Demo",
            status="active",
        )
        session.add(owner)
        await session.flush()
    elif should_reset:
        owner.password_hash = hash_password(demo_password)
    workspace = Workspace(
        name="Data Intelligence Demo",
        slug=DEMO_WORKSPACE_SLUG,
        owner_id=owner.id,
    )
    session.add(workspace)
    await session.flush()
    session.add(
        WorkspaceMember(
            workspace_id=workspace.id,
            user_id=owner.id,
            role="owner",
        )
    )
    await session.commit()
    await session.refresh(workspace)
    return workspace


async def _ensure_project(session: AsyncSession, workspace: Workspace) -> Project:
    result = await session.execute(
        select(Project)
        .where(Project.workspace_id == workspace.id)
        .order_by(Project.created_at.asc())
        .limit(1)
    )
    project = result.scalar_one_or_none()
    if project is not None:
        return project
    project = Project(
        workspace_id=workspace.id,
        name="欧洲话题雷达",
        description="Europe multilingual topic radar collections",
        domain="social",
        status="active",
        owner_id=workspace.owner_id,
    )
    session.add(project)
    await session.commit()
    await session.refresh(project)
    return project


async def _ensure_profile(
    session: AsyncSession,
    workspace: Workspace,
    data: dict[str, Any],
) -> TopicRadarProfile:
    result = await session.execute(
        select(TopicRadarProfile).where(
            TopicRadarProfile.workspace_id == workspace.id,
            TopicRadarProfile.name == data["name"],
        )
    )
    existing = result.scalar_one_or_none()
    if existing is not None:
        return existing
    return await create_profile(
        session,
        workspace,
        name=data["name"],
        target_locale=data["target_locale"],
        country_code=data.get("country_code"),
        category_line=data["category_line"],
        sub_category=data.get("sub_category"),
        product_name=data["product_name"],
        audience=list(data["audience"]),
        pain_points=list(data["pain_points"]),
        scenarios=list(data["scenarios"]),
        selling_points=list(data["selling_points"]),
        product_attributes=list(data.get("product_attributes", [])),
    )


def _metrics_for_seed(
    platform: str,
    country: str,
    keyword: str,
    primary_volume: int,
    secondary_volume: int,
) -> tuple[dict[str, Any], int, int, float, str, str]:
    """为种子条目构建满足平台口径的 raw_metrics 与主辅声量。"""
    if platform == "facebook":
        raw = {"manual_entry": True, "boundary": "FB 不走自动爬虫，仅手工维护"}
        return raw, primary_volume, secondary_volume, 0.0, "manual", "manual"
    if platform == "instagram":
        avg_likes = max(1, secondary_volume - max(1, secondary_volume // 5))
        avg_comments = max(1, secondary_volume // 5)
        raw = {
            "post_count": max(1, primary_volume),
            "avg_likes": avg_likes,
            "avg_comments": avg_comments,
            "recent_7d_posts": max(1, primary_volume // 20),
        }
        heat = compute_heat_score(
            "instagram", max(1, primary_volume), avg_likes + avg_comments
        )
        return raw, max(1, primary_volume), avg_likes + avg_comments, heat, "posts", "interactions"
    if platform == "youtube":
        raw = {
            "view_count": max(1, primary_volume),
            "video_count": max(1, secondary_volume),
            "avg_likes": max(1, primary_volume // 200),
            "avg_comments": max(1, primary_volume // 2000),
        }
        heat = compute_heat_score(
            "youtube", max(1, primary_volume), max(1, secondary_volume)
        )
        return raw, max(1, primary_volume), max(1, secondary_volume), heat, "views", "videos"
    # tiktok
    raw = {
        "view_count": max(1, primary_volume),
        "publish_count": max(1, secondary_volume),
        "avg_likes": max(1, primary_volume // 150),
        "avg_shares": max(1, primary_volume // 1200),
    }
    heat = compute_heat_score(
        "tiktok", max(1, primary_volume), max(1, secondary_volume)
    )
    return raw, max(1, primary_volume), max(1, secondary_volume), heat, "views", "videos"


DEMO_TREND_BRIEFS: tuple[dict[str, Any], ...] = (
    {
        "key": "de-milchpumpe-f8",
        "title": "德国吸奶器真实测评：职场妈妈夜间哺乳痛点",
        "profile_name": "德国 · 电动吸奶器 StillenMama 档案",
        "country_code": "DE",
        "locale": "de-DE",
        "hashtag_keywords": ("#Milchpumpe", "#StillenMama"),
        "voc_record_ids": ["c-1opsx7o", "c-1sn9hb1"],
        "viral_cluster_id": "F8",
        "applicable_categories": ["吸奶器"],
        "marketing_channels": ["红人营销", "UGC", "社媒广告"],
        "trend_signal_summary": (
            "德国哺乳期话题 #Milchpumpe 与 #StillenMama 在离线话题夹具中热度靠前，"
            "职场妈妈夜间哺乳时间紧、身体不适是核心痛点，配合真实实证机制 F8 切入。"
        ),
        "hook_three_seconds": (
            "职场妈妈夜里吸奶又慢又不舒服？前 3 秒用真实体感切入夜间哺乳痛点。"
        ),
        "identity_division": (
            "KOC 素人亲历者口吻记录夜间吸奶日常体感；"
            "Official 品牌官号陈述五维档案客观词素与非医疗安全边界。"
        ),
        "compliance_redlines": [
            "独立隔离展示当地披露标签 Anzeige / Werbung",
            "不引用 G7 阻断的情绪占比（g7_status=BLOCKED, metric_rows=0）",
            "不宣称医疗疗效或预防疾病",
            "无自动发布，须人工复选锁稿",
        ],
        "recommended_format": "30 秒三段式口播（00-03s 钩子 / 03-20s 场景 / 20-30s 互动）",
        "evidence_grade": "Pre-G7 离线夹具 + 受限快照（待人工拍板）",
        "counterevidence_note": (
            "VOC run-20261029-v2 为 G7 阻断的受限快照且主题偏向孕产承托；"
            "话题声量来自离线夹具，不能外推为全网真实热度。"
        ),
        "status": "pending_approval",
        "create_draft": False,
        "lock_draft": False,
    },
    {
        "key": "fr-maman-f1",
        "title": "法国温奶器夜间喂养实测：哺乳期妈妈省时场景",
        "profile_name": "法国 · 温奶器 Biberon Chauffe 档案",
        "country_code": "FR",
        "locale": "fr-FR",
        "hashtag_keywords": ("#MamanAllaitante", "#BiberonChauffe"),
        "voc_record_ids": ["c-1opsx7o"],
        "viral_cluster_id": "F1",
        "applicable_categories": ["暖奶器"],
        "marketing_channels": ["红人营销", "官方社媒"],
        "trend_signal_summary": (
            "法国哺乳期人群标签 #MamanAllaitante 与温奶器产品词 #BiberonChauffe "
            "形成人群与产品双词组合，夜间喂养省时与温度可控是核心诉求。"
        ),
        "hook_three_seconds": (
            "夜里宝宝哭醒，温奶太慢怎么办？前 3 秒用反差反转机制承接夜间喂养痛点。"
        ),
        "identity_division": (
            "KOC 素人亲历者口吻讲夜间喂养真实操作感；Official 品牌官号给出五维档案事实与使用边界。"
        ),
        "compliance_redlines": [
            "独立隔离展示 Collaboration commerciale",
            "不引用 G7 阻断情绪占比或虚构满意度",
            "不替代医生诊断或临床建议",
            "无自动发布",
        ],
        "recommended_format": "30 秒双身份对比口播（00-03s / 03-20s / 20-30s）",
        "evidence_grade": "Pre-G7 离线夹具 + 受限快照（待人工签认）",
        "counterevidence_note": (
            "爆款机制样本为 2026-10 非随机本地快照且含万圣节偏态，VOC 定量情绪占比已被 G7 阻断。"
        ),
        "status": "converted_to_draft",
        "create_draft": True,
        "lock_draft": False,
    },
    {
        "key": "es-cojin-f6",
        "title": "西班牙哺乳枕人体工学实测：孕晚期夜间休息痛点",
        "profile_name": "西班牙 · 孕妇枕 Cojín Lactancia 档案",
        "country_code": "ES",
        "locale": "es-ES",
        "hashtag_keywords": ("#CojinLactancia", "#LactanciaMaterna"),
        "voc_record_ids": ["c-1opsx7o", "c-7701363030302459661"],
        "viral_cluster_id": "F6",
        "applicable_categories": ["孕妇枕"],
        "marketing_channels": ["红人营销", "UGC"],
        "trend_signal_summary": (
            "西班牙哺乳与孕期人群标签 #LactanciaMaterna 与产品词 #CojinLactancia 组合热度稳定，"
            "孕晚期腰背承托与夜间休息场景适合用教程实用机制 F6 拆解。"
        ),
        "hook_three_seconds": (
            "孕晚期怎么躺都腰酸？前 3 秒用三步使用教程降低尝试门槛。"
        ),
        "identity_division": (
            "KOC 素人亲历者口吻描述夜间翻身与哺乳体感；"
            "Official 品牌官号陈述档案事实与非医疗安全边界。"
        ),
        "compliance_redlines": [
            "独立隔离展示 Publicidad",
            "不引用 G7 阻断情绪占比或疗效宣称",
            "不宣称预防或治疗任何疾病",
            "无自动发布",
        ],
        "recommended_format": "30 秒教程口播 + 场景特写（00-03s / 03-20s / 20-30s）",
        "evidence_grade": "Pre-G7 离线夹具 + 受限快照（待人工签认）",
        "counterevidence_note": (
            "VOC 样本来自跨平台受限快照，两条原声分属不同 frame，严禁跨 frame 合并计算比例。"
        ),
        "status": "converted_to_draft",
        "create_draft": True,
        "lock_draft": False,
    },
    {
        "key": "pl-nosidlo-f8-locked",
        "title": "波兰人体工学背带母乳喂养实测：出行与安抚场景",
        "profile_name": "波兰 · 婴儿背带 Nosidło Ergonomiczne 档案",
        "country_code": "PL",
        "locale": "pl-PL",
        "hashtag_keywords": ("#NosidłoDlaDzieci", "#KarmieniePiersią"),
        "voc_record_ids": ["c-7701363030302459661"],
        "viral_cluster_id": "F8",
        "applicable_categories": ["婴儿背带"],
        "marketing_channels": ["Campaign", "红人营销"],
        "trend_signal_summary": (
            "波兰母婴出行与母乳喂养场景词 #NosidłoDlaDzieci 与 #KarmieniePiersią 双标签组合，"
            "真实实证机制 F8 适配出行佩戴与安抚日常。"
        ),
        "hook_three_seconds": (
            "带娃出门腰快断了？前 3 秒用真实佩戴实测对比切入背带支撑体感。"
        ),
        "identity_division": (
            "KOC 素人亲历者口吻分享出行佩戴日常体感；"
            "Official 品牌官号列明五维档案事实与非医疗安全边界。"
        ),
        "compliance_redlines": [
            "独立隔离展示 Współpraca reklamowa",
            "不引用 G7 阻断情绪占比或虚构比例",
            "须在成人看护下按说明书使用，不作医疗宣称",
            "无自动发布",
        ],
        "recommended_format": "30 秒实测对比口播（00-03s / 03-20s / 20-30s）",
        "evidence_grade": "Pre-G7 离线夹具 + 受限快照（已演示锁稿）",
        "counterevidence_note": (
            "样例草稿用于演示人工复选锁稿状态；所有事实锚点仅来自波兰产品档案五维原生词素。"
        ),
        "status": "converted_to_draft",
        "create_draft": True,
        "lock_draft": True,
    },
)


async def _seed_demo_trend_briefs(
    session: AsyncSession,
    workspace: Workspace,
    *,
    project_id: Any,
    now: datetime,
) -> dict[str, int]:
    """幂等写入 4 条演示选题简报与双身份草稿（含 1 条待拍板、1 条已锁稿）。"""
    from data_intelligence_hub.models.trend_workbench import (
        TrendContentBrief,
        TrendIdentityDraft,
    )
    from data_intelligence_hub.services.trend_workbench_drafts import (
        build_identity_draft_payload,
    )
    from data_intelligence_hub.services.trend_workbench_virals import (
        get_viral_mechanism_detail,
    )
    from data_intelligence_hub.services.trend_workbench_voc import list_voc_records

    stats = {
        "demo_briefs_created": 0,
        "demo_briefs_updated": 0,
        "demo_drafts_created": 0,
        "demo_drafts_updated": 0,
    }
    profiles = list(
        (
            await session.execute(
                select(TopicRadarProfile).where(
                    TopicRadarProfile.workspace_id == workspace.id
                )
            )
        )
        .scalars()
        .all()
    )
    profiles_by_name = {profile.name: profile for profile in profiles}
    items = list(
        (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == workspace.id
                )
            )
        )
        .scalars()
        .all()
    )
    items_by_key: dict[str, list[TopicRadarItem]] = {}
    for item in items:
        items_by_key.setdefault(item.normalized_key.casefold(), []).append(item)

    def _find_item(keyword: str, country_code: str, locale: str) -> TopicRadarItem | None:
        key = normalize_topic_key(keyword).casefold()
        candidates = list(items_by_key.get(key, []))
        if not candidates:
            return None
        candidates.sort(
            key=lambda item: (
                0
                if (item.locale == locale or item.country_code == country_code)
                else 1,
                0
                if item.usage_priority in {"P0必须使用", "P1重点推荐"}
                else 1,
                -float(item.heat_score or 0.0),
                str(item.id),
            )
        )
        return candidates[0]

    voc_cache: dict[str, dict[str, Any]] = {}
    viral_cache: dict[str, dict[str, Any] | None] = {}

    async def _get_voc_record(record_id: str) -> dict[str, Any]:
        cached = voc_cache.get(record_id)
        if cached is not None:
            return cached
        match: dict[str, Any] | None = None
        try:
            outcome = await list_voc_records(
                session, workspace.id, q=record_id, limit=5, offset=0
            )
            records = outcome.get("records") if isinstance(outcome, dict) else None
            if isinstance(records, list):
                match = next(
                    (
                        record
                        for record in records
                        if isinstance(record, dict)
                        and record.get("canonical_id") == record_id
                    ),
                    None,
                )
        except Exception:
            match = None
        if match is None:
            match = {
                "canonical_id": record_id,
                "pain_mechanism_criterion": "真实用户日常体感原声（定性摘录，未引用定量情绪占比）",
                "reusable_hook_3s": "三秒切入真实使用体感与日常痛点",
            }
        voc_cache[record_id] = match
        return match

    async def _get_viral_detail(cluster_id: str) -> dict[str, Any] | None:
        if cluster_id in viral_cache:
            return viral_cache[cluster_id]
        detail: dict[str, Any] | None = None
        try:
            outcome = await get_viral_mechanism_detail(
                session, workspace.id, cluster_id
            )
            if isinstance(outcome, dict) and outcome.get("cluster") is not None:
                detail = outcome
        except Exception:
            detail = None
        viral_cache[cluster_id] = detail
        return detail

    for spec in DEMO_TREND_BRIEFS:
        country = str(spec["country_code"])
        locale = str(spec["locale"])
        profile = profiles_by_name.get(str(spec["profile_name"]))
        hashtag_items: list[TopicRadarItem] = []
        seen_item_ids: set[Any] = set()
        for keyword in spec["hashtag_keywords"]:
            hashtag_item = _find_item(str(keyword), country, locale)
            if hashtag_item is not None and hashtag_item.id not in seen_item_ids:
                seen_item_ids.add(hashtag_item.id)
                hashtag_items.append(hashtag_item)
        if not hashtag_items:
            continue
        primary_item = hashtag_items[0]
        hashtag_ids = [str(item.id) for item in hashtag_items]
        hashtag_keywords = [item.keyword for item in hashtag_items]
        title = str(spec["title"])
        viral_id = str(spec["viral_cluster_id"])

        result = await session.execute(
            select(TrendContentBrief).where(
                TrendContentBrief.workspace_id == workspace.id,
                TrendContentBrief.title == title,
            )
        )
        brief = result.scalar_one_or_none()
        if brief is None:
            result = await session.execute(
                select(TrendContentBrief).where(
                    TrendContentBrief.workspace_id == workspace.id,
                    TrendContentBrief.primary_item_id == primary_item.id,
                    TrendContentBrief.country_code == country,
                    TrendContentBrief.viral_cluster_id == viral_id,
                )
            )
            brief = result.scalar_one_or_none()

        target_status = str(spec["status"])
        if brief is None:
            brief = TrendContentBrief(
                workspace_id=workspace.id,
                project_id=project_id,
                profile_id=profile.id if profile is not None else None,
                primary_item_id=primary_item.id,
                hashtag_ids=hashtag_ids,
                country_code=country,
                locale=locale,
                applicable_categories=list(spec["applicable_categories"]),
                marketing_channels=list(spec["marketing_channels"]),
                voc_record_ids=list(spec["voc_record_ids"]),
                viral_cluster_id=viral_id,
                title=title,
                trend_signal_summary=spec["trend_signal_summary"],
                hook_three_seconds=spec["hook_three_seconds"],
                identity_division=spec["identity_division"],
                compliance_redlines=list(spec["compliance_redlines"]),
                recommended_format=spec["recommended_format"],
                evidence_grade=spec["evidence_grade"],
                counterevidence_note=spec["counterevidence_note"],
                status=target_status,
                rejection_reason=None,
                approval_note=(
                    "演示种子：已完成人工拍板并转双身份草稿"
                    if target_status == "converted_to_draft"
                    else None
                ),
                decided_by=(
                    "Demo Reviewer" if target_status == "converted_to_draft" else None
                ),
                decided_at=now if target_status == "converted_to_draft" else None,
                created_by=workspace.owner_id,
            )
            session.add(brief)
            await session.flush()
            stats["demo_briefs_created"] += 1
        else:
            brief.profile_id = profile.id if profile is not None else brief.profile_id
            brief.primary_item_id = primary_item.id
            brief.hashtag_ids = hashtag_ids
            brief.country_code = country
            brief.locale = locale
            brief.applicable_categories = list(spec["applicable_categories"])
            brief.marketing_channels = list(spec["marketing_channels"])
            brief.voc_record_ids = list(spec["voc_record_ids"])
            brief.viral_cluster_id = viral_id
            brief.trend_signal_summary = spec["trend_signal_summary"]
            brief.hook_three_seconds = spec["hook_three_seconds"]
            brief.identity_division = spec["identity_division"]
            brief.compliance_redlines = list(spec["compliance_redlines"])
            brief.recommended_format = spec["recommended_format"]
            brief.evidence_grade = spec["evidence_grade"]
            brief.counterevidence_note = spec["counterevidence_note"]
            await session.flush()
            stats["demo_briefs_updated"] += 1

        if not spec["create_draft"]:
            continue

        existing_drafts = list(
            (
                await session.execute(
                    select(TrendIdentityDraft)
                    .where(
                        TrendIdentityDraft.workspace_id == workspace.id,
                        TrendIdentityDraft.brief_id == brief.id,
                    )
                    .order_by(TrendIdentityDraft.created_at.asc())
                )
            )
            .scalars()
            .all()
        )
        if existing_drafts:
            stats["demo_drafts_updated"] += 1
            continue

        voc_records: list[dict[str, Any]] = []
        for record_id in spec["voc_record_ids"]:
            voc_records.append(await _get_voc_record(str(record_id)))
        viral_detail = await _get_viral_detail(viral_id)
        payload = build_identity_draft_payload(
            brief=brief,
            profile=profile,
            hashtags=hashtag_keywords,
            voc_records=voc_records,
            viral_cluster=viral_detail,
            country_code=country,
            locale=locale,
            brief_title=brief.title,
        )
        checklist = [
            dict(entry) for entry in (payload.get("approval_checklist") or [])
        ]
        status = "pending_signoff"
        locked_by: str | None = None
        locked_at: datetime | None = None
        if spec["lock_draft"]:
            for checklist_item in checklist:
                checklist_item["checked"] = True
            status = "locked"
            locked_by = "Demo Reviewer"
            locked_at = now
        draft = TrendIdentityDraft(
            workspace_id=workspace.id,
            brief_id=brief.id,
            profile_id=brief.profile_id,
            country_code=str(payload.get("country_code") or country),
            locale=str(payload.get("locale") or locale),
            embedded_hashtags=list(payload.get("embedded_hashtags") or []),
            koc_script=dict(payload.get("koc_script") or {}),
            official_script=dict(payload.get("official_script") or {}),
            fact_anchors=list(payload.get("fact_anchors") or []),
            disclosure_checks=list(payload.get("disclosure_checks") or []),
            approval_checklist=checklist,
            status=status,
            version=1,
            locked_by=locked_by,
            locked_at=locked_at,
            generation_mode=str(
                payload.get("generation_mode") or "deterministic_template"
            ),
            generation_meta=dict(payload.get("generation_meta") or {}),
        )
        session.add(draft)
        await session.flush()
        stats["demo_drafts_created"] += 1

    await session.commit()
    stats["demo_briefs_total"] = int(
        (
            await session.execute(
                select(func.count())
                .select_from(TrendContentBrief)
                .where(TrendContentBrief.workspace_id == workspace.id)
            )
        ).scalar_one()
    )
    stats["demo_drafts_total"] = int(
        (
            await session.execute(
                select(func.count())
                .select_from(TrendIdentityDraft)
                .where(TrendIdentityDraft.workspace_id == workspace.id)
            )
        ).scalar_one()
    )
    return stats


async def _upsert_curated_hashtag(
    session: AsyncSession,
    workspace: Workspace,
    spec: dict[str, Any],
    *,
    now: datetime,
) -> tuple[TopicRadarItem, bool]:
    keyword = normalize_native_text(spec["keyword"])
    normalized_key = normalize_topic_key(keyword)
    platform = spec["platform"]
    locale = spec["locale"]
    country = spec.get("country_code") or locale
    tag_type = spec["tag_type"]
    word_type = tag_type_to_word_type(tag_type)
    stat_caliber = spec.get("stat_caliber") or platform_default_stat_caliber(platform)
    primary_volume = int(spec.get("primary_volume", 0))
    secondary_volume = int(spec.get("secondary_volume", 0))
    raw_metrics, p_vol, s_vol, heat_score, p_unit, s_unit = _metrics_for_seed(
        platform, country, keyword, primary_volume, secondary_volume
    )
    age_hours = spec.get("age_hours")
    last_collected = (
        now - timedelta(hours=int(age_hours)) if age_hours is not None else None
    )
    priority = spec.get("usage_priority", "P3观察研究")
    status = spec.get("status")
    if status is None:
        status = "monitored" if priority in {"P0必须使用", "P1重点推荐"} else "candidate"
    auto_enabled = platform != "facebook" and priority in {"P0必须使用", "P1重点推荐"}

    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.workspace_id == workspace.id,
            TopicRadarItem.platform == platform,
            TopicRadarItem.locale == locale,
            TopicRadarItem.normalized_key == normalized_key,
        )
    )
    existing = result.scalar_one_or_none()
    if existing is None:
        item = TopicRadarItem(
            workspace_id=workspace.id,
            profile_id=None,
            platform=platform,
            locale=locale,
            category_line="mother_baby",
            word_type=word_type,
            keyword=keyword,
            normalized_key=normalized_key,
            seed_keyword=keyword,
            source_type=(
                SOURCE_TYPE_MANUAL if platform == "facebook" else "direct_input"
            ),
            status=status,
            auto_update_enabled=auto_enabled,
            primary_volume=p_vol,
            primary_unit=p_unit,
            secondary_volume=s_vol,
            secondary_unit=s_unit,
            heat_score=heat_score,
            heat_delta=(
                0.0 if last_collected is not None else None
            ),
            raw_metrics=raw_metrics,
            last_task_run_id=None,
            last_raw_record_id=None,
            last_collected_at=last_collected,
            next_scheduled_at=(
                now + timedelta(hours=24) if auto_enabled else None
            ),
            last_collection_status=(
                "manual"
                if platform == "facebook"
                else ("success" if last_collected is not None else "imported")
            ),
            collection_revision=0,
            query_max_results=8,
            top_n=20,
            meaning_zh=spec.get("meaning_zh"),
            heat_trend=spec.get("heat_trend", "待观察"),
            country_code=country,
            stat_caliber=stat_caliber,
            tag_type=tag_type,
            applicable_categories=list(spec.get("applicable_categories", [])),
            target_audiences=list(spec.get("target_audiences", [])),
            relevance_level=spec.get("relevance_level", "中"),
            usage_priority=priority,
            marketing_channels=list(spec.get("marketing_channels", [])),
            owner_name=spec.get("owner_name"),
            previous_primary_volume=None,
            data_origin=DATA_ORIGIN_OFFLINE_FIXTURE,
            volume_caliber_note=None,
            sample_posts=[],
        )
        session.add(item)
        await session.flush()
        return item, True

    # 幂等更新：补齐 15 列治理字段与声量
    existing.meaning_zh = spec.get("meaning_zh") or existing.meaning_zh
    existing.heat_trend = spec.get("heat_trend", existing.heat_trend)
    existing.country_code = country
    existing.stat_caliber = stat_caliber
    existing.tag_type = tag_type
    existing.word_type = word_type
    existing.applicable_categories = list(spec.get("applicable_categories", []))
    existing.target_audiences = list(spec.get("target_audiences", []))
    existing.relevance_level = spec.get("relevance_level", "中")
    existing.usage_priority = priority
    existing.marketing_channels = list(spec.get("marketing_channels", []))
    existing.owner_name = spec.get("owner_name")
    existing.status = status
    existing.auto_update_enabled = auto_enabled
    existing.next_scheduled_at = (
        now + timedelta(hours=24) if auto_enabled else None
    )
    existing.primary_volume = p_vol
    existing.primary_unit = p_unit
    existing.secondary_volume = s_vol
    existing.secondary_unit = s_unit
    existing.heat_score = heat_score
    existing.raw_metrics = raw_metrics
    existing.last_collected_at = last_collected
    existing.last_collection_status = (
        "manual"
        if platform == "facebook"
        else ("success" if last_collected is not None else "imported")
    )
    existing.data_origin = DATA_ORIGIN_OFFLINE_FIXTURE
    existing.volume_caliber_note = None
    existing.sample_posts = []
    await session.flush()
    return existing, False


async def seed_topic_radar(
    *, collect: bool = True, admin_only: bool = False
) -> dict[str, Any]:
    summary: dict[str, Any] = {
        "profiles": [],
        "runs": 0,
        "items_created": 0,
        "curated_imported": 0,
        "curated_updated": 0,
        "countries": [],
        "categories": [],
    }
    now = datetime.now(UTC)
    async with async_session_factory() as session:
        workspace = await _ensure_demo_workspace(session)
        if admin_only:
            summary["admin_only"] = True
            summary["workspace_id"] = str(workspace.id)
            summary["admin_email"] = (
                os.environ.get("SEED_DEMO_EMAIL", "").strip().lower()
                or DEFAULT_DEMO_EMAIL
            )
            summary["collection_network_mode"] = (
                os.environ.get("COLLECTION_NETWORK_MODE", "offline")
            )
            return summary
        project = await _ensure_project(session, workspace)
        countries_seen: set[str] = set()
        categories_seen: set[str] = set()

        for data in DEMO_PROFILES:
            profile = await _ensure_profile(session, workspace, data)
            countries_seen.add(data.get("country_code", ""))
            if data.get("sub_category"):
                categories_seen.add(data["sub_category"])
            profile_entry: dict[str, Any] = {
                "id": str(profile.id),
                "name": profile.name,
                "country_code": profile.country_code,
                "locale": profile.target_locale,
                "sub_category": profile.sub_category,
                "themes_available": len(generate_exploration_themes(profile)),
            }
            if collect:
                themes = generate_exploration_themes(profile)
                # 选取多维度主题（人群/痛点/场景/卖点），每档案提交 2 条以控制运行耗时。
                preferred = []
                for dimension in (
                    "product_audience",
                    "category_pain_point",
                    "product_scenario",
                    "selling_point_scenario",
                ):
                    match = next(
                        (t for t in themes if t["dimension"] == dimension), None
                    )
                    if match is not None:
                        preferred.append(
                            (match["keyword"], match["word_type"])
                        )
                    if len(preferred) >= 2:
                        break
                if not preferred:
                    preferred = [
                        (theme["keyword"], theme["word_type"])
                        for theme in themes[:2]
                    ]
                outcome = await submit_profile_exploration(
                    session,
                    workspace,
                    profile_id=profile.id,
                    platforms=list(DEMO_PLATFORMS),
                    themes=preferred,
                    top_n=40,
                    auto_update_enabled=True,
                    max_results=10,
                )
                summary["runs"] += len(outcome.runs)
                summary["items_created"] += outcome.stats.created
                profile_entry["submitted_themes"] = len(preferred)
                profile_entry["runs"] = len(outcome.runs)
                profile_entry["items_created"] = outcome.stats.created
                profile_entry["items_updated"] = outcome.stats.updated
                profile_entry["items_merged"] = outcome.stats.merged
            summary["profiles"].append(profile_entry)

        # 写入覆盖欧洲 6 国 + Global 的 15 列标准 Hashtag 主底表（幂等）。
        curated_created = 0
        curated_updated = 0
        promoted_ids: list[str] = []
        for spec in DEMO_HASHTAGS:
            if spec.get("sub_category"):
                categories_seen.add(spec["sub_category"])
            item, created = await _upsert_curated_hashtag(
                session, workspace, spec, now=now
            )
            if created:
                curated_created += 1
            else:
                curated_updated += 1
            if (
                spec.get("usage_priority") in {"P0必须使用", "P1重点推荐"}
                and item.platform != "facebook"
            ):
                promoted_ids.append(str(item.id))

        # 将核心高优词同步转入重点监测并开启每日自动更新（严格不触碰 FB）。
        if promoted_ids:
            import uuid as _uuid

            await batch_classify_items(
                session,
                workspace.id,
                [_uuid.UUID(item_id) for item_id in promoted_ids],
                promote_to_monitored=True,
                now=now,
            )
        await session.commit()

        # 幂等写入演示选题简报与双身份草稿（--no-collect 同样执行）。
        demo_stats = await _seed_demo_trend_briefs(
            session, workspace, project_id=project.id, now=now
        )
        summary.update(demo_stats)

        # 最终统计
        all_items = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == workspace.id
                    )
                )
            )
            .scalars()
            .all()
        )
        summary["curated_imported"] = curated_created
        summary["curated_updated"] = curated_updated
        summary["countries"] = sorted(c for c in countries_seen if c)
        summary["categories"] = sorted(c for c in categories_seen if c)
        summary["total_items"] = len(all_items)
        summary["monitored_count"] = sum(
            1 for item in all_items if item.status == "monitored"
        )
        summary["p0_p1_count"] = sum(
            1
            for item in all_items
            if item.usage_priority in {"P0必须使用", "P1重点推荐"}
        )
        summary["workspace_id"] = str(workspace.id)
        summary["project_id"] = str(project.id)
        summary["collection_network_mode"] = "offline"
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Seed Europe mother-baby topic radar profiles and 15-col hashtag map."
    )
    parser.add_argument(
        "--no-collect",
        action="store_true",
        help="Only create profiles and curated hashtag base table; skip collector runs.",
    )
    parser.add_argument(
        "--admin-only",
        action="store_true",
        help=(
            "Only ensure demo workspace and admin account exist; "
            "skip profiles, hashtags, briefs and drafts."
        ),
    )
    args = parser.parse_args()
    result = asyncio.run(
        seed_topic_radar(collect=not args.no_collect, admin_only=args.admin_only)
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
