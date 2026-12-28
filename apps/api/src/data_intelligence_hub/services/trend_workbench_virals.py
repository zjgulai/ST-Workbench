from __future__ import annotations

import copy
import json
import logging
import re
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.services.trend_workbench_boundary import build_evidence_boundary

logger = logging.getLogger(__name__)

# Three-act video structure templates customized for families F1..F10
# Three-act video structure templates customized for families F1..F10
_THREE_ACT_TEMPLATES: dict[str, list[dict[str, Any]]] = {
    "F1": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "开场先抛出和常识相反的一幕，让人愣一下停住下滑",
            "visual_direction": "先拍孕妈托着腰艰难起身的狼狈画面，镜头一转变成轻松快走的前后对比",
            "script_cue": "「以为孕晚期只能扶着腰慢慢挪？我昨天还这样，今天就…」",
            "evidence_anchor": "288 条样本里反差开场平均播放约 260 万，第一眼就能抓住注意力",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "把反差背后的真实难受说透，让人点头认同",
            "visual_direction": (
                "特写传统托腹带一坐下就卷边、勒出红印的细节，"
                "再切到分段承托贴合腰腹的画面"
            ),
            "script_cue": (
                "「普通带子一坐下就往上卷，勒得饭都吃不下，"
                "换成分段托住后腰和小腹才真的松口气」"
            ),
            "evidence_anchor": "评论区最常见的就是卷边、勒肉、托不住的抱怨，和画面一一对应",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "给出轻松出门的结局，顺势引导评论和查看链接",
            "visual_direction": "孕妈轻松散步的笑脸镜头，右下角压一条简短的型号提示",
            "script_cue": "「卸掉腰上那袋米的快乐谁懂？型号和尺码我放在评论区了」",
            "evidence_anchor": "高赞评论里很多人直接问哪款、怎么买，结尾正好接住",
        },
    ],
    "F2": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "先不给答案，用遮挡和提问把人留在前 3 秒",
            "visual_direction": "第一视角挡住镜头，手里拿着一个还没拆的包裹，画面上倒计时 3 秒",
            "script_cue": "「孕中期别急着买托腹带，先看完这个再决定」",
            "evidence_anchor": "悬念类视频在样本里高可复用比例约 41%，非万圣节播放中位数约 270 万",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "解开悬念，用直观对比让人看到托举效果",
            "visual_direction": "拉近镜头展示戴上后肚子被稳稳托起的对比，配合真人惊讶表情",
            "script_cue": "「看着只是一条带子，扣上的瞬间腰上像有人替我托了一把」",
            "evidence_anchor": "评论区大量追问到底是什么、怎么用，说明悬念方向踩中了需求",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "完整收尾，把好奇转成行动",
            "visual_direction": "正面全景加前后对比字幕条，提示点开置顶评论",
            "script_cue": "「想知道牌子和尺码怎么选，看置顶第一条就够了」",
            "evidence_anchor": "评论高频追问链接和型号，结尾给明确出口",
        },
    ],
    "F3": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "用真实疲惫的画面击中同阶段孕妈，让人一眼觉得说的就是我",
            "visual_direction": "特写孕晚期妈妈扶着腰慢慢起身、深吸一口气的真实日常抓拍",
            "script_cue": "「孕 32 周才懂，每走一步腰和耻骨都在提醒我别硬撑」",
            "evidence_anchor": "这类真实情绪开场在样本里播放中位数约 280 万，是共鸣类里最高的一档",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "接住情绪，再自然带出能帮上忙的办法",
            "visual_direction": "伴侣帮忙扣好托腹带、手摸面料柔软细节的近景，氛围安静温暖",
            "script_cue": "「不用一直咬牙硬扛，给沉甸甸的肚子一个稳稳的拥抱」",
            "evidence_anchor": "评论里高频出现我也是、看哭了，说明情绪说到了心坎里",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "升华到爱自己，也鼓励转给身边的人",
            "visual_direction": "妈妈安稳靠坐休息的画面，字幕引导转发给孕妈朋友或老公",
            "script_cue": "「转给那个正在孕晚期熬日子的姐妹，也提醒自己对自己好一点」",
            "evidence_anchor": "共鸣类评论里转发和艾特好友的意愿明显更高",
        },
    ],
    "F4": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "用大家正在准备的时间节点切入，让人觉得现在就该看",
            "visual_direction": "出门前整理待产包或旅行箱的画面，快速切到应季户外场景",
            "script_cue": "「下周带娃出门，孕妈包里这三样真的不能少」",
            "evidence_anchor": "节点类内容在样本里数量最多，但要避开万圣节这类短期热点",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "把节日出行里的真实累点说清楚，再给出承托方案",
            "visual_direction": "商场、公园里孕妈逛一会儿就扶腰，戴上托腹带后步伐变轻的对比",
            "script_cue": "「别人逛一下午还精神，我走半小时肚子就坠得想坐下」",
            "evidence_anchor": "评论常集中在假期带娃出行和换季穿搭，场景对得上",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "用清晰的备货提醒促成决定",
            "visual_direction": "托腹带叠好放进随身包的特写，配节日倒数字幕",
            "script_cue": "「趁放假前备一条，整个假期都能安心带娃出门」",
            "evidence_anchor": "节点内容评论里问链接和时效的占比高",
        },
    ],
    "F5": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "用身份认同和互动提问把人拉进评论区",
            "visual_direction": "分屏对比两种孕妈日常，配大字提问「你中了几条」",
            "script_cue": "「测测你的孕期忍痛段位，中了两条以上的举手」",
            "evidence_anchor": "这类互动提问在样本里可复用性高，评论区参与意愿强",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "让人边笑边点头，顺手说出自己的经历",
            "visual_direction": "快切 3 个典型孕期名场面，配轻快音效和字幕卡",
            "script_cue": "「弯腰捡东西要分三步，坐着起身先扶桌，晚上翻身像打仗」",
            "evidence_anchor": "共鸣评论里高频出现太真实了、我也是，说明话题有群体基础",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "给出明确的互动指令，让内容继续扩散",
            "visual_direction": "定格一句趣味金句，箭头指向评论区",
            "script_cue": "「@你家那位来看看，这就是我最近总扶着腰的原因」",
            "evidence_anchor": "社交互动结尾更容易带来评论和转发",
        },
    ],
    "F6": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "用实用承诺换收藏，让人觉得不看完会错过",
            "visual_direction": "大字标题居中「新手孕妈必看：3 步戴对托腹带」，背景是真人演示",
            "script_cue": "「九成孕妈第一步就戴错了，3 个动作让支撑力翻倍」",
            "evidence_anchor": "教程类在样本里可复用比例约 71%，是最稳的常青内容方向",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "把方法讲到能照着做，降低行动门槛",
            "visual_direction": "慢动作特写：后腰对齐、向上托住小腹、贴好侧边魔术贴",
            "script_cue": "「第一步贴住后腰，第二步从下往上托住肚子，第三步收紧侧带」",
            "evidence_anchor": "评论里常问怎么戴、位置在哪，正好用步骤回答",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "促成收藏和评论咨询",
            "visual_direction": "画面出现总结清单和尺码对照小贴士",
            "script_cue": "「先收藏免得找不到，尺码怎么选我写在评论区了」",
            "evidence_anchor": "教程视频收藏率高，评论区多集中在尺码和穿法",
        },
    ],
    "F7": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "靠画面和声音让人先停下来",
            "visual_direction": "特写魔术贴撕开的声音和面料回弹的慢镜头，画面干净利落",
            "script_cue": "「先听这个声音，魔术贴撕开的那一刻就知道有多牢」",
            "evidence_anchor": "这类强感官开场在样本里有 117 条视频，停留表现稳定",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "用看得见的测试代替一堆参数",
            "visual_direction": "快剪透气孔透光、水洗不卷边、拉伸回弹三个小测试",
            "script_cue": "「透气孔能透光，洗过不卷边，拉一拉马上回弹」",
            "evidence_anchor": "用户最在意闷汗、卷边和松垮，实验画面正好对上",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "打消闷汗顾虑，留下质感印象",
            "visual_direction": "衣服里穿好后的无痕效果，叠放整齐收尾",
            "script_cue": "「夏天贴身穿也不闷，外面套件连衣裙完全看不出来」",
            "evidence_anchor": "评论里透气、隐形是高频关注点",
        },
    ],
    "F8": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "用真人真事的记录感让人愿意看下去",
            "visual_direction": "原生镜头，孕妈提着拉力计或站在体重秤旁，背景是普通客厅",
            "script_cue": "「实测一下，戴上托腹带以后腰上的受力到底少了多少」",
            "evidence_anchor": "这类实测视频样本不多，但评论信任度和收藏都很高",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "把腰背负担变轻这件事讲得看得见",
            "visual_direction": "拉力计读数变化、托起孕肚的位移对比、久站一天后的真实状态",
            "script_cue": "「拉力计读数从 12 斤降到 7 斤，腰上那一下真的轻了」",
            "evidence_anchor": "高要求用户爱看数据和过程，评论区常请求复测细节",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "用中肯结论建立长期信任",
            "visual_direction": "画面列出实测优缺点和适合孕周，不夸大",
            "script_cue": "「孕中晚期、双胎或需要久站的妈妈，可以先试这款」",
            "evidence_anchor": "理性和实话实说的结尾更容易获得收藏转发",
        },
    ],
    "F9": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "用第一视角的任务和冲突留住观众",
            "visual_direction": "孕妈站在门口看手机清单，字幕出现今天要独自完成的 3 件事",
            "script_cue": "「挺着 8 个月的肚子，今天必须一个人搞定这 3 件事」",
            "evidence_anchor": "有任务和冲突的开场，在样本里追看完成度的比例更高",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "在真实波折里展示产品怎么救场",
            "visual_direction": "超市走到一半扶腰喘气，从包里拿出托腹带戴好后继续走",
            "script_cue": "「走到一半腰快断了，幸好包里带了它，扣上瞬间缓过劲」",
            "evidence_anchor": "评论常追剧情后续，也会问包里装的是哪款",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "用故事收尾，自然带出产品",
            "visual_direction": "回家后和宝宝家人同框的轻松画面",
            "script_cue": "「当妈要坚强，也要学会用对工具帮自己一把」",
            "evidence_anchor": "完整故事结尾更容易看完并留下好印象",
        },
    ],
    "F10": [
        {
            "stage": "0-3 秒怎么抓人",
            "time_range": "0-3 秒",
            "goal": "用反常识问题和严肃表达让人停下来听",
            "visual_direction": "屏幕左侧打一个大红叉，对着老旧说法，主播直视镜头",
            "script_cue": "「有人说托腹带会勒到宝宝，今天把这件事说清楚」",
            "evidence_anchor": "这类辟谣开场容易引出正反讨论，评论量高",
        },
        {
            "stage": "3-15 秒怎么讲痛点",
            "time_range": "3-15 秒",
            "goal": "解开安全顾虑，用结构示意讲明白",
            "visual_direction": "骨盆和后腰的简易示意图，配合手持托腹带演示受力位置",
            "script_cue": "「正确托腹是从小腹下方兜住，力落在骨盆和后腰，不压肚子」",
            "evidence_anchor": "评论里关于安全性和会不会压到宝宝的疑问最多，这里逐一回应",
        },
        {
            "stage": "15-30 秒怎么给方案",
            "time_range": "15-30 秒",
            "goal": "用讨论感维持热度",
            "visual_direction": "展示材质和认证标签，镜头回到主播",
            "script_cue": "「你孕期听过最离谱的建议是什么，评论区聊聊」",
            "evidence_anchor": "争议类评论多且自发科普多，结尾开放提问能延续讨论",
        },
    ],
}

