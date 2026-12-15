import json
from django.core.cache import cache
from django.test import TestCase
from django.urls import reverse

from apps.accounts.models import User
from apps.media_catalog.models import Media
from apps.user_library_log.models import FolderItem, LibraryFolder, UserLibraryLog
from apps.user_profile.models import Profile


class MobileApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username='mob_u1',
            email='mob_u1@example.com',
            password='StrongPassword99!@#',
        )
        self.other = User.objects.create_user(
            username='mob_u2',
            email='mob_u2@example.com',
            password='StrongPassword99!@#',
        )

    def tearDown(self):
        cache.clear()

    def _login(self, username='mob_u1', password='StrongPassword99!@#'):
        resp = self.client.post(
            reverse('mobile_api:auth_login'),
            data=json.dumps({'username': username, 'password': password, 'platform': 'android'}),
            content_type='application/json',
        )
        self.assertEqual(resp.status_code, 200)
        return resp.json()['token']

    def _auth(self, token):
        return {'HTTP_AUTHORIZATION': f'Bearer {token}'}

    def test_health_and_token_auth_lifecycle(self):
        h = self.client.get(reverse('mobile_api:health'))
        self.assertEqual(h.status_code, 200)
        self.assertEqual(h.json()['status'], 'ok')

        # Unauthenticated sync rejected
        unauth = self.client.post(reverse('mobile_api:delta_sync'), data='{}', content_type='application/json')
        self.assertEqual(unauth.status_code, 401)

        token = self._login()
        me = self.client.get(reverse('mobile_api:auth_me'), **self._auth(token))
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json()['user']['username'], 'mob_u1')

        # Logout revokes token
        out = self.client.post(reverse('mobile_api:auth_logout'), **self._auth(token))
        self.assertEqual(out.status_code, 200)
        me_after = self.client.get(reverse('mobile_api:auth_me'), **self._auth(token))
        self.assertEqual(me_after.status_code, 401)

    def test_delta_sync_push_pull_and_tombstones(self):
        token = self._login()

        # Initial full sync
        r0 = self.client.post(
            reverse('mobile_api:delta_sync'),
            data=json.dumps({}),
            content_type='application/json',
            **self._auth(token),
        )
        self.assertEqual(r0.status_code, 200)
        self.assertTrue(r0.json()['full_sync'])
        last_sync = r0.json()['server_time']

        # Push offline-created log + folder + folder_item using client temp IDs
        r1 = self.client.post(
            reverse('mobile_api:delta_sync'),
            data=json.dumps({
                'last_synced_at': last_sync,
                'mutations': [
                    {
                        'id': 'm1',
                        'op': 'upsert_log',
                        'payload': {
                            'client_log_id': 'tmp_log_1',
                            'external_id': 'al-9991',
                            'media_type': 'anime',
                            'media_title': 'Frieren: Beyond Journey\'s End',
                            'media_description': 'An elf mage reflects on mortality.',
                            'media_image': 'https://example.com/frieren.jpg',
                            'genre': ['Adventure', 'Drama', 'Fantasy'],
                            'status': 'Completed',
                            'personal_rate': 5,
                            'is_favorite': True,
                        },
                    },
                    {
                        'id': 'm2',
                        'op': 'create_folder',
                        'payload': {
                            'client_folder_id': 'tmp_folder_1',
                            'name': 'Cozy Fantasy',
                            'visibility': 'public',
                        },
                    },
                    {
                        'id': 'm3',
                        'op': 'add_folder_item',
                        'payload': {
                            'folder_id': 'tmp_folder_1',
                            'library_log_id': 'tmp_log_1',
                        },
                    },
                ],
            }),
            content_type='application/json',
            **self._auth(token),
        )
        self.assertEqual(r1.status_code, 200)
        body1 = r1.json()
        self.assertEqual([m['status'] for m in body1['mutation_results']], ['ok', 'ok', 'ok'])
        self.assertEqual(len(body1['logs']), 1)
        log_server_id = body1['logs'][0]['id']
        last_sync_2 = body1['server_time']

        # Hard-delete log on web side -> tombstone should be returned in next delta sync
        UserLibraryLog.objects.get(pk=log_server_id).delete()
        r2 = self.client.post(
            reverse('mobile_api:delta_sync'),
            data=json.dumps({'last_synced_at': last_sync_2, 'mutations': []}),
            content_type='application/json',
            **self._auth(token),
        )
        self.assertEqual(r2.status_code, 200)
        tomb_ids = [
            (t['entity_type'], t['entity_id']) for t in r2.json()['tombstones']
        ]
        self.assertIn(('log', log_server_id), tomb_ids)

    def test_incognito_isolation_and_public_guest_views(self):
        token = self._login()

        # Secret mutations blocked while locked
        blocked = self.client.post(
            reverse('mobile_api:delta_sync'),
            data=json.dumps({
                'mutations': [{
                    'id': 's1',
                    'op': 'create_folder',
                    'payload': {'name': 'Hidden Vault', 'is_secret': True},
                }],
            }),
            content_type='application/json',
            **self._auth(token),
        )
        self.assertEqual(blocked.json()['mutation_results'][0]['status'], 'error')

        # Setup PIN unlocks Incognito for this mobile token
        setup = self.client.post(
            reverse('mobile_api:incognito'),
            data=json.dumps({'action': 'setup_pin', 'pin': '2468'}),
            content_type='application/json',
            **self._auth(token),
        )
        self.assertEqual(setup.status_code, 200)
        self.assertTrue(setup.json()['unlocked'])

        # Secret folder creation now succeeds
        allowed = self.client.post(
            reverse('mobile_api:delta_sync'),
            data=json.dumps({
                'mutations': [{
                    'id': 's2',
                    'op': 'create_folder',
                    'payload': {'name': 'Hidden Vault', 'is_secret': True},
                }],
            }),
            content_type='application/json',
            **self._auth(token),
        )
        self.assertEqual(allowed.json()['mutation_results'][0]['status'], 'ok')
        self.assertTrue(any(f['name'] == 'Hidden Vault' for f in allowed.json()['folders']))

        # Public profile endpoint never exposes secret folders
        Profile.objects.update_or_create(
            user=self.user,
            defaults={'profile_name': 'Venz', 'is_public': True},
        )
        pub_folder = LibraryFolder.objects.create(
            user=self.user,
            name='Public Picks',
            visibility=LibraryFolder.VISIBILITY_PUBLIC,
            is_secret=False,
        )
        pub_folder.ensure_share_token()
        m = Media.objects.create(
            external_id='m-101',
            media_type='anime',
            media_title='86 EIGHTY-SIX',
            media_description='Mecha war drama.',
            media_image='https://example.com/86.jpg',
            genre=['Action', 'Mecha'],
        )
        log = UserLibraryLog.objects.create(user=self.user, media=m, status='Completed', personal_rate=5)
        FolderItem.objects.create(folder=pub_folder, library_log=log)

        pub = self.client.get(reverse('mobile_api:public_profile', args=['mob_u1']))
        self.assertEqual(pub.status_code, 200)
        names = [c['name'] for c in pub.json()['collections']]
        self.assertIn('Public Picks', names)
        self.assertNotIn('Hidden Vault', names)

        sf = self.client.get(reverse('mobile_api:public_shared_folder', args=[pub_folder.share_token]))
        self.assertEqual(sf.status_code, 200)
        self.assertEqual(sf.json()['folder']['item_count'], 1)
        self.assertEqual(sf.json()['items'][0]['media']['media_title'], '86 EIGHTY-SIX')
