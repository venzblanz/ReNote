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

        # Updating profile invalidates user_a's cache entry only
        self.client.force_login(self.user_a)
        new_avatar = AVAILABLE_AVATARS[3]
        resp = self.client.post(
            reverse("user_profile:profile"),
            {"profile_name": "Updated", "bio": "Hi", "profile_image": new_avatar},
        )
        self.assertEqual(resp.status_code, 302)
        self.assertIsNone(cache.get(user_avatar_cache_key(self.user_a.pk)))
        self.assertEqual(user_avatar_processor(req_a)["user_avatar"], new_avatar)
        self.assertEqual(user_avatar_processor(req_b)["user_avatar"], AVAILABLE_AVATARS[2])
