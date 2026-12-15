from datetime import date
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import IntegrityError
from django.test import TestCase, override_settings
from django.urls import reverse

from apps.library.api import (
    search_anilist,
    search_free_movies,
    search_jikan,
    search_kitsu,
    search_media_page,
    search_open_library,
    search_tmdb,
)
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

    def test_library_server_side_pagination_filters_and_sorting(self):
        # Create 30 entries for user_a (plus 1 in setUp = 31 total)
        for i in range(30):
            m = Media.objects.create(
                external_id=f"pag-{i}",
                media_type="manga" if i % 2 == 0 else "anime",
                media_title=f"Series {i:02d}",
                media_image="https://cdn.example.com/c.jpg",
                media_release_date=date(2024, 4, 10) if i < 10 else date(2022, 10, 1),
                genre=["Fantasy"] if i < 5 else ["Comedy"],
            )
            UserLibraryLog.objects.create(
                user=self.user_a,
                media=m,
                status="completed" if i < 12 else "watching",
                personal_rate=5 if i == 0 else 3,
            )

        self.client.force_login(self.user_a)
        list_url = reverse("library:list")

        p1 = self.client.get(list_url, {"page": 1, "format": "json"}).json()
        p2 = self.client.get(list_url, {"page": 2, "format": "json"}).json()
        self.assertEqual(p1["total_matching"], 31)
        self.assertEqual(len(p1["items"]), 24)
        self.assertTrue(p1["has_next"])
        self.assertEqual(p1["next_page"], 2)
        self.assertEqual(len(p2["items"]), 7)
        self.assertFalse(p2["has_next"])

        ids_p1 = {item["log_id"] for item in p1["items"]}
        ids_p2 = {item["log_id"] for item in p2["items"]}
        self.assertEqual(len(ids_p1 & ids_p2), 0)

        # Filtered server query (season=spring & status=completed & genres=Fantasy)
        filtered = self.client.get(
            list_url,
            {"status": "completed", "season": "spring", "genres": "fantasy", "sort": "name_desc", "format": "json"},
        ).json()
        self.assertEqual(filtered["total_matching"], 5)
        titles = [item["title"] for item in filtered["items"]]
        self.assertEqual(titles, sorted(titles, reverse=True))

    def test_atomic_rewatch_and_idempotent_save_handle_race_conditions(self):
        self.client.force_login(self.user_a)
        update_url = reverse("library:update_log", kwargs={"media_id": self.media.id})

        resp1 = self.client.post(update_url, data={"action": "increment_rewatch"}, content_type="application/json")
        self.assertEqual(resp1.status_code, 200)
        self.assertEqual(resp1.json()["rewatch_count"], 2)

        resp2 = self.client.post(update_url, data={"action": "decrement_rewatch"}, content_type="application/json")
        self.assertEqual(resp2.status_code, 200)
        self.assertEqual(resp2.json()["rewatch_count"], 1)

        # Simulate IntegrityError race on concurrent duplicate Media creation
        with patch("apps.library.views.Media.objects.get_or_create", side_effect=IntegrityError("duplicate")):
            resp_race = self.client.post(
                reverse("library:save"),
                {
                    "external_id": "safe-1",
                    "media_type": "anime",
                    "media_title": "Original Title",
                    "format": "json",
                },
            )
        self.assertEqual(resp_race.status_code, 200)
        self.assertFalse(resp_race.json()["created"])


class CatalogPaginationApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="catalog_tester",
            email="catalog_tester@example.com",
            password="StrongPass99!@#",
        )

    def tearDown(self):
        cache.clear()

    def _make_anilist_items(self, ids):
        return [
            {
                "id": item_id,
                "title": {"english": f"Action Title {item_id}", "romaji": f"Action {item_id}", "native": None},
                "description": f"Synopsis for {item_id}",
                "coverImage": {"large": f"https://s4.anilist.co/file/{item_id}.jpg", "extraLarge": None},
                "startDate": {"year": 2024, "month": 1, "day": 15},
                "averageScore": 80,
                "genres": ["Action", "Adventure"],
            }
            for item_id in ids
        ]

    @patch("apps.library.api._SESSION.post")
    def test_anilist_action_anime_pagination_dedupe_and_end_state(self, mock_post):
        def fake_anilist(url, json=None, headers=None, timeout=None):
            variables = (json or {}).get("variables") or {}
            page = variables.get("page")
            resp = MagicMock(status_code=200)
            if page == 1:
                # 50 items, deliberate bogus total=999/lastPage=20 ignored
                resp.json.return_value = {
                    "data": {
                        "Page": {
                            "pageInfo": {"hasNextPage": True, "currentPage": 1, "total": 999, "lastPage": 20},
                            "media": self._make_anilist_items(range(1, 51)),
                        }
                    }
                }
            elif page == 2:
                # Includes duplicate external_ids within the page
                resp.json.return_value = {
                    "data": {
                        "Page": {
                            "pageInfo": {"hasNextPage": True, "currentPage": 2},
                            "media": self._make_anilist_items(list(range(51, 99)) + [51, 52]),
                        }
                    }
                }
            else:
                resp.json.return_value = {
                    "data": {
                        "Page": {
                            "pageInfo": {"hasNextPage": False, "currentPage": 3},
                            "media": self._make_anilist_items(range(99, 111)),
                        }
                    }
                }
            return resp

        mock_post.side_effect = fake_anilist

        p1 = search_media_page("", "anime", genre="Action", page=1)
        sent_query = mock_post.call_args_list[0].kwargs["json"]["query"]
        sent_vars = mock_post.call_args_list[0].kwargs["json"]["variables"]
        self.assertEqual(sent_vars["type"], "ANIME")
        self.assertEqual(sent_vars["genre"], "Action")
        self.assertEqual(sent_vars["page"], 1)
        self.assertEqual(sent_vars["perPage"], 50)
        self.assertNotIn("lastPage", sent_query)
        self.assertNotIn("total", sent_query)

        # No 40-item truncation — full 50 items returned
        self.assertEqual(len(p1["results"]), 50)
        self.assertTrue(p1["has_next_page"])
        self.assertEqual(p1["next_page"], 2)
        self.assertEqual(p1["provider"], "anilist")
        self.assertFalse(p1["total_trusted"])
        self.assertIsNone(p1["total_count"])

        # Page 2 advances & deduplicates duplicates
        p2 = search_media_page("", "anime", genre="Action", page=2, preferred_provider="anilist")
        self.assertEqual(len(p2["results"]), 48)
        self.assertTrue(p2["has_next_page"])
        self.assertEqual(p2["next_page"], 3)

        # Page 3 reaches clean end-of-results state
        p3 = search_media_page("", "anime", genre="Action", page=3, preferred_provider="anilist")
        self.assertEqual(len(p3["results"]), 12)
        self.assertFalse(p3["has_next_page"])
        self.assertIsNone(p3["next_page"])

        all_ids = [item["external_id"] for item in (p1["results"] + p2["results"] + p3["results"])]
        self.assertEqual(len(all_ids), 110)
        self.assertEqual(len(set(all_ids)), 110)

    @patch("apps.library.api._SESSION.post")
    def test_anilist_stops_cleanly_at_5000_depth_limit(self, mock_post):
        resp = MagicMock(status_code=200)
        resp.json.return_value = {
            "data": {
                "Page": {
                    "pageInfo": {"hasNextPage": True, "currentPage": 100},
                    "media": self._make_anilist_items(range(1, 51)),
                }
            }
        }
        mock_post.return_value = resp

        p100 = search_anilist("", "anime", genre="Action", page=100, per_page=50)
        self.assertEqual(len(p100["results"]), 50)
        self.assertFalse(p100["has_next_page"])
        self.assertTrue(p100["depth_limit_reached"])

        # Page 101 should short-circuit before hitting network
        mock_post.reset_mock()
        p101 = search_anilist("", "anime", genre="Action", page=101, per_page=50)
        mock_post.assert_not_called()
        self.assertEqual(p101["results"], [])
        self.assertFalse(p101["has_next_page"])
        self.assertTrue(p101["depth_limit_reached"])

    @patch("apps.library.api._SESSION.post")
    def test_anilist_manga_genre_pagination(self, mock_post):
        resp = MagicMock(status_code=200)
        resp.json.return_value = {
            "data": {
                "Page": {
                    "pageInfo": {"hasNextPage": True, "currentPage": 2},
                    "media": self._make_anilist_items(range(200, 250)),
                }
            }
        }
        mock_post.return_value = resp

        page2 = search_media_page("", "manga", genre="Action", page=2, preferred_provider="anilist")
        sent_vars = mock_post.call_args.kwargs["json"]["variables"]
        self.assertEqual(sent_vars["type"], "MANGA")
        self.assertEqual(sent_vars["genre"], "Action")
        self.assertEqual(sent_vars["page"], 2)
        self.assertEqual(len(page2["results"]), 50)
        self.assertTrue(page2["has_next_page"])

    @patch("apps.library.api._SESSION.get")
    def test_kitsu_and_jikan_genre_pagination(self, mock_get):
        kitsu_resp = MagicMock(status_code=200)
        kitsu_resp.json.return_value = {
            "data": [
                {
                    "id": str(i),
                    "attributes": {
                        "canonicalTitle": f"Kitsu Action {i}",
                        "synopsis": "Synopsis",
                        "posterImage": {"large": "https://media.kitsu.app/img.jpg"},
                        "startDate": "2023-01-01",
                        "averageRating": "75.0",
                    },
                }
                for i in range(1, 21)
            ],
            "links": {"next": "https://kitsu.io/api/edge/anime?page[offset]=40"},
        }
        mock_get.return_value = kitsu_resp

        k_page = search_kitsu("", "anime", genre="Action", page=2)
        k_params = mock_get.call_args.kwargs["params"]
        self.assertEqual(k_params["filter[categories]"], "Action")
        self.assertEqual(k_params["page[limit]"], 20)
        self.assertEqual(k_params["page[offset]"], 20)
        self.assertEqual(len(k_page["results"]), 20)
        self.assertTrue(k_page["has_next_page"])
        self.assertEqual(k_page["provider"], "kitsu")

        jikan_resp = MagicMock(status_code=200)
        jikan_resp.json.return_value = {
            "data": [
                {
                    "mal_id": 500 + i,
                    "title": f"Jikan Action {i}",
                    "synopsis": "Synopsis",
                    "images": {"jpg": {"large_image_url": "https://cdn.myanimelist.net/img.jpg"}},
                    "aired": {"from": "2022-05-01T00:00:00+00:00"},
                    "score": 8.1,
                    "genres": [{"name": "Action"}],
                }
                for i in range(1, 11)
            ],
            "pagination": {"has_next_page": False},
        }
        mock_get.return_value = jikan_resp

        j_page = search_jikan("", "anime", genre="Action", page=3)
        j_params = mock_get.call_args.kwargs["params"]
        self.assertEqual(j_params["genres"], "1")
        self.assertEqual(j_params["page"], 3)
        self.assertEqual(j_params["limit"], 25)
        self.assertEqual(len(j_page["results"]), 10)
        self.assertFalse(j_page["has_next_page"])
        self.assertEqual(j_page["provider"], "jikan")

    @override_settings(TMDB_API_KEY="test-tmdb-key")
    @patch("apps.library.api._SESSION.get")
    def test_tmdb_discover_movie_genre_pagination(self, mock_get):
        resp_p1 = MagicMock(status_code=200)
        resp_p1.json.return_value = {
            "page": 1,
            "total_pages": 2,
            "total_results": 25,
            "results": [
                {
                    "id": 100 + i,
                    "title": f"Action Film {i}",
                    "overview": "Explosive action.",
                    "poster_path": f"/p{i}.jpg",
                    "release_date": "2024-06-01",
                    "vote_average": 7.6,
                    "genre_ids": [28, 12],
                }
                for i in range(20)
            ],
        }
        resp_p2 = MagicMock(status_code=200)
        resp_p2.json.return_value = {
            "page": 2,
            "total_pages": 2,
            "total_results": 25,
            "results": [
                {
                    "id": 200 + i,
                    "title": f"Action Film P2 {i}",
                    "overview": "Part 2.",
                    "poster_path": f"/p2_{i}.jpg",
                    "release_date": "2024-07-01",
                    "vote_average": 7.2,
                    "genre_ids": [28],
                }
                for i in range(5)
            ],
        }
        mock_get.side_effect = [resp_p1, resp_p2]

        p1 = search_tmdb("", genre="Action", page=1)
        called_url = mock_get.call_args_list[0].args[0]
        called_params = mock_get.call_args_list[0].kwargs["params"]
        self.assertIn("/3/discover/movie", called_url)
        self.assertEqual(called_params["with_genres"], 28)
        self.assertEqual(called_params["page"], 1)
        self.assertEqual(len(p1["results"]), 20)
        self.assertIn("Action", p1["results"][0]["genre"])
        self.assertTrue(p1["has_next_page"])
        self.assertEqual(p1["total_count"], 25)
        self.assertTrue(p1["total_trusted"])

        p2 = search_tmdb("", genre="Action", page=2)
        self.assertEqual(len(p2["results"]), 5)
        self.assertFalse(p2["has_next_page"])
        self.assertIsNone(p2["next_page"])

    @override_settings(TMDB_API_KEY="")
    @patch("apps.library.api._SESSION.post")
    @patch("apps.library.api._SESSION.get")
    def test_free_movies_keyless_pagination(self, mock_get, mock_post):
        imdb_resp = MagicMock(status_code=200)
        imdb_resp.json.return_value = {
            "d": [{"id": "tt1234567", "l": "Akira Live", "y": 1988, "q": "feature", "s": "Cast", "i": {}}]
        }
        mock_get.return_value = imdb_resp

        al_p1 = MagicMock(status_code=200)
        al_p1.json.return_value = {
            "data": {
                "Page": {
                    "pageInfo": {"hasNextPage": True, "currentPage": 1},
                    "media": self._make_anilist_items(range(1, 51)),
                }
            }
        }
        al_p2 = MagicMock(status_code=200)
        al_p2.json.return_value = {
            "data": {
                "Page": {
                    "pageInfo": {"hasNextPage": False, "currentPage": 2},
                    "media": self._make_anilist_items(range(51, 61)),
                }
            }
        }
        mock_post.side_effect = [al_p1, al_p2]

        p1 = search_free_movies("akira", genre="Action", page=1)
        self.assertEqual(mock_get.call_count, 1)
        self.assertEqual(len(p1["results"]), 51)
        self.assertTrue(p1["has_next_page"])
        self.assertEqual(p1["provider"], "free_movies")
        self.assertFalse(p1["total_trusted"])

        # Page 2 does not re-query unpaginated IMDb suggestions
        p2 = search_free_movies("akira", genre="Action", page=2)
        self.assertEqual(mock_get.call_count, 1)
        self.assertEqual(len(p2["results"]), 10)
        self.assertFalse(p2["has_next_page"])

    @patch("apps.library.api._SESSION.get")
    def test_open_library_subject_and_search_pagination(self, mock_get):
        subj_p1 = MagicMock(status_code=200)
        subj_p1.json.return_value = {
            "work_count": 75,
            "works": [{"key": f"/works/OL{i}W", "title": f"Novel {i}", "first_publish_year": 2020} for i in range(50)],
        }
        subj_p2 = MagicMock(status_code=200)
        subj_p2.json.return_value = {
            "work_count": 75,
            "works": [{"key": f"/works/OL{i}W", "title": f"Novel {i}", "first_publish_year": 2020} for i in range(50, 75)],
        }
        mock_get.side_effect = [subj_p1, subj_p2]

        p1 = search_open_library("", genre="Fantasy", page=1)
        self.assertEqual(mock_get.call_args_list[0].kwargs["params"], {"limit": 50, "offset": 0})
        self.assertEqual(len(p1["results"]), 50)
        self.assertTrue(p1["has_next_page"])
        self.assertFalse(p1["total_trusted"])

        p2 = search_open_library("", genre="Fantasy", page=2)
        self.assertEqual(mock_get.call_args_list[1].kwargs["params"], {"limit": 50, "offset": 50})
        self.assertEqual(len(p2["results"]), 25)
        self.assertFalse(p2["has_next_page"])

        # Text search (/search.json) with offset pagination
        mock_get.reset_mock()
        search_p1 = MagicMock(status_code=200)
        search_p1.json.return_value = {
            "numFound": 65,
            "docs": [{"key": f"/works/OL{i}S", "title": f"Dune {i}", "first_publish_year": 1965} for i in range(50)],
        }
        search_p2 = MagicMock(status_code=200)
        search_p2.json.return_value = {
            "numFound": 65,
            "docs": [{"key": f"/works/OL{i}S", "title": f"Dune {i}", "first_publish_year": 1965} for i in range(50, 65)],
        }
        mock_get.side_effect = [search_p1, search_p2]

        sp1 = search_open_library("dune", genre="Sci-Fi", page=1)
        self.assertIn("/search.json", mock_get.call_args_list[0].args[0])
        self.assertEqual(mock_get.call_args_list[0].kwargs["params"]["offset"], 0)
        self.assertTrue(sp1["has_next_page"])

        sp2 = search_open_library("dune", genre="Sci-Fi", page=2)
        self.assertEqual(mock_get.call_args_list[1].kwargs["params"]["offset"], 50)
        self.assertEqual(len(sp2["results"]), 15)
        self.assertFalse(sp2["has_next_page"])

    @patch("apps.library.api._SESSION.post")
    def test_add_title_view_json_pagination_and_provider_pinning(self, mock_post):
        def fake_anilist(url, json=None, headers=None, timeout=None):
            page = (json or {}).get("variables", {}).get("page", 1)
            resp = MagicMock(status_code=200)
            ids = range(1, 51) if page == 1 else range(51, 61)
            resp.json.return_value = {
                "data": {
                    "Page": {
                        "pageInfo": {"hasNextPage": page == 1, "currentPage": page},
                        "media": self._make_anilist_items(ids),
                    }
                }
            }
            return resp

        mock_post.side_effect = fake_anilist
        self.client.force_login(self.user)
        url = reverse("library:add")

        r1 = self.client.get(url, {"media_type": "anime", "genre": "Action", "page": 1, "format": "json"})
        self.assertEqual(r1.status_code, 200)
        d1 = r1.json()
        self.assertEqual(len(d1["results"]), 50)
        self.assertTrue(d1["has_next_page"])
        self.assertEqual(d1["next_page"], 2)
        self.assertEqual(d1["provider"], "anilist")
        self.assertIsNone(d1["total_count"])
        self.assertFalse(d1["total_trusted"])

        r2 = self.client.get(
            url,
            {"media_type": "anime", "genre": "Action", "page": 2, "provider": "anilist", "format": "json"},
        )
        self.assertEqual(r2.status_code, 200)
        d2 = r2.json()
        self.assertEqual(len(d2["results"]), 10)
        self.assertFalse(d2["has_next_page"])
        self.assertIsNone(d2["next_page"])
        self.assertEqual(d2["provider"], "anilist")