# European 6-country adaptation rules
_EU_SIX_COUNTRIES = [
    {
        "country_code": "DE",
        "country_label": "德国 (Germany)",
        "locale": "de-DE",
        "category_fit": ["Babytrage & Stützgürtel", "Schwangerschaftsmode", "Ergonomie"],
        "shooting_advice": (
            "德国受众极其看重人体工学认证与材质安全标准，视频节奏宜严谨求真，重点展示骨盆支撑角度与耐用度。"
        ),
        "disclosure_label": "Anzeige / Werbung",
    },
    {
        "country_code": "FR",
        "country_label": "法国 (France)",
        "locale": "fr-FR",
        "category_fit": [
            "Ceinture de maintien grossesse",
            "Maternité élégante",
            "Soins post-partum",
        ],
        "shooting_advice": (
            "法国市场注重隐形无痕穿搭、亲肤透气材质与优雅美学，强调贴身无痕与法式简约日常穿搭融入。"
        ),
        "disclosure_label": "Collaboration commerciale",
    },
    {
        "country_code": "UK",
        "country_label": "英国 (United Kingdom)",
        "locale": "en-GB",
        "category_fit": ["Maternity Support Bands", "Pregnancy Wellness", "Active Mum Gear"],
        "shooting_advice": (
            "英国受众偏好真实幽默自嘲、快节奏生活场景与实用带娃痛点，多采用第一人称原生口白与日常活动实测镜头。"
        ),
        "disclosure_label": "Ad / Gifted partnership",
    },
    {
        "country_code": "IT",
        "country_label": "意大利 (Italy)",
        "locale": "it-IT",
        "category_fit": ["Fascia sostegno gravidanza", "Cura della mamma", "Benessere prenatale"],
        "shooting_advice": (
            "意大利受众重视家庭关怀与舒适体验，建议突出伴侣关爱、家庭互助场景及柔软亲肤的面料细节触感。"
        ),
        "disclosure_label": "Pubblicità",
    },
    {
        "country_code": "ES",
        "country_label": "西班牙 (Spain)",
        "locale": "es-ES",
        "category_fit": ["Faja premamá", "Moda embarazo", "Alivio lumbar maternidad"],
        "shooting_advice": (
            "西班牙市场活跃度高，偏爱热情欢快的视听节奏、清晰的优惠指引与性价比高的常青多功能组合使用展示。"
        ),
        "disclosure_label": "Publicidad",
    },
    {
        "country_code": "PL",
        "country_label": "波兰 (Poland)",
        "locale": "pl-PL",
        "category_fit": [
            "Pas ciążowy podtrzymujący",
            "Wyprawka dla mamy",
            "Zdrowy kręgosłup w ciąży",
        ],
        "shooting_advice": (
            "波兰注重高性价比与实用耐用性，重点演示穿脱步骤、尺码包容度以及从孕中期到产后的超长使用生命周期。"
        ),
        "disclosure_label": "Współpraca reklamowa",
    },
]


