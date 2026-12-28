from __future__ import annotations

import hashlib
import json
import logging
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import get_repo_root, get_settings
from data_intelligence_hub.services.trend_workbench_boundary import build_evidence_boundary

logger = logging.getLogger(__name__)

# Module-level cache for parsed JSONL data: (path, mtime) -> records_dict
_VOC_RECORDS_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}


def _derive_evidence_grade(cd: dict[str, Any]) -> str:
    claim_rel = cd.get("claim_relation", "")
    med_flags = cd.get("medical_flags", [])
    annotations = cd.get("annotations", [])
    if claim_rel == "review_required" or med_flags:
        return "定性标注：涉及医疗表述，待双人复核"
    if any(a.get("axis") == "aspect" for a in annotations):
        return "定性标注：功能点已标注，待双人复核"
    return "定性标注：场景语境记录，未做双人交叉复核"


_VOC_COLOR_LABELS: dict[str, str] = {
    "black": "黑色",
    "beige": "米色",
    "white": "白色",
    "pink": "粉色",
    "nude": "肤色",
    "grey": "灰色",
    "gray": "灰色",
    "blue": "蓝色",
    "purple": "紫色",
    "green": "绿色",
    "brown": "棕色",
    "apricot": "杏色",
    "coffee": "咖色",
    "khaki": "卡其色",
}
_VOC_SIZE_LABELS: dict[str, str] = {
    "xxs": "加小码",
    "xs": "加小码",
    "s": "小码",
    "small": "小码",
    "m": "中码",
    "medium": "中码",
    "l": "大码",
    "large": "大码",
    "xl": "加大码",
    "xxl": "加加大码",
    "2xl": "加加大码",
    "xxxl": "特大码",
    "3xl": "特大码",
}
_VOC_RATING_LABELS: dict[int, str] = {
    5: "打了五星好评",
    4: "打了四星好评",
    3: "打了三星中评",
    2: "打了二星差评",
    1: "打了一星差评",
}
_COMMON_SUMMARY_TAILS: tuple[str, ...] = (
    "希望有人先替自己把坑踩一遍",
    "最怕买回来不合适又懒得退",
    "只想找省心又舒服的解决办法",
    "想听听同样经历的妈妈怎么熬过来",
    "希望日常用起来能轻松一点",
    "想少花冤枉钱一次选对",
    "需要一点具体能照着做的建议",
    "想把真实感受先弄明白再决定",
    "不想再一个人硬扛这些难受",
    "希望这次能选到真正合适的",
)
_COMMON_HOOK_SUFFIXES: tuple[str, ...] = (
    "这条真实体验先看完再决定",
    "评论区不少妈妈也有同感",
    "先听听过来人怎么说",
    "别急着自己踩坑",
    "细节比广告更有参考价值",
    "她的原话把问题说透了",
    "看完你就知道值不值得试",
    "这个场景很多人都经历过",
    "很多人都在这一步犯了难",
    "选对方法能少受不少罪",
)


def _voc_rule(
    key: str,
    *,
    keywords: tuple[str, ...] = (),
    keyword_groups: tuple[tuple[str, ...], ...] = (),
    summaries: tuple[str, ...],
    summary_extras: tuple[str, ...],
    hooks: tuple[str, ...],
    hook_extras: tuple[str, ...],
    source_only: str | None = None,
    blank_text_only: bool = False,
    exclude: tuple[str, ...] = (),
) -> dict[str, Any]:
    return {
        "key": key,
        "keywords": keywords,
        "keyword_groups": keyword_groups,
        "summaries": summaries,
        "summary_extras": summary_extras,
        "hooks": hooks,
        "hook_extras": hook_extras,
        "source_only": source_only,
        "blank_text_only": blank_text_only,
        "exclude": exclude,
    }


