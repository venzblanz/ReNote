from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from django.urls import reverse

from apps.library.api import search_open_library
from apps.media_catalog.models import Media
from apps.user_library_log.models import FolderItem, LibraryFolder, UserLibraryLog

User = get_user_model()


class LibrarySecurityAndBoundsTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user_a = User.objects.create_user(
            username="libuser_a",
            email="libuser_a@example.com",
            password="StrongPass99!@#",
        )
        self.user_b = User.objects.create_user(
            username="libuser_b",
            email="libuser_b@example.com",
            password="StrongPass99!@#",
        )
        self.media = Media.objects.create(
            external_id="safe-1",
            media_type="anime",
            media_title="Original Title",
            media_image="https://cdn.example.com/original.jpg",
            genre=["Action"],
        )
        self.log_a = UserLibraryLog.objects.create(
            user=self.user_a,
            media=self.media,
            status="watching",
            personal_rate=4,
            rewatch_count=1,
        )

    def tearDown(self):
        cache.clear()

    def test_save_title_validates_inputs_and_does_not_overwrite_existing_media(self):
        self.client.force_login(self.user_b)

        # Invalid media_type rejected
        bad_resp = self.client.post(
            reverse("library:save"),
            {
                "external_id": "x1",
                "media_type": "malware",
                "media_title": "Bad",
                "format": "json",
            },
        )
        self.assertEqual(bad_resp.status_code, 400)

        # Existing external_id + media_type cannot overwrite catalog row
        resp = self.client.post(
            reverse("library:save"),
            {
                "external_id": "safe-1",
                "media_type": "anime",
                "media_title": "Poisoned Title",
                "media_image": "javascript:alert(1)",
                "format": "json",
            },
        )
        self.assertEqual(resp.status_code, 200)
        self.media.refresh_from_db()
        self.assertEqual(self.media.media_title, "Original Title")
        self.assertEqual(self.media.media_image, "https://cdn.example.com/original.jpg")

        # New entry strips unsafe image URL and clamps out-of-range rating
        resp2 = self.client.post(
            reverse("library:save"),
            {
                "external_id": "new-99",
                "media_type": "manga",
                "media_title": "X" * 400,
                "media_image": "javascript:alert(1)",
                "media_rate": "999.9",
                "format": "json",
            },
        )
        self.assertEqual(resp2.status_code, 200)
        created_media = Media.objects.get(external_id="new-99", media_type="manga")
        self.assertEqual(len(created_media.media_title), 255)
        self.assertEqual(created_media.media_image, "")
        self.assertEqual(float(created_media.media_rate), 10.0)

    def test_update_library_log_bounds_and_invalid_json(self):
        self.client.force_login(self.user_a)
        url = reverse("library:update_log", kwargs={"media_id": self.media.id})

        # Non-dict JSON rejected cleanly with 400 instead of 500
        resp_arr = self.client.post(url, data="[1, 2, 3]", content_type="application/json")
        self.assertEqual(resp_arr.status_code, 400)

        # Invalid status ignored, rewatch clamped, note capped
        resp_upd = self.client.post(
            url,
            data={
                "action": "save_all",
                "status": "hacked_status_xyz",
                "rewatch_count": 999999999999,
                "media_note": "A" * 6000,
            },
            content_type="application/json",
        )
        self.assertEqual(resp_upd.status_code, 200)
        self.log_a.refresh_from_db()
        self.assertEqual(self.log_a.status, "watching")
        self.assertEqual(self.log_a.rewatch_count, 10000)
        self.assertEqual(len(self.log_a.media_note), 5000)

    def test_folder_idor_and_non_numeric_ids_handled_safely(self):
        folder_a = LibraryFolder.objects.create(user=self.user_a, name="Secret List")
        folder_b = LibraryFolder.objects.create(user=self.user_b, name="User B List")

        self.client.force_login(self.user_b)

        # User B cannot access User A's folder
        self.assertEqual(
            self.client.get(reverse("library:folder_detail", kwargs={"folder_id": folder_a.id})).status_code,
            404,
        )
        self.assertEqual(
            self.client.post(reverse("library:folder_delete", kwargs={"folder_id": folder_a.id})).status_code,
            404,
        )

        # User B cannot attach User A's log_a to User B's folder
        resp_add_other = self.client.post(
            reverse("library:folder_add_items", kwargs={"folder_id": folder_b.id}),
            data={"log_ids": [self.log_a.id, "not-an-int"]},
            content_type="application/json",
        )
        self.assertEqual(resp_add_other.status_code, 200)
        self.assertEqual(resp_add_other.json()["added_count"], 0)
        self.assertFalse(FolderItem.objects.filter(folder=folder_b).exists())

        # Non-numeric item IDs on remove do not crash
        resp_rem = self.client.post(
            reverse("library:folder_remove_items", kwargs={"folder_id": folder_b.id}),
            data={"item_ids": ["abc", "../1"]},
            content_type="application/json",
        )
        self.assertEqual(resp_rem.status_code, 200)
        self.assertEqual(resp_rem.json()["deleted_count"], 0)

    @patch("apps.library.api._SESSION.get")
    def test_open_library_sanitizes_subject_path_traversal(self, mock_get):
        mock_resp = MagicMock(status_code=200)
        mock_resp.json.return_value = {"works": []}
        mock_get.return_value = mock_resp

        search_open_library("", genre="../../admin?evil=1#frag")
        called_url = mock_get.call_args[0][0]
        self.assertNotIn("..", called_url)
        self.assertNotIn("?", called_url)
        self.assertNotIn("#", called_url)
        self.assertTrue(called_url.startswith("https://openlibrary.org/subjects/"))