_VIRALS_FILES_CACHE: dict[
    tuple[str, str, tuple[tuple[str, int, int], ...]], dict[str, Any]
] = {}
_DEFAULT_DETAIL_CACHE: dict[
    tuple[str, str, tuple[tuple[str, int, int], ...], str, str], dict[str, Any]
] = {}


def _virals_mtime_signature(
    viral_dir: Path, report_dir: Path
) -> tuple[tuple[str, int, int], ...]:
    names = (
        "mech-clusters.json",
        "replicability.json",
        "saturation.json",
        "comments.json",
        "theme-clusters.json",
    )
    sig: list[tuple[str, int, int]] = []
    for n in names:
        p = viral_dir / n
        if p.is_file():
            st = p.stat()
            sig.append((n, st.st_mtime_ns, st.st_size))
    manifest_p = report_dir / "manifest.json"
    if manifest_p.is_file():
        st = manifest_p.stat()
        sig.append(("manifest.json", st.st_mtime_ns, st.st_size))
    return tuple(sig)


def _load_virals_files(viral_dir: Path, report_dir: Path) -> dict[str, Any]:
    sig = _virals_mtime_signature(viral_dir, report_dir)
    cache_key = (str(viral_dir), str(report_dir), sig)
    cached = _VIRALS_FILES_CACHE.get(cache_key)
    if cached is not None:
        return cached

    res: dict[str, Any] = {}
    names = [
        "mech-clusters.json",
        "replicability.json",
        "saturation.json",
        "comments.json",
        "theme-clusters.json",
    ]
    for n in names:
        p = viral_dir / n
        if p.is_file():
            try:
                res[n] = json.loads(p.read_text(encoding="utf-8"))
            except Exception as e:
                logger.warning("Failed to parse %s: %s", p, e)

    manifest_p = report_dir / "manifest.json"
    if manifest_p.is_file():
        try:
            res["manifest.json"] = json.loads(manifest_p.read_text(encoding="utf-8"))
        except Exception as e:
            logger.warning("Failed to parse %s: %s", manifest_p, e)

    if len(_VIRALS_FILES_CACHE) > 8:
        _VIRALS_FILES_CACHE.clear()
    _VIRALS_FILES_CACHE[cache_key] = res
    return res


_DIFFICULTY_LABELS: dict[str, str] = {
    "F1": "需要出镜演技",
    "F2": "需要后期剪辑",
    "F3": "上手容易",
    "F4": "需要家庭场景配合",
    "F5": "上手容易",
    "F6": "需要实拍演示",
    "F7": "需要后期剪辑",
    "F8": "需要专业测评",
    "F9": "需要出镜演技",
    "F10": "需要实拍演示",
}

_COMMENT_CLUSTER_PLAIN: dict[str, str] = {
    "where_to_buy": "很多人在问去哪里买",
    "link_request": "评论区在求链接",
    "community_validation": "不少人有同样感受",
    "product_or_object_name": "大家在问是什么产品",
    "howto": "大家在问怎么用",
    "size": "大家在问尺码怎么选",
    "normal_or_safe": "大家关心安不安全",
    "ai_authenticity": "有人好奇是不是实拍",
    "song_name": "有人在问背景音乐",
    "price": "有人在问价格",
    "age_months": "有人在问适合多大月龄",
    "ship_restock": "有人在问发货和补货",
}

_HOOK_OPENINGS: dict[str, str] = {
    "F1": "前 3 秒先拍一组强烈对比：围绕「{theme}」先展示手忙脚乱的一幕，再切到立刻变轻松的瞬间",
    "F2": "前 3 秒先不露结果，用手挡住关键道具并抛出一句钩子，用「{theme}」场景留住人",
    "F3": "前 3 秒直接抓拍「{theme}」里最真实的疲惫表情，用一句心里话让同阶段妈妈停下",
    "F4": "前 3 秒借「{theme}」的现成节点切入，先亮出应景道具或出行清单",
    "F5": "前 3 秒抛出一个让人想对号入座的提问，把「{theme}」里的典型日常做成对比画面",
    "F6": "前 3 秒直接亮出步骤标题，告诉观众看这条就能学会「{theme}」里的做法",
    "F7": "前 3 秒用特写和原声先抓住感官，把「{theme}」里最舒服的动作或声音放在最前",
    "F8": "前 3 秒不加滤镜直接实测，先展示「{theme}」里的真实场景和手上的称重工具",
    "F9": "前 3 秒交代主角和任务，把「{theme}」里的日常挑战压缩成一句第一人称开场",
    "F10": "前 3 秒抛出常见误区或反常识问题，用「{theme}」里的真实做法把观众拉进讨论",
}

