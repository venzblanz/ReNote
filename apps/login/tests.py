from unittest.mock import patch
from django.test import TestCase, override_settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.urls import reverse
from django.core import mail

User = get_user_model()


class PasswordResetTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="testuser",
            email="testuser@example.com",
            password="oldpassword123",
        )
        self.reset_url = reverse("login:password_reset")
        self.reset_done_url = reverse("login:password_reset_done")

    def tearDown(self):
        cache.clear()

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_password_reset_success_sends_email(self):
        """Test submitting valid username looks up linked email and sends clean email without username."""
        response = self.client.post(self.reset_url, {"username": "testuser"})
        self.assertRedirects(response, self.reset_done_url)
        self.assertEqual(len(mail.outbox), 1)
        sent_email = mail.outbox[0]
        self.assertEqual(sent_email.to, ["testuser@example.com"])
        self.assertIn("Reset your password", sent_email.subject)
        self.assertIn("reset/", sent_email.body)
        self.assertNotIn("testuser", sent_email.body)
        if sent_email.alternatives:
            html_body = sent_email.alternatives[0][0]
            self.assertNotIn("testuser", html_body)
            self.assertNotIn("linear-gradient", html_body)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_password_reset_nonexistent_username(self):
        """Nonexistent username redirects to done without sending email or leaking user existence."""
        response = self.client.post(self.reset_url, {"username": "nobody_exists_here"})
        self.assertRedirects(response, self.reset_done_url)
        self.assertEqual(len(mail.outbox), 0)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    @patch("django.core.mail.message.EmailMultiAlternatives.send")
    def test_password_reset_handles_mail_exception_gracefully(self, mock_send):
        """
        When email delivery fails (e.g. SMTP connection timeout / blocked port),
        the view must NOT crash with 500. CustomPasswordResetForm catches it,
        logs the error, and redirects gracefully to password_reset_done.
        """
        mock_send.side_effect = TimeoutError("Connection to SMTP port timed out")

        with self.assertLogs("apps.login.forms", level="ERROR") as cm:
            response = self.client.post(self.reset_url, {"username": "testuser"})

        self.assertRedirects(response, self.reset_done_url)
        self.assertTrue(any("Failed to send password reset email" in log for log in cm.output))


class AuthRateLimitAndUsernameValidationTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="valid_user1",
            email="valid_user1@example.com",
            password="StrongPass99!@#",
        )

    def tearDown(self):
        cache.clear()

    def test_login_rate_limiting_returns_429(self):
        url = reverse("login:login")
        for i in range(10):
            resp = self.client.post(url, {"username": "valid_user1", "password": "wrong"})
            self.assertEqual(resp.status_code, 200)
        resp_blocked = self.client.post(url, {"username": "valid_user1", "password": "wrong"})
        self.assertEqual(resp_blocked.status_code, 429)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_password_reset_rate_limiting_returns_429(self):
        url = reverse("login:password_reset")
        for _ in range(3):
            resp = self.client.post(url, {"username": "valid_user1"})
            self.assertEqual(resp.status_code, 302)
        resp_blocked = self.client.post(url, {"username": "valid_user1"})
        self.assertEqual(resp_blocked.status_code, 429)

    def test_register_rejects_unicode_spoof_and_rate_limits(self):
        url = reverse("register:register")
        # Cyrillic homoglyph / bidi control / oversized username rejected cleanly
        for bad_name in ("аdmin123", "user\u202ename", "u" * 35):
            resp = self.client.post(
                url,
                {
                    "username": bad_name,
                    "email": "newu@example.com",
                    "password1": "StrongPass99!@#",
                    "password2": "StrongPass99!@#",
                    "terms": "on",
                },
            )
            self.assertEqual(resp.status_code, 200)
            self.assertFalse(User.objects.filter(email="newu@example.com").exists())

        # Exhaust remaining IP registration budget (5 total allowed per 15m)
        for i in range(2):
            self.client.post(url, {"username": "xx"})
        resp_blocked = self.client.post(url, {"username": "xx"})
        self.assertEqual(resp_blocked.status_code, 429)