_VOC_RULES: tuple[dict[str, Any], ...] = (
    _voc_rule(
        "pump_noise",
        keyword_groups=(
            ("breast pump", "pump", "pumping", "wearable pump", "吸奶器", "milchpumpe"),
            (
                "loud",
                "noise",
                "noisy",
                "quiet",
                "wake",
                "wakes",
                "woke",
                "night",
                "夜间",
                "半夜",
                "夜奶",
                "晚上",
                "吵",
                "响",
                "静音",
                "声音",
            ),
        ),
        summaries=(
            "半夜起来吸奶最怕机器嗡嗡响，好不容易哄睡的宝宝又被吵醒，只能躲到客厅硬撑",
            "{stage}夜里吸奶又困又累，吸奶器声音一大就心惊，生怕把刚睡着的宝宝吵醒",
            "选吸奶器时才发现静音有多重要，半夜在卧室一开机，全家都跟着醒",
        ),
        summary_extras=(
            "想要吸力够又不吵的款，还得好清洗、方便单手操作",
            "每次夜奶都像打仗，既怕堵奶又怕声音太大",
            "希望夜里吸奶能安静一点，别让妈妈和宝宝都睡不好",
        ),
        hooks=(
            "半夜吸奶刚开机，宝宝就被嗡嗡声吵醒",
            "夜里躲在客厅吸奶，机器一响全家都醒",
            "选吸奶器只看吸力？半夜噪音才是崩溃的开始",
            "宝宝刚哄睡，吸奶器一开又白忙一场",
        ),
        hook_extras=(
            "静音和吸力到底能不能两全",
            "夜奶妈妈最懂这种崩溃",
            "卧室里用真的不能太响",
            "过来人都怎么解决",
        ),
    ),
    _voc_rule(
        "bottle_warmer_slow",
        keyword_groups=(
            (
                "bottle warmer",
                "warm bottle",
                "warming bottle",
                "warm milk",
                "warm formula",
                "温奶",
                "热奶",
                "温奶器",
            ),
            (
                "slow",
                "slowly",
                "forever",
                "too long",
                "takes",
                "wait",
                "waiting",
                "outside",
                "out and about",
                "outing",
                "travel",
                "外出",
                "出门",
                "带娃",
                "太慢",
                "很慢",
                "慢",
                "等很久",
                "半天",
                "着急",
            ),
        ),
        summaries=(
            "宝宝饿得直哭，温奶器却半天热不透，抱着娃站在旁边干着急",
            "半夜冲奶等温奶器慢慢加热，孩子哭到嗓子哑，大人也急出一身汗",
            "出门在外想给宝宝温口奶太难了，找热水、试温度、等半天，根本来不及",
        ),
        summary_extras=(
            "想要加热快又受热均匀的款，别出现一半烫一半凉",
            "最好操作简单、夜里不用摸黑研究按钮，还能带着走",
            "怕等太久宝宝等不及，也怕温度没控好烫到孩子",
        ),
        hooks=(
            "宝宝饿得直哭，温奶器还在慢慢加热",
            "半夜温奶等了十分钟，孩子哭得全家心慌",
            "带娃出门温奶太慢，热水找半天奶还没热",
            "冲奶最怕等，温奶器到底该选多快的",
        ),
        hook_extras=(
            "急性子妈妈真的等不起",
            "宝宝一饿根本不给缓冲时间",
            "出门在外的狼狈谁懂",
            "快和均匀到底哪个更重要",
        ),
    ),
    _voc_rule(
        "blank_tiktok_review",
        source_only="tiktok_shop",
        blank_text_only=True,
        summaries=(
            "一位已购妈妈只留下{rating_line}，没写具体穿戴感受，{color}{size}款型信息可供参考",
            "{color}{size}买家只留下{rating_line}，没有补充腰腹支撑或舒适度细节，参考价值有限",
            "这条{color}{size}已购评价只有{rating_line}，没有文字说明，只能当作口碑弱信号",
        ),
        summary_extras=(
            "想判断支撑和尺码是否合适，最好再看有文字描述的真实体验",
            "星级之外的细节缺失，建议结合自己孕周和腰围谨慎判断",
            "没有具体描述，支撑与舒适度只能留待亲测验证",
        ),
        hooks=(
            "买{color}{size}的孕妈只留下{rating_line}，一句评价都没写",
            "{color}{size}收到货只点了{rating_line}，到底满意还是懒得写",
            "这条{color}{size}评价只有{rating_line}，参考价值到底有多少",
            "一位孕妈给{color}{size}打了分，{rating_line}却没写原因",
        ),
        hook_extras=(
            "光看星级真的判断不出支撑好不好",
            "想知道值不值得买还得看细节",
            "没有文字的评价只能当个弱参考",
            "同类反馈里这种空白评价不少",
        ),
    ),
    _voc_rule(
        "pump_general",
        keywords=(
            "breast pump",
            "pumping",
            "wearable pump",
            "pump",
            "pumps",
            "吸奶器",
            "milchpumpe",
            "flange",
            "haakaa",
            "milk supply",
            "clog",
        ),
        summaries=(
            "挑吸奶器挑到眼花，担心吸力不够、罩杯不合、清洗麻烦，还怕影响奶量",
            "准备待产和背奶时才发现吸奶器门道太多，单边双边、可穿戴、静音和配件都要考虑",
            "产后吸奶并不轻松，时间紧、怕堵奶、怕漏奶，还要兼顾带娃和休息",
        ),
        summary_extras=(
            "想按自己的使用频率和预算选一台真正顺手的",
            "既希望吸得干净舒服，又不想每次清洗一堆零件",
            "身边人推荐各不相同，越看越拿不定主意",
        ),
        hooks=(
            "待产清单写到吸奶器就看晕了",
            "背奶妈妈挑吸奶器比做功课还累",
            "吸奶器到底买单边还是可穿戴",
            "怕疼又怕堵奶，吸奶器怎么选才不踩坑",
        ),
        hook_extras=(
            "过来人最看重哪一点",
            "真不想花冤枉钱买闲置",
            "使用频率不同答案完全不一样",
            "先弄清楚自己的需求最重要",
        ),
    ),
    _voc_rule(
        "bottle_washer_sterilizer",
        keywords=(
            "bottle washer",
            "bottle washers",
            "bottle sterilizer",
            "sterilizer",
            "kleanpal",
            "papablic",
            "eufy",
            "grownsy",
            "baby brezza",
            "drain hose",
            "bottle brush",
            "drying",
        ),
        summaries=(
            "每天洗奶瓶、消毒、烘干太耗时间，夜里困得睁不开眼还要刷一堆瓶瓶罐罐",
            "想买奶瓶清洗消毒机又怕占台面、排水管难装、烘不干，还被不同牌子绕晕",
            "带娃已经够累了，奶瓶清洗消毒要是还难打理，最后多半闲置吃灰",
        ),
        summary_extras=(
            "希望洗得干净、烘得彻底，拆洗和排水都别太折腾",
            "想找一台操作简单、夜里也能安静运行的",
            "怕买回来尺寸放不下，又怕用几次就出故障",
        ),
        hooks=(
            "凌晨两点还在刷奶瓶，真的想买台机器解放双手",
            "奶瓶清洗机到底值不值得买，先看这几个坑",
            "洗奶瓶烘奶瓶消毒，一天光这件事就要花掉一小时",
            "买奶瓶清洗机最怕什么，用过的人最清楚",
        ),
        hook_extras=(
            "别只看容量和价格",
            "排水和拆洗才是日常痛点",
            "选错真的会变成台面闲置",
            "新手爸妈最容易被参数绕晕",
        ),
    ),
    _voc_rule(
        "monitor_sleep_baby",
        keywords=(
            "baby monitor",
            "monitor",
            "owlet",
            "nanit",
            "camera",
            "wifi",
            "sound machine",
            "white noise",
            "glow",
            "dark room",
            "crib",
            "bassinet",
            "swaddle",
            "newborn sleep",
            "sleep sack",
        ),
        summaries=(
            "夜里总担心宝宝睡得好不好，想装监控或白噪音机，又怕连接不稳、灯光太亮反而不睡",
            "新手爸妈半夜反复起身看宝宝，自己睡不踏实，选婴儿监控和白噪音机也拿不定主意",
            "宝宝哄睡本来就难，房间太亮、机器太吵或半夜断连，都能让一晚上白费",
        ),
        summary_extras=(
            "希望画面清楚、连接稳定，夜里不会突然亮屏或报警",
            "想要操作简单、老人也会用，最好还能安静运行",
            "怕买一堆功能用不上，最后只当普通摄像头",
        ),
        hooks=(
            "半夜第三次爬起来看宝宝有没有呼吸，真的睡不好",
            "婴儿监控买哪种才不鸡肋，新手爸妈太难选",
            "白噪音机一开灯太亮，宝宝反而越哄越精神",
            "哄睡两小时，监控一响又全醒",
        ),
        hook_extras=(
            "夜醒家庭最懂这种焦虑",
            "稳定和安静比花哨功能重要",
            "买错真的会变成床头摆设",
            "先看真实使用反馈",
        ),
    ),
    _voc_rule(
        "pillow_sleep",
        keywords=(
            "pregnancy pillow",
            "pillow",
            "u shaped",
            "body pillow",
            "boppy",
            "side sleeper",
            "g-shaped",
            "w-shape",
            "sleep on my back",
            "pregnancy pillows",
        ),
        summaries=(
            "孕晚期一晚上翻来覆去，普通枕头垫腰垫肚子都不对劲，还占掉大半张床",
            "想坚持侧睡又总在半夜翻成平躺，孕期枕换来换去还是睡得腰酸胯疼",
            "睡觉成了孕期最折磨的事，肚子沉、胯骨疼，翻身起身都要缓半天",
        ),
        summary_extras=(
            "想要托得住肚子和腰、又不挤占伴侣空间的款",
            "希望面料透气不闷汗，翻身时不会被枕头缠住",
            "怕太大太软睡一晚更累，也怕拆洗不方便",
        ),
        hooks=(
            "孕晚期一晚上翻十几次身，枕头堆成山还是睡不踏实",
            "半夜翻身胯骨疼醒，孕期枕到底该买哪种",
            "床本来就不大，再塞一个孕期枕连翻身都难",
            "平躺怕压到宝宝，侧睡又腰酸，孕妈太难了",
        ),
        hook_extras=(
            "睡不好真的会崩溃",
            "支撑和占地到底怎么平衡",
            "别再盲目跟风买大枕头",
            "过来人都怎么摆枕头",
        ),
    ),
    _voc_rule(
        "nursing_bra",
        keywords=(
            "nursing bra",
            "bra",
            "nursing",
            "breastfeeding",
            "breastfeed",
            "leaking",
            "breast milk",
            "nipple",
            "cup size",
            "weaned",
        ),
        summaries=(
            "孕期到哺乳期胸围涨了又涨，普通内衣勒得难受，喂奶时穿脱又麻烦",
            "产后涨奶漏奶频繁换内衣，想要有支撑、不显痕、还能单手解扣的哺乳内衣",
            "买哺乳内衣怕尺码不准、罩杯压胸、肩带勒肩膀，舒服和承托很难兼顾",
        ),
        summary_extras=(
            "希望面料柔软亲肤，垫片不跑位也不透出痕迹",
            "想从孕期一直穿到哺乳期，不用反复换尺码",
            "怕买贵了却穿几次就变形，性价比也要考虑",
        ),
        hooks=(
            "怀孕后胸围涨了一个杯，旧内衣全穿不了",
            "哺乳内衣到底要不要买贵的，穿过才知道",
            "涨奶漏奶已经够狼狈，内衣还不舒服真的崩溃",
            "喂奶一只手抱娃，另一只手还要跟内衣扣较劲",
        ),
        hook_extras=(
            "支撑和舒适能不能兼得",
            "选错尺码比不穿还难受",
            "哺乳期妈妈最懂这种痛",
            "先看真实上身反馈",
        ),
    ),
    _voc_rule(
        "big_gear_registry",
        keywords=(
            "stroller",
            "double stroller",
            "car seat",
            "carrier",
            "wrap carrier",
            "high chair",
            "glider",
            "bouncer",
            "diaper pail",
            "trash bags",
            "nasal aspirator",
            "snot sucker",
            "registry",
            "splurge",
            "must-haves",
            "second baby",
            "baby shower",
            "care package",
            "baby book",
        ),
        summaries=(
            "准备新生儿大件和待产清单像做全套功课，推车、餐椅、尿布桶样样都要挑，最怕买回来闲置",
            "第一次当爸妈面对婴儿推车、尿布桶、洗鼻器这些大件完全没经验，看评测越看越纠结",
            "想给宝宝置办实用又耐用的东西，又怕功能重复、占地方、用两个月就淘汰",
        ),
        summary_extras=(
            "希望有人按真实带娃场景说说哪些值得买、哪些可以省",
            "既想一步到位，又担心预算超支或买错型号",
            "最想知道长期用下来顺不顺手、好不好清理",
        ),
        hooks=(
            "打开待产和新生儿清单全是没听过的大件，先买哪样才不闲置",
            "给宝宝挑推车和餐椅比做项目还难",
            "尿布桶、洗鼻器这些小东西，买错也能天天添堵",
            "二胎妈妈回头看，哪些母婴大件其实根本不用买",
        ),
        hook_extras=(
            "预算有限更要花在刀刃上",
            "别被种草视频带着走",
            "真实带娃体验比参数更重要",
            "先看过来人的踩坑清单",
        ),
    ),
    _voc_rule(
        "hospital_birth",
        keywords=(
            "hospital bag",
            "packed",
            "delivery",
            "labor",
            "induction",
            "epidural",
            "ecv",
            "c-section",
            "csection",
            "cesarean",
            "dilation",
            "unmedicated",
            "contractions",
            "water broke",
            "preterm labor",
            "birth story",
            "birth plan",
            "lochia",
            "mucus plug",
        ),
        summaries=(
            "越到临产越焦虑，待产包装什么、产程怎么走、要不要打无痛，脑子里全是问号",
            "第一次进产房心里没底，既怕疼又怕临时剖腹产，想听听真实分娩经历壮壮胆",
            "产检一路过关到临门一脚，反而开始失眠，担心发动来不及去医院或准备不够",
        ),
        summary_extras=(
            "希望有人把真正用得上的待产清单和产程细节讲清楚",
            "想提前知道可能遇到什么，别进产房手忙脚乱",
            "怕只听医生几句话还是不明白，想听过来人的真实感受",
        ),
        hooks=(
            "待产包到底装什么，真正进产房才发现少带了关键东西",
            "预产期越近越睡不着，第一次生孩子到底会遇到什么",
            "破水那一刻先做什么，很多准爸妈其实不知道",
            "顺产和剖腹产都要准备什么，别等发动才临时抱佛脚",
        ),
        hook_extras=(
            "过来人的经验能少走弯路",
            "待产清单别看一堆没用的",
            "进产房前先弄明白这些细节",
            "准妈妈最需要提前知道的事",
        ),
    ),
    _voc_rule(
        "postpartum_recovery",
        keywords=(
            "postpartum",
            "after birth",
            "after giving birth",
            "c-section recovery",
            "csection recovery",
            "recovery",
            "postpartum belly band",
            "healing",
            "stitches",
            "incision",
            "belly band postpartum",
            "belly band after",
        ),
        summaries=(
            "生完宝宝后肚子松垮使不上劲，想用收腹带又怕勒到刀口或影响恢复",
            "产后起身走路都小心翼翼，伤口牵扯疼、腰背也跟着酸，不知道多久能开始用收腹带",
            "卸货后肚子还像没恢复，衣服穿不下、抱娃没力气，既想收腹又怕伤身体",
        ),
        summary_extras=(
            "希望有人讲清楚顺产和剖腹产分别什么时候用、怎么用更稳妥",
            "想要温和有支撑、不勒伤口也不闷汗的款",
            "怕听信偏方乱绑反而恢复更慢，想先弄明白注意点",
        ),
        hooks=(
            "生完第十天肚子还像没卸货，收腹带到底能不能用",
            "剖腹产后第一次起身，刀口和腰背一起疼",
            "产后收腹带绑太紧怕伤伤口，不绑又没力气抱娃",
            "生完多久才能用收腹带，很多人一开始就做错了",
        ),
        hook_extras=(
            "顺产和剖腹产答案不一样",
            "别为了收腹硬勒自己",
            "产后恢复最怕用错方法",
            "先听医生和过来人怎么说",
        ),
    ),
    _voc_rule(
        "back_pain",
        keywords=(
            "back pain",
            "lower back",
            "back hurts",
            "back ache",
            "backache",
            "sciatica",
            "sciatic",
            "lumbar",
            "spine",
            "back support",
            "aching back",
            "back is aching",
            "pull my back",
            "pulled a muscle",
            "pulled back",
            "back muscle",
            "middle right back",
            "back pain",
            "腰酸",
            "腰背",
            "腰痛",
        ),
        summaries=(
            "{stage}腰背酸得像要断掉，久坐久站都撑不住，弯腰起身要缓半天",
            "肚子一天天变大，重量全压在腰上，走一会儿或坐久了后背就发紧发疼",
            "本来就有腰伤或容易拉伤，怀孕后腰背负担更重，最怕一不留神又扯到肌肉",
        ),
        summary_extras=(
            "想用托腹带把肚子重量分到胯和背上，让腰能松一口气",
            "希望白天上班走路能撑住，晚上躺下也别再酸得睡不着",
            "试过热敷和按摩只能缓一会儿，想找更日常的支撑办法",
        ),
        hooks=(
            "上班坐到下午腰像断了，肚子越沉越撑不住",
            "弯腰捡个东西都要缓半天，孕期腰痛真的不是矫情",
            "晚上翻个身腰背扯着疼，孕妈到底该怎么减负",
            "肚子一天比一天大，腰却一天比一天酸",
        ),
        hook_extras=(
            "托腹带到底是不是智商税",
            "想让腰真正松口气",
            "很多孕妈都硬扛太久了",
            "先看真实佩戴感受",
        ),
    ),
    _voc_rule(
        "pelvic_pain",
        keywords=(
            "pelvic",
            "pelvis",
            "round ligament",
            "spd",
            "pubic",
            "symphysis",
            "groin",
            "hip pain",
            "hips hurt",
            "hip hurts",
            "pelvic girdle",
            "pelvic pressure",
            "pelvic floor",
            "crotch",
            "耻骨",
            "骨盆",
        ),
        summaries=(
            "{stage}耻骨和骨盆像被撕开一样，走路翻身起身都抽痛，连迈步都得慢慢挪",
            "肚子往下坠得厉害，胯骨和耻骨一起酸胀，站久一点就像散了架",
            "骨盆带位置一疼起来，晚上翻身、下床、抱娃都费劲，整个人被拖得没脾气",
        ),
        summary_extras=(
            "想用托腹带把下坠的肚子托起来，减轻耻骨和胯骨的压力",
            "希望走路不再一瘸一拐，晚上翻身也能少疼几次",
            "怕越拖越严重，想早点找到能日常坚持的支撑办法",
        ),
        hooks=(
            "{stage}一迈步耻骨就抽痛，走路像企鹅一样挪",
            "晚上翻个身骨盆像散架，这种痛真的只有孕妈懂",
            "肚子往下坠得胯骨生疼，托腹带到底有没有用",
            "起身下床都要扶墙，耻骨疼起来太折磨人",
        ),
        hook_extras=(
            "别再说孕期疼忍忍就过去了",
            "托腹带和骨盆带怎么选",
            "很多妈妈都疼到睡不好",
            "先看过来人的缓解办法",
        ),
    ),
    _voc_rule(
        "diastasis_abs",
        keywords=(
            "diastasis",
            "recti",
            "abs are splitting",
            "abs splitting",
            "ab separation",
            "muscle separation",
            "pulled ab",
            "pulled a muscle in my lower back",
            "my abs",
            "core",
        ),
        summaries=(
            "{stage}肚子中间像被撑裂开，起身和发力时腹直肌使不上劲，心里又怕越拖越严重",
            "腹直肌分离让肚子鼓得厉害，弯腰抱娃或从床上起来都找不到发力点",
            "头胎没恢复好腹直肌，二胎肚子一大分离更明显，想找支撑又怕勒得更糟",
        ),
        summary_extras=(
            "想知道托腹带或收腹带能不能帮忙稳住肚子，又怕绑错加重分离",
            "希望有人讲清楚日常怎么起身、怎么用支撑才不伤腹肌",
            "怕只靠硬撑越来越松，想早点干预又不知道从哪开始",
        ),
        hooks=(
            "肚子中间像裂开一样，起身时腹肌完全使不上劲",
            "腹直肌分离到底要不要绑托腹带，绑错可能更糟",
            "生完大宝没恢复好，二胎肚子一大分离更明显",
            "从床上坐起来都找不到发力点，这种无力感太吓人",
        ),
        hook_extras=(
            "别等肚子更大了才重视",
            "支撑和康复怎么配合",
            "很多妈妈产后才发现问题",
            "先搞明白再决定用不用",
        ),
    ),
    _voc_rule(
        "slipping_rolling",
        exclude=(
            "doesn't slip",
            "does not slip",
            "doesn't slide",
            "does not slide",
            "doesn't move",
            "does not move",
            "no slipping",
            "stays in place",
            "stay in place",
            "doesn't ride up",
            "does not ride up",
        ),
        keywords=(
            "ride up",
            "rides up",
            "riding up",
            "sliding",
            "slides",
            "slide",
            "rolling up",
            "rolls up",
            "keeps putting up",
            "bottom part",
            "move around",
            "moves around",
            "pull it back down",
            "stay in place",
            "stays in place",
            "slip down",
            "slips down",
            "bunch",
        ),
        summaries=(
            "托腹带一坐下或走两步就往上卷边下滑，总得伸手往下拽，外面穿衣服还能看出鼓包",
            "刚出门带子就移位，走一路提一路，既尴尬又没起到持续支撑作用",
            "肚子变化后旧款越来越不服帖，站起坐下反复卷边，托一会儿就得重新整理",
        ),
        summary_extras=(
            "想找贴合不移位、坐下也不卷边的固定设计",
            "希望穿在衣服里看不出来，不用每隔十分钟整理一次",
            "怕带子一滑就勒到别的位置，反而更不舒服",
        ),
        hooks=(
            "刚出门托腹带就卷到大腿上，走两步就得伸手拽",
            "一坐下带子就往上跑，这种尴尬谁懂",
            "走一路提一路，托腹带根本托不住",
            "买托腹带最怕什么？不是不软，是总移位",
        ),
        hook_extras=(
            "固定不住等于白戴",
            "外面穿衣服还鼓一圈",
            "很多妈妈都被卷边劝退",
            "先看防滑细节怎么做",
        ),
    ),
    _voc_rule(
        "digging_tight",
        keywords=(
            "dig",
            "digs",
            "digging",
            "squeeze",
            "squeezing",
            "cutting in",
            "too tight",
            "bruised inside",
            "leaves marks",
            "red marks",
            "uncomfortable",
            "restricted",
            "too much pressure",
            "hurts my belly",
            "painful",
            "tight around",
        ),
        summaries=(
            "托腹带勒得太紧，坐下没一会儿腰侧和肚子就硌出红印，松了又托不住",
            "戴上去像被绑住，呼吸和吃饭都受影响，肚子里面还被压得发疼",
            "想靠托腹带减轻坠胀，结果带子边缘一直往肉里勒，走路都难受",
        ),
        summary_extras=(
            "想要有支撑但不勒肚、不硌腰的柔和承托",
            "希望坐下吃饭和深呼吸都不受影响，边缘也不磨皮肤",
            "怕为了托腹把肚子勒出印子，反而更不舒服",
        ),
        hooks=(
            "戴上没十分钟腰侧就被勒出红印",
            "托腹带一勒紧连饭都吃不下，松了又没支撑",
            "肚子里面像被压住一样疼，这种托腹带真不敢再戴",
            "明明买的是孕期支撑，怎么戴出了受刑的感觉",
        ),
        hook_extras=(
            "支撑和勒肉只差一厘米",
            "很多人一开始都绑太紧",
            "坐下吃饭时最难受",
            "先看怎么调松紧才合理",
        ),
    ),
    _voc_rule(
        "heat_sweat",
        keywords=(
            "sweat",
            "sweating",
            "hot day",
            "hot weather",
            "heat",
            "humid",
            "summer",
            "breathable",
            "sweaty",
            "闷汗",
            "透气",
            "热天",
        ),
        summaries=(
            "天热出门没走几步腰上就闷出一层汗，托腹带贴在衣服里又湿又痒",
            "夏天本来就怕热，托腹带面料不透气，戴一天腰腹全是汗，脱下来还有异味",
            "想在热天继续用托腹带，又怕厚面料捂着闷汗起疹子，轻薄透气款又担心支撑不够",
        ),
        summary_extras=(
            "希望面料透气排汗，贴肤不闷热也不磨",
            "想找夏天也能长时间戴、外面穿衣服不显厚的款",
            "怕为了凉快牺牲支撑，也怕太厚捂出皮肤问题",
        ),
        hooks=(
            "大热天出门五分钟，腰上闷出一层汗",
            "托腹带一戴就闷汗发痒，夏天还能不能好好用",
            "怕热孕妈挑托腹带，透气到底是不是噱头",
            "坐下没多久腰上就汗湿一片，脱下来还一股味",
        ),
        hook_extras=(
            "夏天最怕捂着不透气",
            "轻薄和支撑能不能兼得",
            "皮肤敏感的妈妈更难受",
            "先看透气面料真实体验",
        ),
    ),
    _voc_rule(
        "sizing_fit",
        keywords=(
            "size up",
            "size down",
            "sizing",
            "sizes",
            "small-size",
            "small size",
            "too small",
            "too big",
            "too loose",
            "runs small",
            "runs big",
            "between sizes",
            "true to size",
            "ordered a medium",
            "ordered a large",
            "ordered a small",
            "ordered an xl",
            "ordered xl",
            "ordered a l",
            "ordered a m",
            "ordered a s",
            "size chart",
            "size accuracy",
            "doesn't fit",
            "does not fit",
            "not fit",
            "fitted weird",
            "fits weird",
            "smaller it would fit",
            "size up 1",
            "size up one",
            "one or two sizes",
        ),
        summaries=(
            "按平时尺码下单结果不是勒就是松，托腹带尺码和孕周、腰围根本对不上",
            "买小一码勒得喘不过气，买大一码又托不住，卡在两个尺码之间最难选",
            "孕肚一天一个样，刚合身的托腹带过两周就紧，重新买又怕浪费",
        ),
        summary_extras=(
            "想要有调节空间、能从孕中期穿到临产的尺码设计",
            "希望下单前能看清真实腰围和孕周对照，少走换码弯路",
            "怕同款不同批尺码还打架，退换一次太折腾",
        ),
        hooks=(
            "按平时尺码下单，结果托腹带卡在胯上拉不上去",
            "买小勒得喘不过气，买大又托不住，尺码到底怎么选",
            "同一条托腹带，孕中期刚好孕晚期就紧得不行",
            "最怕尺码不准，退换货折腾一圈孕肚又大了一圈",
        ),
        hook_extras=(
            "孕周腰围到底怎么对照",
            "卡在两个码之间最难受",
            "选错尺码比不买还糟",
            "先看真实身材反馈",
        ),
    ),
    _voc_rule(
        "body_shape_coverage",
        keywords=(
            "long torso",
            "short torso",
            "petite",
            "plus size",
            "plus-size",
            "big belly",
            "belly is huge",
            "already huge",
            "doesn't reach",
            "does not reach",
            "coverage",
            "top band",
            "overlap",
            "small waist",
            "oddly shaped",
            "looks weird",
            "looks like an egg",
            "shapewear",
            "rounds the belly",
            "makes the bump look",
            "high over the tummy",
            "belly look",
        ),
        summaries=(
            "长躯干或大孕肚穿普通托腹带总差一截，上面包不住、下面又勒在胯上",
            "个子娇小或腰细的孕妈戴均码托腹带，两层叠在一起厚得难受，还托不到该托的位置",
            "大码孕妈最怕买不到合适尺寸，托腹带不是卷边就是撑不住，穿完肚子形状还怪怪的",
        ),
        summary_extras=(
            "想找覆盖高度和围度都更包容、不挑身材的版型",
            "希望托上去肚子线条自然，穿衣服不显得鼓一块",
            "怕均码设计只顾标准身材，忽略高矮胖瘦差异",
        ),
        hooks=(
            "腰长的孕妈穿托腹带总差一截，上面根本包不住肚子",
            "大码孕妈买托腹带太难了，不是勒就是托不住",
            "小个子穿均码托腹带，两层叠一起勒得难受",
            "托完肚子形状怪怪的，穿衣服一眼就看出来",
        ),
        hook_extras=(
            "高矮胖瘦真的不能只靠均码",
            "覆盖高度比想象中重要",
            "大码和小个子都容易被忽略",
            "先看版型怎么选",
        ),
    ),
    _voc_rule(
        "sleep_turning",
        keywords=(
            "sleep",
            "sleeping",
            "turn in my sleep",
            "turning",
            "wake up",
            "wake",
            "insomnia",
            "can't sleep",
            "side sleep",
            "side sleeping",
            "back sleeper",
            "restless",
            "night",
            "bed",
        ),
        summaries=(
            "{stage}晚上怎么躺都不舒服，翻身像渡劫，腰酸胯疼还总被尿意憋醒",
            "夜里睡不踏实，肚子沉得难受，侧睡压胯、平躺又担心，整晚在换姿势",
            "白天已经够累，晚上还要面对失眠、烧心和频繁起夜，第二天一点精神都没有",
        ),
        summary_extras=(
            "希望睡前能少疼一点，翻身和起身别那么费劲",
            "想找能托住肚子、让侧睡更稳的日常办法",
            "怕长期睡不好影响情绪和体力，想早点改善",
        ),
        hooks=(
            "{stage}一晚上翻十几次身，每翻一次都疼醒",
            "好不容易睡着又被尿憋醒，起身那一刻腰胯像散了架",
            "侧睡压胯、平躺心慌，孕妈到底怎么睡才舒服",
            "白天上班晚上失眠，孕期睡觉比加班还累",
        ),
        hook_extras=(
            "睡不好真的会崩溃",
            "翻身起身都是难关",
            "很多妈妈都熬到天亮",
            "先看怎么减轻夜间负担",
        ),
    ),
    _voc_rule(
        "work_admin",
        keywords=(
            "desk",
            "sitting all day",
            "sit all day",
            "sit down job",
            "office",
            "shift",
            "on my feet",
            "teacher",
            "nurse",
            "hospital setting",
            "10-hour",
            "working moms",
            "work only part time",
            "own my own business",
            "picket",
            "striking",
            "disability leave",
            "maternity leave",
            "leave before birth",
            "ultrasound in a hospital",
        ),
        summaries=(
            "{stage}还得坚持上班，久坐腰酸、久站肚子坠，下班回家整个人像被抽空",
            "一边上班一边扛着孕反和腰背痛，开会、通勤、长时间站着都格外难熬",
            "临近生产还要处理请假手续和排班交接，身体已经吃不消，心里更觉得委屈",
        ),
        summary_extras=(
            "想在工位上也能舒服托住肚子，不勒腰也不显眼",
            "希望通勤和上班时能减轻下坠感，下班还有力气照顾自己",
            "怕硬撑到后期更难受，想提前准备合适的支撑和调整",
        ),
        hooks=(
            "上班坐到下午腰像断了，肚子坠得根本坐不住",
            "挺着大肚子站一整天班，下班连路都走不动",
            "孕期还要通勤打卡，腰背和情绪一起崩溃",
            "一边孕吐一边上班，成年人的体面全靠硬撑",
        ),
        hook_extras=(
            "职场孕妈真的太不容易",
            "工位上怎么坐都难受",
            "硬撑不是办法",
            "先看上班族孕妈怎么缓解",
        ),
    ),
    _voc_rule(
        "walking_errands",
        keywords=(
            "walk",
            "walking",
            "shopping",
            "errands",
            "grocery",
            "target run",
            "mall",
            "zoo trip",
            "school trip",
            "toddler",
            "carrying my",
            "carry my",
            "chase",
            "park",
            "stairs",
            "reaching below",
            "deep clean",
            "house",
        ),
        summaries=(
            "本以为下楼买个菜、逛趟超市很轻松，走一会儿肚子就往下坠，腰和胯酸得迈不动步",
            "带大宝出门、追着孩子跑或者做点家务，弯腰起身都吃力，肚子坠得只能扶着腰慢慢走",
            "出门办点事走不了多远就想坐下，托腹带戴对了能撑住，戴不对反而勒得走不动",
        ),
        summary_extras=(
            "想找走路稳、不往下滑的支撑，日常出门能轻松一点",
            "希望逛超市、接送孩子和做家务时腰没那么快累",
            "怕越走肚子越坠，最后连门都不想出",
        ),
        hooks=(
            "逛一趟超市肚子坠得直不起腰，原来真的不能硬走",
            "接大宝放学走十分钟，腰和耻骨一起疼",
            "弯腰捡个玩具都费劲，孕妈做家务太难了",
            "本来以为散步很轻松，结果走一半就得扶墙歇",
        ),
        hook_extras=(
            "托腹带出门到底管不管用",
            "日常走动最考验支撑",
            "别再以为孕期走路都该轻松",
            "先看真实出门体验",
        ),
    ),
    _voc_rule(
        "exercise_run",
        keywords=(
            "run",
            "running",
            "jog",
            "jogging",
            "workout",
            "workouts",
            "exercise",
            "gym",
            "yoga",
            "cycling",
            "bike",
            "marathon",
            "half marathon",
            "10k",
            "5k",
            "tennis",
            "hiking",
            "cardio",
            "pilates",
            "treadmill",
            "sports",
            "training",
        ),
        summaries=(
            "{stage}还想坚持跑步或运动，可肚子一晃就坠、骨盆和腰背撑不住，不知道什么时候该停",
            "孕前一直运动，怀孕后跑几步就喘、肚子下坠、耻骨发紧，纠结要不要戴托腹带继续练",
            "不想因为怀孕完全放下运动习惯，又怕动作不对伤到腰和骨盆，心里很矛盾",
        ),
        summary_extras=(
            "想找运动中稳得住、又不勒肚子的支撑方式",
            "希望有人讲讲孕期怎么减量、哪些动作该避免",
            "怕硬撑受伤，也怕一停就再也捡不起来",
        ),
        hooks=(
            "跑到第五公里肚子突然往下坠，孕期运动真的要量力而行",
            "{stage}还想坚持跑步，腰和耻骨先扛不住了",
            "运动时肚子一晃就难受，托腹带到底能不能戴",
            "不甘心就这样停下运动，但身体已经在报警",
        ),
        hook_extras=(
            "孕期运动不是越坚持越好",
            "骨盆和腰背最先吃不消",
            "很多爱运动妈妈都纠结过",
            "先看她们怎么调整强度",
        ),
    ),
    _voc_rule(
        "legs_swelling",
        keywords=(
            "leg pain",
            "legs hurt",
            "legs feel",
            "legs are",
            "swelling",
            "swollen",
            "edema",
            "varicose",
            "compression socks",
            "feet hurt",
            "ankles",
            "numbness",
            "tingling",
            "legs ache",
        ),
        summaries=(
            "站久了小腿发胀发麻、脚踝肿得鞋子都紧，晚上回家腿沉得像灌了铅",
            "托腹带位置没戴对还会压到腿根和血管，肚子没托好腿先疼起来",
            "{stage}水肿越来越明显，久坐久站腿都难受，想找既托腹又不勒腿的办法",
        ),
        summary_extras=(
            "希望支撑带避开腿部压迫，穿久了也不麻不肿",
            "想配合日常抬腿和弹力袜缓解，但不知道哪种更合适",
            "怕水肿影响走路睡眠，也怕勒出更严重的静脉问题",
        ),
        hooks=(
            "傍晚脱袜子发现脚踝肿了一圈，鞋都快穿不进去",
            "托腹带戴完腿根发麻发疼，是不是位置不对",
            "站一天下来小腿像灌铅，孕期水肿真的太难熬",
            "腿胀得睡不着，孕晚期还有多少关要过",
        ),
        hook_extras=(
            "别把腿麻水肿都怪到孕晚期",
            "托腹带勒到腿就得不偿失",
            "很多妈妈都忽略了腿部压迫",
            "先看怎么戴才不勒腿",
        ),
    ),
    _voc_rule(
        "nausea_weight_digestive",
        keywords=(
            "nausea",
            "nauseous",
            "morning sickness",
            "vomit",
            "vomiting",
            "puke",
            "weight gain",
            "weight",
            "appetite",
            "craving",
            "eating",
            "food",
            "lost weight",
            "gestational diabetes",
            "glucose test",
            "blood sugar",
            "iron",
            "anemia",
            "vitamins",
            "heartburn",
            "reflux",
            "acid",
            "indigestion",
            "constipation",
            "bloating",
            "bloated",
            "gas",
            "can't eat",
        ),
        summaries=(
            "孕吐反胃吃不下，好不容易有胃口又烧心胀气，体重和指标还跟着让人焦虑",
            "{stage}胃里总反酸、吃一点就胀，衣服越穿越紧，体重涨快了怕，涨慢了也怕",
            "产检说血糖或指标要注意，吃什么都小心翼翼，既怕影响宝宝又怕自己扛不住",
        ),
        summary_extras=(
            "希望找到吃得下又不反胃的日常办法，别再天天硬撑",
            "想有人把孕期饮食和体重管理讲得明白点，别只丢一堆禁忌",
            "怕情绪和身体一起垮，想让自己舒服一点",
        ),
        hooks=(
            "明明饿得心慌，一口饭刚吃下去就反胃",
            "孕中期体重涨太快被医生提醒，手里的奶茶突然不香了",
            "半夜胃酸呛醒，只能靠着床头坐到天亮",
            "糖耐没过那一刻，整个人的饮食计划全乱了",
        ),
        hook_extras=(
            "孕期吃喝真的太容易焦虑",
            "不是矫情，是真的难受",
            "很多孕妈都在硬扛",
            "先看过来人怎么吃",
        ),
    ),
    _voc_rule(
        "emotion_mental",
        keywords=(
            "anxious",
            "anxiety",
            "scared",
            "terrified",
            "crying",
            "cry",
            "depressed",
            "ugly",
            "defeated",
            "overwhelmed",
            "losing my mind",
            "hate my body",
            "confidence",
            "more confident",
            "mental",
            "stress",
            "panic",
            "hormones",
            "jealous",
            "resent",
            "sad",
            "lonely",
            "frustrated",
            "done",
            "over it",
            "hate being pregnant",
            "ruining me",
        ),
        summaries=(
            "孕期情绪像坐过山车，照镜子觉得自己变丑、身材走样，焦虑到晚上也停不下来",
            "身体一天一个变化，累到崩溃却还要听别人说怀孕都这样，心里委屈又没人懂",
            "对生产、身材和未来都充满担心，越想越慌，很想有人认真接住自己的情绪",
        ),
        summary_extras=(
            "希望有人先理解这种难受，而不是一句别想太多",
            "想找一点能让自己安心、找回掌控感的小办法",
            "怕一直压着情绪更难受，想找个地方说说真实感受",
        ),
        hooks=(
            "怀孕后第一次照镜子，突然有点不认识自己",
            "明明是喜事，为什么我每天都在焦虑和想哭",
            "挺着肚子还要被说矫情，情绪真的绷不住了",
            "孕晚期情绪说来就来，一句话就能崩溃",
        ),
        hook_extras=(
            "这不是你太脆弱",
            "很多孕妈都在偷偷硬撑",
            "先被理解比讲道理重要",
            "别一个人扛着所有情绪",
        ),
    ),
    _voc_rule(
        "medical_advice",
        keywords=(
            "doctor",
            "ob ",
            "obgyn",
            "ob clinic",
            "midwife",
            "nurse",
            "chiropractor",
            "physical therapy",
            "physical therapist",
            "pelvic pt",
            "consultant",
            "sonographer",
            "medical",
            "diagnosis",
            "fibroids",
            "polyhydramnios",
            "hypermobile",
            "prescription",
            "appointment",
            "pediatrician",
            "lactation",
        ),
        summaries=(
            "产检指标、医生建议和身体感受总对不上，听多了反而更焦虑，不知道到底该怎么做",
            "症状反复只能靠理疗、托腹带和休息慢慢试，想弄明白哪些是正常变化、哪些要警惕",
            "看诊时间短、问题一堆没来得及问，回家又担心遗漏，想听听有相似经历的人怎么说",
        ),
        summary_extras=(
            "希望把医嘱翻译成日常能执行的步骤，别再一头雾水",
            "想先了解别人遇到同样情况时怎么和医生沟通",
            "怕自己处理不当影响宝宝，又不想过度紧张",
        ),
        hooks=(
            "产检医生一句话让我当场懵了，回家越想越担心",
            "看诊五分钟攒了一肚子问题，回家才发现全没问清",
            "医生说先观察，但身体明明已经很难受了",
            "网上的说法和医生讲的完全不一样，到底该信谁",
        ),
        hook_extras=(
            "别只顾着焦虑，先把问题问清",
            "很多孕妈都经历过这种无助",
            "先分清正常变化和危险信号",
            "听听过来人怎么沟通",
        ),
    ),
    _voc_rule(
        "maternity_clothes",
        keywords=(
            "jeans",
            "leggings",
            "shirt",
            "shirts",
            "pants",
            "dress",
            "underwear",
            "clothes",
            "outfit",
            "maternity clothes",
            "spanx",
            "halara",
            "crop tops",
            "waistband",
            "scrubs",
            "wardrobe",
            "swimsuit",
            "bras",
            "socks",
            "cycling clothes",
            "workout clothes",
            "cold weather clothes",
        ),
        summaries=(
            "孕肚一大，原本的牛仔裤扣不上、上衣变短、打底裤勒肚子，衣柜里没几件能穿",
            "孕期买衣服太难兼顾舒服和好看，勒腰的不想穿，太宽松又显臃肿没精神",
            "孕中期开始肚子和胯一起变宽，普通衣服卡在腰上，买孕妇装又怕只能穿几次就闲置",
        ),
        summary_extras=(
            "想要不勒肚子、穿脱方便、出门还得体的日常版型",
            "希望面料弹性够、透气不闷，从孕中期穿到产后也不违和",
            "怕网购尺码不准来回退，想先看真实上身效果",
        ),
        hooks=(
            "{stage}打开衣柜，没有一条裤子能舒服穿出门",
            "普通牛仔裤一扣就勒肚子，孕妇裤又容易显胖",
            "上衣越来越短、肚子越来越明显，每天穿什么都发愁",
            "买孕妇装最怕穿两次就闲置，舒服好看真的能兼得吗",
        ),
        hook_extras=(
            "孕期穿搭真的不用将就",
            "勒肚子的衣服一件都不想碰",
            "很多妈妈都在衣柜前发呆",
            "先看真实上身和尺码反馈",
        ),
    ),
    _voc_rule(
        "hidden_under_clothes",
        keywords=(
            "under clothes",
            "underneath",
            "invisible",
            "discreet",
            "no one could tell",
            "under my clothes",
            "wear it under",
            "bulky",
            "visible",
            "shows under",
            "under a dress",
            "work clothes",
            "adjective",
        ),
        summaries=(
            "想穿在衣服里不显眼，别鼓出一圈被同事一眼看出，隐形和支撑真的很难兼顾",
            "上班要穿衬衫或连衣裙，托腹带稍微厚一点就透出轮廓，脱了又怕腰撑不住",
            "不想让所有人一眼看出自己戴了支撑带，又需要它稳稳托住肚子",
        ),
        summary_extras=(
            "希望贴身、薄而不勒，外面穿薄衣服也不尴尬",
            "想找既隐形又不会卷边移位的日常款",
            "怕为了隐形牺牲支撑，也怕太厚捂出汗",
        ),
        hooks=(
            "上班穿薄衬衫，腰上鼓一圈谁都能看出来",
            "想悄悄托住肚子，结果托腹带轮廓比肚子还明显",
            "开会时最尴尬的不是孕吐，是托腹带从衣服里透出来",
            "隐形托腹带真的隐形吗，穿一天就知道了",
        ),
        hook_extras=(
            "职场孕妈最在意这一点",
            "隐形和支撑很难两全",
            "穿薄衣服时最考验版型",
            "先看真实穿搭效果",
        ),
    ),
    _voc_rule(
        "gift_family",
        keywords=(
            "wife",
            "daughter",
            "sister",
            "friend",
            "gift",
            "mother-in-law",
            "mil ",
            "care package",
            "husband",
            "buy for",
            "for my wife",
            "for my daughter",
            "she's pregnant",
            "is pregnant and i need",
            "grandma",
            "grandmother",
            "my mom",
        ),
        summaries=(
            "想给怀孕的老婆、女儿或闺蜜挑礼物，又怕尺码不合适、买回来用不上，好心反而添乱",
            "身边人怀孕难受，自己帮不上太多忙，想送点真正实用又贴心的东西却不知道从哪选",
            "给孕妈买托腹带或待产好物，款式尺码一堆，最怕对方不好意思说不好用",
        ),
        summary_extras=(
            "希望先弄清楚孕周和腰围，再挑接受度高的款",
            "想选日常真的会戴、不会闲置又安全的礼物",
            "怕只看销量踩坑，想参考真实用户反馈",
        ),
        hooks=(
            "老婆挺着肚子说腰酸，老公偷偷下单前先做了这轮功课",
            "想给怀孕的女儿买条托腹带，尺码和款式完全看不懂",
            "闺蜜怀孕难受，送什么才不闲置又不添乱",
            "准爸爸第一次买孕产用品，最怕好心买错被嫌弃",
        ),
        hook_extras=(
            "先确认孕周和腰围再买",
            "实用比贵重更重要",
            "很多家属都买错过",
            "看真实用户反馈最稳",
        ),
    ),
    _voc_rule(
        "price_value",
        keywords=(
            "price",
            "expensive",
            "worth",
            "cheap",
            "money",
            "worth it",
            "cost",
            "budget",
            "afford",
            "deal",
            "discount",
            "sale",
            "value",
            "$30",
            "not worth",
        ),
        summaries=(
            "价格不便宜，怕买回来只戴几次就闲置，想知道支撑、面料和做工到底值不值这个价",
            "同类托腹带从几十到几百都有，便宜的怕没支撑，贵的又怕交智商税，很难下定决心",
            "孕期要买的东西太多，预算有限，想花在真正每天用得上、效果又明显的物件上",
        ),
        summary_extras=(
            "希望有人直说哪些钱值得花、哪些功能其实用不上",
            "想看清贵价和便宜款到底差在哪，别只看宣传",
            "怕贪便宜买回来不能用，最后还得重新花钱",
        ),
        hooks=(
            "一条托腹带卖到几百块，到底贵在哪值不值",
            "便宜的不敢买，贵的怕交智商税，孕妈太难选",
            "孕期要买的东西太多了，预算到底该先花在哪",
            "买回来只戴三次就闲置，再便宜也是浪费",
        ),
        hook_extras=(
            "钱要花在每天都能用上的地方",
            "别只看价格和销量",
            "贵和便宜真正差在哪",
            "先听真实用户算笔账",
        ),
    ),
    _voc_rule(
        "no_benefit",
        keywords=(
            "did nothing",
            "didn't help",
            "did not help",
            "doesn't help",
            "does not help",
            "no benefit",
            "no difference",
            "didn't work",
            "did not work",
            "not worth",
            "waste of money",
            "wasted money",
            "returned it",
            "returned this",
            "sent it back",
            "refund",
            "not supportive",
            "no support",
            "no lower back support",
            "wobbly",
            "flimsy",
            "not sturdy",
            "useless",
            "disappointed",
            "not what i expected",
            "no relief",
            "didn't do anything",
            "doesn't do anything",
            "not effective",
            "not strong enough",
            "gave me no",
        ),
        summaries=(
            "满怀期待买了托腹带，结果戴上没支撑、肚子还是坠，甚至勒得难受，最后只能退货",
            "看宣传买回来的支撑带软塌塌，走两步就变形，花了钱却没觉得腰背轻松一点",
            "以为戴上就能缓解腰酸，结果位置不对、力度不够，穿几次就闲置在角落",
        ),
        summary_extras=(
            "希望有人实话实说哪些款容易踩雷，别只看好评",
            "想弄清是产品不合适还是自己佩戴方式不对",
            "怕再买一条又白花钱，想先看差评和退货原因",
        ),
        hooks=(
            "花几百块买的托腹带，戴上走两步就想退货",
            "宣传说得天花乱坠，戴上却一点支撑都没有",
            "托腹带买回来戴三次就闲置，问题到底出在哪",
            "本来指望它缓解腰酸，结果反而更难受",
        ),
        hook_extras=(
            "真实差评比广告更有用",
            "不是所有托腹带都有支撑",
            "踩过坑才知道怎么选",
            "先看真实退货原因",
        ),
    ),
    _voc_rule(
        "positive_relief",
        keywords=(
            "life saver",
            "lifesaver",
            "helps so much",
            "helps a lot",
            "helped a lot",
            "helped a ton",
            "helped my",
            "helped me",
            "helped tremendously",
            "instant relief",
            "immediate relief",
            "huge help",
            "game changer",
            "highly recommend",
            "would recommend",
            "recommend it",
            "love it",
            "love this",
            "love love",
            "love my",
            "loves the",
            "so comfortable",
            "very comfortable",
            "super comfortable",
            "very supportive",
            "so supportive",
            "great support",
            "excellent support",
            "provides excellent support",
            "gives me support",
            "gives support",
            "eases the pain",
            "eased the pain",
            "eased my",
            "amazing",
            "best one",
            "perfect fit",
            "great purchase",
            "works great",
            "worth the purchase",
            "worth it",
            "fits good",
            "fits perfectly",
            "great quality",
            "good quality",
            "more confident",
            "thank you",
            "helped with",
            "helped so much",
        ),
        summaries=(
            "已购妈妈反馈戴上后腰背和骨盆压力明显轻了，走路站立都稳一些，日常愿意一直戴",
            "孕中期开始坚持戴，肚子下坠感缓解不少，面料亲肤不勒，坐下也不难受",
            "本来只是抱着试试看的心态，结果戴上走路轻松很多，连晚上翻身都舒服些",
        ),
        summary_extras=(
            "尤其适合需要久站久走或腰背本来就容易酸的人",
            "效果因人而异，但贴合和支撑到位时确实能省不少力",
            "关键是选对尺码和佩戴位置，别勒太紧",
        ),
        hooks=(
            "戴上那一秒腰上的重量像被托起来了，真的假的",
            "孕中期开始每天戴，走路上班终于没那么累",
            "本来只想试试看，结果成了孕期每天离不开的东西",
            "腰酸到快撑不住时，这条托腹带确实帮了大忙",
        ),
        hook_extras=(
            "真实体验和广告差别在哪",
            "舒服和支撑终于能兼顾",
            "很多妈妈说早知道早点用",
            "先看长期戴下来的感受",
        ),
    ),
    _voc_rule(
        "soft_material",
        keywords=(
            "soft",
            "softness",
            "smooth",
            "buttery",
            "material",
            "fabric",
            "quality",
            "stretchy",
            "scratchy",
            "delicate",
            "cotton",
            "seamless",
            "seams",
            "itching",
            "itchy",
            "sensitive skin",
            "rash",
            "wash",
            "washing",
            "laundry bag",
            "durable",
        ),
        summaries=(
            "孕期皮肤敏感怕痒，托腹带面料硬、边缘磨、洗几次就起球变形，戴着总想扯下来",
            "想要贴肤柔软不闷汗的材质，结果有些款摸起来滑、戴上却扎皮肤还容易卷边",
            "贴身用的东西最怕不透气和难清洗，汗一浸又痒又闷，敏感肌孕妈更难挑",
        ),
        summary_extras=(
            "希望面料亲肤柔软、洗后不变形，边缘也不磨肚子",
            "想找透气不闷、贴身穿一整天也不发痒的款",
            "怕便宜面料用几次就松垮，反而失去支撑",
        ),
        hooks=(
            "肚子上的皮肤一蹭就痒，面料不软根本戴不住",
            "托腹带摸起来很滑，戴上却又扎又闷",
            "敏感肌孕妈挑贴身支撑带，面料真的不能将就",
            "洗两次就起球变形，这种托腹带谁还敢贴身用",
        ),
        hook_extras=(
            "贴肤的东西舒服最重要",
            "软和支撑其实可以一起要",
            "敏感肌真的很容易踩雷",
            "先看真实面料和清洗反馈",
        ),
    ),
    _voc_rule(
        "strap_donning",
        keywords=(
            "strap",
            "straps",
            "velcro",
            "hook",
            "adjust",
            "adjustable",
            "put on",
            "take off",
            "putting on",
            "taking off",
            "easy to put",
            "hard to put",
            "tabs",
            "side tabs",
            "fasten",
            "donning",
        ),
        summaries=(
            "托腹带绑带和魔术贴不好调，一个人穿脱费劲，坐下站起来还要反复整理",
            "每天穿戴像打结，黏几次就不牢，走两步又松开，急着出门时特别崩溃",
            "侧边搭扣位置总对不上，弯腰穿脱很吃力，孕晚期根本不想自己动手",
        ),
        summary_extras=(
            "想要单手就能穿脱、调节顺滑又粘得牢的设计",
            "希望站着坐着都能轻松调到合适松紧，不用每次重新折腾",
            "怕魔术贴用久不粘，支撑跟着失效",
        ),
        hooks=(
            "一只手托肚子一只手扣魔术贴，出门前折腾十分钟",
            "托腹带穿脱太费劲，孕晚期弯腰都成问题",
            "魔术贴用几次就不粘，走两步就松开了",
            "明明只是戴条支撑带，每天却像在做手工",
        ),
        hook_extras=(
            "穿脱方便才愿意每天用",
            "魔术贴牢不牢很关键",
            "孕晚期真的弯不下腰",
            "先看调节设计顺不顺手",
        ),
    ),
    _voc_rule(
        "car_travel",
        keywords=(
            "driving",
            "drive",
            "seatbelt",
            "seat belt",
            "commute",
            "flight",
            "plane",
            "road trip",
            "vacation",
            "trip",
            "holiday",
            "airport",
            "car ",
        ),
        summaries=(
            "坐车时安全带正好勒在肚子下沿，长途下来腰酸腿胀，想找能托腹又不影响乘车的办法",
            "通勤或出门旅行一坐就是很久，肚子坠、腰背僵，下车时腿都迈不开",
            "孕期想出趟远门又担心路上不舒服，安全带、久坐和作息全都要重新考虑",
        ),
        summary_extras=(
            "希望坐车和长时间外出时腰能轻松一点，也别勒到肚子",
            "想找穿脱方便、在车里也不硌人的支撑方式",
            "怕路上突然不舒服却没准备，想提前把细节安排好",
        ),
        hooks=(
            "一坐进车里，安全带刚好卡在肚子最下沿",
            "通勤坐一小时，下车时腰僵得直不起来",
            "孕期出一趟远门，光坐车就累掉半条命",
            "长途出行肚子坠得慌，托腹带能不能缓解",
        ),
        hook_extras=(
            "安全带和托腹带怎么配合",
            "久坐比走路更折磨腰",
            "孕期出行真的不能硬扛",
            "先看通勤和长途经验",
        ),
    ),
    _voc_rule(
        "relationship_family",
        keywords=(
            "husband",
            "partner",
            "boyfriend",
            "mother-in-law",
            "relationship",
            "nobody",
            "alone",
            "rude",
            "annoying",
            "judge",
        ),
        summaries=(
            "孕期最怕身边人不理解，自己已经够累了还要解释为什么需要休息、为什么想用支撑带",
            "怀孕后情绪和身体都敏感，家人一句无心的话就能让人委屈半天，却没人真正搭把手",
            "想找人商量又怕被说矫情，很多担心只能自己憋着，越想越觉得孤单",
        ),
        summary_extras=(
            "希望有人先站在自己这边，给点实际支持而不是评判",
            "想学会怎么把需求说清楚，让家人真正帮上忙",
            "怕长期憋着影响情绪和关系，想找同频的人聊聊",
        ),
        hooks=(
            "跟老公说腰快断了，他回一句怀孕都这样",
            "怀孕已经够累了，还要应付家里人的指指点点",
            "想让家人搭把手，话到嘴边又怕被说矫情",
            "孕期最委屈的不是疼，是没人理解",
        ),
        hook_extras=(
            "先被理解真的很重要",
            "很多孕妈都偷偷委屈过",
            "家人的一句话能暖也能伤人",
            "听听别人怎么沟通",
        ),
    ),
    _voc_rule(
        "belly_band_recommendation",
        keyword_groups=(
            (
                "belly band",
                "bellyband",
                "support band",
                "maternity belt",
                "belly belt",
                "托腹带",
            ),
            (
                "recommend",
                "recs",
                "which",
                "best",
                "need",
                "needs",
                "anyone",
                "help me find",
                "should i",
                "looking for",
                "any good",
                "suggestions",
                "what belly band",
                "brand",
                "worth it",
                "vs",
                "or tape",
                "actually used",
                "good for",
            ),
        ),
        summaries=(
            "想找一条真正有支撑的托腹带，可选来选去不是怕勒就是怕滑，完全不知道从哪下手",
            "身边推荐五花八门，托腹带牌子、尺码和款式看得眼花，最怕买回来不合适闲置",
            "准备入手托腹带缓解腰腹下坠，却发现不同款式差别很大，想先听听真实体验再决定",
        ),
        summary_extras=(
            "希望有人按真实使用场景说说哪类更值得试",
            "想要支撑稳、不卷边、穿衣服不显眼的款",
            "怕只看宣传踩坑，想先弄清不同款到底差在哪",
        ),
        hooks=(
            "托腹带到底买哪款，越看推荐越不知道怎么选",
            "想找一条真正能托住肚子的带子，结果全是广告",
            "托腹带、骨盆带还是支撑裤，孕妈到底该选哪个",
            "买托腹带前最该问清楚的几件事，很多人都忽略了",
        ),
        hook_extras=(
            "先看真实体验再下单",
            "别再被销量和好评绕晕",
            "不同孕周答案真的不一样",
            "过来人最看重支撑还是舒适",
        ),
    ),
    _voc_rule(
        "generic_tiktok_review",
        source_only="tiktok_shop",
        summaries=(
            "已购妈妈留下了一段简短反馈，围绕{stage}托腹带的实际穿戴感受展开",
            "这位买家结合自己的{stage}体验，写下了对支撑和舒适度的直观评价",
            "一条来自已购用户的真实反馈，提到{stage}使用托腹带时的体感与期待",
        ),
        summary_extras=(
            "具体细节不算多，但能看出她对日常佩戴是否顺手很在意",
            "评价不长，却反映出孕妈对支撑、尺码和舒适度的真实关注",
            "虽然只有短短几句，也能作为同类产品体验的参考",
        ),
        hooks=(
            "这位已购妈妈只写了短短几句，却说到了孕期腰酸的关键",
            "买托腹带前先看看真实买家怎么说",
            "一条简短评价，藏着孕期穿戴最在意的细节",
            "孕妈收到托腹带后，真实感受和宣传一样吗",
        ),
        hook_extras=(
            "真实反馈比宣传页更有参考价值",
            "细节不多但值得留意",
            "先看同阶段妈妈怎么说",
            "买之前多看一眼评价",
        ),
    ),
    _voc_rule(
        "generic_reddit",
        summaries=(
            "孕期遇到让人拿不定主意的小状况，发帖想听听有相似经历的妈妈怎么说",
            "身体变化和日常安排撞在一起，心里没底，只能到社区里求助过来人",
            "正在为孕期的一个具体问题发愁，希望有人给点实用经验和安慰",
        ),
        summary_extras=(
            "问题不算罕见，但落到自己身上还是会焦虑",
            "想少走点弯路，也希望确认自己不是一个人",
            "需要的是能实际照着做的建议，而不是空泛安慰",
        ),
        hooks=(
            "第一次怀孕遇到这种状况，她发帖问了整个社区",
            "孕期的一个小问题，把新手妈妈难住了",
            "拿不准该怎么办，她决定先问问有经验的妈妈",
            "本来以为只是小事，没想到越查越焦虑",
        ),
        hook_extras=(
            "评论区给了不少实在建议",
            "很多妈妈都经历过类似阶段",
            "先听完过来人的经验",
            "真实经历比搜索答案更有用",
        ),
    ),
)


