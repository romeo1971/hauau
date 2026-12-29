import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sunriza26/services/avatar_chat_turn.dart';

void main() {
  group('pending chat turns', () {
    var sequence = 0;
    setUp(() => SharedPreferences.setMockInitialValues({}));
    Future<PendingChatTurn> send(
      PendingChatTurns turns,
      String text, {
      String uid = 'one',
      int? login = 1,
    }) async => (await turns.reserve(
      project: 'demo',
      uid: uid,
      login: login,
      avatar: 'avatar',
      circle: 'circle',
      revision: 'v1',
      text: text,
      current: () => true,
      create: () => 'synthetic-turn-${++sequence}',
    ))!;

    test(
      'fifth answer after HTTP loss is read once by receipt in either event order',
      () async {
        for (final countFirst in [false, true]) {
          final turns = PendingChatTurns();
          final turn = await send(turns, 'last');
          final reply = Completer<String>();
          final reads = <String>[];
          var count = countFirst ? 5 : 4;
          Future<String?> check() => turns.recoverFinal(
            answers: count,
            turn: turn,
            current: () => true,
            read: (id) {
              reads.add(id);
              return reply.future;
            },
          );
          await expectLater(
            submitAvatarChatTurn(
              stillAuthorized: () => true,
              hasPythonBackend: false,
              post: (_) async => throw http.ClientException('offline'),
            ),
            throwsA(isA<http.ClientException>()),
          );
          if (!countFirst) {
            expect(await check(), isNull);
            expect(reads, isEmpty);
            count = 5;
          }
          final pending = check();
          expect(turns.readingFinal, isTrue);
          expect(await check(), isNull);
          reply.complete('saved answer');
          expect(await pending, 'saved answer');
          expect(turns.contains(turn.id), isFalse);
          expect(await check(), isNull);
          expect(reads, ['a-${turn.id}']);
        }
      },
    );

    test(
      'an offline or stale answer never consumes the retry receipt',
      () async {
        final turns = PendingChatTurns();
        final turn = await send(turns, 'last');
        var authorized = true;
        Future<String?> check(Future<String?> Function(String) read) =>
            turns.recoverFinal(
              answers: 5,
              turn: turn,
              current: () => authorized,
              read: read,
            );
        await expectLater(
          check((_) async => throw StateError('offline')),
          throwsStateError,
        );
        expect(turns.readingFinal, isFalse);
        expect(await check((_) async => null), isNull);
        final late = Completer<String>();
        final pending = check((_) => late.future);
        authorized = false;
        late.complete('private');
        expect(await pending, isNull);
        expect(turns.contains(turn.id), isTrue);
        expect(await check((_) async => fail('revoked')), isNull);
        authorized = true;
        expect(await check((_) async => 'confirmed'), 'confirmed');
        expect(turns.contains(turn.id), isFalse);
      },
    );

    test(
      'A, B, A survives screen recreation and acknowledges only A',
      () async {
        final turns = PendingChatTurns();
        final a = await send(turns, 'A');
        final b = await send(turns, 'B');
        expect(b.id, isNot(a.id));
        expect((await send(turns, 'A')).id, a.id);
        final reopened = PendingChatTurns();
        final retry = await send(reopened, 'A');
        expect(retry.id, a.id);
        await retry.acknowledge();
        expect(reopened.contains(a.id), isFalse);
        final next = await send(reopened, 'A');
        expect(next.id, isNot(a.id));
        await retry.acknowledge();
        expect((await send(PendingChatTurns(), 'A')).id, next.id);
        expect((await send(PendingChatTurns(), 'B')).id, b.id);
      },
    );

    test(
      'confirmed 410 retires only that ID and waits for manual resend',
      () async {
        for (final python in [false, true]) {
          final turns = PendingChatTurns();
          final a = await send(turns, 'A');
          final b = await send(turns, 'B');
          final calls = <bool>[];
          await expectLater(
            submitAvatarChatTurn(
              stillAuthorized: () => true,
              hasPythonBackend: true,
              onRemoved: a.acknowledge,
              post: (fallback) async {
                calls.add(fallback);
                if (python && !fallback) return http.Response('', 503);
                return http.Response(
                  fallback
                      ? '{"detail":"Answer removed"}'
                      : '{"error":"Question removed"}',
                  410,
                );
              },
            ),
            throwsA(isA<ChatTurnRemoved>()),
          );
          expect(calls, [false, if (python) true]);
          expect(turns.contains(a.id), isFalse);
          expect((await send(PendingChatTurns(), 'A')).id, isNot(a.id));
          expect((await send(PendingChatTurns(), 'B')).id, b.id);
        }
      },
    );

    test('unrelated 410 keeps the original pending ID', () async {
      final turns = PendingChatTurns();
      final a = await send(turns, 'A');
      await expectLater(
        submitAvatarChatTurn(
          stillAuthorized: () => true,
          hasPythonBackend: true,
          onRemoved: a.acknowledge,
          post: (_) async => http.Response('{"error":"Endpoint gone"}', 410),
        ),
        throwsStateError,
      );
      expect((await send(turns, 'A')).id, a.id);
    });

    test('account and login changes cannot reuse pending messages', () async {
      final turns = PendingChatTurns();
      final a = await send(turns, 'A');
      expect((await send(turns, 'A', uid: 'two')).id, isNot(a.id));
      final other = await send(turns, 'A', login: 2);
      expect(other.id, isNot(a.id));
      await a.acknowledge();
      expect((await send(PendingChatTurns(), 'A', login: 2)).id, other.id);
    });

    test(
      'memory wins after storage failure and a stale persisted receipt',
      () async {
        final stale = await send(PendingChatTurns(), 'A');
        var offline = true;
        final turns = PendingChatTurns(
          storage: () async {
            if (offline) throw StateError('unavailable');
            return SharedPreferences.getInstance();
          },
        );
        final a = await send(turns, 'A');
        expect(a.id, isNot(stale.id));
        await send(turns, 'B');
        offline = false;
        expect((await send(turns, 'A')).id, a.id);
        expect((await send(PendingChatTurns(), 'A')).id, a.id);
      },
    );
  });
  test(
    'a denied or empty speech reply is a playback failure, while both delivery formats decode',
    () {
      const headers = {'content-type': 'audio/mpeg'};
      expect(
        replyAudioBytes(http.Response.bytes([1, 2], 200, headers: headers)),
        [1, 2],
      );
      expect(replyAudioBytes(http.Response('{"audio_b64":"AQI="}', 200)), [
        1,
        2,
      ]);
      for (final response in [
        http.Response('denied', 403),
        http.Response('error', 500, headers: headers),
      ]) {
        expect(() => replyAudioBytes(response), throwsStateError);
      }
      for (final response in [
        http.Response('', 200, headers: headers),
        http.Response('{"audio_b64":""}', 200),
        http.Response('{"audio_b64":"%"}', 200),
        http.Response('{"error":"missing"}', 200),
      ]) {
        expect(() => replyAudioBytes(response), throwsFormatException);
      }
    },
  );
  test(
    'Audio fallback runs once without server confirmation and respects mute and account changes',
    () async {
      var active = true, enabled = true;
      var played = 0, notices = 0;
      var uncertain = false;
      Future<void> run(bool confirmed, [Future<void> Function()? stream]) =>
          playAvatarReply(
            enabled: () => enabled,
            current: () => active,
            serverConfirmed: confirmed,
            deliveryUnknown: uncertain,
            reportUnconfirmed: () => notices++,
            stream: stream,
            audio: () async {
              played++;
            },
          );
      await run(true);
      expect(played, 0);
      await run(false);
      expect(played, 1);
      await run(false, () async {});
      expect(played, 1);
      await run(false, () async {
        throw StateError('stream acknowledgement lost');
      });
      expect([played, notices], [1, 1]);
      uncertain = true;
      await run(false);
      expect([played, notices], [1, 2]);
      enabled = false;
      await run(false);
      expect([played, notices], [1, 2]);
      enabled = true;
      uncertain = false;
      await run(false, () async {
        active = false;
        throw StateError('account changed');
      });
      expect([played, notices], [1, 2]);
    },
  );
  test(
    'Transient failure uses the second backend and polls the same turn',
    () async {
      final calls = <bool>[];
      final responses = [
        http.Response('', 503),
        http.Response('', 202),
        http.Response('{"answer":"ok"}', 200),
      ];
      final result = await submitAvatarChatTurn(
        hasPythonBackend: true,
        post: (python) async {
          calls.add(python);
          return responses.removeAt(0);
        },
        stillAuthorized: () => true,
        pollInterval: Duration.zero,
      );
      expect(result['answer'], 'ok');
      expect(calls, [false, true, true]);
    },
  );

  test('A timed-out request can replay the other backend’s result', () async {
    final calls = <bool>[];
    final pending = Completer<http.Response>();
    final result = await submitAvatarChatTurn(
      hasPythonBackend: true,
      post: (python) {
        calls.add(python);
        return python
            ? Future.value(http.Response('{"answer":"replay"}', 200))
            : pending.future;
      },
      stillAuthorized: () => true,
      requestTimeout: const Duration(milliseconds: 5),
    );
    expect(result['answer'], 'replay');
    expect(calls, [false, true]);
    pending.complete(http.Response('{"answer":"late"}', 200));
  });

  test('Forbidden requests stop before failover', () async {
    final calls = <bool>[];
    await expectLater(
      submitAvatarChatTurn(
        hasPythonBackend: true,
        post: (python) async {
          calls.add(python);
          return http.Response('', 403);
        },
        stillAuthorized: () => true,
      ),
      throwsStateError,
    );
    expect(calls, [false]);
  });

  test('A response received after an account switch is discarded', () async {
    var current = true;
    await expectLater(
      submitAvatarChatTurn(
        hasPythonBackend: true,
        post: (_) async {
          current = false;
          return http.Response('{"answer":"private"}', 200);
        },
        stillAuthorized: () => current,
      ),
      throwsStateError,
    );
  });

  test(
    'A Functions-only deployment keeps the original server or network error',
    () async {
      for (final offline in [false, true]) {
        final calls = <bool>[];
        await expectLater(
          submitAvatarChatTurn(
            hasPythonBackend: false,
            stillAuthorized: () => true,
            post: (python) async {
              calls.add(python);
              if (offline) throw http.ClientException('offline');
              return http.Response('', 500);
            },
          ),
          throwsA(offline ? isA<http.ClientException>() : isA<StateError>()),
        );
        expect(calls, [false]);
      }
    },
  );
}
