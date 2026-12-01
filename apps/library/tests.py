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