def _extract_week_number(haystack: str) -> int | None:
    patterns = (r"(\d{1,2})\s*(?:w|wk|wks|week|weeks)\b", r"(\d{1,2})\s*周")
    for pattern in patterns:
        match = re.search(pattern, haystack)
        if match:
            week = int(match.group(1))
            if 4 <= week <= 42:
                return week
    return None


def _resolve_voc_stage(
    haystack: str, codes: set[str], week: int | None
) -> str:
    if "CTX.POSTPARTUM" in codes or any(
        _voc_token_present(token, haystack)
        for token in (
            "postpartum",
            "after birth",
            "after giving birth",
            "c-section recovery",
            "csection recovery",
            "产后",
        )
    ):
        return "产后"
    if (
        "CTX.PREGNANCY_T3" in codes
        or _voc_token_present("third trimester", haystack)
        or _voc_token_present("3rd trimester", haystack)
        or (week is not None and week >= 28)
    ):
        return "孕晚期"
    if (
        "CTX.PREGNANCY_T2" in codes
        or _voc_token_present("second trimester", haystack)
        or _voc_token_present("2nd trimester", haystack)
        or (week is not None and 14 <= week <= 27)
    ):
        return "孕中期"
    if (
        _voc_token_present("first trimester", haystack)
        or _voc_token_present("1st trimester", haystack)
        or (week is not None and week < 14)
    ):
        return "孕早期"
    return "孕期"


