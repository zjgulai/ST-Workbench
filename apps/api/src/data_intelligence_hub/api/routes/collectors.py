"""Collector routes: list registered collectors + platform capability catalog.

Catalog covers representative Actors from the 2026-08-12 Apify exploration
(56 original + 22 new: PR media monitoring + remaining ecommerce/B2B actors),
plus TikHub social endpoints and internal collectors (GitHub, RSS).
Organised into 10 groups:
  tikhub_social   – TikHub REST API (TikTok/Instagram/XHS/YouTube/Reddit/X/Threads/LinkedIn/Lemon8)
  apify_social    – P0 social platforms (Instagram, Facebook, TikTok, YouTube, X, Reddit)
  apify_ecommerce – P0/P1 ecommerce & reviews (Amazon, Walmart, eBay, Etsy, Shopify …)
  apify_google    – Google ecosystem (Search, Maps, Trends, News, AI Overviews …)
  apify_ai_search – AI-native search (ChatGPT, Perplexity, Gemini)
  apify_ads       – Ad intelligence (Meta Ads, Google Ads, TikTok Ads, Snap Ads)
  apify_b2b       – B2B/jobs/content (LinkedIn, Hacker News, Bluesky, Telegram, Indeed …)
  apify_media     – PR media monitoring (Forbes/Consumer Reports/Parents/Babylist …)
  apify_open_web  – Generic web crawling (Website Content Crawler, Web Scraper, RAG)
  github          – GitHub REST API
  rss_web         – RSS / public web snapshots
"""

from __future__ import annotations

import logging
from collections.abc import Mapping

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import text

from data_intelligence_hub.api.deps import SessionDep
from data_intelligence_hub.repositories.collectors import list_collectors
from data_intelligence_hub.schemas.collector import CollectorResponse
from data_intelligence_hub.schemas.collector_catalog import (
    CollectorCatalogEntry,
    CollectorCatalogResponse,
    CollectorEndpointMetadata,
)
from data_intelligence_hub.services.collector_catalog import ensure_collectors_seeded

router = APIRouter(tags=["collectors"])
logger = logging.getLogger(__name__)


def _apply_live_status(
    endpoints: list[CollectorEndpointMetadata],
    statuses: Mapping[str, str],
) -> list[CollectorEndpointMetadata]:
    """Copy endpoints and fill live_status from runtime provider status.

    The static catalog ``status`` is a declaration and is left untouched.
    Endpoints missing from ``statuses`` keep ``live_status=None``.
    """
    return [
        endpoint.model_copy(update={"live_status": statuses[endpoint.endpoint_type]})
        if endpoint.endpoint_type in statuses
        else endpoint
        for endpoint in endpoints
    ]


@router.get("", response_model=list[CollectorResponse])
async def list_collector_items(session: SessionDep) -> list[CollectorResponse]:
    await ensure_collectors_seeded(session)
    collectors = await list_collectors(session)
    return [CollectorResponse.model_validate(collector) for collector in collectors]


