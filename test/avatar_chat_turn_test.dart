import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:sunriza26/services/avatar_chat_turn.dart';

void main() {
  test(
    'Audio fallback runs once without server confirmation and respects mute and account changes',
    () async {
      var active = true, enabled = true;
      var played = 0, offers = 0;
      var uncertain = false;
      Future<void> run(bool confirmed, [Future<void> Function()? stream]) =>
          playAvatarReply(
            enabled: () => enabled,
            current: () => active,
            serverConfirmed: confirmed,
            deliveryUnknown: uncertain,
            offerManualPlayback: () => offers++,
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
      expect([played, offers], [1, 1]);
      uncertain = true;
      await run(false);
      expect([played, offers], [1, 2]);
      enabled = false;
      await run(false);
      expect([played, offers], [1, 2]);
      enabled = true;
      uncertain = false;
      await run(false, () async {
        active = false;
        throw StateError('account changed');
      });
      expect([played, offers], [1, 2]);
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
