import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/avatar_data.dart';
import 'package:sunriza26/services/owner_start_session.dart';

void main() {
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

  test(
    'a skipped voice or an uploaded sample can resume on an existing card',
    () {
      final existing = avatar(
        'alice',
      ).copyWith(imageUrls: ['photo'], videoUrls: ['video']);
      AvatarData configured(Map<String, dynamic> voice) => existing.copyWith(
        training: {'heroVideoUrl': 'video', 'voice': voice},
      );
      expect(existing.needsMediaSetup, isFalse);
      expect(
        configured({'activeUrl': 'private audio'}).openOptionalGuideStep,
        2,
      );
      expect(
        configured({
          'useOwnVoice': true,
          'elevenVoiceId': 'external',
        }).openOptionalGuideStep,
        2,
      );
      expect(
        configured({
          'useOwnVoice': false,
          'elevenVoiceId': 'old',
          'cloneVoiceId': 'old',
        }).openOptionalGuideStep,
        2,
      );
      for (final voice in [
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

  test('a refreshed tab stores only a portrait reference and onboarding', () {
    final first = bind(alice);
    first.saveProfile(true, 'card');
    first.saveList([avatar('alice')]);
    final reloaded = bind(alice);
    expect(reloaded.profile, (onboarded: true, activeGuideId: 'card'));
    final json = jsonDecode(
      tab.entries.singleWhere((e) => e.key.endsWith('.list')).value,
    );
    expect((json['data'].single as Map).keys, unorderedEquals(['id']));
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

  test(
    'navigation hints survive reload without retaining private display data',
    () {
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
    },
  );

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
}