_HOOK_FOLLOWUPS: tuple[str, ...] = (
    "接着用实拍画面告诉观众怎么做到。",
    "再用一句反差台词勾住好奇心。",
    "画面要给清楚前后变化，别急着讲参数。",
    "让观众先看到结果，再跟着镜头看过程。",
    "节奏保持干脆，把最有冲击的一帧放最前。",
    "结尾留一个问题，方便评论区接话。",
)


def _sanitize_viral_copy(text: str) -> str:
    cleaned = (
        text.replace("snapshot_only", "本地归档")
        .replace("abi_migtest", "本地样本")
        .replace("generation_available=false", "暂不支持自动生成")
        .replace("generation_available", "自动生成状态")
        .replace("TTL", "有效期")
        .replace("hashtag", "话题标签")
        .replace("top 20", "前 20 条")
        .replace("top20", "前 20 条")
        .replace("每个 tag 取", "每个标签取")
    )
    return re.sub(r"\s+", " ", cleaned).strip()


def _build_hook_3s_suggestion(video: dict[str, Any], fid: str, used: set[str]) -> str:
    theme_tags = [str(t) for t in (video.get("theme_tags") or []) if str(t).strip()]
    motifs = [str(m) for m in (video.get("motifs") or []) if str(m).strip()]
    hashtag = str(video.get("hashtag") or "").lstrip("#").strip()
    theme = (
        theme_tags[0]
        if theme_tags
        else (motifs[0] if motifs else (hashtag or "母婴日常"))
    )
    opening_template = _HOOK_OPENINGS.get(fid, _HOOK_OPENINGS["F1"])
    opening = opening_template.format(theme=theme)
    video_id = str(video.get("video_id") or "")
    base_index = sum(ord(ch) for ch in (video_id or hashtag or theme)) % len(
        _HOOK_FOLLOWUPS
    )
    for offset in range(len(_HOOK_FOLLOWUPS)):
        candidate = f"{opening}，{_HOOK_FOLLOWUPS[(base_index + offset) % len(_HOOK_FOLLOWUPS)]}"
        if candidate not in used:
            used.add(candidate)
            return candidate
    for suffix in ("这条视频的开场节奏", "同类高赞视频的开头", "评论区最想看的画面"):
        candidate = f"{opening}，可以参考{suffix}，先拍最抓眼的一秒再往下讲。"
        if candidate not in used:
            used.add(candidate)
            return candidate
    candidate = f"{opening}，参考视频 {video_id[-4:]} 的开场处理。"
    used.add(candidate)
    return candidate


