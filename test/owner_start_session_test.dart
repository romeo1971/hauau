import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/screens/avatar_list_screen.dart';
import 'package:sunriza26/services/owner_start_session.dart';

void main() {
  test(
    'finished avatars precede every unfinished avatar across list pages',
    () {
      OwnerAvatarRow row(String id, {bool unfinished = false}) =>
          OwnerAvatarRow(
            id: id,
            fullName: id,
            nickname: null,
            isPublic: false,
            needsMediaSetup: unfinished,
          );
      final guide = row('guide', unfinished: true);
      final rows = [
        guide,
        row('a'),
        row('unfinished', unfinished: true),
        row('b'),
        row('c'),
        row('d'),
        row('e'),
      ];
      final first = avatarListPage(rows, guide.id, 0);
      expect(first.pages, 2);
      expect(first.cards.map((r) => r.id), ['a', 'b', 'c', 'd']);
      expect(first.guide, isNull);
      final second = avatarListPage(rows, guide.id, 1);
      expect(second.cards.map((r) => r.id), ['e', 'unfinished']);
      expect(second.guide, same(guide));
      final search = avatarListPage([rows[1]], guide.id, 1);
      expect(search.page, 0);
      expect(search.guide, isNull);
      final onlyGuide = avatarListPage([guide], guide.id, 0);
      expect(onlyGuide.cards, isEmpty);
      expect(onlyGuide.guide, same(guide));
    },
  );
  test(
    'visible owner portraits prepare their selected public media on both pages',
    () {
      OwnerAvatarRow row(
        String id, {
        bool published = true,
        bool confirmed = true,
        String owner = 'owner',
      }) => OwnerAvatarRow.live(
        AvatarData.fromMap({
          'id': id,
          'userId': owner,
          'isPublic': published,
          'avatarImageUrl': 'https://example.test/$id.jpg',
          'imageUrls': ['https://example.test/$id.jpg'],
          'training': {'heroVideoUrl': 'https://example.test/$id.mp4'},
        }, confirmedOwnerRow: confirmed),
      );
      final rows = [
        row('a'),
        row('omi'),
        row('c'),
        row('private', published: false),
        row('other'),
        row('foreign', owner: 'someone'),
        row('unconfirmed', confirmed: false),
      ];
      final first = avatarListPage(rows, null, 0);
      final media = publicOwnerPageHeroes(first.cards, 'owner', {'c'}).toList();
      expect(media.map((m) => m.id), ['a', 'omi', 'c']);
      expect(media.map((m) => m.video), [
        'https://example.test/a.mp4',
        'https://example.test/omi.mp4',
        null,
      ]);
      expect(media.map((m) => m.photo?.url), [
        'https://example.test/a.jpg',
        'https://example.test/omi.jpg',
        'https://example.test/c.jpg',
      ]);
      expect(publicOwnerPageHeroes(first.cards, 'owner', null), isEmpty);
      final next = avatarListPage(rows, null, 1);
      expect(publicOwnerPageHeroes(next.cards, 'owner', {}).map((m) => m.id), [
        'other',
      ]);
    },
  );
  const alice = (project: 'example', uid: 'alice', login: 100);
  const bob = (project: 'example', uid: 'bob', login: 101);
  const again = (project: 'example', uid: 'alice', login: 102);
  const otherProject = (project: 'another', uid: 'alice', login: 100);
  final tab = <String, String>{};
  List<dynamic>? portraitEntries(OwnerLogin owner) {
    final raw = tab['owner.start.v1.${owner.project}.list'];
    if (raw == null) return null;
    final entry = jsonDecode(raw);
    return entry['uid'] == owner.uid && entry['login'] == owner.login
        ? entry['data'] as List<dynamic>
        : null;
  }

  late DateTime now;
  OwnerLogin? current;
  OwnerStartSession bind(OwnerLogin owner) => OwnerStartSession.bound(
    owner,
    current: () => current,
    now: () => now,
    read: (key) => tab[key],
    write: (key, value) => tab[key] = value,
    remove: tab.remove,
  );
  AvatarData avatar(String uid) => AvatarData(
    id: 'card',
    userId: uid,
    firstName: 'Example',
    nickname: 'Test',
    createdAt: now,
    updatedAt: now,
    writtenTexts: ['private text'],
    audioUrls: ['private audio'],
    training: {'key': 'private training'},
    lastMessage: 'private message',
  );

  setUp(() {
    tab.clear();
    current = alice;
    now = DateTime.utc(2026);
  });

  test('favorite rows require the same publication, account and sign-in', () {
    final session = bind(alice);
    final rows = {
      'card': {'id': 'card', 'isPublic': true},
    };
    session.rememberFavoriteProfiles('revision-one', rows);
    expect(bind(alice).favoriteProfiles('revision-one'), rows);
    expect(session.favoriteProfiles('revision-two'), isEmpty);
    for (final other in [bob, again, otherProject]) {
      current = other;
      expect(session.favoriteProfiles('revision-one'), isEmpty);
      expect(bind(other).favoriteProfiles('revision-one'), isEmpty);
    }
  });

  test(
    'Home restores explicit photo and video choices for the same sign-in',
    () {
      final session = bind(alice);
      session.rememberHeroModes(['photo'], ['video']);
      expect(bind(alice).heroPhotoIds, ['photo']);
      expect(bind(alice).heroVideoIds, ['video']);
      session.rememberHeroModes([], ['photo', 'video']);
      expect(bind(alice).heroPhotoIds, isEmpty);
      expect(bind(alice).heroVideoIds, ['photo', 'video']);
      current = again;
      expect(bind(again).heroVideoIds, isNull);
      expect(bind(again).heroPhotoIds, isNull);
    },
  );

  test('paging and returning keep confirmed favorites for this login', () {
    final session = bind(alice);
    final ids = List.generate(12, (i) => 'avatar-$i');
    session.rememberFavoriteIds(ids);
    for (final page in [ids.take(10), ids.skip(10)]) {
      session.rememberFavoriteProfiles('v1', {
        for (final id in page) id: {'id': id, 'isPublic': true},
      });
    }
    final restored = bind(alice);
    expect(restored.favoriteIds, ids);
    expect(restored.favoriteProfiles('v1').keys, ids);
    restored.rememberFavoriteProfiles('v2', {
      ids.last: {'id': ids.last, 'isPublic': true},
    });
    expect(restored.favoriteProfiles('v2').keys, [ids.last]);
    expect(restored.favoriteProfiles('v1'), isEmpty);
    current = bob;
    expect(restored.favoriteIds, isNull);
    expect(bind(bob).favoriteProfiles('v2'), isEmpty);
  });

  test(
    'only a missing video reopens the optional guide, regardless of the voice',
    () {
      final existing = avatar(
        'alice',
      ).copyWith(imageUrls: ['photo'], videoUrls: ['video']);
      AvatarData configured(Map<String, dynamic> voice) => existing.copyWith(
        training: {'heroVideoUrl': 'video', 'voice': voice},
      );
      expect(existing.needsMediaSetup, isFalse);
      for (final voice in <Map<String, dynamic>>[
        {},
        {'activeUrl': 'private audio'},
        {'useOwnVoice': true, 'elevenVoiceId': 'external'},
        {'useOwnVoice': false, 'elevenVoiceId': 'old', 'cloneVoiceId': 'old'},
        {'useOwnVoice': true, 'cloneVoiceId': 'clone'},
        {'useOwnVoice': false, 'elevenVoiceId': 'external'},
        {'cloneVoiceId': 'legacy'},
      ]) {
        final completed = configured(voice);
        expect(completed.openOptionalGuideStep, isNull);
        expect(completed.copyWith(videoUrls: []).openOptionalGuideStep, 1);
      }
      expect(avatar('alice').needsMediaSetup, isTrue);
    },
  );

  test(
    'reconfirming the same list after reload leaves the cached rows intact',
    () {
      final row = avatar('alice').copyWith(imageUrls: ['photo']);
      bind(alice).saveList([row]);
      final writes = <String>[];
      final removals = <String>[];
      now = now.add(const Duration(seconds: 1));
      final reloaded = OwnerStartSession.bound(
        alice,
        current: () => current,
        now: () => now,
        read: (key) => tab[key],
        write: (key, value) {
          writes.add(key);
          tab[key] = value;
        },
        remove: (key) {
          removals.add(key);
          tab.remove(key);
        },
      );
      reloaded.saveList([row.copyWith(lastMessage: 'changed privately')]);
      expect(removals, isEmpty);
      expect(writes, isEmpty);
      reloaded.saveList([row.copyWith(nickname: 'Renamed')]);
      expect(writes, hasLength(1));
      expect(portraitEntries(alice)!.single['preview']['nickname'], 'Renamed');
      reloaded.saveList([]);
      reloaded.saveList([]);
      expect(writes, hasLength(2));
      expect(portraitEntries(alice), isEmpty);
    },
  );

  test(
    'a reconnect reuses only portraits confirmed for the same login and URL',
    () {
      final session = bind(alice);
      final first = avatar('alice').copyWith(imageUrls: ['photo-one']);
      final second = first.copyWith(id: 'second', imageUrls: ['photo-two']);
      session.saveList([first, second]);
      for (final card in [first, second]) {
        tab[OwnerAvatarRow.live(card).photoKey(alice)!] =
            'data:image/webp;base64,AQID';
      }

      now = now.add(const Duration(hours: 4));
      session.clear(keepListPortraits: true);
      expect(session.listPortrait(first.id), isNull);
      expect(session.listPortrait(second.id), isNull);
      // Favorites reopened from a reloaded public card need only its current
      // owner row (or matching grant), not a previous list page.
      final revision = OwnerAvatarRow.photoRevision(
        first.id,
        first.setupPhotoUrl,
      )!;
      expect(session.confirmedPortrait(revision), [1, 2, 3]);
      expect(
        session.confirmedPortrait(
          OwnerAvatarRow.photoRevision(first.id, 'changed')!,
        ),
        isNull,
      );
      current = bob;
      expect(bind(bob).listPortrait(first.id), isNull);
      expect(bind(bob).confirmedPortrait(revision), isNull);
      expect(session.confirmedPortrait(revision), isNull);
      current = alice;
      session.saveList([
        first,
        second.copyWith(imageUrls: ['new-photo']),
      ]);
      expect(session.listPortrait(first.id)?.bytes, [1, 2, 3]);
      expect(session.listPortrait(second.id), isNull);
    },
  );

  test(
    'only the confirmed owner page and its current search can be resumed',
    () {
      final session = bind(alice);
      final first = avatar('alice').copyWith(imageUrls: ['photo']);
      final last = first.copyWith(id: 'last');
      void save(List<AvatarData> rows, int page) => session.saveListPage(
        rows,
        search: 'berlin',
        page: page,
        pages: null,
        hasNext: page == 0,
      );
      save([first], 0);
      expect(session.listPublication(first.id), isNotNull);
      save([last], 2);
      expect(session.listPublication(first.id), isNull);
      expect(session.listPublication(last.id), isNotNull);
      Map<dynamic, dynamic>? meta() {
        final raw = tab['owner.start.v1.example.listPage'];
        return raw == null
            ? null
            : jsonDecode(raw)['data'] as Map<dynamic, dynamic>;
      }

      expect(meta(), {
        'ids': ['last'],
        'page': 2,
        'search': 'berlin',
        'hasNext': false,
      });
      current = bob;
      expect(bind(bob).listPublication(last.id), isNull);
      current = alice;
      save([last, first], 1);
      session.invalidateAvatar(first.id);
      expect(meta()?['ids'], ['last']);
      session.invalidateAvatar(last.id);
      expect(meta(), isNull);
      save([avatar('bob')], 1);
      expect(meta(), isNull);
    },
  );

  test(
    'Home reuses the owner thumbnail for the same published card and source only',
    () {
      final session = bind(alice);
      final card = avatar(
        'alice',
      ).copyWith(imageUrls: ['photo'], isPublic: true);
      session.saveList([card]);
      final key = OwnerAvatarRow.live(card).photoKey(alice)!;
      const source = 'data:image/webp;base64,AQID';
      tab[key] = source;
      expect(session.publicHomePortrait(card), source);
      expect(
        session.publicHomePortrait(card.copyWith(isPublic: false)),
        isNull,
      );
      expect(
        session.publicHomePortrait(card.copyWith(imageUrls: ['replacement'])),
        isNull,
      );
      current = bob;
      expect(session.publicHomePortrait(card), isNull);
      expect(bind(bob).publicHomePortrait(card), isNull);
    },
  );

  test('the opening photo belongs to the displayed card and sign-in', () {
    final session = bind(alice);
    final card = avatar('alice').copyWith(imageUrls: ['photo']);
    session.saveList([card]);
    final key = OwnerAvatarRow.live(card).photoKey(alice)!;
    tab[key] = 'data:image/webp;base64,AQID';
    expect(session.listPortrait(card.id)?.bytes, [1, 2, 3]);
    expect(session.listPortrait('another'), isNull);
    tab[key] = 'data:image/webp;base64,%';
    expect(session.listPortrait(card.id), isNull);
    tab[key] = 'data:image/webp;base64,AQID';
    current = bob;
    expect(session.listPortrait(card.id), isNull);
    current = alice;
    session.saveList([]);
    expect(session.listPortrait(card.id), isNull);
  });

  test(
    'personal details and portrait survive reload for the same login and photo revision',
    () {
      const url = 'https://example.test/one.jpg';
      const replacement = 'https://example.test/two.jpg';
      final old = bind(alice)
        ..rememberPersonal({'displayName': 'A', 'profileImageUrl': url});
      old.rememberPersonalPhoto(url, Uint8List.fromList([1, 2, 3]));
      final reopened = bind(alice);
      expect(reopened.personal?['displayName'], 'A');
      expect(reopened.personalPhoto(url), [1, 2, 3]);
      reopened.rememberPersonal({'displayName': 'B', 'profileImageUrl': url});
      expect(reopened.personalPhoto(url), [1, 2, 3]);
      reopened.rememberPersonal({
        'displayName': 'B',
        'profileImageUrl': replacement,
      });
      old.rememberPersonalPhoto(url, Uint8List.fromList([8]));
      expect(reopened.personalPhoto(url), isNull);
      expect(reopened.personalPhoto(replacement), isNull);
      reopened.rememberPersonalPhoto(replacement, Uint8List.fromList([4, 5]));
      expect(reopened.personalPhoto(replacement), [4, 5]);
      now = now.add(const Duration(hours: 12));
      expect(bind(alice).personal?['displayName'], 'B');
      expect(bind(alice).personalPhoto(replacement), [4, 5]);
      reopened.rememberPersonal(null);
      expect(tab, isEmpty);
    },
  );

  for (final next in [again, bob, otherProject]) {
    test('personal info and portrait never cross identities $next', () {
      const url = 'https://example.test/profile.jpg';
      final old = bind(alice)
        ..rememberPersonal({'displayName': 'A', 'profileImageUrl': url});
      old.rememberPersonalPhoto(url, Uint8List.fromList([1]));
      current = next;
      final other = bind(next);
      expect(old.personal, isNull);
      expect(old.personalPhoto(url), isNull);
      expect(other.personal, isNull);
      expect(other.personalPhoto(url), isNull);
      other.rememberPersonal({'displayName': 'B', 'profileImageUrl': url});
      other.rememberPersonalPhoto(url, Uint8List.fromList([2]));
      old.rememberPersonal(null);
      old.rememberPersonalPhoto(url, Uint8List.fromList([3]));
      expect(other.personal?['displayName'], 'B');
      expect(other.personalPhoto(url), [2]);
      other.clear();
      expect(other.personal, isNull);
      expect(other.personalPhoto(url), isNull);
    });
  }

  test('only finished rows carry a display preview for this sign-in', () {
    final first = bind(alice);
    first.saveProfile(true, 'card');
    final pending = avatar('alice');
    final complete = pending.copyWith(
      id: 'ready',
      imageUrls: ['https://test.invalid/photo'],
    );
    first.saveList([pending, complete]);
    final reloaded = bind(alice);
    expect(reloaded.profile, (onboarded: true, activeGuideId: 'card'));
    final json = jsonDecode(
      tab.entries.singleWhere((e) => e.key.endsWith('.list')).value,
    );
    final rows = json['data'] as List;
    expect(rows.first, {'id': 'card'});
    expect(rows.last, {
      'id': 'ready',
      'photoKey': OwnerAvatarRow.live(complete).photoKey(alice),
      'preview': {
        'name': complete.fullName,
        'nickname': 'Test',
        'public': false,
        'canResume': true,
      },
    });
    expect(tab.values.join(), isNot(contains('https://test.invalid')));
    expect(tab.values.join(), isNot(contains('private')));
  });

  test(
    'empty list and incomplete onboarding are distinct from a cache miss',
    () {
      final session = bind(alice);
      expect(session.profile, isNull);
      expect(portraitEntries(alice), isNull);
      session.saveList([]);
      session.saveProfile(false, null);
      expect(portraitEntries(alice), isEmpty);
      expect(bind(alice).profile!.onboarded, isFalse);
    },
  );

  test('logout and missing login metadata cannot restore or write', () {
    final old = bind(alice)..saveProfile(true, 'card');
    current = null;
    expect(old.profile, isNull);
    old.saveProfile(false, null);
    current = (project: alice.project, uid: alice.uid, login: null);
    final unconfirmed = bind(current!);
    expect(unconfirmed.profile, isNull);
    unconfirmed.saveList([avatar('alice')]);
    expect(tab.length, 1);
  });

  for (final next in [bob, again, otherProject]) {
    test('old callbacks cannot populate or invalidate new login $next', () {
      final old = bind(alice)
        ..saveList([avatar('alice')])
        ..saveProfile(true, 'card');
      current = next;
      final nextSession = bind(next);
      expect(old.profile, isNull);
      expect(portraitEntries(next), isNull);
      expect(nextSession.profile, isNull);
      nextSession.saveProfile(false, null);
      nextSession.saveList([]);
      old.saveProfile(true, 'card');
      old.saveList([avatar('alice')]);
      old.clear();
      old.invalidateAvatar('card');
      expect(nextSession.profile!.onboarded, isFalse);
      expect(portraitEntries(next), isEmpty);
    });
  }

  test('an unfinished avatar keeps only its ID across reloads', () {
    final session = bind(alice)
      ..saveProfile(true, 'card')
      ..saveList([avatar('alice')]);
    now = now.add(const Duration(minutes: 10));
    final reloaded = bind(alice);
    expect(reloaded.profile, (onboarded: true, activeGuideId: 'card'));
    expect(portraitEntries(alice), [
      {'id': 'card'},
    ]);
    expect(tab.values.join(), isNot(contains('Example')));
    current = again;
    expect(session.profile, isNull);
    expect(bind(again).profile, isNull);
  });

  test('future and corrupt entries are discarded', () {
    final session = bind(alice)..saveProfile(true, null);
    now = now.subtract(const Duration(milliseconds: 1));
    expect(session.profile, isNull);
    expect(tab, isEmpty);
    session.saveProfile(true, 'card');
    tab[tab.keys.single] = '{broken';
    expect(session.profile, isNull);
    expect(tab, isEmpty);
  });

  test(
    'foreign rows, local changes, deletion and denied read invalidate the relevant data',
    () {
      final session = bind(alice)
        ..saveProfile(true, 'card')
        ..saveList([avatar('alice')]);
      session.saveList([avatar('bob')]);
      expect(portraitEntries(alice), isNull);
      expect(session.profile!.activeGuideId, 'card');
      session.saveList([avatar('alice')]);
      session.invalidateProfile();
      expect(portraitEntries(alice), hasLength(1));
      expect(session.profile, isNull);
      session.saveProfile(true, 'card');
      session.invalidateList();
      expect(portraitEntries(alice), isNull);
      expect(session.profile, isNotNull);
      session.saveList([avatar('alice')]);
      session.invalidateAvatar('unrelated');
      expect(portraitEntries(alice), isNotNull);
      session.invalidateAvatar('card');
      expect(tab, isEmpty);
      session.saveList([avatar('alice')]);
      session.saveProfile(true, null);
      session.clear();
      expect(tab, isEmpty);
    },
  );

  test(
    'one owner subscription survives tab use and requires a fresh confirmation on reconnect',
    () async {
      final online = StreamController<bool>.broadcast(sync: true);
      final first = StreamController<List<AvatarData>?>.broadcast(sync: true);
      final second = StreamController<List<AvatarData>?>.broadcast(sync: true);
      var reads = 0;
      final displayed = <List<AvatarData>?>[];
      final subscription = watchOnlineOwnerList(online.stream, () {
        reads++;
        return reads == 1 ? first.stream : second.stream;
      }).listen(displayed.add);
      online.add(false);
      online.add(true);
      online.add(true);
      first.add([avatar('alice')]);
      expect(displayed.last?.single.nickname, 'Test');
      expect(reads, 1);
      online.add(false);
      first.add([avatar('alice')]);
      expect(displayed.last, isNull);
      online.add(true);
      expect(displayed.last, isNull);
      second.add([]); // Deleted on another device.
      expect(displayed.last, isEmpty);
      expect(reads, 2);
      await subscription.cancel();
      expect(second.hasListener, isFalse);
      await online.close();
      await first.close();
      await second.close();
    },
  );
  test(
    'invalidating one avatar keeps other cards, media choices and profile membership',
    () {
      final card = avatar('alice');
      final session = bind(alice)
        ..saveList([card, card.copyWith(id: 'another')])
        ..rememberHeroModes(['another'], ['card'])
        ..rememberFavoriteIds(['another'])
        ..rememberListPosition('query', 1)
        ..rememberFavoriteProfiles('revision', {
          'card': {'id': 'card'},
          'another': {'id': 'another'},
        });
      session.invalidateAvatar('card');
      expect(session.favoriteProfiles('revision').keys, ['another']);
      expect(portraitEntries(alice)!.map((row) => row['id']), ['another']);
      session.invalidateList(keepPortraits: true);
      expect(session.listPosition?.search, 'query');
      expect(session.favoriteIds, ['another']);
      expect(session.heroPhotoIds, ['another']);
      expect(session.heroVideoIds, ['card']);
    },
  );
  test(
    'a temporary owner query failure recovers while the browser stays online',
    () async {
      final network = StreamController<bool>.broadcast(sync: true);
      final source = StreamController<List<AvatarData>?>.broadcast(sync: true);
      var reads = 0;
      final reconnected = Completer<void>();
      final seen = <List<AvatarData>?>[];
      final errors = <Object>[];
      final subscription = watchOnlineOwnerList(
        network.stream,
        () {
          reads++;
          if (reads == 2) reconnected.complete();
          return source.stream;
        },
        retryOnError: (error) => error == 'unavailable',
      ).listen(seen.add, onError: errors.add);
      network.add(true);
      source.addError('unavailable');
      await reconnected.future.timeout(const Duration(seconds: 5));
      expect(reads, 2);
      source.add([avatar('alice')]);
      expect(seen.last!.single.id, 'card');
      source.addError('permission-denied');
      await Future<void>.delayed(const Duration(milliseconds: 1100));
      expect(reads, 2);
      expect(errors, ['unavailable', 'permission-denied']);
      source.addError('unavailable');
      network.add(false);
      await Future<void>.delayed(const Duration(milliseconds: 1100));
      expect(reads, 2);
      expect(seen.last, isNull);
      await subscription.cancel();
      await network.close();
      await source.close();
    },
  );
}
