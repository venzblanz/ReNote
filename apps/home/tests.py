from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse

from apps.media_catalog.models import Media
from apps.user_library_log.models import UserLibraryLog
from renote.security import get_client_ip, sanitize_image_url

User = get_user_model()


class HomeSecurityRegressionTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="homeuser1",
            email="homeuser1@example.com",
            password="StrongPass99!@#",
        )

    def tearDown(self):
        cache.clear()

    def test_home_escapes_json_script_and_sanitizes_media_image(self):
        media = Media.objects.create(
            external_id="xss-test-1",
            media_type="anime",
            media_title='Bad</script><script>alert(1)</script>Title',
            media_description="Desc </script><img src=x onerror=alert(1)>",
            media_image="javascript:alert(1)",
            genre=["Action"],
        )
        UserLibraryLog.objects.create(
            user=self.user,
            media=media,
            status="completed",
            personal_rate=5,
            is_favorite=True,
        )
        self.client.force_login(self.user)
        resp = self.client.get(reverse("home:home"))
        self.assertEqual(resp.status_code, 200)
        body = resp.content.decode("utf-8")
        self.assertNotIn("</script><script>alert(1)</script>", body)
        self.assertIn(r"\u003C/script\u003E", body)
        self.assertNotIn("javascript:alert(1)", body)

    def test_sanitize_image_url_rejects_css_injection_and_private_hosts(self):
        self.assertEqual(sanitize_image_url("https://cdn.example.com/poster.jpg"), "https://cdn.example.com/poster.jpg")
        self.assertEqual(sanitize_image_url("javascript:alert(1)"), "")
        self.assertEqual(sanitize_image_url("https://cdn.example.com/a.jpg');background:red"), "")
        self.assertEqual(sanitize_image_url("http://127.0.0.1/secret.png"), "")
        self.assertEqual(sanitize_image_url("http://169.254.169.254/latest/meta-data/"), "")

    @override_settings(ALLOWED_HOSTS=["*"])
    def test_sitemap_xml_escapes_host_characters_and_lists_public_routes(self):
        resp = self.client.get(reverse("sitemap_xml"), HTTP_HOST="evil.example.com")
        self.assertEqual(resp.status_code, 200)
        xml_body = resp.content.decode("utf-8")
        self.assertIn("<loc>http://evil.example.com/login/</loc>", xml_body)
        self.assertIn("<loc>http://evil.example.com/register/</loc>", xml_body)
        self.assertIn("<loc>http://evil.example.com/terms/</loc>", xml_body)
        self.assertIn("<loc>http://evil.example.com/privacy/</loc>", xml_body)
        self.assertNotIn("<loc>http://evil.example.com/</loc>", xml_body)

    def test_healthz_and_robots_txt_and_seo_meta_tags(self):
        health_resp = self.client.get(reverse("healthz"))
        self.assertEqual(health_resp.status_code, 200)
        self.assertEqual(health_resp.json(), {"status": "ok", "database": "ok"})
        self.assertEqual(health_resp["Cache-Control"], "no-store")

        robots_resp = self.client.get(reverse("robots_txt"))
        self.assertEqual(robots_resp.status_code, 200)
        robots_txt = robots_resp.content.decode("utf-8")
        self.assertIn("Disallow: /healthz/", robots_txt)
        self.assertIn("Disallow: /login/reset/", robots_txt)

        login_resp = self.client.get(reverse("login:login"))
        self.assertEqual(login_resp.status_code, 200)
        login_html = login_resp.content.decode("utf-8")
        self.assertIn('<link rel="canonical"', login_html)
        self.assertIn('"@type": "WebApplication"', login_html)

        terms_resp = self.client.get("/register/terms/")
        self.assertEqual(terms_resp.status_code, 200)
        self.assertIn('/terms/"', terms_resp.content.decode("utf-8"))

        not_found_resp = self.client.get("/this-route-does-not-exist-xyz/")
        self.assertEqual(not_found_resp.status_code, 404)
        self.assertIn("noindex, nofollow", not_found_resp.content.decode("utf-8"))

    def test_home_view_uses_bounded_queries_and_caps_dom_cards(self):
        for i in range(18):
            m = Media.objects.create(
                external_id=f"perf-anime-{i}",
                media_type="anime",
                media_title=f"Perf Anime {i}",
                media_image="https://cdn.example.com/p.jpg",
                genre=["Action"],
            )
            UserLibraryLog.objects.create(
                user=self.user,
                media=m,
                status="watching",
                personal_rate=4,
            )

        self.client.force_login(self.user)
        # Warm avatar cache first, then assert home_view executes only 3 queries total
        self.client.get(reverse("home:home"))
        with self.assertNumQueries(3):
            resp = self.client.get(reverse("home:home"))
        self.assertEqual(resp.status_code, 200)
        html = resp.content.decode("utf-8")
        # 12 anime cards rendered on Home, while pickerLibraryData holds all 18
        self.assertEqual(html.count('class="media-card"'), 12)
        self.assertIn('"anime": 18', html)

    @override_settings(TRUSTED_PROXY_COUNT=1)
    def test_get_client_ip_uses_rightmost_untrusted_proxy_hop(self):
        rf = self.client.request().wsgi_request.__class__ if False else None
        from django.test import RequestFactory
        req = RequestFactory().get(
            "/",
            REMOTE_ADDR="10.0.0.1",
            HTTP_X_FORWARDED_FOR="1.2.3.4, 198.51.100.42",
        )
        self.assertEqual(get_client_ip(req), "198.51.100.42")