def _fuse_mechanisms(
    mech_data: dict[str, Any],
    repl_data: dict[str, Any],
    sat_data: dict[str, Any],
) -> list[dict[str, Any]]:
    families = mech_data.get("families", [])
    mapping = mech_data.get("mapping", {})
    videos = repl_data.get("videos", [])
    seasonality = mech_data.get("seasonality", {})
    fam_h = seasonality.get("family_share_halloween", {})
    fam_nh = seasonality.get("family_share_non_halloween", {})

    mm = sat_data.get("motif_mechanism", {})
    fam_stats_ex_h = {s.get("key"): s for s in mm.get("mechanism_family_stats_ex_halloween", [])}
    red_ocean_cells = mm.get("red_ocean_cells_ex_halloween", [])
    potential_gaps = mm.get("potential_gaps_ex_halloween", {}).get("cells", [])
    half_satisfied = mm.get("half_satisfied_gaps_ex_halloween", {}).get("cells", [])
    watch_insufficient = mm.get("watch_insufficient_sample", {}).get("cells", [])
    high_payoff = mm.get("high_payoff_cells_ex_halloween", {}).get("cells", [])
    matrix_cells = mm.get("matrix_ex_halloween", {}).get("cells", [])

    # Calculate video tier counts per family
    family_tiers: dict[str, dict[str, int]] = {
        f["id"]: {"高": 0, "中": 0, "低": 0, "无法判断": 0, "high_non_halloween": 0}
        for f in families
    }
    for v in videos:
        tags = v.get("mechanism_tags", [])
        tier = v.get("tier", "无法判断")
        is_h = v.get("seasonal_halloween", False)
        matched_fids = {mapping[t] for t in tags if t in mapping}
        for fid in matched_fids:
            if fid in family_tiers:
                family_tiers[fid][tier] = family_tiers[fid].get(tier, 0) + 1
                if tier == "高" and not is_h:
                    family_tiers[fid]["high_non_halloween"] += 1

    fused: list[dict[str, Any]] = []
    for f in families:
        fid = f["id"]
        tcounts = family_tiers.get(
            fid, {"高": 0, "中": 0, "低": 0, "无法判断": 0, "high_non_halloween": 0}
        )
        total_vids = sum(tcounts[k] for k in ["高", "中", "低", "无法判断"])
        high_share = tcounts["高"] / total_vids if total_vids > 0 else 0.0

        sat_stat = fam_stats_ex_h.get(fid, {})
        non_h_vids = sat_stat.get("n_videos", f.get("n_videos", 0))
        non_h_median = sat_stat.get("median_play", f.get("median_play", 0))
        sample_status = sat_stat.get("sample_status", "足够(n>=8)")
        vs_corpus = sat_stat.get("vs_corpus_median", "高于语料中位")

        # Cell intersections
        f_ro = [c for c in red_ocean_cells if c.get("family") == fid]
        f_pg = [c for c in potential_gaps if c.get("family") == fid]
        f_hs = [c for c in half_satisfied if c.get("family") == fid]
        f_wi = [c for c in watch_insufficient if c.get("family") == fid]
        f_hp = [c for c in high_payoff if c.get("family") == fid]

        ro_count = len(f_ro)
        pg_count = len(f_pg)
        hs_count = len(f_hs)
        wi_count = len(f_wi)
        hp_count = len(f_hp)

        h_share = fam_h.get(fid, 0.0)
        nh_share = fam_nh.get(fid, 0.0)
        is_seasonal_skewed = (h_share - nh_share) >= 0.15

        # Determine status label & summary
        is_high_repl_low_sat = (
            high_share >= 0.40
            and (pg_count > 0 or hs_count > 0 or hp_count > 0)
            and non_h_median >= 2350000
        )
        if is_seasonal_skewed:
            status_label = "节日热点偏多"
            summary_desc = (
                "这条拍法在万圣节期间播放明显偏高，平时选题要把它从常青内容里剔除，专注常规母婴场景。"
            )
        elif is_high_repl_low_sat:
            status_label = "优先尝试"
            summary_desc = (
                "同类型拍法好借鉴、同类内容还没挤满，非节日视频播放也很稳，适合作为下周优先拍的方向。"
            )
        elif ro_count >= 2:
            status_label = "竞争激烈"
            summary_desc = (
                "做同类模板的人已经很多，别照搬普通拍法，最好换上自己的真实痛点或更有记忆点的开场。"
            )
        elif high_share >= 0.55:
            status_label = "容易复刻"
            summary_desc = (
                "这类拍法上手门槛低、可批量拍，但平时播放偏中等，适合按固定模板稳定更新，再用强情绪或悬念加一点提升。"
            )
        elif ro_count == 1 or hs_count >= 2:
            status_label = "稳定好用"
            summary_desc = (
                "这类拍法是母婴内容里的常青款，表现稳定，适合搭配教程或真实痛点种草持续拍。"
            )
        elif wi_count >= 3:
            status_label = "样本偏少"
            summary_desc = "这套组合目前拍的人还不多，样本量偏小，建议先低成本试拍几条看看效果。"
        else:
            status_label = "稳定好用"
            summary_desc = (
                "这类拍法是母婴内容里的常青款，表现稳定，适合搭配教程或真实痛点种草持续拍。"
            )

        if is_seasonal_skewed:
            recommendation_label = "节日热点"
        elif is_high_repl_low_sat:
            recommendation_label = "优先尝试"
        elif ro_count >= 2 or wi_count >= 3:
            recommendation_label = "谨慎跟拍"
        elif high_share >= 0.55 or ro_count == 1 or hs_count >= 2:
            recommendation_label = "值得试拍"
        else:
            recommendation_label = "稳健常青"

        difficulty_label = _DIFFICULTY_LABELS.get(fid, "上手容易")

        # Related top motifs (structured objects for frontend)
        f_matrix_cells = [
            c for c in matrix_cells if c.get("family") == fid and c.get("n_videos", 0) > 0
        ]
        f_matrix_cells.sort(key=lambda c: c.get("n_videos", 0), reverse=True)
        related_motifs = [
            {
                "key": c.get("motif"),
                "motif": c.get("motif"),
                "name": c.get("motif_name") or c.get("motif"),
                "motif_name": c.get("motif_name") or c.get("motif"),
                "n_videos": c.get("n_videos", 0),
                "median_play": c.get("median_play"),
                "family": fid,
            }
            for c in f_matrix_cells[:3]
        ]

        item = {
            **f,
            "cluster_id": fid,
            "family_id": fid,
            "replicability": {
                "high": tcounts["高"],
                "medium": tcounts["中"],
                "low": tcounts["低"],
                "unknown": tcounts["无法判断"],
                "high_share": round(high_share, 4),
                "high_non_halloween": tcounts["high_non_halloween"],
            },
            "saturation": {
                "non_halloween_videos": non_h_vids,
                "non_halloween_median_play": non_h_median,
                "sample_status": sample_status,
                "vs_corpus_median": vs_corpus,
                "red_ocean_count": ro_count,
                "potential_gap_count": pg_count,
                "half_satisfied_count": hs_count,
                "watch_insufficient_count": wi_count,
                "watch_insufficient_sample_count": wi_count,
                "high_payoff_count": hp_count,
                "status_label": status_label,
                "summary": summary_desc,
            },
            "seasonality": {
                "halloween_share": h_share,
                "non_halloween_share": nh_share,
                "halloween_skewed": is_seasonal_skewed,
            },
            "related_motifs": related_motifs,
            "status_label": status_label,
            "summary": summary_desc,
            "difficulty_label": difficulty_label,
            "recommendation_label": recommendation_label,
            "is_high_replicable_low_saturation": is_high_repl_low_sat,
            "is_seasonal_skewed": is_seasonal_skewed,
        }
        fused.append(item)

    return fused


async def _resolve_archive_report_id(
    session: AsyncSession | None, workspace_id: uuid.UUID
) -> uuid.UUID | None:
    if session is None:
        return None
    try:
        from sqlalchemy import select

        from data_intelligence_hub.models.insight_report import InsightReport

        stmt = (
            select(InsightReport.id)
            .where(
                InsightReport.workspace_id == workspace_id,
                InsightReport.analysis_type == "tiktok_viral_topic",
            )
            .limit(1)
        )
        res = await session.scalar(stmt)
        return res
    except Exception:
        return None


