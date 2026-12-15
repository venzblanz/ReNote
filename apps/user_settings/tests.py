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

    def test_account_deactivate_and_delete_require_current_password(self):
        self.client.force_login(self.user)
        # Deactivate without password fails and keeps account active
        self.client.post(reverse("user_settings:deactivate"), {})
        self.user.refresh_from_db()
        self.assertTrue(self.user.is_active)

        # Delete without password fails even with DELETE typed
        self.client.post(reverse("user_settings:delete"), {"confirm_delete": "DELETE"})
        self.assertTrue(User.objects.filter(pk=self.user.pk).exists())

        # Delete with wrong password fails
        self.client.post(
            reverse("user_settings:delete"),
            {"confirm_delete": "DELETE", "current_password": "WrongPassword!"},
        )
        self.assertTrue(User.objects.filter(pk=self.user.pk).exists())

        # Delete with valid password + DELETE succeeds
        self.client.post(
            reverse("user_settings:delete"),
            {"confirm_delete": "DELETE", "current_password": "StrongPass99!@#"},
        )
        self.assertFalse(User.objects.filter(pk=self.user.pk).exists())


class SecretModeTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="secret_u1",
            email="secret_u1@example.com",
            password="StrongPass99!@#",
        )
        self.client.force_login(self.user)
        self.url = reverse("user_settings:secret_mode")

    def tearDown(self):
        cache.clear()

    def test_secret_pin_lifecycle_and_rate_limit(self):
        # Short PIN rejected
        bad_len = self.client.post(self.url, {"action": "setup_pin", "pin": "12"})
        self.assertEqual(bad_len.status_code, 400)

        # Valid PIN setup unlocks Secret Mode in session
        r_setup = self.client.post(self.url, {"action": "setup_pin", "pin": "9876"})
        self.assertEqual(r_setup.status_code, 200)
        self.assertTrue(r_setup.json()["unlocked"])
        self.assertTrue(r_setup.json()["has_pin"])

        # Lock returns to normal mode
        r_lock = self.client.post(self.url, {"action": "lock"})
        self.assertEqual(r_lock.status_code, 200)
        self.assertFalse(r_lock.json()["unlocked"])

        # Wrong PIN denied, and repeated wrong guesses trigger 429 rate limiting
        for _ in range(8):
            r_wrong = self.client.post(self.url, {"action": "unlock", "pin": "0000"})
            self.assertEqual(r_wrong.status_code, 403)
        r_limited = self.client.post(self.url, {"action": "unlock", "pin": "0000"})
        self.assertEqual(r_limited.status_code, 429)

        # Clear rate limit cache and unlock with valid PIN
        cache.clear()
        r_ok = self.client.post(self.url, {"action": "unlock", "pin": "9876"})
        self.assertEqual(r_ok.status_code, 200)
        self.assertTrue(r_ok.json()["unlocked"])

        # Disable requires correct current PIN
        r_bad_disable = self.client.post(self.url, {"action": "disable", "current_pin": "wrong"})
        self.assertEqual(r_bad_disable.status_code, 403)
        r_disable = self.client.post(self.url, {"action": "disable", "current_pin": "9876"})
        self.assertEqual(r_disable.status_code, 200)
        self.assertFalse(r_disable.json()["has_pin"])
        self.assertFalse(r_disable.json()["unlocked"])
