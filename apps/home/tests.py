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
    def test_sitemap_xml_escapes_host_characters(self):
        resp = self.client.get(reverse("sitemap_xml"), HTTP_HOST="evil.example.com")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("<loc>http://evil.example.com/</loc>", resp.content.decode("utf-8"))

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