async def get_virals_summary(
    session: AsyncSession | None,
    workspace_id: uuid.UUID,
    *,
    _include_default_detail: bool = True,
) -> dict[str, Any]:
    """Return comprehensive summary of viral TikTok mechanisms and saturation analysis."""
    settings = get_settings()
    viral_dir = settings.resolved_insight_viral_dir
    report_dir = settings.resolved_insight_reports_dir

    if not viral_dir.is_dir() or not (viral_dir / "mech-clusters.json").is_file():
        return {
            "d10_state": "unconfigured",
            "evidence_boundary": build_evidence_boundary(
                source_state="not_built",
                data_mode="offline_fixture",
                sample_n=0,
                min_n=30,
                window="N/A",
                caveats=["示例数据未配置，暂无热门视频样本"],
            ),
            "sample_overview": {},
            "seasonality_warning": {},
            "replicability_stats": {},
            "mechanisms": [],
            "mechanism_summary": {
                "total_mechanisms": 0,
                "priority_count": 0,
                "evergreen_count": 0,
                "seasonal_count": 0,
            },
            "multi_label_note": "",
            "default_mechanism_detail": None,
            "saturation_overview": {},
            "theme_motifs": [],
            "comment_opportunities": [],
            "comment_intents": [],
            "archive_report": {},
        }

    files = _load_virals_files(viral_dir, report_dir)
    mech_data = files.get("mech-clusters.json", {})
    repl_data = files.get("replicability.json", {})
    sat_data = files.get("saturation.json", {})
    comm_data = files.get("comments.json", {})
    theme_data = files.get("theme-clusters.json", {})
    manifest_data = files.get("manifest.json", {})

    mechanisms = _fuse_mechanisms(mech_data, repl_data, sat_data)

    # Comments count from manifest or fallback
    data_scope = manifest_data.get("data_scope", {})
    comments_total = 47073
    for t in data_scope.get("source", {}).get("tables", []):
        if t.get("name") == "si_tiktok_comment":
            comments_total = t.get("rows", 47073)

    sample_overview = {
        "n_videos": data_scope.get("sample_size", 288),
        "comments_total": comments_total,
        "comments_parsed": (
            comm_data.get("meta", {}).get("corpus", {}).get("comments")
            or comm_data.get("meta", {}).get("corpus", {}).get("comments_parsed")
            or 47073
        ),
        "window_label": data_scope.get("window_label", "2026-10"),
        "window_end": data_scope.get("window_end", "2026-10-28"),
        "source_status": manifest_data.get("source_status", "snapshot_only"),
        "generation_available": False,
        "generation_reason_code": "source_not_connected",
        "title": _sanitize_viral_copy(
            manifest_data.get("title", "下周拍什么：288 条母婴爆款的选题报告")
        ),
        "summary": _sanitize_viral_copy(manifest_data.get("summary", "")),
        "generated_at": manifest_data.get("generated_at", "2026-10-31T00:00:00Z"),
        "sampling": "392 个话题标签 × 43 天，每个标签取榜单前 20 条",
    }

    seasonality_warning = {
        "halloween_videos": 64,
        "halloween_share": 0.2222,
        "halloween_share_pct": 22.2,
        "non_halloween_videos": 224,
        "non_halloween_share": 0.7778,
        "halloween_median_play": 3200000,
        "non_halloween_median_play": 2350000,
        "high_tier_total": 116,
        "high_tier_non_halloween": 71,
        "note": (
            "这 288 条视频里有 22.2% 是万圣节内容，播放中位数为 320 万，节日热度明显偏高；"
            "后续常青分析只按 224 条非万圣节视频来算。"
        ),
    }

    mm = sat_data.get("motif_mechanism", {})
    saturation_overview = {
        "potential_gaps": mm.get("potential_gaps_ex_halloween", {}).get("cells", []),
        "red_ocean_cells": mm.get("red_ocean_cells_ex_halloween", []),
        "half_satisfied_gaps": mm.get("half_satisfied_gaps_ex_halloween", {}).get("cells", []),
        "watch_insufficient_sample": mm.get("watch_insufficient_sample", {}).get("cells", []),
        "high_payoff_cells": mm.get("high_payoff_cells_ex_halloween", {}).get("cells", []),
        "action_hypotheses": sat_data.get("action_hypotheses", []),
        "key_findings": sat_data.get("key_findings", []),
        "competitor_comparison": sat_data.get("competitor_comparison", {}),
    }

    theme_motifs = [
        {
            "key": m.get("key"),
            "name": m.get("name"),
            "definition": m.get("definition"),
            "video_count": m.get("video_count"),
            "peak_median": m.get("peak_median"),
            "video_share": m.get("video_share"),
        }
        for m in theme_data.get("motifs", [])
    ]

    comment_opportunities = comm_data.get("opportunities", [])
    comment_intents = comm_data.get("questions", {}).get("top10", [])

    report_id = await _resolve_archive_report_id(session, workspace_id)
    archive_report = {
        **manifest_data,
        "report_id": str(report_id) if report_id else None,
    }

    evidence_boundary = build_evidence_boundary(
        source_state="limited",
        data_mode="snapshot_archive",
        sample_n=288,
        min_n=30,
        window="2026-10-01..2026-10-28 本地归档快照",
        caveats=[
            "样本不是全量抓取，来自 392 个母婴话题标签 × 43 天，每个标签取榜单前 20 条",
            "含 22.2% 万圣节视频，已单独用 224 条非万圣节视频统计",
            "数据来自 2026-10-31 的本地归档，不是实时更新",
            "播放量为观察期峰值，不代表视频总播放；拍法只是参考，不是必然爆款保证",
        ],
        basis="2026-10-31 本地归档样本",
        observed_at=manifest_data.get("generated_at", "2026-10-31T00:00:00Z"),
        ttl_days=14,
        is_stale=True,
    )

    seasonal_count = sum(1 for m in mechanisms if m.get("is_seasonal_skewed"))
    priority_count = sum(
        1
        for m in mechanisms
        if not m.get("is_seasonal_skewed") and m.get("is_high_replicable_low_saturation")
    )
    evergreen_count = len(mechanisms) - seasonal_count - priority_count
    mechanism_summary = {
        "total_mechanisms": len(mechanisms),
        "priority_count": priority_count,
        "evergreen_count": evergreen_count,
        "seasonal_count": seasonal_count,
    }
    multi_label_note = (
        "单条高互动视频可同时命中多个开场机制，"
        "各拍法关联视频数之和大于 288 条独立去重视频总数。"
    )

    summary_payload: dict[str, Any] = {
        "sample_overview": sample_overview,
        "seasonality_warning": seasonality_warning,
        "replicability_stats": repl_data.get("stats", {}),
        "mechanisms": mechanisms,
        "mechanism_summary": mechanism_summary,
        "multi_label_note": multi_label_note,
        "default_mechanism_detail": None,
        "saturation_overview": saturation_overview,
        "theme_motifs": theme_motifs,
        "comment_opportunities": comment_opportunities,
        "comment_intents": comment_intents,
        "archive_report": archive_report,
        "d10_state": "stale",
        "evidence_boundary": evidence_boundary,
    }
    if _include_default_detail and mechanisms:
        has_f1 = any(
            str(m.get("cluster_id") or m.get("id") or "").upper() == "F1"
            for m in mechanisms
        )
        first_cluster_id = (
            "F1"
            if has_f1
            else str(
                mechanisms[0].get("cluster_id") or mechanisms[0].get("id") or ""
            ).strip()
        )
        if first_cluster_id:
            sig = _virals_mtime_signature(viral_dir, report_dir)
            detail_cache_key = (
                str(viral_dir),
                str(report_dir),
                sig,
                first_cluster_id.upper(),
                str(archive_report.get("report_id") or ""),
            )
            cached_detail = _DEFAULT_DETAIL_CACHE.get(detail_cache_key)
            if cached_detail is None:
                cached_detail = await get_viral_mechanism_detail(
                    session, workspace_id, first_cluster_id
                )
                if len(_DEFAULT_DETAIL_CACHE) > 16:
                    _DEFAULT_DETAIL_CACHE.clear()
                _DEFAULT_DETAIL_CACHE[detail_cache_key] = copy.deepcopy(cached_detail)
            summary_payload["default_mechanism_detail"] = copy.deepcopy(cached_detail)
    return summary_payload


