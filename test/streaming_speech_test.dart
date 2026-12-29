import 'dart:async';
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/avatar_chat_turn.dart';
import 'package:sunriza26/services/lipsync/streaming_strategy.dart';

void main() {
  const part = '{"type":"audio","data":"YQ=="}';
  const finalAck = '{"type":"done","isFinal":true}';

  Future<void> receive(Stream<String> input, List<int> audio) async {
    final packets = StreamIterator(input);
    try {
      await receiveSpeech(
        packets,
        sequence: 4,
        current: () => true,
        onAudio: audio.addAll,
        onViseme: (_) {},
        onPcm: (_) {},
      );
    } finally {
      unawaited(packets.cancel());
    }
  }

  test(
    'audio delivery waits for the current confirmed final and stops reading on completion',
    () async {
      final input = StreamController<String>();
      final bytes = <int>[];
      var finished = false;
      final result = receive(input.stream, bytes).then((_) => finished = true);
      input.add('{"seq":3,"type":"error"}');
      input.add(part);
      input.add('{"seq":3,"type":"done","isFinal":true}');
      await Future<void>.delayed(Duration.zero);
      expect(finished, isFalse);
      expect(bytes, utf8.encode('a'));
      input.add(finalAck);
      await result;
      expect(finished, isTrue);
      expect(input.hasListener, isFalse);
      await input.close();
    },
  );
  test(
    'a replacement ignores bytes already queued by the previous socket',
    () async {
      final packets = StreamIterator(Stream.fromIterable([part, finalAck]));
      var current = true;
      final result = receiveSpeech(
        packets,
        sequence: 4,
        current: () => current,
        onAudio: (_) => fail('superseded audio'),
        onViseme: (_) {},
        onPcm: (_) {},
      );
      current = false;
      await result;
      await packets.cancel();
    },
  );
  test(
    'provider failure, incomplete or empty speech reports uncertainty without a second request',
    () async {
      for (final stream in [
        Stream.fromIterable([part]),
        Stream.fromIterable([part, '{"type":"error"}', finalAck]),
        Stream.fromIterable([part, '{"type":"done"}']),
        Stream.fromIterable([part, 'invalid']),
        Stream.fromIterable([finalAck]),
        Stream.fromIterable(['{"type":"audio","data":""}', finalAck]),
        Stream<String>.error(StateError('offline')),
      ]) {
        var notices = 0;
        await playAvatarReply(
          enabled: () => true,
          current: () => true,
          serverConfirmed: false,
          deliveryUnknown: false,
          reportUnconfirmed: () => notices++,
          stream: () => receive(stream, []),
          audio: () async => fail('must not resubmit automatically'),
        );
        expect(notices, 1);
      }
    },
  );
  testWidgets('a silent connection cannot leave speech waiting indefinitely', (
    tester,
  ) async {
    final input = StreamController<String>();
    Object? failure;
    unawaited(
      receive(input.stream, []).catchError((Object error) {
        failure = error;
      }),
    );
    await tester.pump();
    await tester.pump(const Duration(seconds: 31));
    expect(failure, isA<TimeoutException>());
    expect(input.hasListener, isFalse);
    unawaited(input.close());
  });
}
