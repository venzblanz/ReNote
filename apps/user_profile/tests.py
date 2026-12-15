from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import RequestFactory, TestCase
from django.urls import reverse

from apps.user_profile.context_processors import user_avatar_processor
from apps.user_profile.models import AVAILABLE_AVATARS, Profile
from renote.cache_utils import user_avatar_cache_key

User = get_user_model()


class UserAvatarCacheTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user_a = User.objects.create_user(
            username="avatar_u1",
            email="avatar_u1@example.com",
            password="StrongPass99!@#",
        )
        self.user_b = User.objects.create_user(
            username="avatar_u2",
            email="avatar_u2@example.com",
            password="StrongPass99!@#",
        )
        Profile.objects.create(user=self.user_a, profile_image=AVAILABLE_AVATARS[1])
        Profile.objects.create(user=self.user_b, profile_image=AVAILABLE_AVATARS[2])
        self.rf = RequestFactory()

    def tearDown(self):
        cache.clear()

    def test_avatar_cache_is_user_scoped_and_invalidated_on_update(self):
        req_a = self.rf.get("/")
        req_a.user = self.user_a
        req_b = self.rf.get("/")
        req_b.user = self.user_b

        self.assertEqual(user_avatar_processor(req_a)["user_avatar"], AVAILABLE_AVATARS[1])
        self.assertEqual(user_avatar_processor(req_b)["user_avatar"], AVAILABLE_AVATARS[2])
        self.assertEqual(cache.get(user_avatar_cache_key(self.user_a.pk)), AVAILABLE_AVATARS[1])
        self.assertEqual(cache.get(user_avatar_cache_key(self.user_b.pk)), AVAILABLE_AVATARS[2])

        # Profile view is strictly read-only; edits go through user_settings:settings
        self.client.force_login(self.user_a)
        new_avatar = AVAILABLE_AVATARS[3]
        denied_post = self.client.post(
            reverse("user_profile:profile"),
            {"profile_name": "Updated", "bio": "Hi", "profile_image": new_avatar},
        )
        self.assertEqual(denied_post.status_code, 405)

        # Updating profile in Settings invalidates user_a's cache entry only
        resp = self.client.post(
            reverse("user_settings:settings"),
            {"profile_name": "Updated", "bio": "Hi", "profile_image": new_avatar},
        )
        self.assertEqual(resp.status_code, 302)
        self.assertIsNone(cache.get(user_avatar_cache_key(self.user_a.pk)))
        self.assertEqual(user_avatar_processor(req_a)["user_avatar"], new_avatar)
        self.assertEqual(user_avatar_processor(req_b)["user_avatar"], AVAILABLE_AVATARS[2])


class PublicProfileAndQrTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="qr_owner",
            email="qr_owner@example.com",
            password="StrongPass99!@#",
        )
        self.profile = Profile.objects.create(user=self.user, profile_name="Lotus Fan", is_public=True)

    def tearDown(self):
        cache.clear()

    def test_public_profile_isolates_secret_and_private_folders_and_renders_qr(self):
        from io import BytesIO
        from PIL import Image
        from apps.media_catalog.models import Media
        from apps.user_library_log.models import FolderItem, LibraryFolder, UserLibraryLog

        m_pub = Media.objects.create(external_id="pub-1", media_type="anime", media_title="Public Anime")
        m_sec = Media.objects.create(external_id="sec-1", media_type="anime", media_title="Top Secret Anime")
        UserLibraryLog.objects.create(user=self.user, media=m_pub, status="completed", is_favorite=True, is_secret=False)
        UserLibraryLog.objects.create(user=self.user, media=m_sec, status="completed", is_favorite=True, is_secret=True)

        f_pub = LibraryFolder.objects.create(user=self.user, name="Public Picks", visibility=LibraryFolder.VISIBILITY_PUBLIC)
        f_unl = LibraryFolder.objects.create(user=self.user, name="Unlisted Picks", visibility=LibraryFolder.VISIBILITY_UNLISTED)
        f_sec = LibraryFolder.objects.create(user=self.user, name="Secret Picks", visibility=LibraryFolder.VISIBILITY_PRIVATE, is_secret=True)
        f_fav = LibraryFolder.objects.create(user=self.user, name="Favorites", visibility=LibraryFolder.VISIBILITY_PRIVATE)
        self.assertTrue(bool(f_pub or f_unl or f_sec))

        # When Favorites folder is private, highlighted favorites MUST NOT leak on public profile,
        # nor should aggregate private library stats (total titles / avg rating) leak.
        resp_priv_fav = self.client.get(reverse("public_profile", args=[self.user.username]))
        self.assertEqual(resp_priv_fav.status_code, 200)
        html_priv_fav = resp_priv_fav.content.decode("utf-8")
        self.assertIn("Public Picks", html_priv_fav)
        self.assertNotIn("Unlisted Picks", html_priv_fav)
        self.assertNotIn("Secret Picks", html_priv_fav)
        self.assertNotIn("Public Anime", html_priv_fav)
        self.assertNotIn("Top Secret Anime", html_priv_fav)
        self.assertNotIn("Avg Rating", html_priv_fav)
        self.assertNotIn("avg rating", html_priv_fav.lower())

        # When Favorites folder is set to Public, it appears in Public Collections (no redundant Highlighted Favorites block)
        f_fav.visibility = LibraryFolder.VISIBILITY_PUBLIC
        f_fav.save(update_fields=["visibility"])
        resp = self.client.get(reverse("public_profile", args=[self.user.username]))
        self.assertEqual(resp.status_code, 200)
        html = resp.content.decode("utf-8")
        self.assertIn("Public Picks", html)
        self.assertIn("Favorites", html)
        self.assertNotIn("Highlighted Favorites", html)
        self.assertNotIn("Top Secret Anime", html)

        # Guest QR PNG works when profile is public
        qr_resp = self.client.get(reverse("public_profile_qr", args=[self.user.username]))
        self.assertEqual(qr_resp.status_code, 200)
        self.assertEqual(qr_resp["Content-Type"], "image/png")
        img = Image.open(BytesIO(qr_resp.content))
        self.assertEqual(img.size, (840, 1080))

        # Disable public profile via API
        self.client.force_login(self.user)
        share_resp = self.client.post(
            reverse("user_profile:share_settings"),
            data='{"is_public": false}',
            content_type="application/json",
        )
        self.assertEqual(share_resp.status_code, 200)
        self.assertFalse(share_resp.json()["is_public"])

        # Anonymous guest now blocked from profile contents & guest QR
        self.client.logout()
        priv_resp = self.client.get(reverse("public_profile", args=[self.user.username]))
        self.assertEqual(priv_resp.status_code, 200)
        priv_html = priv_resp.content.decode("utf-8")
        self.assertIn("This profile is private", priv_html)
        self.assertNotIn("Public Picks", priv_html)
        qr_priv = self.client.get(reverse("public_profile_qr", args=[self.user.username]))
        self.assertEqual(qr_priv.status_code, 404)