async def get_viral_mechanism_detail(
    session: AsyncSession | None,
    workspace_id: uuid.UUID,
    cluster_id: str,
) -> dict[str, Any]:
    """Return in-depth detail for a specific viral mechanism family."""
    settings = get_settings()
    viral_dir = settings.resolved_insight_viral_dir
    report_dir = settings.resolved_insight_reports_dir

    if not viral_dir.is_dir() or not (viral_dir / "mech-clusters.json").is_file():
        return {
            "cluster": None,
            "three_act_structure": [],
            "representative_videos": [],
            "linked_comments": [],
            "eu_six_country_adaptation": [],
            "saturation_cells": {},
            "archive_report": {},
            "d10_state": "unconfigured",
            "evidence_boundary": build_evidence_boundary(
                source_state="not_built",
                data_mode="offline_fixture",
                sample_n=0,
                min_n=30,
                window="N/A",
                caveats=["示例数据未配置，暂无热门视频样本"],
            ),
        }

    summary = await get_virals_summary(
        session, workspace_id, _include_default_detail=False
    )
    mechanisms = summary.get("mechanisms", [])

    # Normalize cluster_id
    raw_id = cluster_id.strip()
    norm_id = raw_id.upper()

    target_mech = None
    for m in mechanisms:
        if m.get("id") == norm_id or m.get("id") == raw_id or m.get("name") == raw_id:
            target_mech = m
            break

    if target_mech is None:
        raise ValueError("mechanism_cluster_not_found")

    fid = target_mech.get("id", "F1")

    # Three-act structure
    three_act = []
    for seg in _THREE_ACT_TEMPLATES.get(fid, _THREE_ACT_TEMPLATES["F1"]):
        seg_item = dict(seg)
        seg_item.setdefault("time_range", seg.get("stage", "").split(" ")[0])
        three_act.append(seg_item)

    # Representative videos from replicability.json
    files = _load_virals_files(viral_dir, report_dir)
    repl_data = files.get("replicability.json", {})
    mech_data = files.get("mech-clusters.json", {})
    mapping = mech_data.get("mapping", {})
    all_videos = repl_data.get("videos", [])

    matching_videos = []
    for v in all_videos:
        tags = v.get("mechanism_tags", [])
        matched_fids = {mapping[t] for t in tags if t in mapping}
        if fid in matched_fids:
            tier = v.get("tier", "无法判断")
            is_h = v.get("seasonal_halloween", False)
            peak = v.get("peak_play", 0)

            # Scoring for video selection: High tier (100) + non-halloween (50) + peak_play
            score = (100 if tier == "高" else (50 if tier == "中" else 0)) + (50 if not is_h else 0)
            matching_videos.append((score, peak, v))

    matching_videos.sort(key=lambda x: (x[0], x[1]), reverse=True)
    top_videos_raw = [x[2] for x in matching_videos[:6]]

    representative_videos: list[dict[str, Any]] = []
    used_hooks: set[str] = set()
    for v in top_videos_raw:
        representative_videos.append(
            {
                "video_id": v.get("video_id"),
                "peak_play": v.get("peak_play"),
                "hashtag": v.get("hashtag"),
                "tier": v.get("tier"),
                "rule": v.get("rule"),
                "reason": v.get("reason"),
                "theme_tags": v.get("theme_tags", []),
                "motifs": v.get("motifs", []),
                "seasonal_halloween": v.get("seasonal_halloween", False),
                "ip_risk": v.get("ip_risk", False),
                "ip_terms": v.get("ip_terms", []),
                "brand_terms": v.get("brand_terms", []),
                "caption": v.get("caption", ""),
                "caption_excerpt": (v.get("caption", "")[:120] + "...")
                if len(v.get("caption", "")) > 120
                else v.get("caption", ""),
                "hook_3s_suggestion": _build_hook_3s_suggestion(v, fid, used_hooks),
                "hook_quote": v.get("caption", "")[:80]
                if v.get("caption")
                else f"Trending #{v.get('hashtag', '')}",
            }
        )

    # Linked real verbatim comments from comments.json
    comm_data = files.get("comments.json", {})
    top_50 = comm_data.get("distribution", {}).get("top_50_comments_by_likes", [])
    clusters = comm_data.get("questions", {}).get("clusters", [])

    linked_comments: list[dict[str, Any]] = []

    # Map family to comment interest clusters and top_50 keyword hints
    fam_to_clusters = {
        "F1": ["where_to_buy", "community_validation"],
        "F2": ["product_or_object_name", "where_to_buy"],
        "F3": ["community_validation", "normal_or_safe"],
        "F4": ["where_to_buy", "link_request"],
        "F5": ["community_validation", "where_to_buy"],
        "F6": ["howto", "size", "where_to_buy"],
        "F7": ["where_to_buy", "song_name"],
        "F8": ["normal_or_safe", "where_to_buy", "ai_authenticity"],
        "F9": ["community_validation", "where_to_buy"],
        "F10": ["normal_or_safe", "ai_authenticity"],
    }
    fam_to_keywords = {
        "F1": ["when", "wait", "thought", "vs", "actually", "lol", "why"],
        "F2": ["where", "what", "how", "wait", "need", "want"],
        "F3": ["same", "feel", "cry", "love", "mom", "pregnan", "relate"],
        "F4": ["halloween", "october", "holiday", "christmas", "season"],
        "F5": ["tag", "share", "everyone", "tell", "who", "comment"],
        "F6": ["how", "tip", "hack", "where", "size", "get one", "link"],
        "F7": ["song", "sound", "music", "watch", "visual", "dance"],
        "F8": ["real", "true", "test", "actually", "works", "fact"],
        "F9": ["pov", "story", "when my", "my mom", "daughter", "son"],
        "F10": ["wrong", "should", "why", "debate", "fake", "ai", "safe"],
    }
    target_cluster_keys = fam_to_clusters.get(fid, ["where_to_buy", "community_validation"])

    cluster_comments: list[dict[str, Any]] = []
    seen_texts: set[str] = set()
    for c in clusters:
        if c.get("cluster") in target_cluster_keys:
            for ex in c.get("examples", []):
                txt = str(ex.get("text", "")).strip()
                if not txt or txt in seen_texts:
                    continue
                seen_texts.add(txt)
                cluster_plain = _COMMENT_CLUSTER_PLAIN.get(
                    str(c.get("cluster")), "不少人有同样感受"
                )
                cluster_comments.append(
                    {
                        "comment_id": str(
                            uuid.uuid5(uuid.NAMESPACE_DNS, f"{ex.get('text')}:{ex.get('digg')}")
                        ),
                        "text": ex.get("text"),
                        "digg": ex.get("digg", 0),
                        "likes": ex.get("digg", 0),
                        "hashtag": ex.get("hashtag"),
                        "video_caption": ex.get("video_caption"),
                        "source_kind": f"question_cluster:{c.get('cluster')}",
                        "resonance_criterion": (
                            f"这条视频下{cluster_plain}，互动意愿很强"
                        ),
                        "_origin_rank": 0,
                    }
                )
    cluster_comments.sort(key=lambda item: (item["digg"], item["comment_id"]), reverse=True)
    cluster_comments = cluster_comments[:4]

    # Pull verifiable top-liked comments from distribution.top_50_comments_by_likes
    keywords = fam_to_keywords.get(fid, [])
    matched_top: list[dict[str, Any]] = []
    fallback_top: list[dict[str, Any]] = []
    for ex in top_50:
        txt = str(ex.get("text", "")).strip()
        if not txt or txt in seen_texts:
            continue
        haystack = (f"{txt} {ex.get('video_caption', '')} {ex.get('hashtag', '')}").lower()
        entry = {
            "comment_id": str(uuid.uuid5(uuid.NAMESPACE_DNS, f"{ex.get('text')}:{ex.get('digg')}")),
            "text": ex.get("text"),
            "digg": ex.get("digg", 0),
            "likes": ex.get("digg", 0),
            "hashtag": ex.get("hashtag"),
            "video_caption": ex.get("video_caption"),
            "source_kind": "top_liked_distribution",
            "resonance_criterion": "这条热评点赞很高，说出了很多妈妈对这个话题的共同感受",
            "_origin_rank": 1,
        }
        fallback_top.append(entry)
        if any(kw in haystack for kw in keywords):
            matched_top.append(entry)

    matched_top.sort(key=lambda item: item["digg"], reverse=True)
    fallback_top.sort(key=lambda item: item["digg"], reverse=True)
    chosen_top = matched_top[:2] if matched_top else fallback_top[:2]
    if len(cluster_comments) + len(chosen_top) < 4:
        seen_top = {item["comment_id"] for item in chosen_top}
        for item in fallback_top:
            if len(cluster_comments) + len(chosen_top) >= 6:
                break
            if item["comment_id"] not in seen_top:
                chosen_top.append(item)
                seen_top.add(item["comment_id"])

    combined = cluster_comments + chosen_top
    combined.sort(key=lambda item: (item["digg"], item["comment_id"]), reverse=True)
    linked_comments = []
    for item in combined[:6]:
        clean = dict(item)
        clean.pop("_origin_rank", None)
        linked_comments.append(clean)

    # European 6-country adaptation
    eu_adaptations = []
    for item in _EU_SIX_COUNTRIES:
        eu_adaptations.append(
            {
                "country_code": item["country_code"],
                "country_label": item["country_label"],
                "locale": item["locale"],
                "category_fit": item["category_fit"],
                "shooting_advice": (
                    f"借鉴「{target_mech.get('name')}」的拍法：{item['shooting_advice']}"
                ),
                "disclosure_label": item["disclosure_label"],
            }
        )

    # Saturation cells for this family
    sat_overview = summary.get("saturation_overview", {})
    f_potential = [c for c in sat_overview.get("potential_gaps", []) if c.get("family") == fid]
    f_red_ocean = [c for c in sat_overview.get("red_ocean_cells", []) if c.get("family") == fid]
    f_half_sat = [c for c in sat_overview.get("half_satisfied_gaps", []) if c.get("family") == fid]
    f_watch = [
        c for c in sat_overview.get("watch_insufficient_sample", []) if c.get("family") == fid
    ]
    f_high_payoff = [c for c in sat_overview.get("high_payoff_cells", []) if c.get("family") == fid]

    saturation_cells = {
        "potential_gaps": f_potential,
        "red_ocean_cells": f_red_ocean,
        "half_satisfied_gaps": f_half_sat,
        "watch_insufficient_sample": f_watch,
        "high_payoff_cells": f_high_payoff,
    }

    evidence_boundary = build_evidence_boundary(
        source_state="limited",
        data_mode="snapshot_archive",
        sample_n=target_mech.get("n_videos", 0),
        min_n=8,
        window="2026-10-01..2026-10-28 本地归档快照",
        caveats=[
            (
                f"这一类拍法来自 288 条高互动母婴视频的归类，"
                f"本类参考视频 {target_mech.get('n_videos', 0)} 条"
            ),
            "三段拍法和欧洲六国建议是根据样本整理的参考，实拍时请结合具体产品做合规复核",
            "评论均来自真实公开评论，原样引用，不做修改",
        ],
        basis="2026-10-31 本地归档样本",
        observed_at="2026-10-31T00:00:00Z",
        ttl_days=14,
        is_stale=True,
    )

    return {
        "cluster": target_mech,
        "three_act_structure": three_act,
        "representative_videos": representative_videos,
        "linked_comments": linked_comments,
        "eu_six_country_adaptation": eu_adaptations,
        "saturation_cells": saturation_cells,
        "archive_report": summary.get("archive_report", {}),
        "d10_state": "stale",
        "evidence_boundary": evidence_boundary,
    }
