"""Static regression for the edge /assets vs /nav split.

Production symptom: GET https://scrapy.luteos.com/assets returned the static
functional-navigation page instead of the console assets route, so the
Next.js page, its RSC payload and the legacy /datasets redirect target were
all hijacked by an nginx `location = /assets` alias.

This test is static only: it reads the checked-in edge config, the compose
mount and the nav page. It does not start containers, call production or
require a browser.

Run:
    python3 -m unittest tests/test_edge_nav_config.py -v
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EDGE_CONF = ROOT / "configs/deploy/scrapy/edge-nginx.conf"
COMPOSE = ROOT / "configs/deploy/scrapy/docker-compose.yml"
NAV_HTML = ROOT / "configs/deploy/scrapy/nav/index.html"

LOCATION_RE = re.compile(r"location\s+([^{]+?)\s*\{([^}]*)\}", re.DOTALL)
EMOJI_RE = re.compile(
    "["
    + chr(0x1F000) + "-" + chr(0x1FAFF)
    + chr(0x2600) + "-" + chr(0x27BF)
    + chr(0x2B00) + "-" + chr(0x2BFF)
    + chr(0xFE0F) + chr(0x200D)
    + "]"
)
HEX_COLOR_RE = re.compile(r"#[0-9a-fA-F]{3,8}\b")
FUNC_COLOR_RE = re.compile(r"\brgba?\(")


def _locations(text: str) -> dict[str, str]:
    """Map raw nginx location pattern -> block body.

    Comments are stripped first: this config's Chinese comments mention
    `location /` and `location = /nav`, which would otherwise be parsed as
    directives.
    """
    without_comments = re.sub(r"#[^\n]*", "", text)
    result: dict[str, str] = {}
    for match in LOCATION_RE.finditer(without_comments):
        pattern = " ".join(match.group(1).split())
        result[pattern] = match.group(2)
    return result


def _normalized(location_pattern: str) -> str:
    """Strip nginx match modifiers so `= /nav` and `/nav` compare alike."""
    return re.sub(r"^(?:=|~\*|~|\^~)\s+", "", location_pattern).strip()


def _style_block(html: str) -> str:
    match = re.search(r"<style>(.*?)</style>", html, re.DOTALL)
    assert match is not None, "nav page must contain a <style> block"
    return match.group(1)


class EdgeAssetsRoutingTest(unittest.TestCase):
    """`/assets` is console; `/nav` is the only static page."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.conf = EDGE_CONF.read_text(encoding="utf-8")
        cls.locations = _locations(cls.conf)
        cls.normalized = {
            _normalized(pattern): body for pattern, body in cls.locations.items()
        }

    def test_assets_is_not_intercepted_by_edge(self) -> None:
        offenders = [
            pattern
            for pattern in self.locations
            if _normalized(pattern) == "/assets"
            or _normalized(pattern).startswith("/assets/")
        ]
        self.assertEqual(
            offenders,
            [],
            f"/assets must fall through to the console proxy, found: {offenders}",
        )

    def test_assets_records_is_not_intercepted_by_edge(self) -> None:
        prefix_offenders = [
            pattern
            for pattern in self.locations
            if _normalized(pattern).startswith("/assets")
            and not pattern.startswith("=")
        ]
        self.assertEqual(prefix_offenders, [])
        self.assertIn("/", self.normalized)
        self.assertIn("proxy_pass http://console:3001;", self.normalized["/"])

    def test_nav_serves_only_the_static_page(self) -> None:
        self.assertIn("= /nav", self.locations, "missing location = /nav")
        nav_body = self.locations["= /nav"]
        self.assertIn("alias /etc/nginx/nav/index.html;", nav_body)
        self.assertNotIn("proxy_pass", nav_body)
        self.assertIn("default_type text/html;", nav_body)

        # /nav/ must not alias a file: a trailing slash triggers nginx's index
        # module and appends index.html to the alias path. Redirect instead.
        self.assertIn("= /nav/", self.locations, "missing location = /nav/")
        slash_body = self.locations["= /nav/"]
        self.assertIn("return 301 /nav;", slash_body)
        self.assertNotIn("alias", slash_body)
        self.assertNotIn("proxy_pass", slash_body)

        nav_locations = [
            pattern for pattern in self.locations if "nav" in pattern
        ]
        self.assertEqual(
            sorted(nav_locations),
            ["= /nav", "= /nav/"],
            "/nav must be exact-match only; no prefix or regex nav locations",
        )

    def test_api_docs_proxy_is_kept(self) -> None:
        self.assertIn("= /api/docs", self.locations)
        self.assertIn(
            "proxy_pass http://api:8000/docs;",
            self.locations["= /api/docs"],
        )

    def test_both_openapi_schema_urls_reach_fastapi_schema(self) -> None:
        for public_path in ("/openapi.json", "/api/openapi.json"):
            pattern = f"= {public_path}"
            with self.subTest(public_path=public_path):
                self.assertIn(pattern, self.locations)
                self.assertIn(
                    "proxy_pass http://api:8000/openapi.json;",
                    self.locations[pattern],
                )

    def test_compose_mounts_nav_directory(self) -> None:
        compose = COMPOSE.read_text(encoding="utf-8")
        self.assertIn("./nav:/etc/nginx/nav:ro", compose)


class NavPageTest(unittest.TestCase):
    """Nav page content contract: four entries, no emoji, no stale promise."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.html = NAV_HTML.read_text(encoding="utf-8")
        cls.style = _style_block(cls.html)

    def test_has_exactly_four_entrances(self) -> None:
        hrefs = re.findall(r'<a class="card" href="([^"]+)">', self.html)
        self.assertEqual(
            hrefs,
            ["/media-query/", "/", "/insight/", "/api/docs"],
            "the four functional entrances must stay stable",
        )

    def test_has_no_emoji(self) -> None:
        matches = EMOJI_RE.findall(self.html)
        self.assertEqual(matches, [], f"emoji found in nav page: {matches}")

    def test_api_card_displays_the_real_path(self) -> None:
        self.assertIn('<span class="path">/api/docs</span>', self.html)
        self.assertNotIn('<span class="path">/api/</span>', self.html)

    def test_has_no_stale_snapshot_count(self) -> None:
        self.assertNotRegex(self.html, r"5[,，]?285")
        self.assertNotIn("条视频", self.html)

    def test_uses_design_tokens_outside_the_primitive_block(self) -> None:
        end = self.style.index("}")
        rest = self.style[end + 1 :]
        self.assertIsNone(
            HEX_COLOR_RE.search(rest),
            "raw hex colors must stay in the :root primitive tokens",
        )
        self.assertIsNone(
            FUNC_COLOR_RE.search(rest),
            "raw rgb()/rgba() colors must stay in the :root primitive tokens",
        )
        for token in (
            "--surface-diagnostic",
            "--terminal-text",
            "--terminal-text-muted",
            "--terminal-accent",
            "--terminal-divider",
            "--border-subtle",
            "--radius-3",
            "--font-mono",
        ):
            self.assertIn(token, self.style, f"missing design token {token}")
        self.assertIn("var(--", rest)

    def test_no_decorative_accent_strips_or_emoji_classes(self) -> None:
        self.assertNotIn("::before", self.style)
        self.assertNotIn(".card.q", self.style)
        self.assertNotIn(".card.i", self.style)
        self.assertNotIn(".card.a", self.style)

    def test_has_visible_keyboard_focus(self) -> None:
        self.assertIn(":focus-visible", self.style)


if __name__ == "__main__":
    unittest.main()