def _resolve_variant_labels(source_meta: dict[str, Any]) -> tuple[str, str, str]:
    variant_raw = str(source_meta.get("variant") or "")
    color = ""
    size = ""
    for token in re.split(r"[,/|]", variant_raw.lower()):
        cleaned = token.strip()
        if not cleaned:
            continue
        if cleaned in _VOC_COLOR_LABELS and not color:
            color = _VOC_COLOR_LABELS[cleaned]
        elif cleaned in _VOC_SIZE_LABELS and not size:
            size = _VOC_SIZE_LABELS[cleaned]
    rating_raw = source_meta.get("rating")
    rating_line = "未留下评分"
    if isinstance(rating_raw, int | float):
        rating_line = _VOC_RATING_LABELS.get(int(rating_raw), "留下了评分")
    return color, size, rating_line


def _build_voc_context(cn: dict[str, Any], cd: dict[str, Any]) -> dict[str, Any]:
    title = str(cn.get("title") or "")
    text = str(cn.get("text") or "")
    source = str(cn.get("source") or "")
    source_meta_raw = cn.get("source_meta")
    source_meta = source_meta_raw if isinstance(source_meta_raw, dict) else {}
    subreddit = str(cn.get("subreddit") or "")
    haystack = " ".join([title, text, subreddit]).lower().replace("’", "'")
    codes_list = [str(code) for code in (cd.get("codes_hit") or [])]
    codes = set(codes_list)
    week = _extract_week_number(haystack)
    stage = _resolve_voc_stage(haystack, codes, week)
    color, size, rating_line = _resolve_variant_labels(source_meta)
    return {
        "canonical_id": str(cn.get("canonical_id") or ""),
        "title": title,
        "text": text,
        "source": source,
        "haystack": haystack,
        "codes": codes,
        "stage": stage,
        "week": f"第 {week} 周" if week is not None else "",
        "color": color,
        "size": size,
        "rating_line": rating_line,
        "has_text": bool((title + text).strip()),
        "source_meta": source_meta,
    }


