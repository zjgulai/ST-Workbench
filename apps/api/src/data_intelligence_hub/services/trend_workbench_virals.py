from __future__ import annotations

import json
import logging
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.services.trend_workbench_boundary import build_evidence_boundary

logger = logging.getLogger(__name__)

# Three-act video structure templates customized for families F1..F10
_THREE_ACT_TEMPLATES: dict[str, list[dict[str, Any]]] = {
    "F1": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "建立认知错位与视觉/人设预期反差，阻断快速下滑",
            "visual_direction": "开场展示极具反差感的前后对比或意料之外的尴尬/打脸情境",
            "script_cue": "「你以为当妈之后肚子是这样托的？现实其实是...」",
            "evidence_anchor": (
                "反差反转机制在语料中非万圣节播放中位数达 260 万，有效提升前 3 秒留存率"
            ),
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "揭示反差背后的真实物理困境与解决方案",
            "visual_direction": "动态展示传统做法的问题 vs 科学承托结构，特写力学承托细节",
            "script_cue": "「普通托腹带一坐下就勒肉卷边，但换上人体工学分段承托之后...」",
            "evidence_anchor": "承接用户自发吐槽的卷边与勒肉痛点，完成从反差到产品价值的过渡",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "给出轻松解脱的结局，激发评论区互动与购买诉求",
            "visual_direction": "孕妈轻松站立/散步的释然笑脸，配合清晰的行动号召提示",
            "script_cue": "「卸掉腰部铅球压力的快乐谁懂？链接放左下角了」",
            "evidence_anchor": "转化高意向评论需求，引导合规购买去向",
        },
    ],
    "F2": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "制造信息差悬念与视线遮蔽，激发好奇心",
            "visual_direction": "第一视角 (POV) 遮挡镜头或展示未知包裹/神秘装置，倒计时蓄力",
            "script_cue": "「千万别在孕 6 个月前打开这个盒子，除非你的腰已经...」",
            "evidence_anchor": "悬念揭秘类高可复刻率 40.8%，非万圣播放中位 270 万，适合高收益爆款",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "层层剥开悬念，展示意想不到的减重黑科技",
            "visual_direction": "逐步展示穿戴后的奇妙变化，配合夸张表情或直观的悬吊测试",
            "script_cue": "「看起来只是一条带子，戴上的那一秒整个人被托起来了」",
            "evidence_anchor": "满足评论区求证心理，建立产品功能可信度",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "彻底揭晓答案并提供复刻/获取方式",
            "visual_direction": "给出正面全景与使用前后对比卡片，提示点击查看详情",
            "script_cue": "「想知道具体型号和怎么选码的，看置顶第一条」",
            "evidence_anchor": "对接评论区问出处/求链接核心意图",
        },
    ],
    "F3": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "精准击中孕产身份痛点与脆弱情绪，形成情绪嘴替",
            "visual_direction": "特写孕晚期妈妈疲惫撑腰或艰难起身的真实生活抓拍",
            "script_cue": "「孕 32 周只有自己知道，每走一步腰和耻骨有多酸」",
            "evidence_anchor": "情绪共鸣在非万圣语料播放中位 280 万，位列情绪类最高中位数",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "共情接纳与温暖关怀，引入温柔物理治愈力量",
            "visual_direction": "伴侣或自我关怀的温情穿戴过程，面料亲肤与透气微距",
            "script_cue": "「不要硬扛，给沉甸甸的肚子一个温暖的拥抱和支撑」",
            "evidence_anchor": "对齐母婴群体情感抚慰与真实生理支持双重诉求",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "升华自我犒劳与爱意表达，促成暖心互动",
            "visual_direction": "安稳舒适休息画面，呼吁妈妈们对自己好一点",
            "script_cue": "「转发给你那个正在孕晚期熬日子的好闺蜜/老公吧」",
            "evidence_anchor": "激发自然转发与社交裂变，放大品牌好感度",
        },
    ],
    "F4": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "借势季节节点或家庭节日心智抢跑流量",
            "visual_direction": "结合应季生活场景或节日家庭出游准备，快速切入",
            "script_cue": "「下周带娃出游/换季出行，孕妈包里必须备上的救命好物」",
            "evidence_anchor": "节点借势需剔除万圣节偏态，聚焦常青节日与出行场景",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "展示户外或节日场景下长时间站立走动的承托保障",
            "visual_direction": "在户外、商场、草坪等动态场景中展示自如活动与轻盈体态",
            "script_cue": "「别人走半小时就喊累，你戴着它逛一下午依然轻松」",
            "evidence_anchor": "凸显活动兼容性与稳定性核心特征",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "提醒节前备货或限时出行福利",
            "visual_direction": "整齐打包收纳与随身携带特写，引导节前下单",
            "script_cue": "「趁着假期前赶紧备一条，安心享受亲子时光」",
            "evidence_anchor": "利用时间紧迫感促进决策转化",
        },
    ],
    "F5": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "制造社交货币与互动指令，引发群体归属感",
            "visual_direction": "抛出引起激辩的育儿/孕期行为问句，绿幕或分屏对比",
            "script_cue": "「测测你的孕期忍痛段位！第3条中招的一定要举手」",
            "evidence_anchor": "社交裂变类在非万圣语料中具备 44.0% 高可复刻率",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "展现典型妈妈行为图鉴，强化同类认同",
            "visual_direction": "快速列举 3 种典型孕妈日常神操作，穿插轻松幽默音效",
            "script_cue": "「大家都在偷用的孕期减重偷懒神器，原来是这个」",
            "evidence_anchor": "激发评论区对号入座与互助交流",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "下达明确评论/@好友指令",
            "visual_direction": "定格趣味金句并指引评论区",
            "script_cue": "「@ 你家准爸爸来看看，这就是你最近总喊腰疼的原因」",
            "evidence_anchor": "撬动二次人际传播与商业线索沉淀",
        },
    ],
    "F6": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "用极简实操干货与降门槛承诺锁定收藏",
            "visual_direction": "大字标题居中「新手孕妈必看：3步正确穿戴托腹带指南」",
            "script_cue": "「90% 的人都戴错了！3 个动作让托腹带支撑力翻倍」",
            "evidence_anchor": "教程实用类具备 71.0% 超高可复刻率，是常青带货最高确定性资产",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "标准化 SOP 动作演示，拆解穿戴与调节细节",
            "visual_direction": "慢动作特写：后腰对齐、底腹斜向45度提拉、辅助带微调",
            "script_cue": "「第一步贴合下腰，第二步向上45度托住底腹，第三步收紧侧带」",
            "evidence_anchor": "解决用户自述的穿戴难与松垮问题，提供确定性价值",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "提醒收藏备用并附带选码建议",
            "visual_direction": "总结回顾清单画面，附带尺码对照小贴士",
            "script_cue": "「先收藏防止需要时找不到，尺码选择建议在评论区」",
            "evidence_anchor": "转化高收藏率并引导精准尺寸咨询",
        },
    ],
    "F7": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "利用视觉奇观、高密度卡点或 ASMR 瞬间吸睛",
            "visual_direction": "魔术贴撕拉的爽脆原声 (ASMR) 或微距面料回弹测试",
            "script_cue": "「听听这个魔术贴的咬合声！超强抓力怎么动都不松」",
            "evidence_anchor": "视听感官类在非万圣语料沉淀 117 条视频，视觉冲击力极强",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "高频视听节奏展示产品材质与工艺质感",
            "visual_direction": "踩点快剪：透气孔透光测试、水洗不卷边测试、弹力拉伸测试",
            "script_cue": "「蜂窝透气孔瞬间排汗，加宽鱼骨软胶条完全贴合脊柱」",
            "evidence_anchor": "用直观感官实验代替抽象文字说教",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "丝滑收尾并展示整体高级质感",
            "visual_direction": "整齐叠放或无痕穿搭展示，配合轻快卡点收尾",
            "script_cue": "「夏日无痕透气托腹带，给孕期最舒服的质感体验」",
            "evidence_anchor": "打消闷热与异物感顾虑，促成冲动下单",
        },
    ],
    "F8": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "去滤镜真实记录或专业背书开场，立住可信度",
            "visual_direction": "无美颜原生镜头，物理称重对比或专业理疗师/助产士视角",
            "script_cue": "「实测：带上托腹带后，腰椎受力到底减少了多少斤？」",
            "evidence_anchor": "真实实证类非万圣样本量虽小但具备极高信服力与高收益潜力",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "客观数据与直观力学证据呈现",
            "visual_direction": "拉力计读数变化、孕肚托举位移对比、长时间佩戴真实磨损记录",
            "script_cue": "「用拉力计实测，腹部直接减负近 30%，腰椎压力明显释放」",
            "evidence_anchor": "满足高知高要求用户对力学原理与物理真实性的检验诉求",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "基于实测得出客观中肯选品建议",
            "visual_direction": "总结实测优缺点表格，给出适用人群画像",
            "script_cue": "「孕中晚期、双胎或需要久站的妈妈，实测首选这一款」",
            "evidence_anchor": "建立长期品牌权威度与购买信任",
        },
    ],
    "F9": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "建立第一人称人物任务与日常剧情冲突",
            "visual_direction": "孕妈要在 30 分钟内完成产检、做饭、接大宝等多重任务",
            "script_cue": "「当一个挺着 8 个月肚子的妈妈，今天必须独自挑战这 3 件事」",
            "evidence_anchor": "叙事冲突类将产品无缝植入真实母婴日常挑战中",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "任务推进中的体力危机与托腹带关键助力",
            "visual_direction": "剧情推演中突遇腰酸体力不支，换上承托带后顺利解决困难",
            "script_cue": "「走到一半腰快断了，幸好包里带了它，戴上瞬间满血复活」",
            "evidence_anchor": "场景化展现产品在复杂真实动态下的续航支持",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "挑战完成与暖心感悟，自然种草",
            "visual_direction": "一家人温馨同框或自我犒赏时光，情绪落点饱满",
            "script_cue": "「做坚强的妈妈，也要学会用好工具善待自己」",
            "evidence_anchor": "达成剧情闭环与自然生活方式渗透",
        },
    ],
    "F10": [
        {
            "stage": "00-03s 黄金钩子",
            "goal": "抛出认知盲区、谣言辟谣或争议性观点吸引驻足",
            "visual_direction": "大红叉标贴在传统老旧观念上，主播严肃表情直击盲区",
            "script_cue": "「有人说托腹带会勒到宝宝？今天彻底说清楚这个大误区」",
            "evidence_anchor": "争议猎奇类在语料中有效激发评论区正反方对撞讨论",
        },
        {
            "stage": "03-18s 痛点展开与转折",
            "goal": "科普解剖人体工学结构，科学澄清争议",
            "visual_direction": "结合骨骼图示与分段托举演示，说明力是托在骨盆和后腰而不是肚子上",
            "script_cue": "「科学托腹是从耻骨下方兜住，不仅不压腹部，反而帮子宫减压」",
            "evidence_anchor": "化解用户对安全性的底层顾虑，树立专业标杆",
        },
        {
            "stage": "18-30s 交付与行动转化",
            "goal": "引导理性选品与评论区交流体会",
            "visual_direction": "展示权威设计认证或医用级选材标签",
            "script_cue": "「你孕期听到过最离谱的建议是什么？评论区聊聊」",
            "evidence_anchor": "激活评论区大量真实用户自发讨论与科普裂变",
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


def _load_virals_files(viral_dir: Path, report_dir: Path) -> dict[str, Any]:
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

    return res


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
            status_label = "季节偏态隔离"
            summary_desc = "万圣节极端流量偏态集中，全年选题应剥离季节性噪声，专注常青母婴场景。"
        elif is_high_repl_low_sat:
            status_label = "高可复刻低饱和"
            summary_desc = (
                "兼具高复刻确定性与供需蓝海空间，非万圣中位播放突出，推荐作为下周优先发力方向。"
            )
        elif ro_count >= 2:
            status_label = "红海密集竞争"
            summary_desc = (
                "同质化供给高度集中，建议避开普通模板二创，叠加独特真实痛点或差异化视觉钩子。"
            )
        elif high_share >= 0.55:
            status_label = "高可复刻常青"
            summary_desc = (
                "高可复刻占比领先但非万圣中位播放偏低，"
                "适合以低成本 SOP 稳定产出并叠加强情绪或悬念钩子提效。"
            )
        elif ro_count == 1 or hs_count >= 2:
            status_label = "常青稳健支撑"
            summary_desc = "表现稳健的母婴经典机制，适合配合教程或痛点种草稳定产出。"
        elif wi_count >= 3:
            status_label = "待观察小样本"
            summary_desc = "高潜力细分交叉单元样本量暂不足 (n<8)，建议小成本打样测试验证。"
        else:
            status_label = "常青稳健支撑"
            summary_desc = "表现稳健的母婴经典机制，适合配合教程或痛点种草稳定产出。"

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
    session: AsyncSession | None, workspace_id: uuid.UUID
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
                caveats=["Viral pipeline artifacts not found or unconfigured."],
            ),
            "sample_overview": {},
            "seasonality_warning": {},
            "replicability_stats": {},
            "mechanisms": [],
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
        "title": manifest_data.get("title", "下周拍什么：288 条母婴爆款的选题报告"),
        "summary": manifest_data.get("summary", ""),
        "generated_at": manifest_data.get("generated_at", "2026-10-31T00:00:00Z"),
        "sampling": data_scope.get("sampling", "392 个 hashtag × 43 天，每个 tag 取榜单 top20"),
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
            "语料中万圣节内容占比 22.2%，播放中位数为 320 万，存在明显季节性偏态；"
            "生产分析已将 224 条非万圣节常青视频独立隔离计算。"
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
        window="2026-10-01..2026-10-28（abi_migtest 本地快照）",
        caveats=[
            "非随机全量抽样（392 个母婴 hashtag × 43 天 top20 样本）",
            "包含 22.2% 万圣节偏态，已做非万圣节 (224条) 隔离统计",
            "snapshot_only：数据源尚未接入生产流，generation_available=false",
            "TTL 过期提醒：基于 2026-10-31 快照静态分析",
            "peak_play 为观察期峰值，不代表终身总播放；机制相关性不构成直接因果",
        ],
        basis="insight_pipeline/tiktok_viral",
        observed_at=manifest_data.get("generated_at", "2026-10-31T00:00:00Z"),
        ttl_days=14,
        is_stale=True,
    )

    return {
        "sample_overview": sample_overview,
        "seasonality_warning": seasonality_warning,
        "replicability_stats": repl_data.get("stats", {}),
        "mechanisms": mechanisms,
        "saturation_overview": saturation_overview,
        "theme_motifs": theme_motifs,
        "comment_opportunities": comment_opportunities,
        "comment_intents": comment_intents,
        "archive_report": archive_report,
        "d10_state": "stale",
        "evidence_boundary": evidence_boundary,
    }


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
                caveats=["Viral pipeline artifacts not found or unconfigured."],
            ),
        }

    summary = await get_virals_summary(session, workspace_id)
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

    representative_videos = [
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
            "hook_3s_suggestion": (
                f"结合 {v.get('hashtag', '')} 真实场景，"
                f"前 3 秒以「{v.get('reason', '')[:20]}...」为视觉锚点"
            ),
            "hook_quote": v.get("caption", "")[:80]
            if v.get("caption")
            else f"Trending #{v.get('hashtag', '')}",
        }
        for v in top_videos_raw
    ]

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
                            f"用户在 {ex.get('hashtag')} 视频下高频发问，"
                            f"属于 {c.get('cluster')} 强意图互动"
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
            "resonance_criterion": "语料高赞评论原声：反映广泛母婴人群对该话题的高共鸣反馈",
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
                "shooting_advice": f"【{target_mech.get('name')}】{item['shooting_advice']}",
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
        window="2026-10-01..2026-10-28（abi_migtest 本地快照）",
        caveats=[
            f"本机制族 ({fid}) 样本量基于 288 条母婴爆款库分类映射",
            "三大幕结构与欧洲六国适配为基于真实语料证据的工程推演，实拍需结合具体产品合规复核",
            "引用评论为 abi_migtest 语料库真实无损原声，严禁人工伪造",
        ],
        basis="insight_pipeline/tiktok_viral",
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