@router.get("/catalog", response_model=CollectorCatalogResponse)
async def get_collector_catalog(
    # Optional so the service layer and unit tests can call this catalog
    # without a DB session; FastAPI still injects SessionDep on the route.
    session: SessionDep = None,  # type: ignore[assignment]
) -> CollectorCatalogResponse:
    """Capability catalog: all registered collectors and their endpoints.

    Used by the Console /platforms page to render ability cards.

    ``status`` is the static catalog declaration. ``live_status`` is the
    runtime availability from providers/status, when a session is available.
    """
    tikhub_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_video_search",
            label="TikTok 视频搜索",
            platform="tiktok",
            description="按关键词搜索 TikTok 公开视频，返回视频文案、互动数据和作者信息",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items", "cursor", "sort_type"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_user_posts",
            label="TikTok 账号视频",
            platform="tiktok",
            description="获取指定 TikTok 账号的公开视频列表",
            status="verified",
            required_params=["unique_id"],
            optional_params=["max_items", "max_cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_hashtag_posts",
            label="TikTok 话题视频",
            platform="tiktok",
            description="获取指定话题下的 TikTok 视频列表",
            status="verified",
            required_params=["ch_id"],
            optional_params=["max_items", "cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_instagram_search",
            label="Instagram 关键词搜索",
            platform="instagram",
            description="按关键词搜索 Instagram 公开帖子，返回帖子内容和互动数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_instagram_user_posts",
            label="Instagram 账号帖子",
            platform="instagram",
            description="获取指定 Instagram 账号的公开帖子列表",
            status="verified",
            required_params=["user_id"],
            optional_params=["max_items", "max_id"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_xiaohongshu_search",
            label="小红书笔记搜索",
            platform="xiaohongshu",
            description="按关键词搜索小红书公开笔记，返回笔记标题、内容和互动数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items", "sort_type"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_youtube_search",
            label="YouTube 视频搜索",
            platform="youtube",
            description="按关键词搜索 YouTube 公开视频",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_youtube_channel_videos",
            label="YouTube 频道视频",
            platform="youtube",
            description="获取指定 YouTube 频道的公开视频列表",
            status="verified",
            required_params=["channel_id"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_youtube_video_search",
            label="YouTube 视频搜索 v2",
            platform="youtube",
            description=(
                "按关键词搜索 YouTube 公开视频，走 TikHub web_v2 通用搜索接口。"
                "与 tikhub_youtube_search 同族，接口版本不同。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_reddit_search",
            label="Reddit 关键词搜索",
            platform="reddit",
            description="按关键词搜索 Reddit 公开帖子",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_reddit_subreddit_posts",
            label="Reddit 社区帖子",
            platform="reddit",
            description="获取指定 Subreddit 的公开帖子列表",
            status="verified",
            required_params=["subreddit"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_x_search",
            label="X / Twitter 关键词搜索",
            platform="x",
            description="按关键词搜索 X 公开推文",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_x_user_tweets",
            label="X / Twitter 账号推文",
            platform="x",
            description="获取指定 X 账号的公开推文列表",
            status="verified",
            required_params=["username"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_threads_search",
            label="Threads 关键词搜索",
            platform="threads",
            description="按关键词搜索 Threads 公开帖子，返回帖子内容和互动数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_threads_user_posts",
            label="Threads 账号帖子",
            platform="threads",
            description="获取指定 Threads 账号的公开帖子列表",
            status="verified",
            required_params=["username"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_threads_post_comments",
            label="Threads 帖子评论",
            platform="threads",
            description="获取指定 Threads 帖子的评论列表",
            status="verified",
            required_params=["post_id"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_linkedin_user_posts",
            label="LinkedIn 用户帖子",
            platform="linkedin",
            description="获取指定 LinkedIn 用户的公开帖子列表",
            status="verified",
            required_params=["username"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_linkedin_company_profile",
            label="LinkedIn 企业主页",
            platform="linkedin",
            description="获取指定 LinkedIn 企业的主页信息和动态",
            status="verified",
            required_params=["company_username"],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_linkedin_company_posts",
            label="LinkedIn 企业帖子",
            platform="linkedin",
            description="获取指定 LinkedIn 企业账号的公开帖子列表",
            status="verified",
            required_params=["company_username"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_linkedin_search_jobs",
            label="LinkedIn 职位搜索",
            platform="linkedin",
            description="按关键词和地区搜索 LinkedIn 职位，用于竞品招聘和组织信号分析",
            status="verified",
            required_params=["keyword"],
            optional_params=["location", "max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="job",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_linkedin_job_detail",
            label="LinkedIn 职位详情",
            platform="linkedin",
            description="获取指定 LinkedIn 职位的详细信息：职责、要求、薪资和公司背景",
            status="verified",
            required_params=["job_id"],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="job",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_linkedin_post_comments",
            label="LinkedIn 帖子评论",
            platform="linkedin",
            description="获取指定 LinkedIn 帖子的评论列表，用于行业讨论和 VOC 分析",
            status="verified",
            required_params=["post_urn"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_lemon8_search",
            label="Lemon8 关键词搜索",
            platform="lemon8",
            description="按关键词搜索 Lemon8 公开帖子（字节系母婴/时尚内容平台）",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_lemon8_user_posts",
            label="Lemon8 账号帖子",
            platform="lemon8",
            description="获取指定 Lemon8 账号的公开帖子列表",
            status="verified",
            required_params=["user_id"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_lemon8_trending",
            label="Lemon8 趋势内容",
            platform="lemon8",
            description="获取 Lemon8 平台当前趋势话题和热门帖子",
            status="verified",
            required_params=[],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_ads_search",
            label="TikTok 广告创意搜索",
            platform="tiktok",
            description="按关键词搜索 TikTok 广告库中的在投广告素材",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items", "country_code", "period"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="ad",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_top_ads",
            label="TikTok 热门广告榜单",
            platform="tiktok",
            description="获取 TikTok 广告库热门广告榜单，含曝光量和互动率",
            status="verified",
            required_params=[],
            optional_params=["country_code", "period", "max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="ad",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_shop_products",
            label="TikTok Shop 商品搜索",
            platform="tiktok",
            description="搜索 TikTok Shop 在售商品，返回商品详情、价格和销量数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items", "sort_type"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="product",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_creator_info",
            label="TikTok 达人信息",
            platform="tiktok",
            description="获取 TikTok 达人账号的商业合作资质、粉丝画像和内容表现",
            status="verified",
            required_params=["unique_id"],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_instagram_post_comments",
            label="Instagram 帖子评论",
            platform="instagram",
            description="获取指定 Instagram 帖子的评论列表，用于 VOC 分析",
            status="verified",
            required_params=["shortcode"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_youtube_video_comments",
            label="YouTube 视频评论",
            platform="youtube",
            description="获取指定 YouTube 视频的评论列表，用于产品反馈和 VOC 分析",
            status="verified",
            required_params=["video_id"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_reddit_post_comments",
            label="Reddit 帖子评论",
            platform="reddit",
            description="获取指定 Reddit 帖子的评论列表，用于社区讨论和 VOC 分析",
            status="verified",
            required_params=["post_id"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_live_search",
            label="TikTok 直播搜索",
            platform="tiktok",
            description="按关键词搜索 TikTok 公开直播间，返回直播间信息和主播数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_live_room_detail",
            label="TikTok 直播间详情",
            platform="tiktok",
            description="获取指定 TikTok 直播间的在线人数、商品列表和互动数据",
            status="verified",
            required_params=["room_id"],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_live_user",
            label="TikTok 主播直播间",
            platform="tiktok",
            description="获取指定 TikTok 账号的直播间状态和历史直播数据",
            status="verified",
            required_params=["unique_id"],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_youtube_trending",
            label="YouTube 趋势视频",
            platform="youtube",
            description="获取 YouTube 当前热门趋势视频列表，支持按地区和分类筛选",
            status="verified",
            required_params=[],
            optional_params=["country_code", "category_id"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_reddit_trending",
            label="Reddit 热门帖子",
            platform="reddit",
            description="获取 Reddit 全站或指定频道的热门帖子 Feed",
            status="verified",
            required_params=[],
            optional_params=["subreddit", "max_items", "timeframe"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_x_trending",
            label="X / Twitter 趋势话题",
            platform="x",
            description="获取 X 平台当前热门趋势话题列表",
            status="verified",
            required_params=[],
            optional_params=["country_code"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_user_followers",
            label="TikTok 粉丝列表",
            platform="tiktok",
            description="获取指定 TikTok 账号的粉丝列表，用于达人受众分析",
            status="verified",
            required_params=["unique_id"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_instagram_user_followers",
            label="Instagram 粉丝列表",
            platform="instagram",
            description="获取指定 Instagram 账号的粉丝列表，用于达人网络和受众分析",
            status="verified",
            required_params=["user_id"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_x_user_followers",
            label="X / Twitter 粉丝列表",
            platform="x",
            description="获取指定 X 账号的粉丝列表，用于达人受众和传播网络分析",
            status="verified",
            required_params=["username"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_creator_insights",
            label="TikTok 创作者搜索洞察",
            platform="tiktok",
            description="获取 TikTok 创作者搜索洞察数据：受众搜索行为、关键词流量和内容机会",
            status="verified",
            required_params=["unique_id"],
            optional_params=["time_range"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_creator_insights_trend",
            label="TikTok 创作者洞察趋势",
            platform="tiktok",
            description="获取 TikTok 创作者的历史表现趋势：互动率、曝光量和增长趋势",
            status="verified",
            required_params=["unique_id"],
            optional_params=["time_range"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_creator_account_health",
            label="TikTok 创作者账号健康",
            platform="tiktok",
            description="获取 TikTok 创作者账号健康状态：违规记录、限流风险和合规评分",
            status="verified",
            required_params=["unique_id"],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_ads_detail",
            label="TikTok 广告详情",
            platform="tiktok",
            description="获取指定 TikTok 广告的详细信息：创意内容、投放数据和落地页",
            status="verified",
            required_params=["ad_id"],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="ad",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_ads_keyword_suggest",
            label="TikTok 广告关键词建议",
            platform="tiktok",
            description="获取 TikTok 广告投放关键词建议和搜索量数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["country_code"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="ad",
            method="tikhub",
        ),
        # ── TikTok Phase 1 content endpoints ─────────────────────────────
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_sec_uid",
            label="TikTok 主页链接转 sec_uid",
            platform="tiktok",
            description="把 TikTok 主页 URL 解析为 sec_uid，用于粉丝、作品等需要 sec_uid 的端点",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_user_id",
            label="TikTok 主页链接转 uid",
            platform="tiktok",
            description="把 TikTok 主页 URL 解析为数字 uid，用于 creator_info 等端点",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_identity_by_username",
            label="TikTok 用户名转 uid 与 sec_uid",
            platform="tiktok",
            description="一次返回数字 uid 与 sec_uid，用于身份解析",
            status="verified",
            required_params=["username"],
            optional_params=[],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_video_detail",
            label="TikTok 单视频详情（Web）",
            platform="tiktok",
            description="按视频 ID 获取详情、作者、互动数据和音乐信息",
            status="verified",
            required_params=["item_id"],
            optional_params=["region"],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_user_posts_web",
            label="TikTok 账号作品（Web）",
            platform="tiktok",
            description="按 sec_uid 获取账号作品列表与互动指标",
            status="verified",
            required_params=["sec_user_id"],
            optional_params=["cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_search_web",
            label="TikTok 综合搜索（Web）",
            platform="tiktok",
            description="按关键词搜索公开视频、账号和话题",
            status="verified",
            required_params=["keyword"],
            optional_params=["offset", "search_id"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_comments_app",
            label="TikTok 视频评论（App）",
            platform="tiktok",
            description="获取视频评论，含回复关系、置顶、作者互动和购买意向标记",
            status="verified",
            required_params=["aweme_id"],
            optional_params=["cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_comment_replies_app",
            label="TikTok 评论回复（App）",
            platform="tiktok",
            description="获取指定评论的回复列表，用于回复树",
            status="verified",
            required_params=["item_id", "comment_id"],
            optional_params=["cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_user_profile_web",
            label="TikTok 达人主页（Web）",
            platform="tiktok",
            description="获取达人资料、粉丝数、作品数与认证信息",
            status="verified",
            required_params=["unique_id"],
            optional_params=["sec_user_id"],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_user_fans_web",
            label="TikTok 粉丝列表（Web）",
            platform="tiktok",
            description="按 sec_uid 获取粉丝列表与用户指标",
            status="verified",
            required_params=["sec_user_id"],
            optional_params=["max_cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="account",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_hashtag_detail_app",
            label="TikTok 话题详情（App）",
            platform="tiktok",
            description="按 App ch_id 获取话题详情、视频数和播放量",
            status="verified",
            required_params=["ch_id"],
            optional_params=["region"],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_tag_posts_web",
            label="TikTok 话题作品（Web）",
            platform="tiktok",
            description="按 Web challengeID 获取话题下的视频列表",
            status="verified",
            required_params=["challenge_id"],
            optional_params=["cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_trending_searchwords",
            label="TikTok 每日热搜词",
            platform="tiktok",
            description="获取每日趋势搜索词与类型，用于选题需求",
            status="verified",
            required_params=[],
            optional_params=[],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_music_chart",
            label="TikTok 音乐榜单",
            platform="tiktok",
            description="获取音乐榜单与趋势，用于热歌分析",
            status="verified",
            required_params=[],
            optional_params=["cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_fake_views",
            label="TikTok 假流量检测",
            platform="tiktok",
            description="检测视频虚假流量，返回视频、达人和内容指标与可疑特征",
            status="verified",
            required_params=["item_id"],
            optional_params=["content_category"],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="analytics",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_comment_keywords",
            label="TikTok 评论关键词",
            platform="tiktok",
            description="提取视频评论关键词及代表评论，用于 VOC",
            status="verified",
            required_params=["item_id"],
            optional_params=[],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="analytics",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_ads_trends",
            label="TikTok 热门话题榜（Creative Center）",
            platform="tiktok",
            description="获取 Creative Center 热门话题榜、排名、发布量和播放量",
            status="verified",
            required_params=[],
            optional_params=["period", "country_code", "page"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        # ── TikTok Phase 1 commerce endpoints ────────────────────────────
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_shop_search_v2",
            label="TikTok Shop 商品搜索 V2（美国）",
            platform="tiktok_shop",
            description="按关键词搜索美国 Shop 商品，返回价格、销量、评分、店铺与 SKU",
            status="verified",
            required_params=["search_word"],
            optional_params=["region", "offset", "page_token"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="product",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_shop_hot_products",
            label="TikTok Shop 热卖商品",
            platform="tiktok_shop",
            description="获取东南亚市场热卖商品榜；美国不支持",
            status="verified",
            required_params=[],
            optional_params=["region", "exclude_product_ids"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="product",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_shop_reviews_v2",
            label="TikTok Shop 商品评论 V2",
            platform="tiktok_shop",
            description="按商品 ID 获取评论、评分、图片、验证购买与激励评论标记",
            status="verified",
            required_params=["product_id"],
            optional_params=["region", "page_start", "sort_rule", "filter_type", "filter_value"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="review",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_video_products",
            label="TikTok 视频关联商品",
            platform="tiktok_shop",
            description="按视频 ID 获取关联商品；需要 TIKHUB_TIKTOK_CREATOR_COOKIE",
            status="pending",
            required_params=["item_ids"],
            optional_params=["start_date"],
            cost_hint="~$0.001/次",
            provider="TikHub REST API",
            content_type="product",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_tiktok_creator_showcase",
            label="TikTok 达人橱窗商品",
            platform="tiktok_shop",
            description="获取达人橱窗商品；需要 TIKHUB_TIKTOK_CREATOR_COOKIE",
            status="pending",
            required_params=[],
            optional_params=["offset"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="product",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_douyin_video_search",
            label="抖音视频搜索",
            platform="douyin",
            description="按关键词搜索抖音公开视频，返回视频文案、互动数据和作者信息",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items", "cursor", "sort_type"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_douyin_user_posts",
            label="抖音账号视频",
            platform="douyin",
            description="获取指定抖音账号的公开视频列表",
            status="verified",
            required_params=["sec_user_id"],
            optional_params=["max_items", "max_cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_douyin_hot_search",
            label="抖音热搜榜",
            platform="douyin",
            description="获取抖音实时热搜榜单，含热度值和话题标签",
            status="verified",
            required_params=[],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_douyin_comments",
            label="抖音视频评论",
            platform="douyin",
            description="获取指定抖音视频的评论列表，用于 VOC 分析",
            status="verified",
            required_params=["aweme_id"],
            optional_params=["max_items", "cursor"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_douyin_brand_hot_search",
            label="抖音品牌热搜榜",
            platform="douyin",
            description="获取抖音品牌热搜榜详情，用于品牌声量监测",
            status="verified",
            required_params=[],
            optional_params=[],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="trend",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_bilibili_video_search",
            label="B站视频搜索",
            platform="bilibili",
            description="按关键词搜索 B 站公开视频，返回视频信息和互动数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items", "page"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_bilibili_user_videos",
            label="B站账号视频",
            platform="bilibili",
            description="获取指定 B 站 UP 主的公开投稿视频列表",
            status="verified",
            required_params=["mid"],
            optional_params=["max_items", "page"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_bilibili_comments",
            label="B站视频评论",
            platform="bilibili",
            description="获取指定 B 站视频的评论列表，用于产品反馈和 VOC 分析",
            status="verified",
            required_params=["oid"],
            optional_params=["max_items", "page"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="comment",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_weibo_search",
            label="微博关键词搜索",
            platform="weibo",
            description="按关键词搜索微博公开内容，返回帖子文案和互动数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items", "page"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_weibo_user_posts",
            label="微博账号帖子",
            platform="weibo",
            description="获取指定微博账号的公开帖子列表",
            status="verified",
            required_params=["uid"],
            optional_params=["max_items", "page"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_kuaishou_search",
            label="快手视频搜索",
            platform="kuaishou",
            description="按关键词搜索快手公开视频，返回视频信息和互动数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_kuaishou_user_posts",
            label="快手账号视频",
            platform="kuaishou",
            description="获取指定快手账号的公开视频列表",
            status="verified",
            required_params=["userId"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_wechat_search",
            label="微信公众号搜索",
            platform="wechat",
            description="按关键词搜索微信公众号文章，返回文章标题和摘要",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items", "page"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_wechat_channels_video",
            label="微信视频号视频",
            platform="wechat",
            description="获取指定微信视频号账号的公开视频列表",
            status="verified",
            required_params=["username"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_zhihu_search",
            label="知乎内容搜索",
            platform="zhihu",
            description="按关键词搜索知乎公开内容，含问题、回答和文章",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
        CollectorEndpointMetadata(
            endpoint_type="tikhub_zhihu_question_answers",
            label="知乎问题回答",
            platform="zhihu",
            description="获取指定知乎问题的回答列表，用于行业洞察和 VOC 分析",
            status="verified",
            required_params=["question_id"],
            optional_params=["max_items"],
            cost_hint="~$0.001/条",
            provider="TikHub REST API",
            content_type="post",
            method="tikhub",
        ),
    ]

    # === P0 Social Platforms (Instagram, Facebook, TikTok, YouTube, X, Reddit) ===
    apify_social = [
        CollectorEndpointMetadata(
            endpoint_type="apify_instagram_scraper",
            label="Instagram Scraper",
            platform="instagram",
            description="Instagram 帖子搜索：关键词、话题、账号；支持 Reels / Stories",
            status="verified",
            required_params=["search"],
            optional_params=["resultsLimit", "resultsType"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/instagram-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_instagram_profile_scraper",
            label="Instagram Profile Scraper",
            platform="instagram",
            description="Instagram 账号资料和帖子列表",
            status="verified",
            required_params=["usernames"],
            optional_params=["resultsLimit"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/instagram-profile-scraper)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_instagram_post_scraper",
            label="Instagram Post Scraper",
            platform="instagram",
            description="Instagram 帖子专项：37 字段含赞助标记/合作作者/音乐信息（99.9%）",
            status="verified",
            required_params=["username"],
            optional_params=["resultsLimit", "onlyPostsNewerThan", "dataDetailLevel"],
            cost_hint="$0.0027/条",
            provider="Apify Actor (apify/instagram-post-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_instagram_reel_scraper",
            label="Instagram Reel Scraper",
            platform="instagram",
            description="Instagram Reels 专项：播放/时长/音频，可选字幕（99.9%）",
            status="verified",
            required_params=["username"],
            optional_params=["resultsLimit", "includeTranscript", "skipTrialReels"],
            cost_hint="$0.0027/条",
            provider="Apify Actor (apify/instagram-reel-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_instagram_hashtag_scraper",
            label="Instagram Hashtag Scraper",
            platform="instagram",
            description="Instagram 话题聚合：top/recent 双模式（99.5%）",
            status="verified",
            required_params=["hashtags"],
            optional_params=["resultsType", "resultsLimit"],
            cost_hint="$0.0027/条",
            provider="Apify Actor (apify/instagram-hashtag-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_instagram_comment_scraper",
            label="Instagram Comment Scraper",
            platform="instagram",
            description="Instagram 帖子评论"
            "：正文/点赞/回复数（99.9%；注意是单数 comment 的 actor）",
            status="verified",
            required_params=["directUrls"],
            optional_params=["resultsLimit", "includeNestedComments"],
            cost_hint="$0.0027/条",
            provider="Apify Actor (apify/instagram-comment-scraper)",
            content_type="comment",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_posts_scraper",
            label="Facebook Posts Scraper",
            platform="facebook",
            description="Facebook 公开帖子：页面、群组、用户时间线",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxPosts", "maxPostDate"],
            cost_hint="$0.0017+",
            provider="Apify Actor (apify/facebook-posts-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_comments_scraper",
            label="Facebook Comments Scraper",
            platform="facebook",
            description="Facebook 帖子评论：产品反馈、危机信号",
            status="verified",
            required_params=["startUrls"],
            optional_params=["resultsLimit", "includeNestedComments"],
            cost_hint="$0.0017+",
            provider="Apify Actor (apify/facebook-comments-scraper)",
            content_type="comment",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_groups_scraper",
            label="Facebook Groups Scraper",
            platform="facebook",
            description="Facebook 小组帖子：垂直社区口碑、用户共创讨论（99.7%）",
            status="verified",
            required_params=["startUrls"],
            optional_params=["resultsLimit", "viewOption", "onlyPostsNewerThan"],
            cost_hint="$0.0027/条",
            provider="Apify Actor (apify/facebook-groups-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_pages_scraper",
            label="Facebook Pages Scraper",
            platform="facebook",
            description="Facebook 页面资料：粉丝数/评分/联系方式/创建时间（99.9%）",
            status="verified",
            required_params=["startUrls"],
            optional_params=["resultsLimit"],
            cost_hint="$0.0027/条",
            provider="Apify Actor (apify/facebook-pages-scraper)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_search_scraper",
            label="Facebook Search Scraper",
            platform="facebook",
            description="Facebook 站内搜索：按类目/关键词发现页面，产出喂给帖子采集接力（99.7%）",
            status="verified",
            required_params=["categories"],
            optional_params=["searchType", "resultsLimit", "locations"],
            cost_hint="$0.0027/条",
            provider="Apify Actor (apify/facebook-search-scraper)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_scraper",
            label="TikTok Scraper",
            platform="tiktok",
            description="TikTok 视频搜索：关键词、话题、账号；UGC 趋势监测",
            status="verified",
            required_params=["searchQueries"],
            optional_params=["resultsPerPage", "hashtags", "profiles"],
            cost_hint="$0.5+",
            provider="Apify Actor (clockworks/tiktok-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_comments_scraper",
            label="TikTok Comments Scraper",
            platform="tiktok",
            description="TikTok 视频评论：产品痛点、购买意向",
            status="verified",
            required_params=["postURLs"],
            optional_params=["commentsPerPost", "maxRepliesPerComment"],
            cost_hint="按事件计费",
            provider="Apify Actor (clockworks/tiktok-comments-scraper)",
            content_type="comment",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_youtube_scraper",
            label="YouTube Scraper",
            platform="youtube",
            description="YouTube 视频搜索：测评、教程、竞品视频",
            status="verified",
            required_params=["searchQueries"],
            optional_params=["maxResults", "startUrls", "downloadSubtitles"],
            cost_hint="按事件计费",
            provider="Apify Actor (streamers/youtube-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_youtube_comments_scraper",
            label="YouTube Comments Scraper",
            platform="youtube",
            description="YouTube 评论：产品体验、问题挖掘",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxComments", "sortCommentsBy"],
            cost_hint="$0.5+",
            provider="Apify Actor (streamers/youtube-comments-scraper)",
            content_type="comment",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_x_tweet_scraper",
            label="X / Twitter Scraper",
            platform="x",
            description="X 推文搜索：实时舆情、媒体传播、危机预警",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems", "startUrls", "twitterHandles"],
            cost_hint="按事件计费",
            provider="Apify Actor (apidojo/tweet-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_twitter_user_scraper",
            label="X / Twitter User Scraper",
            platform="x",
            description="X 用户资料与关系：粉丝/关注/推文量；getFollowers 开关按粉丝条计费",
            status="verified",
            required_params=["twitterHandles"],
            optional_params=["maxItems", "startUrls", "getFollowers", "getFollowing"],
            cost_hint="$0.0004/条",
            provider="Apify Actor (apidojo/twitter-user-scraper)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_reddit_scraper",
            label="Reddit Scraper",
            platform="reddit",
            description="Reddit 帖子与评论：真实育儿讨论、竞品口碑",
            status="verified",
            required_params=["searchTerms"],
            optional_params=[
                "maxPostsCount",
                "maxCommentsPerPost",
                "startUrls",
                "subredditUrls",
                "withinCommunity",
            ],
            cost_hint="$0.004/条",
            provider="Apify Actor (harshmaur/reddit-scraper)",
            content_type="post",
            method="apify",
        ),
    ]

    # === P0/P1 E-commerce & Reviews (Amazon, Walmart, Temu, SHEIN, Trustpilot, App Reviews) ===
    apify_ecommerce = [
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_product_scraper",
            label="Amazon Product Scraper",
            platform="amazon",
            description="Amazon 商品详情：价格、库存、变体、Q&A",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems", "country"],
            cost_hint="按事件计费",
            provider="Apify Actor (junglee/Amazon-crawler)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_reviews_scraper",
            label="Amazon Reviews Scraper",
            platform="amazon",
            description="Amazon 商品评价：竞品口碑、痛点挖掘",
            status="verified",
            required_params=["asin"],
            optional_params=["maxReviews", "country"],
            cost_hint="按事件计费",
            provider="Apify Actor (junglee/amazon-reviews-scraper)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_reviews_axesso",
            label="Amazon Reviews (Axesso)",
            platform="amazon",
            description="Amazon 评论主力（99.9% 全类最稳）：服务端评分汇总 + verified/vine 标记",
            status="verified",
            required_params=["input"],
            optional_params=["domainCode", "sortBy", "maxPages"],
            cost_hint="$0.003/条档",
            provider="Apify Actor (axesso_data/amazon-reviews-scraper)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_reviews_extractor",
            label="Amazon Reviews Extractor",
            platform="amazon",
            description="Amazon 评论降级②（⚠️ 2026-10-15 实测恒 0 条"
            "：Amazon 封禁其抓取端点，SUCCEEDED 假象；勿依赖）",
            status="verified",
            required_params=["products"],
            optional_params=["limit", "sort", "stars"],
            cost_hint="$0.003/条档",
            provider="Apify Actor (web_wanderer/amazon-reviews-extractor)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_free_product_scraper",
            label="Amazon Free Product Scraper",
            platform="amazon",
            description="Amazon 商品应急通道（免费额度，87.5%）：主爬虫连续失败时兜底，量大勿用",
            status="verified",
            required_params=["categoryUrls"],
            optional_params=["maxItemsPerStartUrl", "useCaptchaSolver"],
            cost_hint="免费额度",
            provider="Apify Actor (junglee/free-amazon-product-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_walmart_product_scraper",
            label="Walmart Product Scraper",
            platform="walmart",
            description="Walmart 商品详情：价格监测、库存追踪",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="免费",
            provider="Apify Actor (e-commerce/walmart-product-detail-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_walmart_reviews_scraper",
            label="Walmart Reviews Scraper",
            platform="walmart",
            description=(
                "Walmart 商品评价：北美市场反馈。"
                "product_ids 填商品 ID 或商品页 URL，limit 控制抓取的评论页数。"
            ),
            status="verified",
            required_params=["product_ids"],
            optional_params=["limit", "sort", "vp", "reg"],
            cost_hint="按结果计费",
            provider="Apify Actor (web_wanderer/walmart-reviews-scraper)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_temu_products_scraper",
            label="Temu Products Scraper",
            platform="temu",
            description="Temu 商品详情：低价竞品监测",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (amit123/temu-products-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_shein_product_scraper",
            label="SHEIN Product Scraper",
            platform="shein",
            description="SHEIN 商品详情：快时尚竞品监测",
            status="verified",
            required_params=["startUrl"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (shahidirfan/shein-product-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_aliexpress_products_scraper",
            label="AliExpress Products Scraper",
            platform="aliexpress",
            description="AliExpress 商品详情：供应链监测",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (devcake/aliexpress-products-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_shop_scraper",
            label="TikTok Shop Scraper",
            platform="tiktok_shop",
            description="TikTok Shop 商品：直播电商监测",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (clockworks/tiktok-shop-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_shop_creators",
            label="TikTok Shop Creator Commerce",
            platform="tiktok_shop",
            description="按达人 handle 获取带货主页与商业指标",
            status="verified",
            required_params=["username"],
            optional_params=["region"],
            cost_hint="按事件计费",
            provider="Apify Actor (lemur/tiktok-shop-creators)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_shop_product_detail",
            label="TikTok Shop Product Detail",
            platform="tiktok_shop",
            description="TikTok Shop 商品详情（100% 成功率）"
            "：54 字段含 GMV30d/销量/佣金率/库存，电商情报最富单点",
            status="verified",
            required_params=["url"],
            optional_params=["region"],
            cost_hint="$0.002/run 起",
            provider="Apify Actor (pratikdani/tiktok-shop-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_trustpilot_reviews_scraper",
            label="Trustpilot Reviews Scraper",
            platform="trustpilot",
            description="Trustpilot 评价：品牌口碑、竞品对比",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxReviews"],
            cost_hint="$0.5+",
            provider="Apify Actor (memo23/trustpilot-scraper-ppe)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_appstore_reviews_scraper",
            label="Apple App Store Reviews",
            platform="appstore",
            description="App Store 评价：移动应用反馈",
            status="verified",
            required_params=["appId"],
            optional_params=["maxReviews", "country"],
            cost_hint="按事件计费",
            provider="Apify Actor (johnvc/apple-app-store-reviews-api)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_google_play_reviews_scraper",
            label="Google Play Reviews Scraper",
            platform="google_play",
            description="Google Play 应用评价：按 App ID + 语言分页，适合 App VOC 和版本反馈分析",
            status="verified",
            required_params=["appId"],
            optional_params=["maxReviews", "language", "country", "sort"],
            cost_hint="按事件计费",
            provider="Apify Actor (neatrat/google-play-store-reviews-scraper)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_ebay_product_scraper",
            label="eBay Product Scraper",
            platform="ebay",
            description="eBay 商品详情：二手市场价格、竞品库存",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (dtrungtin/ebay-items-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_ebay_sold_listings_scraper",
            label="eBay Sold Listings Scraper",
            platform="ebay",
            description="eBay 成交价搜索：二级市场真实成交价格与竞品价格带分析",
            status="verified",
            required_params=["search"],
            optional_params=["maxItems", "condition", "sortOrder"],
            cost_hint="按事件计费",
            provider="Apify Actor (caffein.dev/ebay-sold-listings)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_etsy_scraper",
            label="Etsy Scraper",
            platform="etsy",
            description="Etsy 商品与评价：手工/母婴品类趋势",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (automation-lab/etsy-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tripadvisor_reviews_scraper",
            label="Tripadvisor Reviews Scraper",
            platform="tripadvisor",
            description="Tripadvisor 评价：旅行相关品类口碑",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxReviews"],
            cost_hint="按事件计费",
            provider="Apify Actor (maxcopell/tripadvisor-reviews)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_booking_scraper",
            label="Booking.com Scraper",
            platform="booking",
            description="Booking.com 酒店评价：差旅相关消费反馈",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxReviews"],
            cost_hint="按事件计费",
            provider="Apify Actor (dtrungtin/booking-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_airbnb_scraper",
            label="Airbnb Scraper",
            platform="airbnb",
            description="Airbnb 房源与评价：旅行消费场景监测",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxListings"],
            cost_hint="按事件计费",
            provider="Apify Actor (dtrungtin/airbnb-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_shopify_scraper",
            label="Shopify Store Scraper",
            platform="shopify",
            description="Shopify 独立站商品和评价：DTC 竞品监测",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (clearpath/shopify-store-leads)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_shopify_store_leads",
            label="Shopify Store Leads (14M 库)",
            platform="shopify",
            description="1400 万店铺存量库检索"
            "：按平台/国家/品类找店，一次出整批线索（100% 成功率）",
            status="verified",
            required_params=["platform"],
            optional_params=["country", "category", "city", "technologies", "page"],
            cost_hint="$0.003/条档",
            provider="Apify Actor (ecommerce_leads/store-leads-14m-e-commerce-leads)",
            content_type="account",
            method="apify",
        ),
    ]

    # === Google Ecosystem (Search, Maps, Trends, News, AI Overviews) ===
    apify_google = [
        CollectorEndpointMetadata(
            endpoint_type="apify_google_search_scraper",
            label="Google Search Scraper",
            platform="google",
            description="Google 搜索结果：SEO 排名、竞品曝光",
            status="verified",
            required_params=["queries"],
            optional_params=["maxPagesPerQuery", "resultsPerPage"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/google-search-scraper)",
            content_type="search",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_google_maps_scraper",
            label="Google Maps Scraper",
            platform="google_maps",
            description="Google Maps 地点：门店信息、联系方式",
            status="verified",
            required_params=["searchStringsArray"],
            optional_params=["maxCrawledPlacesPerSearch"],
            cost_hint="按事件计费",
            provider="Apify Actor (compass/crawler-google-places)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_google_maps_reviews_scraper",
            label="Google Maps Reviews Scraper",
            platform="google_maps",
            description="Google Maps 评价：门店口碑、服务反馈",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxReviews"],
            cost_hint="按事件计费",
            provider="Apify Actor (compass/Google-Maps-Reviews-Scraper)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_google_trends_scraper",
            label="Google Trends Scraper",
            platform="google_trends",
            description="Google Trends 趋势：搜索热度、季节性",
            status="verified",
            required_params=["keyword"],
            optional_params=["mode", "geo", "predefinedTimeframe", "trendingSearchesCountry"],
            cost_hint="$0.004/条",
            provider="Apify Actor (data_xplorer/google-trends-fast-scraper)",
            content_type="trend",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_serp_scraperlink",
            label="Google SERP (ScraperLink)",
            platform="google",
            description="SERP 降级①（99.9%）：只要自然结果列表时的轻量通道",
            status="verified",
            required_params=["keyword"],
            optional_params=["limit", "country", "gl", "hl", "page"],
            cost_hint="$0.0029/搜索",
            provider="Apify Actor (scraperlink/google-search-results-serp-scraper)",
            content_type="search_result",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_google_news_scraper",
            label="Google News Scraper",
            platform="google_news",
            description="Google News 新闻：媒体报道、品牌曝光",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (data_xplorer/google-news-scraper-fast)",
            content_type="news",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_google_ai_overviews_scraper",
            label="Google AI Overviews Scraper",
            platform="google",
            description="Google AI Overviews：AI 生成摘要、来源引用",
            status="verified",
            required_params=["queries"],
            optional_params=["maxQueries"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/google-ai-overviews-scraper)",
            content_type="ai_answer",
            method="apify",
        ),
    ]

    # === AI-native Search (ChatGPT, Perplexity, Gemini) ===
    apify_ai_search = [
        CollectorEndpointMetadata(
            endpoint_type="apify_chatgpt_search_scraper",
            label="ChatGPT Search Scraper",
            platform="chatgpt",
            description="ChatGPT 搜索结果：AI 原生检索",
            status="verified",
            required_params=["queries"],
            optional_params=["maxQueries"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/chatgpt-search-scraper)",
            content_type="ai_answer",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_perplexity_search_scraper",
            label="Perplexity Search Scraper",
            platform="perplexity",
            description="Perplexity 搜索结果：AI 问答引用",
            status="verified",
            required_params=["queries"],
            optional_params=["maxQueries"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/perplexity-search-scraper)",
            content_type="ai_answer",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_gemini_search_scraper",
            label="Gemini Search Scraper",
            platform="gemini",
            description="Gemini 搜索结果：Google AI 检索",
            status="verified",
            required_params=["queries"],
            optional_params=["maxQueries"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/gemini-search-scraper)",
            content_type="ai_answer",
            method="apify",
        ),
    ]

    # === Ad Intelligence (Meta Ads, Google Ads, TikTok Ads, Snap Ads, Pinterest Ads) ===
    apify_ads = [
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_ads_scraper",
            label="Meta Ads Library Scraper",
            platform="facebook_ads",
            description="Meta 广告透明库：竞品广告创意、投放策略",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems", "countries"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/facebook-ads-scraper)",
            content_type="ad",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_ads_library_scraper",
            label="Facebook Ads Library (Keyword)",
            platform="facebook_ads",
            description="广告库关键词/URL 驱动入口（99.7%，FB Ads 类第一"
            "）：37 字段含 spend/reach/impressions 投放三指标",
            status="verified",
            required_params=["urls"],
            optional_params=[
                "count",
                "scrapeAdDetails",
                "scrapePageAds.period",
                "scrapePageAds.countryCode",
            ],
            cost_hint="$0.00075/条",
            provider="Apify Actor (curious_coder/facebook-ads-library-scraper)",
            content_type="ad",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_google_ads_scraper",
            label="Google Ads Scraper",
            platform="google_ads",
            description="Google 广告透明中心：竞品搜索广告",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (lexis-solutions/google-ads-scraper)",
            content_type="ad",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_ads_scraper",
            label="TikTok Ads Scraper",
            platform="tiktok_ads",
            description="TikTok 广告库：短视频广告创意",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (lexis-solutions/tiktok-ads-scraper)",
            content_type="ad",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_snapchat_ads_scraper",
            label="Snap Ads Scraper",
            platform="snapchat_ads",
            description="Snapchat 广告库：年轻用户广告",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (lexis-solutions/snapchat-ads-scraper)",
            content_type="ad",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_pinterest_ads_scraper",
            label="Pinterest Ads Scraper",
            platform="pinterest_ads",
            description="Pinterest 广告：视觉营销创意",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (shahidirfan/Pinterest-Ads-Scraper)",
            content_type="ad",
            method="apify",
        ),
    ]

    # === B2B / Content / Jobs
    # (LinkedIn, Threads, Pinterest, Glassdoor, Product Hunt, Crunchbase) ===
    apify_b2b = [
        CollectorEndpointMetadata(
            endpoint_type="apify_linkedin_company_posts_scraper",
            label="LinkedIn Company Posts Scraper",
            platform="linkedin",
            description="LinkedIn 公司动态：B2B 内容营销",
            status="verified",
            required_params=["companyUrls"],
            optional_params=["maxPosts"],
            cost_hint="按事件计费",
            provider="Apify Actor (harvestapi/linkedin-company-posts)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_linkedin_jobs_scraper",
            label="LinkedIn Jobs Scraper",
            platform="linkedin",
            description="LinkedIn 职位搜索：竞品招聘信号、区域扩张和职能投入分析",
            status="verified",
            required_params=["keyword"],
            optional_params=["location", "maxItems", "datePosted"],
            cost_hint="免费",
            provider="Apify Actor (freshdata/linkedin-job-scraper)",
            content_type="job",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_linkedin_company_employees_scraper",
            label="LinkedIn Company Employees Scraper",
            platform="linkedin",
            description="LinkedIn 企业员工列表：无需 Cookie，用于组织规模和人才结构分析",
            status="verified",
            required_params=["companyUrl"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (apimaestro/linkedin-company-employees-scraper-no-cookies)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_linkedin_company_search_scraper",
            label="LinkedIn Company Search Scraper",
            platform="linkedin",
            description="按关键词和行业搜索 LinkedIn 公司列表，用于竞品发现和市场扩张研究",
            status="verified",
            required_params=["keyword"],
            optional_params=["location", "industry", "maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (khadinakbar/linkedin-company-search-scraper)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_linkedin_profile_scraper",
            label="LinkedIn Profile Scraper",
            platform="linkedin",
            description="LinkedIn 个人档案全量段"
            "：经历/教育/技能/证书等 53 字段（100% 成功率，免 Cookie；$4/1k，带邮箱 $10/1k）",
            status="verified",
            required_params=["queries"],
            optional_params=["urls", "publicIdentifiers", "profileScraperMode"],
            cost_hint="$0.004/份",
            provider="Apify Actor (harvestapi/linkedin-profile-scraper)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_threads_profile_scraper",
            label="Threads Profile Scraper",
            platform="threads",
            description="Threads 账号资料：新兴社交监测",
            status="verified",
            required_params=["usernames"],
            optional_params=["maxPosts"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/threads-profile-api-scraper)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_threads_posts_scraper",
            label="Threads Posts Scraper",
            platform="threads",
            description="Threads 帖子搜索：关键词、账号、话题",
            status="verified",
            required_params=["mode"],
            optional_params=["usernames", "keywords", "max_posts"],
            cost_hint="$0.005+",
            provider="Apify Actor (futurizerush/meta-threads-scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_glassdoor_scraper",
            label="Glassdoor Scraper",
            platform="glassdoor",
            description="Glassdoor 评价：雇主品牌、员工反馈",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxReviews"],
            cost_hint="按事件计费",
            provider="Apify Actor (memo23/glassdoor-scraper-ppr)",
            content_type="review",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_crunchbase_scraper",
            label="Crunchbase Scraper",
            platform="crunchbase",
            description="Crunchbase 公司数据：融资、团队、投资人",
            status="verified",
            required_params=["companyUrls"],
            optional_params=["maxCompanies"],
            cost_hint="按事件计费",
            provider="Apify Actor (davidsharadbhatt/crunchbase-company-scraper)",
            content_type="account",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_hacker_news_scraper",
            label="Hacker News Scraper",
            platform="hacker_news",
            description="Hacker News 帖子与评论：科技圈舆情、产品讨论",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (onescales/hacker-news-data)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_bluesky_scraper",
            label="Bluesky Scraper",
            platform="bluesky",
            description="Bluesky 帖子：去中心化社交监测",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (fatihtahta/All-In-One-Bluesky-Scraper)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_indeed_jobs_scraper",
            label="Indeed Jobs Scraper",
            platform="indeed",
            description="Indeed 职位信息：竞品招聘动态、人才市场",
            status="verified",
            required_params=["queries"],
            optional_params=["maxItems", "country"],
            cost_hint="按事件计费",
            provider="Apify Actor (misceres/indeed-scraper)",
            content_type="job",
            method="apify",
        ),
    ]

    # === PR Media Monitoring (Forbes, BabyCenter, Wirecutter, Good Housekeeping) ===
    # Core S/A-level media from PR planning table - social platform account monitoring
    apify_media = [
        CollectorEndpointMetadata(
            endpoint_type="apify_google_news_media_search",
            label="Google News 媒体搜索",
            platform="google_news",
            description="监测主流媒体报道：Forbes、BabyCenter、Wirecutter、Good Housekeeping 等",
            status="verified",
            required_params=["searchTerms"],
            optional_params=["maxItems", "includedDomains"],
            cost_hint="按事件计费",
            provider="Apify Actor (data_xplorer/google-news-scraper-fast)",
            content_type="news",
            method="apify",
        ),
        # Instagram monitoring for S/A-level media accounts
        CollectorEndpointMetadata(
            endpoint_type="apify_instagram_media_profile_scraper",
            label="Instagram 媒体账号监测",
            platform="instagram",
            description="监测 S/A 级媒体 Instagram：@forbesvetted @consumerreports @parents",
            status="verified",
            required_params=["usernames"],
            optional_params=["resultsLimit"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/instagram-profile-scraper)",
            content_type="account",
            method="apify",
        ),
        # TikTok monitoring for S/A-level media accounts
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_media_profile_scraper",
            label="TikTok 媒体账号监测",
            platform="tiktok",
            description="监测 S/A 级媒体 TikTok：@forbesvetted @consumerreports @parents @babylist",
            status="verified",
            required_params=["profiles"],
            optional_params=["resultsPerPage"],
            cost_hint="$0.5+",
            provider="Apify Actor (clockworks/tiktok-scraper)",
            content_type="account",
            method="apify",
        ),
        # YouTube monitoring for S/A-level media channels
        CollectorEndpointMetadata(
            endpoint_type="apify_youtube_media_channel_scraper",
            label="YouTube 媒体频道监测",
            platform="youtube",
            description="监测 S/A 级媒体 YouTube：Consumer Reports、Parents、Babylist、BabyCenter",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxResults"],
            cost_hint="按事件计费",
            provider="Apify Actor (streamers/youtube-scraper)",
            content_type="account",
            method="apify",
        ),
        # Facebook monitoring for S/A-level media pages
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_media_page_scraper",
            label="Facebook 媒体页面监测",
            platform="facebook",
            description="监测 S/A 级媒体 Facebook 页面：Forbes Vetted、Consumer Reports、Parents",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxPosts"],
            cost_hint="$0.0017+",
            provider="Apify Actor (apify/facebook-posts-scraper)",
            content_type="account",
            method="apify",
        ),
        # X/Twitter monitoring for S/A-level media accounts
        CollectorEndpointMetadata(
            endpoint_type="apify_x_media_account_scraper",
            label="X/Twitter 媒体账号监测",
            platform="x",
            description="监测 S/A 级媒体 X 账号：@ForbesVetted @ConsumerReports @parentsmagazine",
            status="verified",
            required_params=["twitterHandles"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (apidojo/tweet-scraper)",
            content_type="account",
            method="apify",
        ),
        # Pinterest monitoring for S/A-level media accounts
    ]

    # === Open Web Crawling (Website Content, Generic Scraper, RAG Browser) ===
    apify_open_web = [
        CollectorEndpointMetadata(
            endpoint_type="apify_website_content_crawler",
            label="Website Content Crawler",
            platform="web",
            description="网站内容爬虫：文章、博客、文档",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxCrawlDepth", "maxCrawlPages"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/website-content-crawler)",
            content_type="web_page",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_rag_web_browser",
            label="RAG Web Browser",
            platform="web",
            description="RAG 优化浏览器：Markdown 输出、AI 友好",
            status="verified",
            required_params=["query"],
            optional_params=["maxCrawlDepth"],
            cost_hint="按事件计费",
            provider="Apify Actor (apify/rag-web-browser)",
            content_type="web_page",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_transcript_extractor",
            label="TikTok 视频字幕提取",
            platform="tiktok",
            description="提取 TikTok 视频的语音字幕和文字稿，用于内容 NLP 和 SEO 关键词分析",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按月计费",
            provider="Apify Actor (clockworks/tiktok-transcript-extractor)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_youtube_transcript_scraper",
            label="YouTube 视频字幕",
            platform="youtube",
            description="提取 YouTube 视频字幕/CC 文字稿，无需下载视频，用于竞品内容分析和 NLP",
            status="verified",
            required_params=["startUrls"],
            optional_params=["language"],
            cost_hint="按事件计费",
            provider="Apify Actor (johnvc/youtubetranscripts)",
            content_type="post",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_creative_center",
            label="TikTok Creative Center 趋势",
            platform="tiktok",
            description="采集 TikTok Creative Center 的广告素材趋势、热门音乐和流行话题",
            status="verified",
            required_params=[],
            optional_params=["country_code", "period", "maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (doliz/tiktok-creative-center-scraper)",
            content_type="ad",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_similarweb_scraper",
            label="SimilarWeb 流量分析",
            platform="web",
            description="采集竞品网站流量来源、渠道占比和关键词，用于竞争情报分析",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (curious_coder/similarweb-scraper)",
            content_type="web_page",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_tiktok_shop_search_scraper",
            label="TikTok Shop 竞品商品搜索",
            platform="tiktok",
            description="搜索 TikTok Shop 商品：竞品商品详情、销量排行和达人带货数据",
            status="verified",
            required_params=["keyword"],
            optional_params=["maxItems", "sortType"],
            cost_hint="按事件计费",
            provider="Apify Actor (pratikdani/tiktok-shop-search-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_target_products_scraper",
            label="Target Products Scraper",
            platform="target",
            description="采集 Target 商品详情、价格和评价：北美第三大零售商渠道数据",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems"],
            cost_hint="按事件计费",
            provider="Apify Actor (bovi/target-products)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_facebook_marketplace_scraper",
            label="Facebook Marketplace Scraper",
            platform="facebook",
            description="采集 Facebook Marketplace 二手商品列表和价格：二级市场价格情报",
            status="verified",
            required_params=["startUrls"],
            optional_params=["maxItems", "location"],
            cost_hint="按月计费",
            provider="Apify Actor (apify/facebook-marketplace-scraper)",
            content_type="product",
            method="apify",
        ),
    ]

    apify_cross_border = [
        CollectorEndpointMetadata(
            endpoint_type="apify_1688_product_search",
            label="1688 商品搜索",
            platform="alibaba",
            description=(
                "按关键词搜索 1688.com 批发商品，返回标题、价格梯度、MOQ、供应商评分。"
                "keyword 为搜索词，max_items_per_url 控制每次返回数量。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items_per_url"],
            cost_hint="按结果计费",
            provider="Apify Actor (dltik/1688-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_1688_product_detail",
            label="1688 商品详情",
            platform="alibaba",
            description=(
                "批量抓取 1688.com 商品详情页，返回 SKU 规格、价格梯度、最小起订量、"
                "卖家信息、图片。urls 为商品 URL 列表。"
            ),
            status="verified",
            required_params=["inputs"],
            optional_params=[],
            cost_hint="按结果计费",
            provider="Apify Actor (dltik/1688-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_1688_advanced",
            label="1688 高级采集（含图片反查/到岸成本）",
            platform="alibaba",
            description=(
                "高级 1688 采集器，支持关键词搜索、以图搜货（图片 URL 反查）和到岸成本估算。"
                "type 为 search 或 image，shippingCountry 为收货国（如 US/GB/AU）。"
            ),
            status="verified",
            required_params=["inputs"],
            optional_params=["shippingCountry", "priceRange"],
            cost_hint="按结果计费",
            provider="Apify Actor (dltik/1688-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_alibaba_product_search",
            label="阿里巴巴国际站商品搜索（含规格/证书）",
            platform="alibaba",
            description=(
                "采集 Alibaba.com 商品，支持获取规格书、CE/RoHS 认证信息、包装尺寸/重量，"
                "适合合规出口验证和供应商对比。maxItems 控制返回数量。"
            ),
            status="verified",
            required_params=[],
            optional_params=[
                "maxItems",
                "includeSpecSheet",
                "includeCertificates",
                "includePackagingAndWeight",
            ],
            cost_hint="按结果计费",
            provider="Apify Actor (zen-studio/alibaba-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_alibaba_product_detail",
            label="阿里巴巴国际站商品详情（梯级报价）",
            platform="alibaba",
            description=(
                "抓取 Alibaba.com 单品详情页，返回梯级报价（1件/10件/100件价格）、"
                "供应商资质、交货期、付款方式。productUrls 为商品 URL 列表。"
            ),
            status="verified",
            required_params=["productUrls"],
            optional_params=[],
            cost_hint="按结果计费",
            provider="Apify Actor (xtracto/alibaba-product-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_bestsellers",
            label="Amazon BSR 最佳卖家榜",
            platform="amazon",
            description=(
                "抓取 Amazon 分类 Best Sellers / New Releases / Movers & Shakers 榜单，"
                "返回排名、ASIN、价格、评分、评价数。categoryUrls 为分类榜单 URL，"
                "maxResults 控制每榜返回数量（建议 50-100）。"
            ),
            status="verified",
            required_params=["categoryUrls"],
            optional_params=["maxResults"],
            cost_hint="按结果计费",
            provider="Apify Actor (junglee/amazon-bestsellers)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_competitor_research",
            label="Amazon 竞品批量研究（BSR/FBA/卖家数）",
            platform="amazon",
            description=(
                "按 ASIN 批量研究 Amazon 竞品，返回 BSR 排名、FBA/FBM 状态、卖家数量、"
                "价格历史、月销量估算，替代 Jungle Scout 基础功能。"
                "asins 为 ASIN 列表，marketplace 为站点（如 amazon.com）。"
            ),
            status="verified",
            required_params=["asins"],
            optional_params=["marketplace"],
            cost_hint="按结果计费",
            provider="Apify Actor (samstorm/amazon-competitor-research-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_bsr_tracker",
            label="Amazon BSR 时序追踪（多站点）",
            platform="amazon",
            description=(
                "追踪指定 ASIN 在多个 Amazon 站点（.com/.co.uk/.de 等）的 BSR 排名变化，"
                "适合日度定时任务 + webhook 告警，替代 Keepa 基础订阅。"
                "asins 为 ASIN 列表，marketplaces 为站点域名列表。"
            ),
            status="verified",
            required_params=["asins"],
            optional_params=["marketplaces"],
            cost_hint="$1.5/1K results",
            provider="Apify Actor (marketplace-scrapers/amazon-bsr-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_amazon_price_tracker",
            label="Amazon + Shopify 跨平台价格追踪",
            platform="amazon",
            description=(
                "同时追踪 Amazon 和 Shopify 独立站商品价格、库存、BSR 变化，"
                "支持 delta 变化检测和自动告警。products 为商品 URL 列表。"
            ),
            status="verified",
            required_params=["products"],
            optional_params=[],
            cost_hint="按结果计费",
            provider="Apify Actor (ramsford/ecommerce-price-tracker)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_aliexpress_product_search_v2",
            label="AliExpress 商品搜索（多货币/多国运费）",
            platform="aliexpress",
            description=(
                "高质量 AliExpress 采集器，支持 30+ 货币、40+ 收货国运费计算，"
                "适合 Dropshipping 精确利润估算。queries 为关键词列表，"
                "shipTo 为收货国代码（US/GB/AU），currency 为货币代码。"
            ),
            status="verified",
            required_params=["queries"],
            optional_params=["shipTo", "currency", "maxPages", "shipsFrom"],
            cost_hint="按结果计费",
            provider="Apify Actor (skystone_labs/aliexpress-product-scraper)",
            content_type="product",
            method="apify",
        ),
        CollectorEndpointMetadata(
            endpoint_type="apify_shopify_products_monitor",
            label="Shopify 独立站实时价格/库存监控",
            platform="shopify",
            description=(
                "实时监控任意 Shopify 独立站全品类价格和库存状态，"
                "适合竞品价格追踪。url 为目标独立站域名（如 https://gymshark.com）。"
            ),
            status="verified",
            required_params=["domains"],
            optional_params=["maxProducts"],
            cost_hint="按结果计费",
            provider="Apify Actor (trovevault/shopify-products-scraper)",
            content_type="product",
            method="apify",
        ),
    ]

    apify_endpoints = (
        apify_social
        + apify_ecommerce
        + apify_google
        + apify_ai_search
        + apify_ads
        + apify_b2b
        + apify_media
        + apify_open_web
        + apify_cross_border
    )

    github_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="github_repo",
            label="GitHub 仓库监测",
            platform="github",
            description="监测 GitHub 仓库的 Stars、Fork、Issue、发布和 README",
            status="verified",
            required_params=["owner", "repo"],
            optional_params=[],
            cost_hint="免费",
            provider="GitHub REST API",
            content_type="repo",
            method="github_api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="github_topic",
            label="GitHub 话题发现",
            platform="github",
            description="按话题发现 GitHub 仓库，跟踪生态趋势",
            status="verified",
            required_params=["topic"],
            optional_params=["max_items"],
            cost_hint="免费",
            provider="GitHub REST API",
            content_type="repo",
            method="github_api",
        ),
    ]

    rss_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="RSS/Atom 订阅源",
            platform="rss",
            description="采集公开 RSS/Atom 订阅源的最新内容，支持 content-hash drift 检测",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
        ),
        CollectorEndpointMetadata(
            endpoint_type="generic_web",
            label="公开网页快照",
            platform="web",
            description="采集公开网页内容，生成 content-hash 用于变更检测",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="web_page",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="autoscraper_enhanced_web",
            label="智能网页提取",
            platform="web",
            description="通过示例数据自动学习提取规则，无需手动编写 selector (AutoScraper)",
            status="verified",
            required_params=["url", "wanted_list"],
            optional_params=["mode", "save_rules", "rules_path"],
            cost_hint="免费",
            provider="AutoScraper",
            content_type="web_page",
            method="smart_extract",
        ),
        # S级媒体 RSS 监测 (已验证可用)
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Forbes Innovation RSS",
            platform="rss",
            description="Forbes Innovation 频道 RSS: https://www.forbes.com/innovation/feed2",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.forbes.com/innovation/feed2"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Wirecutter RSS",
            platform="rss",
            description="NYT Wirecutter RSS: https://www.nytimes.com/wirecutter/feed",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.nytimes.com/wirecutter/feed"},
        ),
        # S级媒体 RSS 监测 (待验证)
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Good Housekeeping RSS",
            platform="rss",
            description="Good Housekeeping RSS: https://www.goodhousekeeping.com/rss/all.xml",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.goodhousekeeping.com/rss/all.xml"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="BabyCenter RSS",
            platform="rss",
            description="BabyCenter RSS: https://www.babycenter.com/rss/babylink.pod",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.babycenter.com/rss/babylink.pod"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Consumer Reports RSS",
            platform="rss",
            description="Consumer Reports RSS: https://www.consumerreports.org/content/dam/cro/news_articles/health/CRPMI_RSS_Health.xml",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.consumerreports.org/content/dam/cro/news_articles/health/CRPMI_RSS_Health.xml"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Parents RSS",
            platform="rss",
            description="Parents 杂志 RSS: https://www.parents.com/feeds/all.rss.xml",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.parents.com/feeds/all.rss.xml"},
        ),
        # C/D 级母婴媒体 RSS (已验证可用)
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="MomJunction RSS",
            platform="rss",
            description="MomJunction 育儿内容 RSS: https://www.momjunction.com/feed/",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.momjunction.com/feed/"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Made for Mums RSS",
            platform="rss",
            description="Made for Mums 母婴评测 RSS: https://www.madeformums.com/feed/",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.madeformums.com/feed/"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Mumsnet RSS",
            platform="rss",
            description="Mumsnet 社区内容 RSS: https://www.mumsnet.com/rss",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.mumsnet.com/rss"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Healthline Parenting RSS",
            platform="rss",
            description="Healthline 健康育儿新闻 RSS: https://www.healthline.com/rss/health-news",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.healthline.com/rss/health-news"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="BabyGaga RSS",
            platform="rss",
            description="BabyGaga 母婴内容 RSS: https://www.babygaga.com/feed/",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.babygaga.com/feed/"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Romper RSS",
            platform="rss",
            description="Romper 母婴生活内容 RSS: https://www.romper.com/rss",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.romper.com/rss"},
        ),
        # C/D 级母婴媒体 RSS (不可用)
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="The Bump RSS",
            platform="rss",
            description="The Bump 孕期育儿 RSS: https://www.thebump.com/rss",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.thebump.com/rss"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="What to Expect RSS",
            platform="rss",
            description="What to Expect 孕期育儿 RSS: https://www.whattoexpect.com/rss",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.whattoexpect.com/rss"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Verywell Family RSS",
            platform="rss",
            description="Verywell Family 育儿资讯 RSS: https://www.verywellfamily.com/rss",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.verywellfamily.com/rss"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Scary Mommy RSS",
            platform="rss",
            description="Scary Mommy 母婴内容 RSS: https://www.scarymommy.com/feed",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.scarymommy.com/feed"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="Working Mother RSS",
            platform="rss",
            description="Working Mother 职场妈妈 RSS: https://www.workingmother.com/rss",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="feed",
            method="rss",
            param_fields={"url": "https://www.workingmother.com/rss"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="The Stir (CafeMom) RSS",
            platform="rss",
            description="The Stir CafeMom 母婴社区 RSS: https://thestir.cafemom.com/feed/",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            param_fields={"url": "https://thestir.cafemom.com/feed/"},
            provider="自研 HTTP Collector",
        ),
        # PR 媒体 Listicle 网页快照监测 (generic_web)
        CollectorEndpointMetadata(
            endpoint_type="generic_web",
            label="Forbes Vetted 母婴 Listicle",
            platform="web",
            description="Forbes Vetted 母婴/育儿 Listicle: https://www.forbes.com/sites/forbes-personal-shopper/",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="web_page",
            method="web_crawl",
            param_fields={"url": "https://www.forbes.com/sites/forbes-personal-shopper/"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="generic_web",
            label="Wirecutter 母婴最佳推荐",
            platform="web",
            description="Wirecutter 母婴/育儿产品推荐: https://www.nytimes.com/wirecutter/baby-kids/",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="web_page",
            method="web_crawl",
            param_fields={"url": "https://www.nytimes.com/wirecutter/baby-kids/"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="generic_web",
            label="Good Housekeeping 母婴推荐",
            platform="web",
            description="Good Housekeeping 母婴产品推荐: https://www.goodhousekeeping.com/childrens-products/",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="web_page",
            method="web_crawl",
            param_fields={"url": "https://www.goodhousekeeping.com/childrens-products/"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="generic_web",
            label="Babylist 推荐产品页",
            platform="web",
            description="Babylist 产品推荐/注册礼单: https://www.babylist.com/hello-baby/",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="web_page",
            method="web_crawl",
            param_fields={"url": "https://www.babylist.com/hello-baby/"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="generic_web",
            label="BabyCenter 产品推荐",
            platform="web",
            description="BabyCenter 产品推荐: https://www.babycenter.com/baby-products",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="web_page",
            method="web_crawl",
            param_fields={"url": "https://www.babycenter.com/baby-products"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="generic_web",
            label="Consumer Reports 母婴评测",
            platform="web",
            description="Consumer Reports 母婴/育儿产品评测: https://www.consumerreports.org/baby-kids/",
            status="disabled",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="web_page",
            method="web_crawl",
            param_fields={"url": "https://www.consumerreports.org/baby-kids/"},
        ),
    ]

    browser_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="playwright_browser_text",
            label="浏览器采集 - 正文文本",
            platform="web",
            description="Headless Chromium renders the page and extracts visible body text.",
            status="verified",
            required_params=["url"],
            optional_params=["wait_for", "wait_selector"],
            cost_hint="免费",
            provider="自研 Playwright Collector",
            content_type="web_page",
            method="browser",
        ),
        CollectorEndpointMetadata(
            endpoint_type="playwright_browser_html",
            label="浏览器采集 - 完整 HTML",
            platform="web",
            description="Headless Chromium renders the page and returns the full HTML source.",
            status="verified",
            required_params=["url"],
            optional_params=["wait_for", "wait_selector"],
            cost_hint="免费",
            provider="自研 Playwright Collector",
            content_type="web_page",
            method="browser",
        ),
        CollectorEndpointMetadata(
            endpoint_type="playwright_browser_screenshot",
            label="浏览器采集 - 截图",
            platform="web",
            description="Headless Chromium renders the page and captures a full-page screenshot.",
            status="verified",
            required_params=["url"],
            optional_params=["wait_for", "wait_selector"],
            cost_hint="免费",
            provider="自研 Playwright Collector",
            content_type="web_page",
            method="browser",
        ),
    ]

    jina_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="jina_page_content",
            label="Jina Reader 通用页面转 Markdown",
            platform="web",
            description="Convert any public web page to clean Markdown via r.jina.ai.",
            status="verified",
            required_params=["url"],
            optional_params=["return_format"],
            cost_hint="~0.001 credits/page",
            provider="Jina AI",
            content_type="web_page_markdown",
            method="jina_reader",
        ),
        CollectorEndpointMetadata(
            endpoint_type="jina_dtc_review",
            label="Jina Reader DTC 评价页采集",
            platform="web",
            description="Extract review page content from DTC brand sites via r.jina.ai.",
            status="verified",
            required_params=["url"],
            optional_params=["return_format"],
            cost_hint="~0.001 credits/page",
            provider="Jina AI",
            content_type="web_page_markdown",
            method="jina_reader",
        ),
        CollectorEndpointMetadata(
            endpoint_type="jina_news_article",
            label="Jina Reader 新闻文章正文提取",
            platform="web",
            description="Extract clean article text from news pages via r.jina.ai.",
            status="verified",
            required_params=["url"],
            optional_params=["return_format"],
            cost_hint="~0.001 credits/page",
            provider="Jina AI",
            content_type="web_page_markdown",
            method="jina_reader",
        ),
    ]

    anysearch_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="anysearch_brand_media",
            label="AnySearch 品牌×媒体覆盖查询",
            platform="web",
            description="Search brand mentions across media sites via AnySearch API.",
            status="verified",
            required_params=["query"],
            optional_params=["site", "num_results"],
            cost_hint="$0.001/query",
            provider="AnySearch API",
            content_type="search_result",
            method="anysearch",
        ),
        CollectorEndpointMetadata(
            endpoint_type="anysearch_competitor",
            label="AnySearch 竞品动态搜索",
            platform="web",
            description="Search competitor brand news and reviews via AnySearch API.",
            status="verified",
            required_params=["query"],
            optional_params=["site", "num_results"],
            cost_hint="$0.001/query",
            provider="AnySearch API",
            content_type="search_result",
            method="anysearch",
        ),
        CollectorEndpointMetadata(
            endpoint_type="anysearch_code_doc",
            label="AnySearch 代码文档搜索",
            platform="web",
            description=(
                "按 tag=code.doc 在技术文档、官方文档和库文档中结构化搜索。"
                "支持 params.library 指定库名（如 golang、react、fastapi），"
                "精准检索对应库的 API 文档、教程和 release notes。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=["params", "num_results", "site"],
            cost_hint="$0.001/query",
            provider="AnySearch API",
            content_type="search_result",
            method="anysearch",
            param_fields={"params": "object (e.g. {\"library\": \"golang\"})"},
        ),
        CollectorEndpointMetadata(
            endpoint_type="anysearch_tag_search",
            label="AnySearch 标签分类搜索",
            platform="web",
            description=(
                "按内容类型 tag 精准搜索，搭配 params 传扩展过滤参数。"
                "当前 API 已验证可用 tag：code.doc（需 params.library 指定库名）。"
                "其他 tag 值（news/blog/code.qa 等）由 AnySearch API 白名单控制，按需测试。"
            ),
            status="verified",
            required_params=["query", "tag"],
            optional_params=["params", "num_results", "site"],
            cost_hint="$0.001/query",
            provider="AnySearch API",
            content_type="search_result",
            method="anysearch",
            param_fields={
                "tag": "string (e.g. code.doc)",
                "params": "object (e.g. {\"library\": \"react\"})",
            },
        ),
    ]

    regulatory_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="FDA Food Safety Recalls RSS",
            platform="regulatory",
            description="US FDA food safety recalls and market withdrawals RSS feed.",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 RSS Collector",
            content_type="news",
            method="rss",
            param_fields={
                "url": "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/food-safety-recalls/rss.xml"
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="UK OPSS Product Safety Recalls",
            platform="regulatory",
            description="UK Office for Product Safety and Standards product recall notices (Atom).",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 RSS Collector",
            content_type="news",
            method="rss",
            param_fields={
                "url": "https://www.gov.uk/search/all.atom?keywords=product+safety+recall&order=updated-newest"
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="UK NHS Medicines & Devices Alerts",
            platform="regulatory",
            description="UK NHS medical device and drug safety alerts (Atom feed, 50 latest).",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 RSS Collector",
            content_type="news",
            method="rss",
            param_fields={
                "url": "https://www.gov.uk/drug-device-alerts.atom"
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="public_feed",
            label="PR Newswire Product Recalls",
            platform="regulatory",
            description="PR Newswire product recall press releases RSS (global brands).",
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="自研 RSS Collector",
            content_type="news",
            method="rss",
            param_fields={
                "url": "https://www.prnewswire.com/rss/news-releases-list.rss?category=PRODUCT_RECALLS"
            },
        ),
    ]

    ecommerce_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="ecommerce_product_page",
            label="独立站商品页采集",
            platform="ecommerce",
            description="解析公开独立站商品页，提取标题、价格、库存、SKU、品牌、描述、图片等结构化字段。",
            status="verified",
            required_params=["url"],
            optional_params=["fields", "platform_hint"],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="product",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="ecommerce_product_discovery",
            label="独立站商品 URL 发现",
            platform="ecommerce",
            description="Discover product URLs from an ecommerce site (Shopify / generic).",
            status="verified",
            required_params=["url"],
            optional_params=["max_products", "platform_hint"],
            cost_hint="免费",
            provider="自研 HTTP Collector",
            content_type="product",
            method="web_crawl",
        ),
    ]

    osint_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="sherlock_username_search",
            label="Sherlock 用户名追踪",
            platform="web",
            description=(
                "跨 400+ 社交平台检查指定用户名是否存在，"
                "返回每个平台的主页 URL。常用于 KOL 身份核实和品牌仿冒检测。"
            ),
            status="verified",
            required_params=["username"],
            optional_params=["sites"],
            cost_hint="免费",
            provider="sherlock-project (开源)",
            content_type="account",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="maigret_username_profile",
            label="Maigret 用户名画像",
            platform="web",
            description=(
                "跨 3000+ 平台构建用户名档案，返回每个平台的账号状态和主页 URL。"
                "比 Sherlock 覆盖更广但速度较慢。"
            ),
            status="verified",
            required_params=["username"],
            optional_params=["max_sites"],
            cost_hint="免费",
            provider="maigret (开源)",
            content_type="account",
            method="web_crawl",
        ),
    ]

    twscrape_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="twscrape_search",
            label="X/Twitter 关键词搜索",
            platform="x",
            description=(
                "通过 twscrape 免费搜索 X/Twitter 推文，"
                "支持 Latest / Top / Media 三种搜索模式，多账号轮换自动限流处理。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=["limit", "product"],
            cost_hint="免费（需账号 Cookie）",
            provider="twscrape (开源)",
            content_type="post",
            method="twscrape",
        ),
        CollectorEndpointMetadata(
            endpoint_type="twscrape_user_tweets",
            label="X/Twitter 用户时间线",
            platform="x",
            description=(
                "获取指定 X/Twitter 用户的公开推文列表，最多 3200 条，"
                "返回推文内容、互动数据和作者信息。"
            ),
            status="verified",
            required_params=["username"],
            optional_params=["limit"],
            cost_hint="免费（需账号 Cookie）",
            provider="twscrape (开源)",
            content_type="post",
            method="twscrape",
        ),
        CollectorEndpointMetadata(
            endpoint_type="twscrape_trends",
            label="X/Twitter 热门趋势",
            platform="x",
            description=(
                "获取 X/Twitter 指定分类（news / sport / entertainment）的热门话题趋势列表。"
            ),
            status="verified",
            required_params=[],
            optional_params=["category"],
            cost_hint="免费（需账号 Cookie）",
            provider="twscrape (开源)",
            content_type="trend",
            method="twscrape",
        ),
    ]

    anydoc_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="anydoc_file_to_markdown",
            label="文档转 Markdown",
            platform="web",
            description=(
                "将远程 Word (.docx)、PowerPoint (.pptx)、Excel (.xlsx)、"
                "PDF、EPUB、RTF、CSV 等文档文件转换为干净的 Markdown 格式。"
                "适用于供应商文件、政府公文、竞品白皮书的结构化处理。"
            ),
            status="verified",
            required_params=["file_url"],
            optional_params=["file_type"],
            cost_hint="免费",
            provider="markitdown (Microsoft 开源)",
            content_type="web_page_markdown",
            method="web_crawl",
        ),
    ]

    bilibili_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="bilibili_video_search",
            label="B站视频搜索",
            platform="bilibili",
            description=(
                "按关键词搜索 Bilibili 公开视频，返回视频标题、播放量、弹幕数和作者信息。"
                "需配置 MEDIACRAWLER_BASE_URL。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="免费（需 B站 Cookie）",
            provider="MediaCrawler (开源)",
            content_type="post",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="bilibili_user_videos",
            label="B站用户视频列表",
            platform="bilibili",
            description="获取指定 Bilibili UP主的公开视频列表，用于 KOL 内容分析。",
            status="verified",
            required_params=["uid"],
            optional_params=["max_items"],
            cost_hint="免费（需 B站 Cookie）",
            provider="MediaCrawler (开源)",
            content_type="post",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="bilibili_video_comments",
            label="B站视频评论",
            platform="bilibili",
            description="获取指定 Bilibili 视频的评论，用于用户口碑和情感分析。",
            status="verified",
            required_params=["bvid"],
            optional_params=["max_items"],
            cost_hint="免费（需 B站 Cookie）",
            provider="MediaCrawler (开源)",
            content_type="comment",
            method="web_crawl",
        ),
    ]

    weibo_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="weibo_keyword_search",
            label="微博关键词搜索",
            platform="weibo",
            description="按关键词搜索微博公开帖子，返回帖子内容、转发/评论/点赞数和作者信息。",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="免费（需微博 Cookie）",
            provider="MediaCrawler (开源)",
            content_type="post",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="weibo_user_posts",
            label="微博用户帖子",
            platform="weibo",
            description="获取指定微博用户的公开帖子列表，用于 KOL 内容监测。",
            status="verified",
            required_params=["uid"],
            optional_params=["max_items"],
            cost_hint="免费（需微博 Cookie）",
            provider="MediaCrawler (开源)",
            content_type="post",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="weibo_trending_topics",
            label="微博热搜榜",
            platform="weibo",
            description="获取微博当前热搜榜话题列表，用于舆情热点监测。",
            status="verified",
            required_params=[],
            optional_params=[],
            cost_hint="免费（需微博 Cookie）",
            provider="MediaCrawler (开源)",
            content_type="trend",
            method="web_crawl",
        ),
    ]

    zhihu_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="zhihu_question_answers",
            label="知乎问题回答",
            platform="zhihu",
            description="获取指定知乎问题的回答列表，用于 B2B 决策洞察和品类深度分析。",
            status="verified",
            required_params=["question_id"],
            optional_params=["max_items"],
            cost_hint="免费",
            provider="MediaCrawler (开源)",
            content_type="post",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="zhihu_keyword_search",
            label="知乎关键词搜索",
            platform="zhihu",
            description="搜索知乎问答和文章，返回相关内容、赞同数和作者信息。",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="免费",
            provider="MediaCrawler (开源)",
            content_type="post",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="zhihu_hot_list",
            label="知乎热榜",
            platform="zhihu",
            description="获取知乎热榜话题列表，用于中文话题趋势追踪。",
            status="verified",
            required_params=[],
            optional_params=[],
            cost_hint="免费",
            provider="MediaCrawler (开源)",
            content_type="trend",
            method="web_crawl",
        ),
    ]

    serp_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="baidu_search_results",
            label="百度搜索结果",
            platform="baidu",
            description=(
                "采集百度有机搜索结果（标题、URL、摘要），"
                "用于中文市场 SEO 监控和竞品曝光分析。需配置 ANYCRAWL_BASE_URL。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="免费（需 AnyCrawl 服务）",
            provider="AnyCrawl (开源)",
            content_type="serp_result",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="bing_search_results",
            label="Bing 搜索结果",
            platform="bing",
            description="采集 Bing 有机搜索结果，用于全球市场 SEO 监控。需配置 ANYCRAWL_BASE_URL。",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="免费（需 AnyCrawl 服务）",
            provider="AnyCrawl (开源)",
            content_type="serp_result",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="duckduckgo_search_results",
            label="DuckDuckGo 搜索结果",
            platform="duckduckgo",
            description="采集 DuckDuckGo 有机搜索结果。无需 AnyCrawl，直接调用 HTML 端点作为备选。",
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="免费",
            provider="AnyCrawl / HTML fallback",
            content_type="serp_result",
            method="web_crawl",
        ),
    ]

    kuaishou_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="kuaishou_video_search",
            label="快手视频搜索",
            platform="kuaishou",
            description=(
                "按关键词搜索快手公开视频，返回视频标题、播放量、点赞数和作者信息。"
                "需配置 MEDIACRAWLER_BASE_URL。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="免费（需快手 Cookie）",
            provider="MediaCrawler (开源)",
            content_type="post",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="kuaishou_user_videos",
            label="快手用户视频列表",
            platform="kuaishou",
            description=(
                "获取指定快手用户的公开视频列表，用于 KOL 内容分析。"
                "需配置 MEDIACRAWLER_BASE_URL。"
            ),
            status="verified",
            required_params=["user_id"],
            optional_params=["max_items"],
            cost_hint="免费（需快手 Cookie）",
            provider="MediaCrawler (开源)",
            content_type="post",
            method="web_crawl",
        ),
    ]

    firecrawl_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="firecrawl_crawl",
            label="全站爬取转 Markdown",
            platform="web",
            description=(
                "爬取目标网站最多 500 页并返回每页的 Markdown 内容。"
                "适用于竞品全站采集、技术文档归档、电商目录批量提取。需配置 FIRECRAWL_API_KEY。"
            ),
            status="verified",
            required_params=["url"],
            optional_params=["max_pages", "include_paths", "exclude_paths"],
            cost_hint="$16/月起 (Cloud) / 免费 (自托管)",
            provider="Firecrawl (开源/Cloud)",
            content_type="web_page_markdown",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="firecrawl_extract",
            label="结构化数据提取",
            platform="web",
            description=(
                "用自然语言 prompt 或 JSON schema 从单个页面提取结构化数据。"
                "适用于价格监控、产品规格提取、公司信息采集。需配置 FIRECRAWL_API_KEY。"
            ),
            status="verified",
            required_params=["url"],
            optional_params=["schema", "prompt"],
            cost_hint="$16/月起 (Cloud) / 免费 (自托管)",
            provider="Firecrawl (开源/Cloud)",
            content_type="web_page_markdown",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="firecrawl_batch_scrape",
            label="批量 URL 转 Markdown",
            platform="web",
            description=(
                "并行抓取最多 100 个 URL 并返回每页的 Markdown 内容。"
                "适用于批量竞品页面、新闻稿、落地页的内容采集。需配置 FIRECRAWL_API_KEY。"
            ),
            status="verified",
            required_params=["urls"],
            optional_params=[],
            cost_hint="$16/月起 (Cloud) / 免费 (自托管)",
            provider="Firecrawl (开源/Cloud)",
            content_type="web_page_markdown",
            method="web_crawl",
        ),
    ]

    tech_blog_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="devto_articles_search",
            label="Dev.to 文章搜索",
            platform="devto",
            description=(
                "通过 Dev.to 公开 API 搜索技术文章，"
                "支持按 tag 或关键词筛选，无需 API Key。"
            ),
            status="verified",
            required_params=[],
            optional_params=["tag", "username", "keyword", "max_items"],
            cost_hint="免费",
            provider="Dev.to Public API",
            content_type="news",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="juejin_articles_search",
            label="掘金文章搜索",
            platform="juejin",
            description=(
                "通过掘金公开搜索 API 搜索技术文章，"
                "返回标题、摘要、作者、阅读量、点赞数。无需 API Key。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=["max_items"],
            cost_hint="免费",
            provider="掘金 Public API",
            content_type="news",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="substack_posts",
            label="Substack 博客采集",
            platform="substack",
            description=(
                "通过 RSS 采集指定 Substack 刊物的最新文章，"
                "支持任意 publication slug 或自定义域名。"
            ),
            status="verified",
            required_params=["publication"],
            optional_params=["max_items"],
            cost_hint="免费",
            provider="Substack RSS",
            content_type="news",
            method="rss",
        ),
    ]

    tech_stack_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="tech_stack_detect",
            label="网页技术栈检测",
            platform="web",
            description=(
                "通过 HTML 内容和 HTTP 响应头指纹识别目标网站使用的技术栈，"
                "涵盖前端框架、CMS、CDN、分析工具、服务器等约 60 种技术。"
            ),
            status="verified",
            required_params=["url"],
            optional_params=[],
            cost_hint="免费",
            provider="内置指纹库",
            content_type="web_page",
            method="web_crawl",
        ),
    ]

    spiderfoot_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_domain_osint",
            label="域名 OSINT 扫描",
            platform="web",
            description=(
                "通过 SpiderFoot 对域名进行全面的 OSINT 扫描，"
                "涵盖子域发现、DNS记录、WHOIS、威胁情报、S3桶枚举等200+模块。"
                "需自托管 SpiderFoot 并配置 SPIDERFOOT_BASE_URL。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=["modules"],
            cost_hint="免费（需自托管）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_ip_osint",
            label="IP 地址 OSINT 扫描",
            platform="web",
            description=(
                "通过 SpiderFoot 对 IP 地址进行 OSINT 扫描，"
                "包括地理位置、ISP、黑名单检测、开放端口、恶意活动关联等。"
                "需自托管 SpiderFoot 并配置 SPIDERFOOT_BASE_URL。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=["modules"],
            cost_hint="免费（需自托管）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_email_osint",
            label="邮箱地址 OSINT 扫描",
            platform="web",
            description=(
                "通过 SpiderFoot 对邮箱地址进行 OSINT 扫描，"
                "包括数据泄露查询（HaveIBeenPwned等）、关联账号、社媒档案等。"
                "需自托管 SpiderFoot 并配置 SPIDERFOOT_BASE_URL。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=["modules"],
            cost_hint="免费（需自托管）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_subdomain_enum",
            label="子域名枚举",
            platform="web",
            description=(
                "通过 SpiderFoot 专用模块组枚举域名的所有子域，"
                "整合 DNS 暴力破解、证书透明度日志、Shodan、VirusTotal 等多源数据。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=[],
            cost_hint="免费（需自托管）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_threat_intel",
            label="IP 威胁情报聚合",
            platform="web",
            description=(
                "通过 SpiderFoot 聚合多个威胁情报源对 IP 地址打分，"
                "涵盖 GreyNoise、AbuseIPDB、AlienVault OTX、Spamhaus、SANS ISC 等。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=[],
            cost_hint="免费（需自托管）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_breach_check",
            label="邮箱数据泄露检测",
            platform="web",
            description=(
                "通过 SpiderFoot 检测邮箱是否出现在已知数据泄露库中，"
                "整合 HaveIBeenPwned、Dehashed、LeakCheck、Hunter.io 等来源。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=[],
            cost_hint="免费（需自托管）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_cert_transparency",
            label="证书透明度日志",
            platform="web",
            description=(
                "通过 SpiderFoot 从证书透明度日志（crt.sh、CertSpotter 等）"
                "发现目标域名的历史 SSL 证书，揭示隐藏子域和基础设施。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=[],
            cost_hint="免费（需自托管）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_dark_web",
            label="暗网提及扫描",
            platform="web",
            description=(
                "通过 SpiderFoot 在 Tor 暗网搜索引擎（Ahmia、Torch、DarkSearch 等）"
                "中搜索目标的提及，发现潜在的数据泄露和暗网活动。需配置 Tor 代理。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=[],
            cost_hint="免费（需自托管 + Tor）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="spiderfoot_attack_surface",
            label="攻击面全貌扫描",
            platform="web",
            description=(
                "通过 SpiderFoot 全面扫描域名的攻击面，"
                "整合 Shodan、Censys、BinaryEdge、Nmap 等，"
                "输出开放端口、服务指纹、子域、证书和漏洞信息。"
            ),
            status="verified",
            required_params=["target"],
            optional_params=[],
            cost_hint="免费（需自托管）",
            provider="SpiderFoot (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
    ]

    bestblogs_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="bestblogs_articles",
            label="BestBlogs AI 精选技术文章",
            platform="web",
            description=(
                "从 BestBlogs.dev 采集经 LLM 六维评分（实用性/深度/创新性/表达/可读性/时效）"
                "筛选的高质量技术文章，覆盖编程、AI、产品、DevOps 等领域。"
                "需配置 BESTBLOGS_API_KEY。"
            ),
            status="verified",
            required_params=[],
            optional_params=["category", "lang", "min_score", "limit"],
            cost_hint="免费 API（需注册）",
            provider="BestBlogs.dev",
            content_type="news",
            method="web_crawl",
        ),
    ]

    blackbird_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="blackbird_email_osint",
            label="Blackbird 邮箱 OSINT",
            platform="web",
            description=(
                "通过 Blackbird 在 574+ 站点搜索邮箱地址的关联账号，"
                "补充 Maigret/Sherlock 不支持的 Email OSINT 能力。"
                "需自托管 Blackbird 并配置 BLACKBIRD_BASE_URL。"
            ),
            status="verified",
            required_params=["email"],
            optional_params=[],
            cost_hint="免费（需自托管）",
            provider="Blackbird (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="blackbird_username_osint",
            label="Blackbird 用户名 OSINT",
            platform="web",
            description=(
                "通过 Blackbird 在 574+ 站点搜索用户名，"
                "与 Maigret (3000+) 互补，具备 AI 分析和 PDF 报告能力。"
                "需自托管 Blackbird 并配置 BLACKBIRD_BASE_URL。"
            ),
            status="verified",
            required_params=["username"],
            optional_params=[],
            cost_hint="免费（需自托管）",
            provider="Blackbird (开源 自托管)",
            content_type="osint_report",
            method="web_crawl",
        ),
    ]

    aliens_eye_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="aliens_eye_basic",
            label="Aliens Eye 基础扫描",
            platform="web",
            description=(
                "ML + 30维启发式检测，在 840+ 平台快速扫描用户名。"
                "比 Sherlock 更准确（ML 评分，非纯 HTTP 状态码）。"
            ),
            status="verified",
            required_params=["username"],
            optional_params=[],
            cost_hint="免费（本地运行）",
            provider="Aliens Eye (开源)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="aliens_eye_advanced",
            label="Aliens Eye 变体扫描",
            platform="web",
            description=(
                "全量平台扫描用户名及其常见变体（full profile）。默认 level=intermediate，"
                "即 12 个变体；level=advanced 会加入前缀/后缀共 123 个变体，"
                "约 10 万次请求，需配合较长的 run_timeout_seconds。"
                "可用 sites 参数指定平台子集。"
            ),
            status="verified",
            required_params=["username"],
            optional_params=["sites", "level"],
            cost_hint="免费（本地运行；默认约 1-5 分钟，level=advanced 更久）",
            provider="Aliens Eye (开源)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="aliens_eye_correlate",
            label="Aliens Eye 跨站关联",
            platform="web",
            description=(
                "扫描后按头像哈希、Bio 内容、共享链接聚类同一人的多平台账号。"
                "判断多个账号是否属于同一真实用户。"
            ),
            status="verified",
            required_params=["username"],
            optional_params=[],
            cost_hint="免费（本地运行）",
            provider="Aliens Eye (开源)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="aliens_eye_recurse",
            label="Aliens Eye 递归扩展",
            platform="web",
            description=(
                "递归追踪 Bio 中发现的其他用户名并继续扫描。"
                "depth 参数控制递归深度（默认 1，最大 3）。"
            ),
            status="verified",
            required_params=["username"],
            optional_params=["depth"],
            cost_hint="免费（本地运行，耗时随深度增加）",
            provider="Aliens Eye (开源)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="aliens_eye_domain",
            label="Aliens Eye 域名检测",
            platform="web",
            description="检测 username.com/.io/.net/.org 等常见域名变体是否已注册。",
            status="verified",
            required_params=["username"],
            optional_params=[],
            cost_hint="免费（本地运行）",
            provider="Aliens Eye (开源)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="aliens_eye_batch",
            label="Aliens Eye 批量用户名扫描",
            platform="web",
            description="一次扫描多个用户名（最多 10 个），usernames 传逗号分隔字符串或数组。",
            status="verified",
            required_params=["usernames"],
            optional_params=[],
            cost_hint="免费（本地运行）",
            provider="Aliens Eye (开源)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="aliens_eye_selfcheck",
            label="Aliens Eye 准确率自检",
            platform="web",
            description="运行内置自检，返回各平台检测精确率/召回率/F1 指标报告。",
            status="verified",
            required_params=[],
            optional_params=[],
            cost_hint="免费（本地运行，约 5 分钟）",
            provider="Aliens Eye (开源)",
            content_type="search_result",
            method="web_crawl",
        ),
    ]

    robin_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="robin_darkweb_search",
            label="Robin 暗网关键词搜索",
            platform="web",
            description=(
                "通过 Tor 连接 Ahmia/Onionland/Torch/DarkSearch 等暗网搜索引擎，"
                "搜索关键词并用 LLM 过滤摘要，返回暗网情报报告。"
                "需要服务器安装 Tor 守护进程。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=["engines", "max_results"],
            cost_hint="免费（需 Tor）",
            provider="Robin (开源)",
            content_type="news",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="robin_darkweb_username",
            label="Robin 暗网用户名搜索",
            platform="web",
            description="在暗网搜索指定用户名的相关泄露信息、论坛帖子、账号出售记录。",
            status="verified",
            required_params=["username"],
            optional_params=["max_results"],
            cost_hint="免费（需 Tor）",
            provider="Robin (开源)",
            content_type="osint_report",
            method="web_crawl",
        ),
        CollectorEndpointMetadata(
            endpoint_type="robin_darkweb_email",
            label="Robin 暗网邮箱泄露检测",
            platform="web",
            description="在暗网搜索指定邮箱是否出现在泄露数据库、凭证列表或黑市记录中。",
            status="verified",
            required_params=["email"],
            optional_params=["max_results"],
            cost_hint="免费（需 Tor）",
            provider="Robin (开源)",
            content_type="osint_report",
            method="web_crawl",
        ),
    ]

    browser_use_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="browser_use_task",
            label="Browser Use AI 任务采集",
            platform="web",
            description=(
                "用自然语言描述采集任务，AI 控制浏览器自动导航、点击、填表、提取数据。"
                "task 参数填任务描述（如：提取所有商品名称和价格），url 参数填起始页面。"
                "需配置 ANTHROPIC_API_KEY 或 OPENAI_API_KEY。"
            ),
            status="verified",
            required_params=["task"],
            optional_params=["url", "max_steps"],
            cost_hint="按 LLM token 计费（默认 Claude）",
            provider="browser-use (开源)",
            content_type="web_page",
            method="browser",
        ),
    ]

    hackernews_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="hackernews_front_page",
            label="HN 首页热门故事",
            platform="hackernews",
            description="抓取 Hacker News 首页热门文章（topstories）"
            "，免费无需 API Key。max_items 控制数量（默认 30，最多 500）。",
            status="verified",
            required_params=[],
            optional_params=["max_items"],
            cost_hint=None,
            provider="Hacker News Firebase API (免费)",
            content_type="post",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="hackernews_search",
            label="HN 内容搜索",
            platform="hackernews",
            description="通过 Algolia 搜索 Hacker News 历史帖子"
            "。query 为关键词，max_items 控制返回数量。免费无需 API Key。",
            status="verified",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="HN Algolia Search API (免费)",
            content_type="post",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="hackernews_user",
            label="HN 用户提交记录",
            platform="hackernews",
            description="抓取指定 HN 用户的所有提交记录（文章"
            "、评论等）。username 为 HN 用户名，max_items 控制数量。",
            status="verified",
            required_params=["username"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="Hacker News Firebase API (免费)",
            content_type="post",
            method="api",
        ),
    ]

    npm_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="npm_package",
            label="npm 包信息",
            platform="npm",
            description="从 npm registry 获取指定包的详细元数据，包括版本"
            "、依赖、下载量、发布者等。package 为包名（如 react）。",
            status="verified",
            required_params=["package"],
            optional_params=[],
            cost_hint=None,
            provider="npm Registry API (免费)",
            content_type="product",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="npm_search",
            label="npm 包搜索",
            platform="npm",
            description="按关键词搜索 npm 包，返回包名、描述、评分"
            "、下载量等。query 为搜索词，max_items 控制结果数（默认 20）。",
            status="verified",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="npm Registry API (免费)",
            content_type="product",
            method="api",
        ),
    ]

    pypi_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="pypi_package",
            label="PyPI 包信息",
            platform="pypi",
            description="从 PyPI 获取 Python 包的详细元数据，包括版本"
            "、依赖、许可证、作者等。package 为包名（如 requests）。",
            status="verified",
            required_params=["package"],
            optional_params=[],
            cost_hint=None,
            provider="PyPI JSON API (免费)",
            content_type="product",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="pypi_search",
            label="PyPI 包搜索",
            platform="pypi",
            description="通过 PyPI 搜索 Python 包。暂时禁用（服务器端 Cloudflare 拦截）。",
            status="disabled",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="PyPI (免费，需绕过 Cloudflare)",
            content_type="product",
            method="api",
        ),
    ]

    crates_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="crates_package",
            label="crates.io 包信息",
            platform="crates",
            description="从 crates.io 获取 Rust crate 的详细元数据，包括版本"
            "、下载量、license、关键词等。package 为 crate 名（如 serde）。",
            status="verified",
            required_params=["package"],
            optional_params=[],
            cost_hint=None,
            provider="crates.io API (免费)",
            content_type="product",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="crates_search",
            label="crates.io 包搜索",
            platform="crates",
            description="按关键词搜索 crates.io 上的 Rust 包，返回名称"
            "、版本、下载量等。query 为搜索词，max_items 控制结果数。",
            status="verified",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="crates.io API (免费)",
            content_type="product",
            method="api",
        ),
    ]

    rubygems_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="rubygems_package",
            label="RubyGems 包信息",
            platform="rubygems",
            description="从 RubyGems 获取 Ruby gem 的详细元数据"
            "，包括版本、依赖、下载量等。package 为 gem 名（如 rails）。",
            status="verified",
            required_params=["package"],
            optional_params=[],
            cost_hint=None,
            provider="RubyGems API (免费)",
            content_type="product",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="rubygems_search",
            label="RubyGems 包搜索",
            platform="rubygems",
            description="按关键词搜索 RubyGems 上的 Ruby gem，返回名称"
            "、版本、下载量等。query 为搜索词，max_items 控制结果数。",
            status="verified",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="RubyGems API (免费)",
            content_type="product",
            method="api",
        ),
    ]

    go_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="go_package",
            label="pkg.go.dev 包信息",
            platform="golang",
            description="从 pkg.go.dev 获取 Go 包的文档摘要和元数据"
            "。package 为完整 import path（如 github.com/gin-gonic/gin）。",
            status="verified",
            required_params=["package"],
            optional_params=[],
            cost_hint=None,
            provider="pkg.go.dev (免费)",
            content_type="product",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="go_search",
            label="pkg.go.dev 包搜索",
            platform="golang",
            description="在 pkg.go.dev 搜索 Go 包，返回 import path 和简介"
            "。query 为搜索词，max_items 控制结果数。",
            status="verified",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="pkg.go.dev (免费)",
            content_type="product",
            method="api",
        ),
    ]

    packagist_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="packagist_package",
            label="Packagist PHP 包信息",
            platform="packagist",
            description="从 Packagist 获取 PHP Composer 包元数据，包括版本"
            "、下载量、依赖等。package 格式为 vendor/name（如 laravel/framework）。",
            status="verified",
            required_params=["package"],
            optional_params=[],
            cost_hint=None,
            provider="Packagist API (免费)",
            content_type="product",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="packagist_search",
            label="Packagist PHP 包搜索",
            platform="packagist",
            description="按关键词搜索 Packagist 上的 PHP Composer 包，返回名称、描述、下载量等。",
            status="verified",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="Packagist API (免费)",
            content_type="product",
            method="api",
        ),
    ]

    nuget_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="nuget_package",
            label="NuGet .NET 包信息",
            platform="nuget",
            description="从 NuGet 获取 .NET 包的详细元数据，包括版本"
            "、下载量、作者等。package 为包名（如 Newtonsoft.Json）。",
            status="verified",
            required_params=["package"],
            optional_params=[],
            cost_hint=None,
            provider="NuGet Search API (免费)",
            content_type="product",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="nuget_search",
            label="NuGet .NET 包搜索",
            platform="nuget",
            description="按关键词搜索 NuGet 上的 .NET 包，返回名称、版本、下载量等。",
            status="verified",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="NuGet Search API (免费)",
            content_type="product",
            method="api",
        ),
    ]

    pubdev_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="pubdev_package",
            label="pub.dev Dart/Flutter 包信息",
            platform="pubdev",
            description="从 pub.dev 获取 Dart/Flutter 包的详细元数据"
            "，包括版本、依赖、Flutter 支持状态等。package 为包名（如 http）。",
            status="verified",
            required_params=["package"],
            optional_params=[],
            cost_hint=None,
            provider="pub.dev API (免费)",
            content_type="product",
            method="api",
        ),
        CollectorEndpointMetadata(
            endpoint_type="pubdev_search",
            label="pub.dev Dart/Flutter 包搜索",
            platform="pubdev",
            description="按关键词搜索 pub.dev 上的 Dart/Flutter 包。",
            status="verified",
            required_params=["query"],
            optional_params=["max_items"],
            cost_hint=None,
            provider="pub.dev API (免费)",
            content_type="product",
            method="api",
        ),
    ]

    exa_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="exa_search_auto",
            label="Exa 通用语义搜索",
            platform="web",
            description=(
                "Exa 神经语义搜索（auto 模式，~1s）。理解概念而非关键词，"
                "返回 highlights（10x token 高效）。支持域名过滤、日期范围、实时抓取。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "num_results", "contents_mode", "include_domains", "exclude_domains",
                "start_published_date", "end_published_date", "max_age_hours",
                "snapshot_as_of", "objective", "user_identifier", "user_location",
            ],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "contents_mode": "highlights|text|summary|none",
                "num_results": "10",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_search_news",
            label="Exa 语义新闻搜索",
            platform="web",
            description=(
                "Exa category=news 专项新闻索引语义搜索。"
                "支持发布日期过滤，语义准确性显著优于 RSS 订阅。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "num_results", "start_published_date", "end_published_date",
                "include_domains", "contents_mode",
            ],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="news",
            method="exa",
            param_fields={
                "search_type": "auto",
                "category": "news",
                "contents_mode": "highlights",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_company_search",
            label="Exa 企业语义搜索",
            platform="web",
            description=(
                "Exa category=company 专项索引，覆盖 5000 万+ 企业页面。"
                "搜索融资轮次、行业分类、竞品企业等，支持语义描述查询。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=["num_results", "contents_mode"],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="account",
            method="exa",
            param_fields={
                "search_type": "auto",
                "category": "company",
                "contents_mode": "highlights",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_find_similar",
            label="Exa 相似 URL 发现",
            platform="web",
            description=(
                "输入任意 URL，在向量空间中找语义最近邻页面。"
                "竞品发现、论文扩展、内容推荐的核心工具。"
                "excludeSourceDomain=true 自动排除同域结果。"
            ),
            status="verified",
            required_params=["url"],
            optional_params=[
                "num_results", "exclude_source_domain", "contents_mode",
                "include_domains", "exclude_domains",
                "start_published_date", "end_published_date",
            ],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "exclude_source_domain": "true",
                "num_results": "10",
                "contents_mode": "highlights",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_contents",
            label="Exa URL 内容提取",
            platform="web",
            description=(
                "输入已知 URL 列表，提取结构化内容。"
                "支持 highlights（10x token 高效）/ text / summary 三种模式，"
                "以及 subpages 子页面递归抓取（适合 docs 站点）。"
            ),
            status="verified",
            required_params=["urls"],
            optional_params=[
                "contents_mode", "max_age_hours", "subpages",
                "subpage_target", "summary_query", "text_max_characters",
            ],
            cost_hint="$0.001/page",
            provider="Exa API",
            content_type="web_page_markdown",
            method="exa",
            param_fields={
                "contents_mode": "highlights|text|summary",
                "max_age_hours": "0 (实时) | -1 (仅缓存)",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_research_paper",
            label="Exa 学术论文检索",
            platform="web",
            description=(
                "Exa category=publication 专项索引，覆盖 3.5 亿+ 学术论文、预印本、期刊文章。"
                "含引用数、作者、摘要等结构化元数据。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=["num_results", "contents_mode", "start_published_date"],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="news",
            method="exa",
            param_fields={
                "search_type": "auto",
                "category": "publication",
                "contents_mode": "summary",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_people_search",
            label="Exa 人物语义搜索",
            platform="web",
            description=(
                "Exa category=people 专项索引，覆盖 10 亿+ 人物档案。"
                "含职位、教育背景、社交链接。适合 OSINT 增强和 KOL 发现。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=["num_results", "contents_mode"],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="account",
            method="exa",
            param_fields={
                "search_type": "auto",
                "category": "people",
                "contents_mode": "highlights",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_financial_report",
            label="Exa 财报/SEC 检索",
            platform="web",
            description=(
                "Exa category=financial report 专项索引。"
                "检索 SEC 财务申报、财报、投资者关系文件。"
                "出海竞品调研和投资分析利器。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "num_results", "include_domains", "start_published_date",
                "end_published_date", "contents_mode",
            ],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="news",
            method="exa",
            param_fields={
                "search_type": "auto",
                "category": "financial report",
                "contents_mode": "highlights",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_deep_research",
            label="Exa 深度结构化研究",
            platform="web",
            description=(
                "Exa deep 模式（4-15s，$0.012/query）。多步推理 + output_schema 结构化输出。"
                "一次 API 调用完成多源研究 → 结构化 JSON + grounding 字段级引用。"
                "output_schema 为必填（JSON Schema 格式）。"
            ),
            status="verified",
            required_params=["query", "output_schema"],
            optional_params=[
                "num_results", "system_prompt", "additional_queries",
                "contents_mode", "include_domains",
            ],
            cost_hint="$0.012/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "search_type": "deep",
                "contents_mode": "highlights",
                "num_results": "10",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_deep_reasoning",
            label="Exa 深度推理研究",
            platform="web",
            description=(
                "Exa deep-reasoning 模式（12-40s，$0.015/query）。"
                "最强推理合成，适合高复杂度研究报告生成。"
                "支持 additionalQueries 多查询变体，output_schema 结构化输出。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "output_schema", "system_prompt", "additional_queries",
                "num_results", "contents_mode",
            ],
            cost_hint="$0.015/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "search_type": "deep-reasoning",
                "contents_mode": "highlights",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_answer",
            label="Exa 带引用问答",
            platform="web",
            description=(
                "Exa /answer 端点（$0.005/query）。"
                "输入自然语言问题，返回综合答案 + 信源引用（标题/URL/日期/作者）。"
                "支持 output_schema 结构化答案输出。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=["output_schema", "text"],
            cost_hint="$0.005/query",
            provider="Exa API",
            content_type="ai_answer",
            method="exa",
            param_fields={
                "text": "false",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_agent_research",
            label="Exa Agent 深度研究",
            platform="web",
            description=(
                "异步研究任务：多步检索、列表构建与结构化输出。按 effort 计费，"
                "medium 约 $0.10/次；结果返回文本、结构化输出与字段级引用。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "effort", "output_schema", "system_prompt",
                "max_cost_dollars", "timeout_seconds",
            ],
            cost_hint="$0.10/run (medium)",
            provider="Exa API",
            content_type="research",
            method="exa",
            param_fields={
                "effort": "medium",
                "max_cost_dollars": "5",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_search_instant",
            label="Exa 极速搜索（instant）",
            platform="web",
            description=(
                "Exa instant 模式（官方 p50 低于 150ms）。极速语义搜索，"
                "适合实时补全、对话类场景。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=["num_results", "contents_mode", "include_domains"],
            cost_hint="$0.004/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "search_type": "instant",
                "contents_mode": "highlights",
                "num_results": "5",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_search_fast",
            label="Exa 快速搜索（450ms）",
            platform="web",
            description=(
                "Exa fast 模式（~450ms）。速度与质量平衡，"
                "适合批量处理场景和用户交互场景。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "num_results", "contents_mode", "include_domains",
                "start_published_date", "end_published_date",
            ],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "search_type": "fast",
                "contents_mode": "highlights",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_search_lite",
            label="Exa 缓存搜索（lite，$4/1k）",
            platform="web",
            description=(
                "Exa lite 模式（约 450ms）。只读缓存，单价 $4/1k，"
                "是全部搜索类型里最便宜的一档。适合高频、低延迟任务。"
                "缓存未命中时返回的结果可能很少。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "num_results", "contents_mode", "include_domains",
                "exclude_domains", "max_age_hours",
            ],
            cost_hint="$0.004/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "search_type": "lite",
                "contents_mode": "highlights",
                "num_results": "10",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_personal_site",
            label="Exa 个人博客/站点检索",
            platform="web",
            description=(
                "Exa category=personal site。"
                "检索个人博客、个人主页，发现行业从业者观点和 KOL 原创内容。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "num_results", "contents_mode",
                "start_published_date", "end_published_date",
            ],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="news",
            method="exa",
            param_fields={
                "search_type": "auto",
                "category": "personal site",
                "contents_mode": "highlights",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_domain_search",
            label="Exa 域名精准搜索",
            platform="web",
            description=(
                "Exa 带域名白名单的精准语义搜索（最多 1200 个域名）。"
                "适合垂直领域内的精准检索，如指定多个竞品官网或特定媒体源。"
            ),
            status="verified",
            required_params=["query", "include_domains"],
            optional_params=[
                "num_results", "exclude_domains", "contents_mode",
                "start_published_date", "end_published_date",
            ],
            cost_hint="$0.007/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "search_type": "auto",
                "contents_mode": "highlights",
                "include_domains": '["example.com","another.com"]',
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="exa_deep_lite",
            label="Exa 轻量合成研究（4s）",
            platform="web",
            description=(
                "Exa deep-lite 模式（~4s，$0.012/query）。"
                "轻量合成输出，比完整 deep 延迟低但有合成能力。"
                "支持 output_schema 结构化提取。"
            ),
            status="verified",
            required_params=["query"],
            optional_params=[
                "output_schema", "system_prompt", "num_results",
                "contents_mode", "include_domains",
            ],
            cost_hint="$0.012/query",
            provider="Exa API",
            content_type="search_result",
            method="exa",
            param_fields={
                "search_type": "deep-lite",
                "contents_mode": "highlights",
            },
        ),
    ]

    topic_radar_endpoints = [
        CollectorEndpointMetadata(
            endpoint_type="instagram_topic_search",
            label="Instagram 欧洲话题检索",
            platform="instagram",
            description=(
                "按原生语言关键词检索 Instagram 关联话题与 Hashtag，"
                "输出主口径 post_count(posts) 与辅口径 avg_engagement(interactions)。"
                "离线模式使用确定性仿真数据。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=[
                "locale",
                "category_line",
                "word_type",
                "max_results",
                "snapshot_version",
                "provider",
            ],
            cost_hint=None,
            provider="Offline Fixture / Pluggable Topic Provider",
            content_type="trend",
            method="topic_search",
            param_fields={
                "locale": "DE-de",
                "category_line": "beauty",
                "word_type": "product",
                "max_results": "8",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="youtube_topic_search",
            label="YouTube 欧洲话题检索",
            platform="youtube",
            description=(
                "按原生语言关键词检索 YouTube 关联话题与 Hashtag，"
                "输出主口径 view_count(views) 与辅口径 video_count(videos)。"
                "离线模式使用确定性仿真数据。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=[
                "locale",
                "category_line",
                "word_type",
                "max_results",
                "snapshot_version",
                "provider",
            ],
            cost_hint=None,
            provider="Offline Fixture / Pluggable Topic Provider",
            content_type="trend",
            method="topic_search",
            param_fields={
                "locale": "DE-de",
                "category_line": "beauty",
                "word_type": "product",
                "max_results": "8",
            },
        ),
        CollectorEndpointMetadata(
            endpoint_type="tiktok_topic_search",
            label="TikTok 欧洲话题检索",
            platform="tiktok",
            description=(
                "按原生语言关键词检索 TikTok 关联话题与 Hashtag，"
                "输出主口径 view_count(views) 与辅口径 publish_count(videos)。"
                "离线模式使用确定性仿真数据。"
            ),
            status="verified",
            required_params=["keyword"],
            optional_params=[
                "locale",
                "category_line",
                "word_type",
                "max_results",
                "snapshot_version",
                "provider",
            ],
            cost_hint=None,
            provider="Offline Fixture / Pluggable Topic Provider",
            content_type="trend",
            method="topic_search",
            param_fields={
                "locale": "DE-de",
                "category_line": "beauty",
                "word_type": "product",
                "max_results": "8",
            },
        ),
    ]

    catalog = CollectorCatalogResponse(
        collectors=[
            CollectorCatalogEntry(
                collector_type="tikhub_social",
                label="TikHub Social",
                platform="tikhub",
                endpoints=tikhub_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="topic_radar",
                label="欧洲话题雷达（IG/YouTube/TikTok）",
                platform="social",
                endpoints=topic_radar_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="apify_actor",
                label="Apify Actors",
                platform="apify",
                endpoints=apify_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="github",
                label="GitHub",
                platform="github",
                endpoints=github_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="rss_web",
                label="RSS / 公开网页",
                platform="web",
                endpoints=rss_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="browser",
                label="浏览器自动化",
                platform="web",
                endpoints=browser_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="ecommerce_web",
                label="电商独立站",
                platform="ecommerce",
                endpoints=ecommerce_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="regulatory",
                label="监管 / 召回公告",
                platform="regulatory",
                endpoints=regulatory_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="anysearch",
                label="AnySearch 搜索采集",
                platform="web",
                endpoints=anysearch_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="jina_reader",
                label="Jina Reader 页面转 Markdown",
                platform="web",
                endpoints=jina_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="osint",
                label="OSINT 用户名追踪",
                platform="web",
                endpoints=osint_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="twscrape",
                label="X/Twitter 免费多账号采集",
                platform="x",
                endpoints=twscrape_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="anydoc",
                label="文档转 Markdown",
                platform="web",
                endpoints=anydoc_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="bilibili",
                label="Bilibili / B站",
                platform="bilibili",
                endpoints=bilibili_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="weibo",
                label="微博",
                platform="weibo",
                endpoints=weibo_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="zhihu",
                label="知乎",
                platform="zhihu",
                endpoints=zhihu_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="serp",
                label="搜索引擎结果 (百度/Bing/DDG)",
                platform="web",
                endpoints=serp_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="kuaishou",
                label="快手",
                platform="kuaishou",
                endpoints=kuaishou_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="firecrawl",
                label="Firecrawl 全站结构化采集",
                platform="web",
                endpoints=firecrawl_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="tech_blog",
                label="技术博客采集 (Dev.to / 掘金 / Substack)",
                platform="web",
                endpoints=tech_blog_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="tech_stack",
                label="网页技术栈检测",
                platform="web",
                endpoints=tech_stack_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="spiderfoot",
                label="SpiderFoot OSINT 威胁情报",
                platform="web",
                endpoints=spiderfoot_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="bestblogs",
                label="BestBlogs AI 精选内容",
                platform="web",
                endpoints=bestblogs_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="blackbird",
                label="Blackbird 用户名/邮箱 OSINT",
                platform="web",
                endpoints=blackbird_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="aliens_eye",
                label="Aliens Eye ML-OSINT",
                platform="web",
                endpoints=aliens_eye_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="robin",
                label="Robin 暗网情报",
                platform="web",
                endpoints=robin_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="browser_use",
                label="Browser Use AI 浏览器",
                platform="web",
                endpoints=browser_use_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="hackernews",
                label="Hacker News",
                platform="hackernews",
                endpoints=hackernews_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="npm",
                label="npm 包注册表",
                platform="npm",
                endpoints=npm_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="pypi",
                label="PyPI Python 包",
                platform="pypi",
                endpoints=pypi_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="crates",
                label="crates.io Rust 包",
                platform="crates",
                endpoints=crates_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="rubygems",
                label="RubyGems Ruby 包",
                platform="rubygems",
                endpoints=rubygems_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="golang",
                label="pkg.go.dev Go 包",
                platform="golang",
                endpoints=go_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="packagist",
                label="Packagist PHP 包",
                platform="packagist",
                endpoints=packagist_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="nuget",
                label="NuGet .NET 包",
                platform="nuget",
                endpoints=nuget_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="pubdev",
                label="pub.dev Dart/Flutter 包",
                platform="pubdev",
                endpoints=pubdev_endpoints,
            ),
            CollectorCatalogEntry(
                collector_type="exa",
                label="Exa AI 语义搜索",
                platform="web",
                endpoints=exa_endpoints,
            ),
        ]
    )
    from data_intelligence_hub.collectors.endpoint_catalog import _ENDPOINT_TO_COLLECTOR
    from data_intelligence_hub.collectors.outbound_policy import host_block_reason

    # 逐端点判定。受控 HTTP 采集器的批准是主机级的，只看类型会把
    # 未批准的主机显示成可用，用户点采集才失败。
    # 固定目标 URL 登记在 param_fields["url"]；没有登记表示目标由调用方传入。
    for group in catalog.collectors:
        for endpoint in group.endpoints:
            actual_type = _ENDPOINT_TO_COLLECTOR.get(endpoint.endpoint_type, group.collector_type)
            endpoint.policy_block_reason = host_block_reason(
                actual_type, endpoint.param_fields.get("url")
            )

    # Runtime availability. Direct callers (service layer, unit tests) pass no
    # session and keep the static catalog. The HTTP route gets a session, so
    # live_status reflects providers/status without changing static status.
    if session is None:
        return catalog

    try:
        # Imported here: platform_packages.service imports this module, so a
        # module-level import would be circular.
        from data_intelligence_hub.platform_packages.service import get_provider_status

        provider_status = await get_provider_status(session)
    except Exception as exc:
        logger.warning("collector_catalog_live_status_failed: %s", exc)
        return catalog

    statuses = {
        endpoint.endpoint_type: endpoint.availability
        for endpoint in provider_status.endpoints
    }
    return CollectorCatalogResponse(
        collectors=[
            entry.model_copy(
                update={"endpoints": _apply_live_status(entry.endpoints, statuses)}
            )
            for entry in catalog.collectors
        ]
    )


class EndpointTestResult(BaseModel):
    endpoint_type: str
    last_run_id: str | None
    last_run_status: str | None
    last_run_at: str | None
    last_records_count: int | None
    last_error_message: str | None


class CollectorDocsEndpoint(BaseModel):
    endpoint_type: str
    label: str
    platform: str
    description: str
    status: str
    required_params: list[str]
    optional_params: list[str]
    cost_hint: str | None
    provider: str
    content_type: str
    method: str
    param_fields: dict[str, str]
    test_result: EndpointTestResult | None
    policy_block_reason: str | None = None


class CollectorDocsEntry(BaseModel):
    collector_type: str
    label: str
    platform: str
    endpoints: list[CollectorDocsEndpoint]


class CollectorDocsResponse(BaseModel):
    groups: list[CollectorDocsEntry]
    total_endpoints: int
    tested_endpoints: int
    success_endpoints: int


def _counts_as_success(test_result: EndpointTestResult | None) -> bool:
    """A success with zero records is an empty result, not a usable endpoint."""
    return bool(
        test_result is not None
        and test_result.last_run_status == "success"
        and (test_result.last_records_count or 0) > 0
    )


@router.get("/docs", response_model=CollectorDocsResponse)
async def get_collector_docs(session: SessionDep) -> CollectorDocsResponse:
    catalog = await get_collector_catalog()

    rows = await session.execute(
        text("""
            SELECT DISTINCT ON (endpoint_type)
                COALESCE(
                    SUBSTRING(ct.name FROM '\\[quick\\] \\[quick\\] \\[test\\] (.+)$'),
                    SUBSTRING(ct.name FROM '\\[quick\\] \\[test\\] (.+)$')
                ) AS endpoint_type,
                tr.id AS run_id,
                tr.status,
                tr.finished_at,
                tr.records_count,
                tr.error_message
            FROM collection_tasks ct
            JOIN LATERAL (
                SELECT id, status, finished_at, records_count, error_message
                FROM task_runs
                WHERE task_id = ct.id
                ORDER BY created_at DESC
                LIMIT 1
            ) tr ON true
            WHERE ct.name LIKE '[quick] [test]%'
               OR ct.name LIKE '[quick] [quick] [test]%'
            ORDER BY endpoint_type, ct.created_at DESC
        """)
    )
    test_map: dict[str, EndpointTestResult] = {}
    for row in rows.mappings():
        ep = row["endpoint_type"]
        if ep:
            test_map[ep] = EndpointTestResult(
                endpoint_type=ep,
                last_run_id=str(row["run_id"]) if row["run_id"] else None,
                last_run_status=row["status"],
                last_run_at=row["finished_at"].isoformat() if row["finished_at"] else None,
                last_records_count=row["records_count"],
                last_error_message=row["error_message"],
            )

    groups: list[CollectorDocsEntry] = []
    total = 0
    tested = 0
    success = 0

    for entry in catalog.collectors:
        doc_eps: list[CollectorDocsEndpoint] = []
        for ep in entry.endpoints:
            tr = test_map.get(ep.endpoint_type)
            doc_eps.append(CollectorDocsEndpoint(
                endpoint_type=ep.endpoint_type,
                label=ep.label,
                platform=ep.platform,
                description=ep.description,
                status=ep.status,
                required_params=ep.required_params,
                optional_params=ep.optional_params,
                cost_hint=ep.cost_hint,
                provider=ep.provider,
                content_type=ep.content_type,
                method=ep.method,
                param_fields=ep.param_fields,
                test_result=tr,
                policy_block_reason=ep.policy_block_reason,
            ))
            total += 1
            if tr:
                tested += 1
                # A successful run with zero records is an empty result, not a
                # usable endpoint. Counting it as success hides silent breaks.
                if _counts_as_success(tr):
                    success += 1
        groups.append(CollectorDocsEntry(
            collector_type=entry.collector_type,
            label=entry.label,
            platform=entry.platform,
            endpoints=doc_eps,
        ))

    return CollectorDocsResponse(
        groups=groups,
        total_endpoints=total,
        tested_endpoints=tested,
        success_endpoints=success,
    )
