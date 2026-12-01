from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse

from apps.user_profile.models import Profile

User = get_user_model()


class UserSettingsSecurityTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="settings_u1",
            email="settings_u1@example.com",
            password="StrongPass99!@#",
        )
        self.staff_user = User.objects.create_user(
            username="staff_u1",
            email="staff_u1@example.com",
            password="StrongPass99!@#",
            is_staff=True,
        )

    def tearDown(self):
        cache.clear()

    def test_weak_password_rejected_by_settings_view(self):
        self.client.force_login(self.user)
        resp = self.client.post(
            reverse("user_settings:settings"),
            {
                "username": self.user.username,
                "email": self.user.email,
                "current_password": "StrongPass99!@#",
                "new_password": "password123",
                "confirm_password": "password123",
            },
            follow=True,
        )
        self.assertEqual(resp.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("StrongPass99!@#"))
        self.assertFalse(self.user.check_password("password123"))

    def test_email_change_requires_current_password(self):
        self.client.force_login(self.user)
        self.client.post(
            reverse("user_settings:settings"),
            {
                "username": self.user.username,
                "email": "attacker@example.com",
            },
        )
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "settings_u1@example.com")

        self.client.post(
            reverse("user_settings:settings"),
            {
                "username": self.user.username,
                "email": "verified_new@example.com",
                "current_password": "StrongPass99!@#",
            },
        )
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "verified_new@example.com")

    def test_unicode_and_oversized_username_and_profile_name_bounds(self):
        self.client.force_login(self.user)
        # Cyrillic homoglyph 'а' in username must be rejected
        self.client.post(
            reverse("user_settings:settings"),
            {"username": "аdmin_user", "email": self.user.email},
        )
        self.user.refresh_from_db()
        self.assertEqual(self.user.username, "settings_u1")

        # Oversized profile_name truncated safely without 500 crash
        resp = self.client.post(
            reverse("user_settings:settings"),
            {
                "username": self.user.username,
                "email": self.user.email,
                "profile_name": "N" * 80,
            },
        )
        self.assertEqual(resp.status_code, 302)
        profile = Profile.objects.get(user=self.user)
        self.assertEqual(len(profile.profile_name), 30)

    @override_settings(IS_OFFLINE_CLIENT=True)
    def test_sync_database_requires_staff_and_hides_raw_db_errors(self):
        self.client.force_login(self.user)
        resp_non_staff = self.client.post(reverse("user_settings:sync"))
        self.assertEqual(resp_non_staff.status_code, 403)

        self.client.force_login(self.staff_user)
        with patch(
            "apps.user_settings.views.run_database_sync",
            side_effect=RuntimeError("password authentication failed for postgres://secret"),
        ):
            resp_staff = self.client.post(reverse("user_settings:sync"))
        self.assertEqual(resp_staff.status_code, 500)
        self.assertNotIn("postgres://secret", resp_staff.json()["error"])