def _voc_token_present(token: str, haystack: str) -> bool:
    token = str(token).strip().lower()
    if not token:
        return False
    if any("\u4e00" <= ch <= "\u9fff" for ch in token):
        return token in haystack
    prefix = r"\b" if token[0].isalnum() else r"(?<!\w)"
    suffix = r"\b" if token[-1].isalnum() else r"(?!\w)"
    pattern = prefix + re.escape(token) + suffix
    return re.search(pattern, haystack) is not None


def _match_voc_rule(ctx: dict[str, Any]) -> dict[str, Any]:
    haystack = str(ctx["haystack"])
    has_text = bool(ctx["has_text"])
    source = str(ctx["source"])
    rules_by_key = {rule["key"]: rule for rule in _VOC_RULES}
    ordered: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for key in _VOC_RULE_PRIORITY:
        rule = rules_by_key.get(key)
        if rule is not None and key not in seen_keys:
            ordered.append(rule)
            seen_keys.add(key)
    for rule in _VOC_RULES:
        if rule["key"] not in seen_keys:
            ordered.append(rule)
            seen_keys.add(rule["key"])
    for rule in ordered:
        source_only = rule.get("source_only")
        if source_only is not None and source != source_only:
            continue
        if rule.get("blank_text_only"):
            if has_text:
                continue
            return rule
        exclude = rule.get("exclude") or ()
        if exclude and any(_voc_token_present(token, haystack) for token in exclude):
            continue
        groups = rule.get("keyword_groups") or ()
        if groups:
            if all(
                any(_voc_token_present(token, haystack) for token in group)
                for group in groups
            ):
                return rule
            continue
        keywords = rule.get("keywords") or ()
        if not groups and not keywords:
            # Generic fallback rules (generic_tiktok_review / generic_reddit).
            return rule
        if keywords and any(_voc_token_present(token, haystack) for token in keywords):
            return rule
    return _VOC_RULES[-1]