class ReNoteV3FeaturesTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="v3_user",
            email="v3_user@example.com",
            password="StrongPass99!@#",
        )
        self.client.force_login(self.user)

    def tearDown(self):
        cache.clear()

    def test_folder_rename_visibility_guest_view_and_secret_folder_guard(self):
        from apps.user_library_log.models import FolderItem, LibraryFolder

        folder = LibraryFolder.objects.create(user=self.user, name="Old Folder Name")
        fav = LibraryFolder.objects.create(user=self.user, name="Favorites")
        m_pub = Media.objects.create(external_id="fv-1", media_type="anime", media_title="Visible Item")
        m_sec = Media.objects.create(external_id="fv-2", media_type="anime", media_title="Hidden Item")
        l_pub = UserLibraryLog.objects.create(user=self.user, media=m_pub, status="watching", is_secret=False)
        l_sec = UserLibraryLog.objects.create(user=self.user, media=m_sec, status="watching", is_secret=True)
        FolderItem.objects.create(folder=folder, library_log=l_pub)
        FolderItem.objects.create(folder=folder, library_log=l_sec)

        # Rename & make unlisted
        update_url = reverse("library:folder_update", args=[folder.id])
        r_upd = self.client.post(
            update_url,
            data='{"name": "Curated Gems", "description": "Best shows", "visibility": "unlisted"}',
            content_type="application/json",
        )
        self.assertEqual(r_upd.status_code, 200)
        payload = r_upd.json()
        self.assertEqual(payload["name"], "Curated Gems")
        self.assertEqual(payload["visibility"], "unlisted")
        self.assertTrue(payload["share_url"])

        # Reserved Favorites cannot be renamed
        r_fav = self.client.post(
            reverse("library:folder_update", args=[fav.id]),
            data='{"name": "Renamed Favs"}',
            content_type="application/json",
        )
        self.assertEqual(r_fav.status_code, 400)

        # Anonymous guest can access unlisted shared folder but secret items are excluded
        folder.refresh_from_db()
        self.client.logout()
        guest_resp = self.client.get(reverse("shared_folder", args=[folder.share_token]))
        self.assertEqual(guest_resp.status_code, 200)
        guest_html = guest_resp.content.decode("utf-8")
        self.assertIn("Curated Gems", guest_html)
        self.assertIn("Visible Item", guest_html)
        self.assertNotIn("Hidden Item", guest_html)
        qr_resp = self.client.get(reverse("shared_folder_qr", args=[folder.share_token]))
        self.assertEqual(qr_resp.status_code, 200)
        self.assertEqual(qr_resp["Content-Type"], "image/png")

        # Switching back to private locks out guest view & QR
        self.client.force_login(self.user)
        self.client.post(update_url, data='{"visibility": "private"}', content_type="application/json")
        self.client.logout()
        self.assertEqual(self.client.get(reverse("shared_folder", args=[folder.share_token])).status_code, 404)
        self.assertEqual(self.client.get(reverse("shared_folder_qr", args=[folder.share_token])).status_code, 404)

        # Secret folders cannot be marked public
        sec_folder = LibraryFolder.objects.create(user=self.user, name="Vault Folder", is_secret=True)
        self.client.force_login(self.user)
        self.client.post(reverse("user_settings:secret_mode"), {"action": "setup_pin", "pin": "1122"})
        r_sec_share = self.client.post(
            reverse("library:folder_update", args=[sec_folder.id]),
            data='{"visibility": "public"}',
            content_type="application/json",
        )
        self.assertEqual(r_sec_share.status_code, 400)

    def test_music_support_save_detail_and_legal_watch_links(self):
        from apps.library.api import search_music
        from apps.library.watch_links import get_legal_watch_links, is_legal_watch_url

        mock_resp = MagicMock(status_code=200)
        mock_resp.json.return_value = {
            "results": [
                {
                    "collectionId": 99001,
                    "collectionName": "Bocchi OST",
                    "artistName": "Kessoku Band",
                    "artworkUrl100": "https://is1-ssl.mzstatic.com/image/100x100.jpg",
                    "releaseDate": "2022-12-28T08:00:00Z",
                    "primaryGenreName": "Anime",
                    "trackCount": 14,
                    "collectionViewUrl": "https://music.apple.com/us/album/99001",
                }
            ]
        }
        with patch("apps.library.api._SESSION.get", return_value=mock_resp):
            res = search_music("Kessoku Band")
        self.assertEqual(len(res["results"]), 1)
        self.assertEqual(res["results"][0]["media_type"], "music")

        # Save music item -> defaults to 'plan to listen'
        r_save = self.client.post(
            reverse("library:save"),
            {
                "external_id": "itunes-99001",
                "media_type": "music",
                "media_title": "Bocchi OST — Kessoku Band",
                "format": "json",
            },
        )
        self.assertEqual(r_save.status_code, 200)
        media_id = r_save.json()["media_id"]
        log = UserLibraryLog.objects.get(user=self.user, media_id=media_id)
        self.assertEqual(log.status, "plan to listen")

        detail_resp = self.client.get(reverse("library:detail", args=[media_id]))
        self.assertEqual(detail_resp.status_code, 200)
        detail_html = detail_resp.content.decode("utf-8")
        self.assertIn("Replays", detail_html)
        self.assertIn("Spotify", detail_html)

        # Strictly legal watch links verification across media types
        for mtype in ("anime", "manga", "movie", "novel", "music"):
            m = Media(external_id="1234", media_type=mtype, media_title="Frieren")
            links = get_legal_watch_links(m)
            self.assertTrue(len(links) >= 3)
            for item in links:
                self.assertTrue(is_legal_watch_url(item["url"]))
        self.assertFalse(is_legal_watch_url("https://untrusted-pirate-stream.example/watch"))

    def test_recommendations_engine_ranks_matching_genres(self):
        from apps.library.recommendations import compute_taste_profile, get_suggested_titles

        liked = Media.objects.create(external_id="r-1", media_type="anime", media_title="Loved Mecha", genre=["Mecha", "Sci-Fi"])
        disliked = Media.objects.create(external_id="r-2", media_type="anime", media_title="Dropped Horror", genre=["Horror"])
        UserLibraryLog.objects.create(user=self.user, media=liked, status="completed", personal_rate=5, is_favorite=True, rewatch_count=2)
        UserLibraryLog.objects.create(user=self.user, media=disliked, status="dropped", personal_rate=1)

        cand_good = Media.objects.create(external_id="c-1", media_type="anime", media_title="Great Mecha Sequel", genre=["Mecha", "Sci-Fi"], media_rate=8.8)
        cand_other = Media.objects.create(external_id="c-2", media_type="anime", media_title="Random Horror", genre=["Horror"], media_rate=6.5)

        taste = compute_taste_profile(self.user)
        self.assertGreater(taste["genre_weights"].get("mecha", 0), 0.5)
        bundle = get_suggested_titles(self.user, limit=5)
        titles = [s["title"] for s in bundle["suggestions"]]
        self.assertNotIn("Loved Mecha", titles)
        self.assertEqual(titles[0], cand_good.media_title)
        self.assertIn(cand_other.media_title, titles)

    def test_importer_notes_csv_xml_xxe_canonical_season_and_csv_export_safety(self):
        from apps.library.importer import (
            build_library_export,
            clean_canonical_query_title,
            parse_csv_bytes,
            parse_mal_xml_bytes,
            parse_notes_lines,
            resolve_canonical_first_season,
            start_import_job,
        )

        # Notes line cleaning
        self.assertEqual(clean_canonical_query_title("Attack on Titan Season 3 Part 2"), "Attack on Titan")
        notes = parse_notes_lines("# My list\n- Vinland Saga (completed)\n2. Bocchi the Rock! [watching]\n")
        self.assertEqual(len(notes), 2)
        self.assertEqual(notes[0]["title"], "Vinland Saga")
        self.assertEqual(notes[0]["status"], "completed")
        self.assertEqual(notes[1]["status"], "watching")

        # XXE protection in MAL XML parser
        xxe_payload = b'<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><myanimelist></myanimelist>'
        with self.assertRaises(ValueError):
            parse_mal_xml_bytes(xxe_payload)

        valid_xml = b'<myanimelist><anime><series_animedb_id>5114</series_animedb_id><series_title>FMAB</series_title><my_score>10</my_score><my_status>Completed</my_status></anime></myanimelist>'
        xml_items = parse_mal_xml_bytes(valid_xml)
        self.assertEqual(xml_items[0]["personal_rate"], 5)

        # Canonical 1st-season traversal via AniList PREQUEL graph
        s2_search = {
            "results": [{"external_id": "200", "media_type": "anime", "media_title": "Test Show Season 2"}],
            "provider": "anilist",
        }
        prequel_r2 = MagicMock(status_code=200)
        prequel_r2.json.return_value = {
            "data": {
                "Media": {
                    "id": 200,
                    "format": "TV",
                    "title": {"english": "Test Show Season 2"},
                    "relations": {"edges": [{"relationType": "PREQUEL", "node": {"id": 100, "type": "ANIME", "format": "TV"}}]},
                }
            }
        }
        prequel_r1 = MagicMock(status_code=200)
        prequel_r1.json.return_value = {
            "data": {
                "Media": {
                    "id": 100,
                    "format": "TV",
                    "title": {"english": "Test Show"},
                    "description": "Original 1st canonical season",
                    "coverImage": {"large": "https://s4.anilist.co/file/test.jpg"},
                    "averageScore": 86,
                    "genres": ["Action"],
                    "startDate": {"year": 2020, "month": 4, "day": 1},
                    "relations": {"edges": []},
                }
            }
        }
        with patch("apps.library.importer.search_media_page", return_value=s2_search), patch(
            "apps.library.importer.requests.post", side_effect=[prequel_r2, prequel_r1]
        ):
            resolved = resolve_canonical_first_season("Test Show Season 2", "anime")
        self.assertIsNotNone(resolved)
        self.assertEqual(resolved["external_id"], "100")
        self.assertEqual(resolved["media_title"], "Test Show")

        # Background job runs cleanly & persists resolved items
        Media.objects.create(external_id="loc-imp-1", media_type="anime", media_title="Clannad")
        job = start_import_job(
            user=self.user,
            source="notes",
            media_type="anime",
            items=[{"title": "Clannad", "media_type": "anime", "status": "completed"}],
            run_sync=True,
            throttle_seconds=0,
        )
        self.assertEqual(job.status, "completed")
        self.assertEqual(job.added_items, 1)

        # CSV export formula neutralization & secret isolation
        formula_media = Media.objects.create(external_id="csv-inj", media_type="anime", media_title="=CMD|'/C calc'!A0")
        UserLibraryLog.objects.create(user=self.user, media=formula_media, status="watching", media_note="+1+1", is_secret=False)
        sec_media = Media.objects.create(external_id="sec-exp", media_type="anime", media_title="Secret Export Hidden")
        UserLibraryLog.objects.create(user=self.user, media=sec_media, status="watching", is_secret=True)

        csv_bytes, _, _ = build_library_export(self.user, fmt="csv", is_secret=False)
        csv_text = csv_bytes.decode("utf-8-sig")
        self.assertIn("'=CMD|", csv_text)
        self.assertIn("'+1+1", csv_text)
        self.assertNotIn("Secret Export Hidden", csv_text)
        parsed_back = parse_csv_bytes(csv_bytes)
        self.assertTrue(any(p["title"].startswith("=CMD|") for p in parsed_back))

    def test_import_history_detail_undo_and_oauth_state_verification(self):
        from apps.library.importer import start_import_job

        existing_media = Media.objects.create(external_id="keep-1", media_type="anime", media_title="Keep Existing Show")
        UserLibraryLog.objects.create(user=self.user, media=existing_media, status="completed")
        new_media = Media.objects.create(external_id="undo-1", media_type="anime", media_title="Undoable Imported Show")

        job = start_import_job(
            user=self.user,
            source="notes",
            media_type="anime",
            items=[
                {"title": "Keep Existing Show", "media_type": "anime", "status": "watching"},
                {"title": "Undoable Imported Show", "media_type": "anime", "status": "completed"},
            ],
            run_sync=True,
            throttle_seconds=0,
        )
        self.assertEqual(job.added_items, 1)
        self.assertEqual(job.skipped_items, 1)
        self.assertEqual(len(job.added_log_ids), 1)
        self.assertEqual(job.added_items_snapshot[0]["title"], "Undoable Imported Show")

        # History list and detail pages render added title cleanly
        r_hist = self.client.get(reverse("library:import_history"))
        self.assertEqual(r_hist.status_code, 200)
        self.assertIn("Pasted Notes", r_hist.content.decode("utf-8"))

        r_det = self.client.get(reverse("library:import_history_detail", args=[job.id]))
        self.assertEqual(r_det.status_code, 200)
        self.assertIn("Undoable Imported Show", r_det.content.decode("utf-8"))

        # Undo removes ONLY the newly added title, keeping preexisting title intact
        r_undo = self.client.post(
            reverse("library:import_job_undo", args=[job.id]),
            HTTP_X_REQUESTED_WITH="XMLHttpRequest",
        )
        self.assertEqual(r_undo.status_code, 200)
        self.assertEqual(r_undo.json()["removed_count"], 1)
        self.assertTrue(UserLibraryLog.objects.filter(user=self.user, media=existing_media, is_deleted=False).exists())
        self.assertFalse(UserLibraryLog.objects.filter(user=self.user, media=new_media, is_deleted=False).exists())
        self.assertTrue(UserLibraryLog.objects.filter(user=self.user, media=new_media, is_deleted=True).exists())
        job.refresh_from_db()
        self.assertEqual(job.status, "undone")

        # OAuth callbacks reject mismatched/missing state cleanly
        r_mal_bad = self.client.get(reverse("library:mal_oauth_callback"), {"state": "forged", "code": "abc"})
        self.assertEqual(r_mal_bad.status_code, 302)
        r_al_bad = self.client.get(reverse("library:anilist_oauth_callback"), {"state": "forged", "code": "abc"})
        self.assertEqual(r_al_bad.status_code, 302)

    def test_legacy_import_job_backfill_notifications_and_specialized_csvs(self):
        from apps.library.api import search_deezer_music, search_music
        from apps.library.importer import build_library_export, parse_csv_bytes
        from apps.user_library_log.models import ImportJob

        # 1. Legacy ImportJob with empty snapshot recovers titles from execution window
        m_leg = Media.objects.create(external_id="leg-1", media_type="anime", media_title="Legacy Synced Show")
        leg_log = UserLibraryLog.objects.create(user=self.user, media=m_leg, status="completed", is_secret=False)
        leg_job = ImportJob.objects.create(
            user=self.user,
            source="anilist",
            media_type="anime",
            status=ImportJob.STATUS_COMPLETED,
            total_items=1,
            processed_items=1,
            added_items=1,
            added_log_ids=[],
            added_items_snapshot=[],
            is_secret=False,
        )
        r_leg = self.client.get(reverse("library:import_history_detail", args=[leg_job.id]))
        self.assertEqual(r_leg.status_code, 200)
        self.assertIn("Legacy Synced Show", r_leg.content.decode("utf-8"))
        leg_job.refresh_from_db()
        self.assertEqual(leg_job.added_log_ids, [leg_log.id])

        # 2. Notifications endpoint returns jobs & recent activity isolated by mode
        r_notif = self.client.get(reverse("library:notifications"))
        self.assertEqual(r_notif.status_code, 200)
        notif_data = r_notif.json()
        self.assertTrue(notif_data["ok"])
        self.assertTrue(any("Legacy Synced Show" in it["title"] or "AniList" in it["title"] for it in notif_data["items"]))

        # 3. Multi-platform CSV imports (Spotify/YT Music, Goodreads, Letterboxd) & specialized exports
        spotify_csv = b"Track Name,Artist Name(s)\nIdol,YOASOBI\nKick Back,Kenshi Yonezu\n"
        parsed_music = parse_csv_bytes(spotify_csv, default_media_type="anime")
        self.assertEqual(len(parsed_music), 2)
        self.assertEqual(parsed_music[0]["media_type"], "music")
        self.assertIn("YOASOBI", parsed_music[0]["title"])

        goodreads_csv = b"Title,Author,My Rating,Exclusive Shelf,My Review\nMushoku Tensei Vol 1,Rifujin,5,read,Great worldbuilding\n"
        parsed_novels = parse_csv_bytes(goodreads_csv, default_media_type="anime")
        self.assertEqual(len(parsed_novels), 1)
        self.assertEqual(parsed_novels[0]["media_type"], "novel")
        self.assertEqual(parsed_novels[0]["status"], "completed")
        self.assertEqual(parsed_novels[0]["personal_rate"], 5)

        m_mov = Media.objects.create(external_id="mov-e1", media_type="movie", media_title="Your Name")
        m_nov = Media.objects.create(external_id="nov-e1", media_type="novel", media_title="Spice and Wolf")
        m_mus = Media.objects.create(external_id="mus-e1", media_type="music", media_title="Idol — YOASOBI")
        UserLibraryLog.objects.create(user=self.user, media=m_mov, status="completed", personal_rate=5)
        UserLibraryLog.objects.create(user=self.user, media=m_nov, status="reading", personal_rate=4)
        UserLibraryLog.objects.create(user=self.user, media=m_mus, status="listening", personal_rate=5)

        lb_bytes, _, lb_name = build_library_export(self.user, fmt="letterboxd_csv")
        self.assertTrue(lb_name.endswith("-letterboxd.csv"))
        self.assertIn("Your Name", lb_bytes.decode("utf-8-sig"))
        self.assertNotIn("Spice and Wolf", lb_bytes.decode("utf-8-sig"))

        gr_bytes, _, gr_name = build_library_export(self.user, fmt="goodreads_csv")
        self.assertTrue(gr_name.endswith("-goodreads.csv"))
        self.assertIn("Spice and Wolf", gr_bytes.decode("utf-8-sig"))

        mu_bytes, _, mu_name = build_library_export(self.user, fmt="music_csv")
        self.assertTrue(mu_name.endswith("-music.csv"))
        mu_text = mu_bytes.decode("utf-8-sig")
        self.assertIn("Idol", mu_text)
        self.assertIn("YOASOBI", mu_text)

        # 4. Back URL preserves query filters & pagination cleanly
        r_det = self.client.get(
            reverse("library:detail", args=[m_mov.id]),
            {"back": "/library/?status=completed&type=movie&page=2"},
        )
        self.assertEqual(r_det.status_code, 200)
        body = r_det.content.decode("utf-8")
        self.assertIn("/library/?status=completed&amp;type=movie&amp;page=2", body)
        self.assertNotIn("Official &amp; Legal", body)

        # 5. Library numbered pagination fields
        r_lib = self.client.get(reverse("library:list"), {"format": "json"})
        self.assertEqual(r_lib.status_code, 200)
        lib_json = r_lib.json()
        self.assertIn("total_pages", lib_json)
        self.assertIn("start_index", lib_json)
        self.assertIn("end_index", lib_json)

        # 6. Music search supports songs+albums (iTunes) and Deezer fallback
        itunes_mock = MagicMock(status_code=200)
        itunes_mock.json.return_value = {
            "results": [
                {
                    "wrapperType": "track",
                    "trackId": 9991,
                    "trackName": "Idol",
                    "artistName": "YOASOBI",
                    "collectionName": "THE BOOK 3",
                    "artworkUrl100": "https://is1-ssl.mzstatic.com/art/100x100bb.jpg",
                    "primaryGenreName": "J-Pop",
                }
            ]
        }
        with patch("apps.library.api._SESSION.get", return_value=itunes_mock):
            res_it = search_music("Idol YOASOBI", page=1)
        self.assertEqual(len(res_it["results"]), 1)
        self.assertEqual(res_it["results"][0]["external_id"], "itunes-track-9991")

        deezer_mock = MagicMock(status_code=200)
        deezer_mock.json.return_value = {
            "data": [
                {
                    "id": 7772,
                    "title": "Unravel",
                    "duration": 238,
                    "artist": {"name": "TK from Ling tosite sigure"},
                    "album": {"title": "Fantastic Magic", "cover_big": "https://cdn-images.dzcdn.net/images/cover/abc/500x500.jpg"},
                }
            ]
        }
        with patch("apps.library.api._SESSION.get", return_value=deezer_mock):
            res_dz = search_deezer_music("Unravel", page=1)
        self.assertEqual(len(res_dz["results"]), 1)
        self.assertEqual(res_dz["results"][0]["external_id"], "deezer-7772")

        # 7. Atrium importers: .xml.gz MAL export, Netflix history CSV, StoryGraph CSV, Trakt JSON, and AniList tag search
        import gzip
        import zipfile
        from io import BytesIO
        from apps.library.api import search_anilist
        from apps.library.importer import parse_mal_xml_bytes

        mal_xml = b"<myanimelist><anime><series_animedb_id>52991</series_animedb_id><series_title>Frieren</series_title><my_score>10</my_score><my_status>Completed</my_status></anime></myanimelist>"
        mal_gz = gzip.compress(mal_xml)
        parsed_gz = parse_mal_xml_bytes(mal_gz)
        self.assertEqual(len(parsed_gz), 1)
        self.assertEqual(parsed_gz[0]["title"], "Frieren")

        netflix_csv = b"Title,Date\nArcane: Season 1: Welcome to the Playground,11/10/2024\nArcane: Season 1: Some Mysteries Are Better Left Unsolved,11/11/2024\n"
        parsed_nf = parse_csv_bytes(netflix_csv, default_media_type="movie")
        self.assertEqual(len(parsed_nf), 1)
        self.assertEqual(parsed_nf[0]["title"], "Arcane")
        self.assertEqual(parsed_nf[0]["status"], "completed")

        zbuf = BytesIO()
        with zipfile.ZipFile(zbuf, "w") as zf:
            zf.writestr("ratings.csv", "Date,Name,Year,Letterboxd URI,Rating\n2025-01-01,Interstellar,2014,https://boxd.it/1,5\n")
        parsed_zip = parse_csv_bytes(zbuf.getvalue(), default_media_type="movie")
        self.assertEqual(len(parsed_zip), 1)
        self.assertEqual(parsed_zip[0]["title"], "Interstellar")
        self.assertEqual(parsed_zip[0]["personal_rate"], 5)

        trakt_json = b'[{"movie": {"title": "Spirited Away"}, "rating": 10, "watched_at": "2025-01-01"}]'
        parsed_trakt = parse_csv_bytes(trakt_json, default_media_type="movie")
        self.assertEqual(len(parsed_trakt), 1)
        self.assertEqual(parsed_trakt[0]["title"], "Spirited Away")

        al_tag_resp = MagicMock(status_code=200)
        al_tag_resp.json.return_value = {"data": {"Page": {"pageInfo": {"hasNextPage": False}, "media": []}}}
        with patch("apps.library.api._SESSION.post", return_value=al_tag_resp) as mock_post:
            search_anilist("", "anime", genre="Isekai", page=1)
        sent_vars = mock_post.call_args.kwargs["json"]["variables"]
        self.assertIsNone(sent_vars["genre"])
        self.assertEqual(sent_vars["tag"], "Isekai")

    def test_import_skipped_unresolved_notifications_page_all_tags_and_list_views(self):
        from apps.library.api import _parse_anilist_item
        from apps.library.importer import start_import_job

        # 1. Import job records added, skipped, and unresolved titles and renders all in detail page
        existing_media = Media.objects.create(external_id="skip-1", media_type="anime", media_title="Existing Classic")
        UserLibraryLog.objects.create(user=self.user, media=existing_media, status="completed")
        fresh_media = Media.objects.create(external_id="add-1", media_type="anime", media_title="Brand New Gem")

        with patch("apps.library.importer.search_media_page", return_value={"results": [], "provider": "anilist"}):
            job = start_import_job(
                user=self.user,
                source="notes",
                media_type="anime",
                items=[
                    {"title": "Existing Classic", "media_type": "anime", "status": "completed"},
                    {"title": "Brand New Gem", "media_type": "anime", "status": "watching"},
                    {"title": "Totally Nonexistent Title XYZ999", "media_type": "anime", "status": "plan to watch"},
                ],
                run_sync=True,
                throttle_seconds=0,
            )
        self.assertEqual(job.added_items, 1)
        self.assertEqual(job.skipped_items, 1)
        self.assertEqual(job.failed_items, 1)
        self.assertEqual(len(job.skipped_items_snapshot), 1)
        self.assertEqual(job.skipped_items_snapshot[0]["title"], "Existing Classic")
        self.assertIn("Totally Nonexistent Title XYZ999", job.unresolved_titles)

        r_imp = self.client.get(reverse("library:import_history_detail", args=[job.id]))
        self.assertEqual(r_imp.status_code, 200)
        imp_html = r_imp.content.decode("utf-8")
        self.assertIn("All Processed", imp_html)
        self.assertIn("Brand New Gem", imp_html)
        self.assertIn("Existing Classic", imp_html)
        self.assertIn("Totally Nonexistent Title XYZ999", imp_html)

        # 2. Dedicated Notifications page uses Settings layout & category filters
        r_notif_page = self.client.get(reverse("library:notifications_page"))
        self.assertEqual(r_notif_page.status_code, 200)
        notif_html = r_notif_page.content.decode("utf-8")
        self.assertIn("settings-shell", notif_html)
        self.assertIn("Notifications", notif_html)
        r_notif_cat = self.client.get(reverse("library:notifications_page"), {"category": "imports"})
        self.assertEqual(r_notif_cat.status_code, 200)

        # 3. Library JSON returns added_ts and HTML includes file-manager list view switcher
        r_lib_json = self.client.get(reverse("library:list"), {"format": "json"})
        self.assertEqual(r_lib_json.status_code, 200)
        items_json = r_lib_json.json()["items"]
        self.assertTrue(all("added_ts" in it and isinstance(it["added_ts"], int) for it in items_json))

        r_lib_html = self.client.get(reverse("library:list"))
        self.assertEqual(r_lib_html.status_code, 200)
        lib_html = r_lib_html.content.decode("utf-8")
        for view_key in ("grid", "list-detailed", "list-compact", "list-text"):
            self.assertIn(f'data-view-mode="{view_key}"', lib_html)

        # 4. AniList parser merges primary genres + non-spoiler tags, excluding spoiler tags
        parsed = _parse_anilist_item(
            {
                "id": 4242,
                "title": {"english": "Tag Rich Anime"},
                "description": "An epic story.",
                "coverImage": {"large": "https://s4.anilist.co/file/cover.jpg"},
                "averageScore": 84,
                "genres": ["Action", "Fantasy"],
                "tags": [
                    {"name": "Isekai", "rank": 95, "isMediaSpoiler": False},
                    {"name": "Swordplay", "rank": 80, "isMediaSpoiler": False},
                    {"name": "Secret Villain Twist", "rank": 90, "isMediaSpoiler": True},
                    {"name": "Magic", "rank": 70, "isMediaSpoiler": False},
                ],
            },
            "anime",
        )
        self.assertEqual(parsed["genre"], ["Action", "Fantasy", "Isekai", "Swordplay", "Magic"])
        self.assertNotIn("Secret Villain Twist", parsed["genre"])

        # 5. Detail page renders ALL stored tags cleanly without blurred glowing backdrop banner
        rich_media = Media.objects.create(
            external_id="rich-tags-1",
            media_type="anime",
            media_title="Tag Rich Anime",
            genre=["Action", "Fantasy", "Isekai", "Swordplay", "Magic", "Adventure", "Shounen", "Reincarnation"],
        )
        UserLibraryLog.objects.create(user=self.user, media=rich_media, status="watching")
        r_det = self.client.get(reverse("library:detail", args=[rich_media.id]))
        self.assertEqual(r_det.status_code, 200)
        det_html = r_det.content.decode("utf-8")
        self.assertNotIn("detail-backdrop-banner", det_html)
        for tag in rich_media.genre:
            self.assertIn(tag, det_html)

    def test_audit_fixes_updated_at_soft_delete_folder_counts_and_import_guards(self):
        from datetime import timedelta
        from django.utils import timezone
        from apps.library.importer import recover_stale_import_jobs
        from apps.user_library_log.models import FolderItem, ImportJob, LibraryFolder

        # 1. AJAX updates bump updated_at reliably
        m1 = Media.objects.create(external_id="upd-1", media_type="anime", media_title="Updated Timestamp Show")
        log1 = UserLibraryLog.objects.create(user=self.user, media=m1, status="watching", is_secret=False)
        old_ts = timezone.now() - timedelta(hours=2)
        UserLibraryLog.objects.filter(pk=log1.pk).update(updated_at=old_ts)

        r_upd = self.client.post(
            reverse("library:update_log", args=[m1.id]),
            data='{"action": "set_status", "status": "completed"}',
            content_type="application/json",
        )
        self.assertEqual(r_upd.status_code, 200)
        log1.refresh_from_db()
        self.assertGreater(log1.updated_at, old_ts)

        # 2. Folder counts exclude soft-deleted items & same folder name allowed across normal vs secret modes
        f_sec = LibraryFolder.objects.create(user=self.user, name="Shared Name", is_secret=True)
        self.assertTrue(f_sec.id)
        r_create_norm = self.client.post(
            reverse("library:folder_list"),
            {"name": "Shared Name", "description": "Normal mode folder", "visibility": "private"},
        )
        self.assertEqual(r_create_norm.status_code, 302)
        f_norm = LibraryFolder.objects.get(user=self.user, name="Shared Name", is_secret=False)
        FolderItem.objects.create(folder=f_norm, library_log=log1)

        # 3. Removing from detail view soft-deletes UserLibraryLog + FolderItem tombstones
        r_rm = self.client.post(
            reverse("library:detail", args=[m1.id]),
            {"action": "remove_from_library"},
        )
        self.assertEqual(r_rm.status_code, 302)
        log1.refresh_from_db()
        self.assertTrue(log1.is_deleted)
        self.assertFalse(FolderItem.objects.filter(folder=f_norm, is_deleted=False).exists())

        # Folder list view now reports 0 active items for f_norm
        r_fl = self.client.get(reverse("library:folder_list"))
        self.assertEqual(r_fl.status_code, 200)
        folders_ctx = {f.id: f for f in r_fl.context["folders"]}
        self.assertEqual(folders_ctx[f_norm.id].item_count, 0)

        # 4. Concurrent import guard (409) & stale zombie job recovery
        running_job = ImportJob.objects.create(
            user=self.user,
            source="notes",
            media_type="anime",
            status=ImportJob.STATUS_RUNNING,
            total_items=5,
        )
        r_overlap = self.client.post(
            reverse("library:import_start"),
            {"source": "notes", "media_type": "anime", "notes_text": "- Frieren"},
        )
        self.assertEqual(r_overlap.status_code, 409)

        ImportJob.objects.filter(pk=running_job.pk).update(updated_at=timezone.now() - timedelta(minutes=25))
        recovered = recover_stale_import_jobs(self.user)
        self.assertEqual(recovered, 1)
        running_job.refresh_from_db()
        self.assertEqual(running_job.status, ImportJob.STATUS_FAILED)

    def test_second_pass_bug_fixes_resurrection_secret_isolation_and_watch_links(self):
        from apps.library.api import enrich_media_tags_if_sparse, search_free_movies
        from apps.library.watch_links import get_legal_watch_links
        from apps.user_library_log.models import FolderItem, ImportJob, LibraryFolder

        # 1. Resurrect soft-deleted UserLibraryLog via AJAX update AND via folder re-add without IntegrityError
        m = Media.objects.create(external_id="res-1", media_type="anime", media_title="Resurrected Show")
        log = UserLibraryLog.objects.create(user=self.user, media=m, status="watching", is_deleted=True)
        folder = LibraryFolder.objects.create(user=self.user, name="Re-Add Folder", visibility=LibraryFolder.VISIBILITY_UNLISTED)
        folder.ensure_share_token()
        FolderItem.objects.create(folder=folder, library_log=log, is_deleted=True)

        # AJAX update resurrects soft-deleted log cleanly
        r_ajax = self.client.post(
            reverse("library:update_log", args=[m.id]),
            data='{"action": "set_status", "status": "completed"}',
            content_type="application/json",
        )
        self.assertEqual(r_ajax.status_code, 200)
        log.refresh_from_db()
        self.assertFalse(log.is_deleted)
        self.assertEqual(log.status, "completed")

        # Re-adding previously soft-deleted FolderItem restores it instead of silently skipping
        r_fadd = self.client.post(
            reverse("library:folder_add_items", args=[folder.id]),
            data=f'{{"log_ids": [{log.id}]}}',
            content_type="application/json",
        )
        self.assertEqual(r_fadd.status_code, 200)
        self.assertEqual(r_fadd.json()["added_count"], 1)
        self.assertTrue(FolderItem.objects.filter(folder=folder, library_log=log, is_deleted=False).exists())

        # Soft-delete via detail save_all resurrection (no 500 IntegrityError)
        log.is_deleted = True
        log.save(update_fields=["is_deleted"])
        r_save_all = self.client.post(
            reverse("library:detail", args=[m.id]),
            {"action": "save_all", "status": "completed", "personal_rate": "5", "rewatch_count": "1", "media_note": "Back!"},
        )
        self.assertEqual(r_save_all.status_code, 302)
        log.refresh_from_db()
        self.assertFalse(log.is_deleted)
        self.assertEqual(log.personal_rate, 5)

        # Unlisted shared folder renders <title>, og:title, and noindex
        r_shared = self.client.get(reverse("shared_folder", args=[folder.share_token]))
        self.assertEqual(r_shared.status_code, 200)
        shared_html = r_shared.content.decode("utf-8")
        self.assertIn("<title>Re-Add Folder", shared_html)
        self.assertIn("noindex, nofollow", shared_html)

        # Deleting a folder soft-deletes it and its items
        r_fdel = self.client.post(reverse("library:folder_delete", args=[folder.id]))
        self.assertEqual(r_fdel.status_code, 302)
        folder.refresh_from_db()
        self.assertTrue(folder.is_deleted)
        self.assertFalse(FolderItem.objects.filter(folder=folder, is_deleted=False).exists())

        # 2. Incognito Mode import jobs do NOT leak into Normal Mode polling / detail / cancel
        sec_job = ImportJob.objects.create(
            user=self.user,
            source="notes",
            media_type="anime",
            status=ImportJob.STATUS_RUNNING,
            total_items=3,
            current_label="Hidden Incognito Title",
            is_secret=True,
        )
        r_active = self.client.get(reverse("library:import_active"))
        self.assertEqual(r_active.status_code, 200)
        self.assertIsNone(r_active.json()["job"])
        r_jdet = self.client.get(reverse("library:import_job_detail", args=[sec_job.id]))
        self.assertEqual(r_jdet.status_code, 404)
        r_jcan = self.client.post(reverse("library:import_job_cancel", args=[sec_job.id]))
        self.assertEqual(r_jcan.status_code, 404)

        # 3. TMDB numeric movie ID is NEVER queried against AniList during sparse tag enrichment
        tmdb_movie = Media.objects.create(external_id="157336", media_type="movie", media_title="Interstellar", genre=["Sci-Fi"])
        with patch("apps.library.api._SESSION.post") as mock_al_post, patch("sys.argv", ["manage.py", "runserver"]):
            enrich_media_tags_if_sparse(tmdb_movie)
        mock_al_post.assert_not_called()

        # 4. Keyless movie search sends non-official AniList tags via `tag` variable (not `genre`)
        mock_resp = MagicMock(status_code=200)
        mock_resp.json.return_value = {"data": {"Page": {"pageInfo": {"hasNextPage": False}, "media": []}}}
        with patch("apps.library.api._SESSION.post", return_value=mock_resp) as mock_movie_post:
            search_free_movies("", genre="Cyberpunk", page=1)
        sent_vars = mock_movie_post.call_args.kwargs["json"]["variables"]
        self.assertIsNone(sent_vars["genre"])
        self.assertEqual(sent_vars["tag"], "Cyberpunk")

        # 5. Spotify watch link uses percent-encoding and preserves artist name
        song = Media(external_id="itunes-track-1", media_type="music", media_title="Idol — YOASOBI")
        music_links = {item["label"]: item["url"] for item in get_legal_watch_links(song)}
        self.assertIn("Idol%20YOASOBI", music_links["Spotify"])
        self.assertNotIn("+", music_links["Spotify"])

        # 6. Visiting a folder or import job from the opposite mode redirects cleanly instead of 404
        sec_folder = LibraryFolder.objects.create(user=self.user, name="Hidden Only", is_secret=True)
        r_sec_folder = self.client.get(reverse("library:folder_detail", args=[sec_folder.id]))
        self.assertRedirects(r_sec_folder, reverse("library:folder_list"))
        r_sec_job_page = self.client.get(reverse("library:import_history_detail", args=[sec_job.id]))
        self.assertRedirects(r_sec_job_page, reverse("library:import_history"))

    def test_markdown_import_export_and_guest_shared_folder_exports(self):
        from apps.library.importer import parse_markdown_text
        from apps.user_library_log.models import FolderItem, LibraryFolder

        m_anime = Media.objects.create(
            external_id="md-a1",
            media_type="anime",
            media_title="Frieren: Beyond Journey's End",
            genre=["Adventure", "Fantasy"],
        )
        m_manga = Media.objects.create(
            external_id="md-m1",
            media_type="manga",
            media_title="Vagabond",
            genre=["Action", "Drama"],
        )
        log_a = UserLibraryLog.objects.create(
            user=self.user,
            media=m_anime,
            status="completed",
            personal_rate=5,
            rewatch_count=2,
            media_note="TOP_SECRET_PRIVATE_NOTE",
            is_secret=False,
        )
        log_m = UserLibraryLog.objects.create(
            user=self.user,
            media=m_manga,
            status="reading",
            personal_rate=4,
            media_note="Another private thought",
            is_secret=False,
        )

        # 1. Library Markdown export + round-trip parse_markdown_text
        r_md = self.client.get(reverse("library:export"), {"fmt": "md"})
        self.assertEqual(r_md.status_code, 200)
        self.assertIn("text/markdown", r_md["Content-Type"])
        self.assertIn(".md", r_md["Content-Disposition"])
        md_text = r_md.content.decode("utf-8")
        self.assertIn("## Anime", md_text)
        self.assertIn("Frieren: Beyond Journey's End", md_text)
        self.assertIn("Vagabond", md_text)

        parsed_roundtrip = parse_markdown_text(md_text, default_media_type="anime")
        by_title = {item["title"]: item for item in parsed_roundtrip}
        self.assertIn("Frieren: Beyond Journey's End", by_title)
        self.assertEqual(by_title["Frieren: Beyond Journey's End"]["media_type"], "anime")
        self.assertEqual(by_title["Frieren: Beyond Journey's End"]["status"], "completed")
        self.assertEqual(by_title["Frieren: Beyond Journey's End"]["personal_rate"], 5)
        self.assertEqual(by_title["Frieren: Beyond Journey's End"]["rewatch_count"], 2)
        self.assertIn("Vagabond", by_title)
        self.assertEqual(by_title["Vagabond"]["media_type"], "manga")
        self.assertEqual(by_title["Vagabond"]["status"], "reading")

        # 2. Markdown checklists, headings, links, and inline formatting
        freeform_md = (
            "# My Watchlist\n"
            "## Movies\n"
            "- [x] **[Spirited Away](https://example.com)** ★ 5/5\n"
            "- [ ] _Interstellar_\n"
            "## Music\n"
            "1. **Idol — YOASOBI** [listening]\n"
        )
        parsed_free = parse_markdown_text(freeform_md, default_media_type="anime")
        self.assertEqual(len(parsed_free), 3)
        self.assertEqual(parsed_free[0]["title"], "Spirited Away")
        self.assertEqual(parsed_free[0]["media_type"], "movie")
        self.assertEqual(parsed_free[0]["status"], "completed")
        self.assertEqual(parsed_free[0]["personal_rate"], 5)
        self.assertEqual(parsed_free[1]["title"], "Interstellar")
        self.assertEqual(parsed_free[1]["status"], "plan to watch")
        self.assertEqual(parsed_free[2]["media_type"], "music")
        self.assertEqual(parsed_free[2]["status"], "listening")

        # 3. Guest shared folder export across CSV, MD, TXT, JSON (without auth & without leaking private notes)
        pub_folder = LibraryFolder.objects.create(
            user=self.user,
            name="Top Picks",
            visibility=LibraryFolder.VISIBILITY_PUBLIC,
            is_secret=False,
        )
        pub_folder.ensure_share_token()
        pub_folder.save()
        FolderItem.objects.create(folder=pub_folder, library_log=log_a)
        FolderItem.objects.create(folder=pub_folder, library_log=log_m)

        priv_folder = LibraryFolder.objects.create(
            user=self.user,
            name="Private Vault Folder",
            visibility=LibraryFolder.VISIBILITY_PRIVATE,
            is_secret=False,
        )
        priv_folder.ensure_share_token()
        priv_folder.save()

        self.client.logout()
        r_guest_page = self.client.get(reverse("shared_folder", args=[pub_folder.share_token]))
        self.assertEqual(r_guest_page.status_code, 200)
        self.assertIn("Export List", r_guest_page.content.decode("utf-8"))

        for fmt, expected_mime in (
            ("csv", "text/csv"),
            ("md", "text/markdown"),
            ("txt", "text/plain"),
            ("json", "application/json"),
        ):
            r_exp = self.client.get(reverse("shared_folder_export", args=[pub_folder.share_token]), {"fmt": fmt})
            self.assertEqual(r_exp.status_code, 200, f"Failed guest export for {fmt}")
            self.assertIn(expected_mime, r_exp["Content-Type"])
            self.assertIn("attachment;", r_exp["Content-Disposition"])
            body_text = r_exp.content.decode("utf-8-sig")
            self.assertIn("Frieren: Beyond Journey's End", body_text)
            self.assertNotIn("TOP_SECRET_PRIVATE_NOTE", body_text)
            # Guest exports omit owner personal status and star ratings
            self.assertNotIn("★5/5", body_text)
            self.assertNotIn("Completed", body_text)

        # 4. Owner's own .TXT export round-trips cleanly via parse_notes_lines (restoring type, status, stars)
        from apps.library.importer import parse_notes_lines
        self.client.force_login(self.user)
        r_owner_txt = self.client.get(reverse("library:export"), {"fmt": "txt"})
        self.assertEqual(r_owner_txt.status_code, 200)
        parsed_txt = parse_notes_lines(r_owner_txt.content.decode("utf-8"), default_media_type="anime")
        by_txt_title = {item["title"]: item for item in parsed_txt}
        self.assertIn("Frieren: Beyond Journey's End", by_txt_title)
        self.assertEqual(by_txt_title["Frieren: Beyond Journey's End"]["media_type"], "anime")
        self.assertEqual(by_txt_title["Frieren: Beyond Journey's End"]["status"], "completed")
        self.assertEqual(by_txt_title["Frieren: Beyond Journey's End"]["personal_rate"], 5)
        self.assertIn("Vagabond", by_txt_title)
        self.assertEqual(by_txt_title["Vagabond"]["media_type"], "manga")
        self.assertEqual(by_txt_title["Vagabond"]["status"], "reading")
        self.assertEqual(by_txt_title["Vagabond"]["personal_rate"], 4)
        self.client.logout()

        # Private folder cannot be exported by guests
        r_priv_exp = self.client.get(reverse("shared_folder_export", args=[priv_folder.share_token]), {"fmt": "csv"})
        self.assertEqual(r_priv_exp.status_code, 404)

        # 5. Live auto-refresh JSON endpoints return full per-title entries and cancel state
        from apps.user_library_log.models import ImportJob
        self.client.force_login(self.user)
        live_job = ImportJob.objects.create(
            user=self.user,
            source="markdown",
            media_type="anime",
            status=ImportJob.STATUS_RUNNING,
            total_items=3,
            processed_items=2,
            added_items=1,
            skipped_items=1,
            failed_items=1,
            added_log_ids=[log_a.id],
            added_items_snapshot=[{"log_id": log_a.id, "media_id": m_anime.id, "title": m_anime.media_title, "media_type": "anime", "status": "completed", "image": ""}],
            skipped_items_snapshot=[{"log_id": log_m.id, "media_id": m_manga.id, "title": m_manga.media_title, "media_type": "manga", "status": "reading", "image": ""}],
            unresolved_titles=["Unknown Title"],
            is_secret=False,
        )
        r_live_detail = self.client.get(reverse("library:import_job_detail", args=[live_job.id]))
        self.assertEqual(r_live_detail.status_code, 200)
        live_payload = r_live_detail.json()["job"]
        self.assertTrue(live_payload["can_cancel"])
        self.assertEqual(len(live_payload["added_entries"]), 1)
        self.assertEqual(len(live_payload["skipped_entries"]), 1)
        self.assertEqual(len(live_payload["unresolved_entries"]), 1)

        r_live_hist = self.client.get(reverse("library:import_history"), {"format": "json"})
        self.assertEqual(r_live_hist.status_code, 200)
        self.assertTrue(r_live_hist.json()["has_active"])

        r_live_notif = self.client.get(reverse("library:notifications"), {"limit": 80})
        self.assertEqual(r_live_notif.status_code, 200)
        self.assertTrue(r_live_notif.json()["has_running"])
        self.assertIn("counts", r_live_notif.json())

        # HTML form cancel redirects cleanly back to detail page
        r_cancel_form = self.client.post(
            reverse("library:import_job_cancel", args=[live_job.id]),
            {"redirect_back": "detail"},
        )
        self.assertRedirects(r_cancel_form, reverse("library:import_history_detail", args=[live_job.id]))
        live_job.refresh_from_db()
        self.assertEqual(live_job.status, ImportJob.STATUS_CANCELLED)

    def test_folder_import_checks_existing_library_and_other_folders_before_api(self):
        from apps.library.importer import parse_notes_lines, start_import_job, undo_import_job
        from apps.user_library_log.models import FolderItem, LibraryFolder

        # Setup folders: Target folder, another custom folder, and Favorites
        target_folder = LibraryFolder.objects.create(user=self.user, name="Isekai Queue", is_secret=False)
        other_folder = LibraryFolder.objects.create(user=self.user, name="Completed Classics", is_secret=False)
        fav_folder = LibraryFolder.objects.create(user=self.user, name="Favorites", is_secret=False)

        # 1. Existing library title NOT in any other custom folder (only in Favorites)
        m_unfoldered = Media.objects.create(external_id="fi-1", media_type="anime", media_title="Re:Zero")
        log_unfoldered = UserLibraryLog.objects.create(
            user=self.user, media=m_unfoldered, status="completed", personal_rate=5, is_favorite=True, is_secret=False
        )
        FolderItem.objects.create(folder=fav_folder, library_log=log_unfoldered)

        # 2. Existing library title ALREADY placed in another custom folder
        m_in_other = Media.objects.create(external_id="fi-2", media_type="anime", media_title="Steins;Gate")
        log_in_other = UserLibraryLog.objects.create(
            user=self.user, media=m_in_other, status="completed", personal_rate=5, is_secret=False
        )
        FolderItem.objects.create(folder=other_folder, library_log=log_in_other)

        # 3. Title NOT in user's library -> must hit API, add to library & target folder
        api_called_for = []

        def fake_resolve(title, media_type):
            api_called_for.append((title, media_type))
            if title.lower() == "mushoku tensei":
                return {
                    "external_id": "fi-3-api",
                    "media_type": "anime",
                    "media_title": "Mushoku Tensei",
                    "media_description": "Isekai fantasy.",
                    "media_image": "",
                    "media_release_date": None,
                    "media_rate": 8.4,
                    "genre": ["Fantasy", "Adventure"],
                }
            return None

        items = parse_notes_lines(
            "- Re:Zero\n- Steins;Gate\n- Mushoku Tensei\n",
            default_media_type="anime",
        )
        with patch("apps.library.importer.resolve_canonical_first_season", side_effect=fake_resolve):
            job = start_import_job(
                user=self.user,
                source="folder_import",
                media_type="anime",
                items=items,
                is_secret=False,
                run_sync=True,
                throttle_seconds=0,
                target_folder_id=target_folder.id,
                skip_in_other_folders=True,
            )

        # API was called ONLY for "Mushoku Tensei" (NOT for Re:Zero or Steins;Gate!)
        self.assertEqual(api_called_for, [("Mushoku Tensei", "anime")])
        self.assertEqual(job.status, "completed")
        self.assertEqual(job.added_items, 2)     # Re:Zero (from library) + Mushoku Tensei (via API)
        self.assertEqual(job.skipped_items, 1)   # Steins;Gate (already in Completed Classics)
        self.assertEqual(job.failed_items, 0)

        # Verify DB state
        self.assertTrue(FolderItem.objects.filter(folder=target_folder, library_log=log_unfoldered, is_deleted=False).exists())
        self.assertFalse(FolderItem.objects.filter(folder=target_folder, library_log=log_in_other, is_deleted=False).exists())
        new_log = UserLibraryLog.objects.filter(user=self.user, media__media_title="Mushoku Tensei", is_deleted=False).first()
        self.assertIsNotNone(new_log)
        self.assertTrue(FolderItem.objects.filter(folder=target_folder, library_log=new_log, is_deleted=False).exists())

        # Undo removes newly created Mushoku Tensei from library & folder, and removes ONLY the FolderItem for Re:Zero (keeping Re:Zero in library!)
        reverted = undo_import_job(job)
        self.assertEqual(reverted, 2)
        self.assertTrue(UserLibraryLog.objects.filter(id=log_unfoldered.id, is_deleted=False).exists())
        self.assertFalse(FolderItem.objects.filter(folder=target_folder, library_log=log_unfoldered, is_deleted=False).exists())
        self.assertFalse(UserLibraryLog.objects.filter(id=new_log.id, is_deleted=False).exists())
        self.assertFalse(FolderItem.objects.filter(folder=target_folder, library_log=new_log, is_deleted=False).exists())

        # Verify HTTP endpoint accepts pasted text and returns 202
        with patch("apps.library.import_export_views.start_import_job", return_value=job) as mock_start:
            r_http = self.client.post(
                reverse("library:folder_import_start", args=[target_folder.id]),
                {"media_type": "anime", "notes_text": "- Re:Zero", "skip_in_other_folders": "1"},
                HTTP_X_REQUESTED_WITH="XMLHttpRequest",
            )
        self.assertEqual(r_http.status_code, 202)
        self.assertTrue(r_http.json()["ok"])
        self.assertEqual(mock_start.call_args.kwargs["target_folder_id"], target_folder.id)
        self.assertTrue(mock_start.call_args.kwargs["skip_in_other_folders"])