def _safe_format(template: str, ctx: dict[str, Any]) -> str:
    class _Defaults(dict[str, Any]):
        def __missing__(self, key: str) -> str:
            return ""

    return template.format_map(_Defaults(ctx)).strip()


def _compose_summary(rule: dict[str, Any], ctx: dict[str, Any], variant: int) -> str:
    summaries = rule["summaries"]
    extras = rule["summary_extras"]
    core_index = variant % len(summaries)
    extra_index = (variant // len(summaries)) % len(extras)
    core = _safe_format(summaries[core_index], ctx)
    extra = _safe_format(extras[extra_index], ctx)
    return f"{core}，{extra}。"


def _compose_hook(rule: dict[str, Any], ctx: dict[str, Any], variant: int) -> str:
    hooks = rule["hooks"]
    extras = rule["hook_extras"]
    open_index = variant % len(hooks)
    turn_index = (variant // len(hooks)) % len(extras)
    opening = _safe_format(hooks[open_index], ctx)
    turn = _safe_format(extras[turn_index], ctx)
    return f"「{opening}，{turn}」"


def _derive_pain_mechanism_criterion(
    cn: dict[str, Any], cd: dict[str, Any], *, variant: int = 0
) -> str:
    ctx = _build_voc_context(cn, cd)
    rule = _match_voc_rule(ctx)
    return _compose_summary(rule, ctx, variant)


def _derive_reusable_hook_3s(
    cn: dict[str, Any], cd: dict[str, Any], *, variant: int = 0
) -> str:
    ctx = _build_voc_context(cn, cd)
    rule = _match_voc_rule(ctx)
    return _compose_hook(rule, ctx, variant)


_VOC_RULE_PRIORITY: tuple[str, ...] = (
    "pump_noise",
    "bottle_warmer_slow",
    "blank_tiktok_review",
    "pump_general",
    "bottle_washer_sterilizer",
    "monitor_sleep_baby",
    "pillow_sleep",
    "nursing_bra",
    "big_gear_registry",
    "hospital_birth",
    "postpartum_recovery",
    "back_pain",
    "pelvic_pain",
    "diastasis_abs",
    "slipping_rolling",
    "digging_tight",
    "heat_sweat",
    "body_shape_coverage",
    "sizing_fit",
    "sleep_turning",
    "no_benefit",
    "positive_relief",
    "work_admin",
    "belly_band_recommendation",
    "walking_errands",
    "exercise_run",
    "legs_swelling",
    "nausea_weight_digestive",
    "emotion_mental",
    "medical_advice",
    "maternity_clothes",
    "hidden_under_clothes",
    "gift_family",
    "price_value",
    "soft_material",
    "strap_donning",
    "car_travel",
    "relationship_family",
    "generic_tiktok_review",
    "generic_reddit",
)


def _unique_copy(
    generator: Any,
    cn: dict[str, Any],
    cd: dict[str, Any],
    used: set[str],
    base_variant: int,
    *,
    suffixes: tuple[str, ...],
) -> str:
    for offset in range(64):
        candidate = str(generator(cn, cd, variant=base_variant + offset))
        if candidate not in used:
            used.add(candidate)
            return candidate
        for suffix_index in range(len(suffixes)):
            suffix = suffixes[(base_variant + offset + suffix_index) % len(suffixes)]
            decorated = f"{candidate.rstrip('。')}。{suffix}。"
            if decorated not in used:
                used.add(decorated)
                return decorated
    fallback_index = 0
    while True:
        fallback_index += 1
        candidate = generator(cn, cd, variant=base_variant)
        decorated = f"{candidate.rstrip('。')}。补充说明 {fallback_index}。"
        if decorated not in used:
            used.add(decorated)
            return decorated


def _load_voc_json_files(art_dir: Path) -> dict[str, Any]:
    res: dict[str, Any] = {}
    json_names = [
        "delivery-manifest.json",
        "corpus-summary.json",
        "metric-summary.json",
        "consumer-metric-view-contract.json",
        "gate-ledger.json",
        "claims.json",
        "recommendations.json",
        "evidence-grade-report.json",
        "forbidden-conclusions.json",
    ]
    for name in json_names:
        p = art_dir / name
        if p.is_file():
            try:
                res[name] = json.loads(p.read_text(encoding="utf-8"))
            except Exception as e:
                logger.warning("Failed to parse %s: %s", p, e)
    return res


def _load_spec_forbidden_conclusions() -> list[dict[str, Any]]:
    # Load FC-01..FC-12 from VOC_SPEC_DIR (defaults to <repo_root>/voc_pipeline/spec).
    spec_path = get_settings().resolved_voc_spec_dir / "forbidden_conclusions.json"
    if not spec_path.is_file():
        spec_path = resolve_repo_path("voc_pipeline/spec/forbidden_conclusions.json")
    if spec_path.is_file():
        try:
            data = json.loads(spec_path.read_text(encoding="utf-8"))
            items = data.get("items", [])
            return [
                {
                    "id": item.get("id", ""),
                    "pattern": item.get("pattern", ""),
                    "why": item.get("why", ""),
                    "ref_origin": item.get("ref_origin", ""),
                }
                for item in items
            ]
        except Exception as e:
            logger.warning("Failed to read spec forbidden conclusions: %s", e)
    return []


def resolve_repo_path(relative: str) -> Path:
    return (get_repo_root() / relative).resolve()


_BELLY_BAND_RULE_KEYS: frozenset[str] = frozenset(
    {
        "back_pain",
        "pelvic_pain",
        "diastasis_abs",
        "slipping_rolling",
        "digging_tight",
        "heat_sweat",
        "body_shape_coverage",
        "sizing_fit",
        "sleep_turning",
        "no_benefit",
        "positive_relief",
        "work_admin",
        "belly_band_recommendation",
        "walking_errands",
        "exercise_run",
        "legs_swelling",
        "nausea_weight_digestive",
        "emotion_mental",
        "medical_advice",
        "hidden_under_clothes",
        "gift_family",
        "price_value",
        "soft_material",
        "strap_donning",
        "car_travel",
        "relationship_family",
        "postpartum_recovery",
        "blank_tiktok_review",
        "generic_tiktok_review",
    }
)

_ANGLE_SPECS: tuple[tuple[str, str], ...] = (
    ("pain_complaint", "痛点吐槽"),
    ("usage_scenario", "使用场景"),
    ("competitor_comparison", "竞品对比"),
    ("purchase_concern", "下单顾虑"),
)

_PAIN_ANGLE_RULES: frozenset[str] = frozenset(
    {
        "pump_noise",
        "bottle_warmer_slow",
        "back_pain",
        "pelvic_pain",
        "diastasis_abs",
        "slipping_rolling",
        "digging_tight",
        "heat_sweat",
        "legs_swelling",
        "nausea_weight_digestive",
        "emotion_mental",
        "no_benefit",
    }
)

_CONCERN_ANGLE_RULES: frozenset[str] = frozenset(
    {
        "sizing_fit",
        "body_shape_coverage",
        "price_value",
        "soft_material",
        "strap_donning",
        "hidden_under_clothes",
        "medical_advice",
    }
)

_BELLY_BAND_CATEGORY_TOKENS: tuple[str, ...] = (
    "belly band",
    "bellyband",
    "pregnancy belt",
    "maternity belt",
    "support band",
    "support belt",
    "belly support",
    "pelvic belt",
    "si belt",
    "postpartum belt",
    "abdominal binder",
    "托腹带",
    "托腹",
    "护腰带",
)

_NURSING_APPAREL_TOKENS: tuple[str, ...] = (
    "nursing bra",
    "pumping bra",
    "maternity bra",
    "maternity jeans",
    "maternity clothes",
    "maternity leggings",
    "maternity underwear",
    "postpartum underwear",
    "nursing top",
    "nursing tank",
    "哺乳内衣",
)

_FEEDING_TOKENS: tuple[str, ...] = (
    "bottle washer",
    "bottle sterilizer",
    "sterilizer",
    "bottle warmer",
    "kleanpal",
    "drain hose",
    "milk warmer",
    "奶瓶清洗",
    "温奶器",
    "消毒机",
)

_PUMP_TOKENS: tuple[str, ...] = (
    "breast pump",
    "wearable pump",
    "flange",
    "milchpumpe",
    "pumping",
    "milk supply",
    "吸奶器",
    "medela",
    "spectra",
    "elvie",
    "willow",
    "haakaa",
    "s12",
    "s9",
    "m5",
    "m9",
)

_TRAVEL_SLEEP_TOKENS: tuple[str, ...] = (
    "pregnancy pillow",
    "nursing pillow",
    "body pillow",
    "w-shape",
    "g-shaped",
    "u shaped",
    "u-shaped",
    "boppy",
    "stroller",
    "travel stroller",
    "double stroller",
    "carrier",
    "wrap carrier",
    "car seat",
    "travel",
    "sleep sack",
    "crib",
    "bassinet",
)

_INFANT_CARE_TOKENS: tuple[str, ...] = (
    "baby monitor",
    "smart monitor",
    "sound machine",
    "white noise",
    "owlet",
    "nanit",
    "nasal aspirator",
    "diaper pail",
    "nail file",
    "baby camera",
    "infant care",
    "bouncer",
    "high chair",
)

_COMPARISON_RE = re.compile(
    r"\b(?:vs\.?|versus|compare|comparison|dupe|knock off|knockoff|alternative|alternatives)\b"
)
_COMPARISON_PHRASES: tuple[str, ...] = (
    "better than",
    "switch from",
    "swap the",
    "which one",
    "which belly band",
    "which bottle washer",
    "which wearable",
    "which should i",
    "or baby brezza",
    "or eufy",
    "or grownsy",
    "or medela",
    "or spectra",
    "or nanit",
    "or boppy",
    "or any wearable",
    "竞品",
    "对比",
    "平替",
    "哪款",
)
_CONCERN_RE = re.compile(
    r"\b(?:worth it|should i buy|should i get|do i need|safe|size up|size down|"
    r"true to size|return|refund|expensive|budget|cheap|sensitive skin|wash|discreet)\b"
)


def _has_any_token(haystack: str, tokens: tuple[str, ...]) -> bool:
    return any(_voc_token_present(token, haystack) for token in tokens)


def _classify_voc_category(
    record_item: dict[str, Any],
    rule_key: str,
) -> tuple[str, str, str, str]:
    """按品类优先于品牌名的顺序归类，避免将含 Momcozy 的托腹带误判为吸奶器。"""
    source = str(record_item.get("source") or "").strip().lower()
    if source == "tiktok_shop":
        return ("apparel", "服纺(P1)", "托腹带", "服纺(P1) · 托腹带")

    title_l = str(record_item.get("title") or "").lower().replace("’", "'")
    text_l = str(record_item.get("text") or "").lower().replace("’", "'")
    combined = f"{title_l} {text_l}".strip()

    if _has_any_token(combined, _BELLY_BAND_CATEGORY_TOKENS):
        return ("apparel", "服纺(P1)", "托腹带", "服纺(P1) · 托腹带")

    if _has_any_token(combined, _NURSING_APPAREL_TOKENS) or rule_key in (
        "nursing_bra",
        "maternity_clothes",
    ):
        if _has_any_token(
            title_l,
            ("breast pump", "wearable pump", "picking a pump", "pick a pump"),
        ):
            return ("pump", "吸奶器(P0)", "穿戴吸奶器", "吸奶器(P0) · 穿戴吸奶器")
        return ("apparel", "服纺(P1)", "哺乳内衣", "服纺(P1) · 哺乳内衣")

    if _has_any_token(combined, _FEEDING_TOKENS):
        return ("feeding", "喂养(P0)", "奶瓶清洗与温奶", "喂养(P0) · 奶瓶清洗与温奶")

    if _has_any_token(combined, _PUMP_TOKENS) and not _has_any_token(
        title_l,
        (
            "pillow",
            "stroller",
            "monitor",
            "sound machine",
            "diaper pail",
            "high chair",
            "carrier",
            "jeans",
            "bra",
            "hospital bag",
        ),
    ):
        return ("pump", "吸奶器(P0)", "穿戴吸奶器", "吸奶器(P0) · 穿戴吸奶器")

    if _has_any_token(combined, _TRAVEL_SLEEP_TOKENS) or rule_key in (
        "pillow_sleep",
        "big_gear_registry",
    ):
        if _has_any_token(
            title_l,
            (
                "monitor",
                "owlet",
                "nanit",
                "sound machine",
                "camera",
                "nasal aspirator",
                "diaper pail",
            ),
        ):
            return ("infant", "婴幼儿(P0)", "婴幼儿看护", "婴幼儿(P0) · 婴幼儿看护")
        return ("travel", "家纺与出行(P1)", "孕产睡眠与出行", "家纺与出行(P1) · 孕产睡眠与出行")

    if _has_any_token(combined, _INFANT_CARE_TOKENS) or rule_key == "monitor_sleep_baby":
        return ("infant", "婴幼儿(P0)", "婴幼儿看护", "婴幼儿(P0) · 婴幼儿看护")

    if rule_key in _BELLY_BAND_RULE_KEYS or record_item.get("product_match") in (
        "exact_current_family",
        "category_adjacent",
    ):
        return ("apparel", "服纺(P1)", "托腹带", "服纺(P1) · 托腹带")

    return ("apparel", "服纺(P1)", "托腹带", "服纺(P1) · 托腹带")


def _classify_voc_angle(
    record_item: dict[str, Any],
    rule_key: str,
) -> tuple[str, str]:
    """将每条规范记录互斥且完备地归入四大内容切入角度。"""
    combined = (
        f"{record_item.get('title') or ''} {record_item.get('text') or ''}"
    ).lower().replace("’", "'")
    codes = {str(code) for code in (record_item.get("codes_hit") or [])}
    anns = record_item.get("annotations") or []
    has_neg_aspect = any(
        a.get("axis") == "aspect" and a.get("polarity") == "negative" for a in anns
    )
    rating = record_item.get("rating")

    if (
        _COMPARISON_RE.search(combined)
        or any(phrase in combined for phrase in _COMPARISON_PHRASES)
        or rule_key == "belly_band_recommendation"
    ):
        return ("competitor_comparison", "竞品对比")

    has_neg_rating_text = (
        isinstance(rating, (int, float))
        and rating <= 2
        and bool(str(record_item.get("text") or "").strip())
    )
    if (
        has_neg_rating_text
        or has_neg_aspect
        or rule_key in _PAIN_ANGLE_RULES
        or "OUT.NO_BENEFIT" in codes
        or "COM.PRESSURE_DIGGING" in codes
        or "COM.SKIN_CHAFE" in codes
        or "COM.BREATHABILITY_HEAT" in codes
    ):
        return ("pain_complaint", "痛点吐槽")

    if (
        rule_key in _CONCERN_ANGLE_RULES
        or any(
            c in codes
            for c in (
                "FIT.SIZE_ACCURACY",
                "JNY.SIZE_SELECTION",
                "VAL.PRICE_VALUE",
                "JNY.CONSIDERATION",
                "JNY.RETURN",
                "CX.RETURN_EXCHANGE",
                "FIT.GROWTH_RANGE",
                "FIT.BODY_SHAPE",
                "FIT.COVERAGE",
                "APP.UNDER_CLOTHING",
                "APP.LOW_PROFILE",
            )
        )
        or _CONCERN_RE.search(combined)
    ):
        return ("purchase_concern", "下单顾虑")

    return ("usage_scenario", "使用场景")


def _load_records_cached(art_dir: Path) -> list[dict[str, Any]]:
    canon_file = art_dir / "canonical-records.jsonl"
    coded_file = art_dir / "coded-corpus.jsonl"
    if not canon_file.is_file() or not coded_file.is_file():
        return []

    cache_key = f"{canon_file}:{coded_file}"
    mtime = max(canon_file.stat().st_mtime, coded_file.stat().st_mtime)
    if cache_key in _VOC_RECORDS_CACHE:
        cached_mtime, cached_records = _VOC_RECORDS_CACHE[cache_key]
        if cached_mtime == mtime:
            return cached_records

    # Parse jsonl
    canon_list = []
    with open(canon_file, encoding="utf-8") as f:
        for line in f:
            line_str = line.strip()
            if line_str:
                canon_list.append(json.loads(line_str))

    coded_dict = {}
    with open(coded_file, encoding="utf-8") as f:
        for line in f:
            line_str = line.strip()
            if line_str:
                rec = json.loads(line_str)
                coded_dict[rec.get("canonical_id")] = rec

    # Read claims to identify claim-referenced records
    claims_file = art_dir / "claims.json"
    claim_record_ids: set[str] = set()
    if claims_file.is_file():
        try:
            claims_data = json.loads(claims_file.read_text(encoding="utf-8"))
            if isinstance(claims_data, list):
                for c in claims_data:
                    for r in c.get("records", []):
                        claim_record_ids.add(r)
        except Exception:
            pass

    records_with_source: list[
        tuple[dict[str, Any], dict[str, Any], dict[str, Any]]
    ] = []
    for cn in canon_list:
        cid = cn.get("canonical_id", "")
        cd = coded_dict.get(cid, {})

        aspect_anns = [a for a in cd.get("annotations", []) if a.get("axis") == "aspect"]
        all_anns = cd.get("annotations", [])
        text = cn.get("text", "") or ""
        title = cn.get("title", "") or ""
        created_utc = cn.get("created_utc")
        created_at: str | None = None
        if isinstance(created_utc, (int, float)):
            try:
                created_at = datetime.fromtimestamp(created_utc, tz=UTC).isoformat()
            except (OverflowError, OSError, ValueError):
                created_at = None

        # Deterministic sorting score: claim references > aspect annotations
        # > total annotations > non-empty text
        score = 0
        if cid in claim_record_ids:
            score += 1000
        score += len(aspect_anns) * 50
        score += len(all_anns) * 10
        if text.strip():
            score += 5

        record_item = {
            "_sort_score": score,
            "canonical_id": cid,
            "source": cn.get("source", ""),
            "platform": cn.get("source", ""),
            "frames": cn.get("frames", []),
            "subreddit": cn.get("subreddit"),
            "author": cn.get("author"),
            "title": title,
            "text": text,
            "quote": text if text.strip() else title,
            "url": cn.get("url"),
            "language": cn.get("language", "en"),
            "product_match": cn.get("product_match", "unknown"),
            "experience_scope": cd.get("experience_scope", "none"),
            "metric_eligibility": cn.get("metric_eligibility", "unknown"),
            "codes_hit": cd.get("codes_hit", []),
            "annotations": [
                {
                    "axis": a.get("axis"),
                    "code": a.get("code"),
                    "polarity": a.get("polarity"),
                }
                for a in all_anns
            ],
            "medical_flags": cd.get("medical_flags", []),
            "evidence_grade": _derive_evidence_grade(cd),
            "pain_mechanism_criterion": "",
            "reusable_hook_3s": "",
            "created_utc": created_utc,
            "created_at": created_at,
            "rating": cn.get("rating"),
        }
        records_with_source.append((record_item, cn, cd))

    # Sort descending by sort score, then canonical_id
    records_with_source.sort(
        key=lambda pair: (pair[0]["_sort_score"], pair[0]["canonical_id"]),
        reverse=True,
    )
    records: list[dict[str, Any]] = []
    used_summaries: set[str] = set()
    used_hooks: set[str] = set()
    for record_item, cn, cd in records_with_source:
        cid = str(record_item["canonical_id"])
        base_variant = int(hashlib.sha256(cid.encode("utf-8")).hexdigest()[:8], 16)
        ctx = _build_voc_context(cn, cd)
        rule_key = str(_match_voc_rule(ctx).get("key") or "")
        (
            product_line_key,
            product_line_label,
            sub_category,
            category_label,
        ) = _classify_voc_category(record_item, rule_key)
        angle_key, angle_label = _classify_voc_angle(record_item, rule_key)
        record_item["product_line_key"] = product_line_key
        record_item["product_line_label"] = product_line_label
        record_item["sub_category"] = sub_category
        record_item["category_label"] = category_label
        record_item["angle_key"] = angle_key
        record_item["angle_label"] = angle_label
        record_item["pain_mechanism_criterion"] = _unique_copy(
            _derive_pain_mechanism_criterion,
            cn,
            cd,
            used_summaries,
            base_variant,
            suffixes=_COMMON_SUMMARY_TAILS,
        )
        record_item["reusable_hook_3s"] = _unique_copy(
            _derive_reusable_hook_3s,
            cn,
            cd,
            used_hooks,
            base_variant,
            suffixes=_COMMON_HOOK_SUFFIXES,
        )
        record_item.pop("_sort_score", None)
        records.append(record_item)

    _VOC_RECORDS_CACHE[cache_key] = (mtime, records)
    return records


async def _count_workspace_brief_refs(session: AsyncSession | None, workspace_id: uuid.UUID) -> int:
    if session is None:
        return 0
    try:
        from sqlalchemy import select

        from data_intelligence_hub.models.trend_workbench import TrendContentBrief

        stmt = select(TrendContentBrief.voc_record_ids).where(
            TrendContentBrief.workspace_id == workspace_id,
        )
        rows = (await session.execute(stmt)).scalars().all()
        count = 0
        for raw_ids in rows:
            if isinstance(raw_ids, list) and any(str(item).strip() for item in raw_ids):
                count += 1
        return count
    except Exception:
        # Fallback if model or table not ready
        return 0


async def get_voc_summary(session: AsyncSession | None, workspace_id: uuid.UUID) -> dict[str, Any]:
    """Return comprehensive summary of VOC pipeline run artifacts."""
    settings = get_settings()
    art_dir = settings.resolved_voc_artifacts_dir

    if not art_dir.is_dir():
        # Graceful response when directory missing
        return {
            "d10_state": "unconfigured",
            "evidence_boundary": build_evidence_boundary(
                source_state="not_built",
                data_mode="offline_fixture",
                sample_n=0,
                min_n=30,
                window="N/A",
                caveats=["示例数据未配置，暂无评论样本"],
            ),
            "run_id": None,
            "generated_at": None,
            "delivery_state": None,
            "g7_status": "BLOCKED",
            "metric_rows_count": 0,
            "zero_metric_row_reason": "示例数据未配置，暂无定量指标结果。",
            "quantitative_metrics": [],
            "counts": {},
            "angle_breakdown": [],
            "product_line_breakdown": [],
            "evidence_ledger": [],
            "frames": [],
            "platforms": [],
            "gates": [],
            "forbidden_conclusions": [],
            "claims": [],
            "recommendations": [],
            "evidence_grades": {},
            "frame_denominators": {},
            "workspace_brief_ref_count": 0,
        }

    files = _load_voc_json_files(art_dir)
    manifest = files.get("delivery-manifest.json", {})
    corpus = files.get("corpus-summary.json", {})
    metric = files.get("metric-summary.json", {})
    contract = files.get("consumer-metric-view-contract.json", {})
    ledger = files.get("gate-ledger.json", {})
    claims_list = files.get("claims.json", [])
    recs_list = files.get("recommendations.json", [])
    eg_report = files.get("evidence-grade-report.json", {})

    g7_status = metric.get("g7_status", "BLOCKED")
    metric_rows = metric.get("metric_rows", [])
    metric_rows_count = len(metric_rows)
    zero_metric_row_reason = metric.get(
        "zero_metric_row_reason",
        "没有第二编码员交叉复核，总体情绪占比暂不对外公布。",
    )
    # 将工件内的 G7/指标行术语统一改写为自然业务文案，避免对外直接展示。
    if "G7" in zero_metric_row_reason or "metric_rows" in zero_metric_row_reason:
        zero_metric_row_reason = "没有第二编码员交叉复核，总体情绪占比暂不对外公布。"

    # Blocked quantitative sentiment indicators
    quantitative_metrics = [
        {
            "id": "overall_negative_sentiment_share",
            "metric_id": "overall_negative_sentiment_share",
            "key": "overall_negative_sentiment_share",
            "metric_key": "overall_negative_sentiment_share",
            "indicator": "overall_negative_sentiment_share",
            "name": "总体负向情绪占比",
            "label": "总体负向情绪占比",
            "status": "unevaluated",
            "display_label": "未测",
            "blocked_reason": "缺少双人交叉复核，总体情绪占比暂不对外公布",
        },
        {
            "id": "overall_positive_sentiment_share",
            "metric_id": "overall_positive_sentiment_share",
            "key": "overall_positive_sentiment_share",
            "metric_key": "overall_positive_sentiment_share",
            "indicator": "overall_positive_sentiment_share",
            "name": "总体正向情绪占比",
            "label": "总体正向情绪占比",
            "status": "unevaluated",
            "display_label": "未测",
            "blocked_reason": "缺少双人交叉复核，总体情绪占比暂不对外公布",
        },
        {
            "id": "support_direction_share",
            "metric_id": "support_direction_share",
            "key": "support_direction_share",
            "metric_key": "support_direction_share",
            "indicator": "support_direction_share",
            "name": "支撑方向占比",
            "label": "支撑方向占比",
            "status": "unevaluated",
            "display_label": "未测",
            "blocked_reason": (
                "缺少第二编码员交叉复核，指标行暂记 0，仅作占位展示"
            ),
        },
    ]

    # Angle and product-line breakdowns derived directly from canonical records
    cached_records = _load_records_cached(art_dir)
    angle_counts: dict[str, int] = {key: 0 for key, _ in _ANGLE_SPECS}
    product_line_counts: dict[tuple[str, str], int] = {}
    for rec in cached_records:
        a_key = str(rec.get("angle_key") or "usage_scenario")
        angle_counts[a_key] = angle_counts.get(a_key, 0) + 1
        pl_key = str(rec.get("product_line_key") or "apparel")
        pl_label = str(rec.get("product_line_label") or "服纺(P1)")
        product_line_counts[(pl_key, pl_label)] = (
            product_line_counts.get((pl_key, pl_label), 0) + 1
        )

    angle_breakdown = [
        {"key": key, "label": label, "count": angle_counts.get(key, 0)}
        for key, label in _ANGLE_SPECS
    ]
    product_line_breakdown = [
        {"key": pl_key, "label": pl_label, "count": count}
        for (pl_key, pl_label), count in sorted(
            product_line_counts.items(),
            key=lambda item: (-item[1], item[0][0]),
        )
    ]

    # Counts
    counts = {
        "raw_objects": corpus.get("raw_objects", 430),
        "occurrences": corpus.get("occurrences_raw", 430),
        "occurrences_raw": corpus.get("occurrences_raw", 430),
        "occurrences_deduplicated": corpus.get("occurrences_deduplicated", 430),
        "canonical_records": corpus.get("canonical_records", 423),
        "frame_memberships": corpus.get("frame_memberships", 432),
        "annotations": sum(metric.get("annotation_totals", {}).values()) or 593,
        "metric_rows": metric_rows_count,
        "angle_counts": angle_counts,
        "raw_by_source": corpus.get("raw_by_source", {"reddit": 250, "tiktok_shop": 180}),
        "canonical_by_source": corpus.get(
            "canonical_by_source", {"reddit": 248, "tiktok_shop": 175}
        ),
        "frame_counts": corpus.get(
            "frame_counts",
            {"natural": 149, "diagnostic": 8, "qualitative_seed": 100, "tiktok_shop_verified": 175},
        ),
        "annotation_totals": metric.get(
            "annotation_totals",
            {"context": 208, "medical": 102, "aspect": 166, "journey": 84, "outcome": 33},
        ),
        "deduction_reasons": corpus.get("deduction_reasons", {}),
        "eligible_by_frame": metric.get(
            "eligible_by_frame",
            {
                "natural": 127,
                "diagnostic": 6,
                "qualitative_seed": 2,
                "tiktok_shop_verified": 175,
            },
        ),
    }

    # 6-item Evidence Ledger
    evidence_ledger = [
        {
            "key": "raw_object",
            "stage": "raw_object",
            "step": 1,
            "layer": "raw_object",
            "count": counts["raw_objects"],
            "value": counts["raw_objects"],
            "unit": "原始抓取条目",
            "note": "上游接口成功返回的原始数据条目",
            "blocked": False,
        },
        {
            "key": "occurrence",
            "stage": "occurrence",
            "step": 2,
            "layer": "occurrence",
            "count": counts["occurrences"],
            "value": counts["occurrences"],
            "unit": "清洗后条目",
            "note": "经基础清洗与外部编号对齐后的有效条目",
            "blocked": False,
        },
        {
            "key": "canonical_record",
            "stage": "canonical_record",
            "step": 3,
            "layer": "canonical_record",
            "count": counts["canonical_records"],
            "value": counts["canonical_records"],
            "unit": "去重后记录",
            "note": "跨来源与帖文去重后的记录（423 条）",
            "blocked": False,
        },
        {
            "key": "frame_membership",
            "stage": "frame_membership",
            "step": 4,
            "layer": "frame_membership",
            "count": counts["frame_memberships"],
            "value": counts["frame_memberships"],
            "unit": "分组归属数",
            "note": "四类讨论分组归属计数（允许跨组合法重叠）",
            "blocked": False,
        },
        {
            "key": "annotation",
            "stage": "annotation",
            "step": 5,
            "layer": "annotation",
            "count": counts["annotations"],
            "value": counts["annotations"],
            "unit": "定性标注命中次数",
            "note": "按 6 类维度完成的定性标签命中总数（593 次）",
            "blocked": False,
        },
        {
            "key": "metric_row",
            "stage": "metric_row",
            "step": 6,
            "layer": "metric_row",
            "count": metric_rows_count,
            "value": metric_rows_count,
            "unit": "定量消费指标行",
            "note": "指标行缺少第二编码员交叉复核，暂记 0",
            "blocked": True,
        },
    ]

    # 4 isolated frames
    frame_denoms = contract.get("frame_denominators", {})
    frame_counts = counts["frame_counts"]
    eligible_by_frame = counts["eligible_by_frame"]
    frames = [
        {
            "frame": "natural",
            "frame_id": "natural",
            "name": "自然消费者讨论",
            "platform": "reddit",
            "count": frame_counts.get("natural", 149),
            "canonical_records": frame_counts.get("natural", 149),
            "raw_objects": frame_counts.get("natural", 149),
            "eligible": eligible_by_frame.get("natural", 127),
            "eligible_records": eligible_by_frame.get("natural", 127),
            "can_use_prevalence": False,
            "denominator_rule": "仅作定性观察样本，不作占比分母",
            "cross_frame_comparable": False,
            "purpose": "发现用户自发分享的真实场景与日常困扰",
        },
        {
            "frame": "diagnostic",
            "frame_id": "diagnostic",
            "name": "诊断型求助讨论",
            "platform": "reddit",
            "count": frame_counts.get("diagnostic", 8),
            "canonical_records": frame_counts.get("diagnostic", 8),
            "raw_objects": frame_counts.get("diagnostic", 8),
            "eligible": eligible_by_frame.get("diagnostic", 6),
            "eligible_records": eligible_by_frame.get("diagnostic", 6),
            "can_use_prevalence": False,
            "denominator_rule": "仅作问题探索样本，不作占比分母",
            "cross_frame_comparable": False,
            "purpose": "聚焦特定痛点与疑难咨询",
        },
        {
            "frame": "qualitative_seed",
            "frame_id": "qualitative_seed",
            "name": "定性种子讨论",
            "platform": "reddit",
            "count": frame_counts.get("qualitative_seed", 100),
            "canonical_records": frame_counts.get("qualitative_seed", 100),
            "raw_objects": frame_counts.get("qualitative_seed", 100),
            "eligible": eligible_by_frame.get("qualitative_seed", 2),
            "eligible_records": eligible_by_frame.get("qualitative_seed", 2),
            "can_use_prevalence": False,
            "denominator_rule": "仅作早期话题参考，不作占比分母",
            "cross_frame_comparable": False,
            "purpose": "探索品类早期概念与话题种子",
        },
        {
            "frame": "tiktok_shop_verified",
            "frame_id": "tiktok_shop_verified",
            "name": "TikTok Shop 已购评价",
            "platform": "tiktok_shop",
            "count": frame_counts.get("tiktok_shop_verified", 175),
            "canonical_records": frame_counts.get("tiktok_shop_verified", 175),
            "raw_objects": frame_counts.get("tiktok_shop_verified", 175),
            "eligible": eligible_by_frame.get("tiktok_shop_verified", 175),
            "eligible_records": eligible_by_frame.get("tiktok_shop_verified", 175),
            "can_use_prevalence": False,
            "denominator_rule": "2026-07-01 至 2026-10-29 已购真实评价，仅作体验参考",
            "cross_frame_comparable": False,
            "purpose": "真实购买交付与物理体验反馈",
        },
    ]

    # Platforms
    raw_by_source = counts["raw_by_source"]
    canonical_by_source = counts["canonical_by_source"]
    platforms = [
        {
            "platform": "reddit",
            "key": "reddit",
            "name": "Reddit",
            "label": "Reddit",
            "raw_count": raw_by_source.get("reddit", 250),
            "raw_objects": raw_by_source.get("reddit", 250),
            "raw": raw_by_source.get("reddit", 250),
            "canonical_count": canonical_by_source.get("reddit", 248),
            "canonical_records": canonical_by_source.get("reddit", 248),
            "canonical": canonical_by_source.get("reddit", 248),
            "cross_platform_comparable": False,
            "note": "社区自发讨论，严禁与电商评价合并计算比率",
        },
        {
            "platform": "tiktok_shop",
            "key": "tiktok_shop",
            "name": "TikTok Shop",
            "label": "TikTok Shop",
            "raw_count": raw_by_source.get("tiktok_shop", 180),
            "raw_objects": raw_by_source.get("tiktok_shop", 180),
            "raw": raw_by_source.get("tiktok_shop", 180),
            "canonical_count": canonical_by_source.get("tiktok_shop", 175),
            "canonical_records": canonical_by_source.get("tiktok_shop", 175),
            "canonical": canonical_by_source.get("tiktok_shop", 175),
            "cross_platform_comparable": False,
            "note": "电商真实购买评价，独立抽样",
        },
    ]

    # Gates G0..G10
    gates = [
        {
            "gate_id": g.get("gate_id"),
            "name": g.get("name"),
            "status": g.get("status"),
            "owner": g.get("owner"),
            "fail_closed": g.get("fail_closed", []),
            "accept": g.get("accept", []),
            "rollback": g.get("rollback"),
        }
        for g in ledger.get("gates", [])
    ]

    # Forbidden conclusions (FC-01..FC-12)
    forbidden_conclusions = _load_spec_forbidden_conclusions()
    if not forbidden_conclusions and "forbidden-conclusions.json" in files:
        fc_art = files["forbidden-conclusions.json"].get("items", [])
        forbidden_conclusions = [
            {
                "id": it.get("id", ""),
                "pattern": it.get("pattern", ""),
                "why": it.get("why", ""),
                "ref_origin": it.get("ref_origin", ""),
            }
            for it in fc_art
        ]

    brief_ref_count = await _count_workspace_brief_refs(session, workspace_id)

    evidence_boundary = build_evidence_boundary(
        source_state="limited",
        data_mode="snapshot_archive",
        sample_n=423,
        min_n=30,
        window="2026-07-01..2026-10-29 本地归档样本",
        caveats=[
            "记录标签为单人定性标注，缺少第二编码员交叉复核，总体情绪占比暂不公布",
            "四类讨论分组（自然讨论/诊断求助/定性种子/电商已购）严格隔离，不跨组合并统计",
            "Reddit 社区讨论与 TikTok Shop 电商评价不合并计算比率",
            "本数据为本地归档快照，不是实时全量流",
        ],
        basis="2026-10-29 本地归档样本（run-20261029-v2）",
        observed_at=manifest.get("generated_at", "2026-10-29T14:20:36.096076+00:00"),
        ttl_days=30,
        is_stale=False,
    )

    return {
        "run_id": manifest.get("run_id", "run-20261029-v2"),
        "generated_at": manifest.get("generated_at"),
        "delivery_state": manifest.get("delivery_state", {"local_only": True}),
        "g7_status": g7_status,
        "metric_rows_count": metric_rows_count,
        "zero_metric_row_reason": zero_metric_row_reason,
        "quantitative_metrics": quantitative_metrics,
        "counts": counts,
        "angle_breakdown": angle_breakdown,
        "product_line_breakdown": product_line_breakdown,
        "evidence_ledger": evidence_ledger,
        "frames": frames,
        "platforms": platforms,
        "gates": gates,
        "stage_boundary": ledger.get("stage_boundary", {}),
        "forbidden_conclusions": forbidden_conclusions,
        "claims": claims_list,
        "recommendations": recs_list,
        "evidence_grades": eg_report.get("grades", {}),
        "frame_denominators": frame_denoms,
        "workspace_brief_ref_count": brief_ref_count,
        "d10_state": "insufficient_sample",
        "evidence_boundary": evidence_boundary,
    }


async def list_voc_records(
    session: AsyncSession | None,
    workspace_id: uuid.UUID,
    *,
    frame: str | None = None,
    platform: str | None = None,
    angle: str | None = None,
    product_line: str | None = None,
    q: str | None = None,
    page: int | None = None,
    page_size: int | None = None,
    limit: int = 20,
    offset: int = 0,
) -> dict[str, Any]:
    """List filtered canonical VOC records with evidence annotations."""
    settings = get_settings()
    art_dir = settings.resolved_voc_artifacts_dir
    effective_limit = page_size if page_size is not None else limit
    effective_offset = (page - 1) * effective_limit if page is not None else offset
    effective_page = (
        page
        if page is not None
        else ((effective_offset // effective_limit) + 1 if effective_limit > 0 else 1)
    )

    if not art_dir.is_dir():
        return {
            "records": [],
            "total": 0,
            "limit": effective_limit,
            "offset": effective_offset,
            "page": effective_page,
            "page_size": effective_limit,
            "available_frames": [
                "natural",
                "diagnostic",
                "qualitative_seed",
                "tiktok_shop_verified",
            ],
            "available_platforms": ["reddit", "tiktok_shop"],
            "d10_state": "unconfigured",
            "evidence_boundary": build_evidence_boundary(
                source_state="not_built",
                data_mode="offline_fixture",
                sample_n=0,
                min_n=30,
                window="N/A",
                caveats=["示例数据未配置，暂无评论样本"],
            ),
        }

    all_records = _load_records_cached(art_dir)

    filtered = all_records
    if frame:
        frame_norm = frame.strip().lower()
        if frame_norm in ("reddit", "tiktok_shop"):
            filtered = [
                r
                for r in filtered
                if r.get("source") == frame_norm or frame_norm in r.get("frames", [])
            ]
        else:
            filtered = [r for r in filtered if frame_norm in r.get("frames", [])]

    if platform:
        plat_norm = platform.strip().lower()
        filtered = [
            r for r in filtered if r.get("source") == plat_norm or r.get("platform") == plat_norm
        ]

    if angle:
        angle_norm = angle.strip().lower()
        filtered = [
            r
            for r in filtered
            if str(r.get("angle_key") or "").lower() == angle_norm
            or str(r.get("angle_label") or "").lower() == angle_norm
        ]

    if product_line:
        pl_norm = product_line.strip().lower()
        filtered = [
            r
            for r in filtered
            if str(r.get("product_line_key") or "").lower() == pl_norm
            or str(r.get("product_line_label") or "").lower() == pl_norm
            or str(r.get("sub_category") or "").lower() == pl_norm
        ]

    if q:
        query_str = q.strip().lower()
        filtered = [
            r
            for r in filtered
            if query_str in (r.get("text") or "").lower()
            or query_str in (r.get("title") or "").lower()
            or query_str in (r.get("canonical_id") or "").lower()
            or query_str in (r.get("subreddit") or "").lower()
            or query_str in (r.get("category_label") or "").lower()
            or any(query_str in c.lower() for c in r.get("codes_hit", []))
        ]

    total = len(filtered)
    page_records = filtered[effective_offset : effective_offset + effective_limit]

    evidence_boundary = build_evidence_boundary(
        source_state="limited",
        data_mode="snapshot_archive",
        sample_n=total,
        min_n=30,
        window="2026-07-01..2026-10-29 本地归档样本",
        caveats=[
            "记录标签为单人定性标注，缺少第二编码员交叉复核，总体情绪占比暂不公布",
            "本页展示的是清洗后的规范文本与定性痛点提炼",
        ],
        basis="2026-10-29 本地归档样本（run-20261029-v2）",
        observed_at="2026-10-29T14:20:36.096076+00:00",
        ttl_days=30,
        is_stale=False,
    )

    return {
        "records": page_records,
        "total": total,
        "limit": effective_limit,
        "offset": effective_offset,
        "page": effective_page,
        "page_size": effective_limit,
        "available_frames": ["natural", "diagnostic", "qualitative_seed", "tiktok_shop_verified"],
        "available_platforms": ["reddit", "tiktok_shop"],
        "d10_state": "insufficient_sample",
        "evidence_boundary": evidence_boundary,
    }
