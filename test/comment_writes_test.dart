import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/comment_writes.dart';

void main() {
  test('a returning view retries the same send until the grant ends', () async {
    final writes = CommentWrites();
    final pending = Completer<void>();
    final sent = <Map<String, Object>>[];
    final comment = LocalComment(id: 'stable', text: 'one', name: 'me');
    var first = 0;
    var second = 0;
    void leaving() => first++;
    writes.addListener(leaving);
    final send = writes.send(comment, (data) {
      sent.add(data);
      return pending.future;
    });
    writes.removeListener(leaving);
    writes.addListener(() => second++);
    pending.completeError(StateError('response lost'));
    await send;
    expect(first, 1);
    expect(second, 1);
    expect(writes.comments['stable']?.status, CommentStatus.failed);
    final retry = Completer<void>();
    final retrying = writes.send(writes.comments['stable']!, (data) {
      sent.add(data);
      return retry.future;
    });
    await writes.send(comment, (data) async => sent.add(data));
    expect(sent, [comment.request, comment.request]);
    writes.clear();
    retry.complete();
    await retrying;
    expect(writes.comments, isEmpty);
    expect(second, 2);
    writes.dispose();
  });

  test(
    'two sends stay independent and a live row wins over a late error',
    () async {
      final writes = CommentWrites();
      final first = LocalComment(id: 'a', text: 'one', name: 'me');
      final reply = LocalComment(
        id: 'b',
        text: 'two',
        name: 'me',
        root: 'root',
        replyTo: 'child',
      );
      final slow = Completer<void>();
      final requests = <Map<String, Object>>[];
      Future<void> save(Map<String, Object> input) {
        requests.add(input);
        return slow.future;
      }

      final pending = writes.send(first, save);
      await writes.send(first, save);
      expect(requests, hasLength(1));
      expect(writes.comments['a']?.status, CommentStatus.sending);
      await writes.send(reply, (data) async {
        requests.add(data);
        throw StateError('offline');
      });
      expect(reply.status, CommentStatus.failed);
      await writes.send(reply, (data) async => requests.add(data));
      expect(reply.status, CommentStatus.sent);
      expect(requests.last, requests[1]);
      expect(requests.last['requestId'], 'b');
      expect(requests.last['rootId'], 'root');
      expect(requests.last['replyTo'], 'child');
      writes.comments.remove('a');
      slow.completeError(StateError('response lost'));
      await pending;
      expect(writes.comments.keys, ['b']);
    },
  );

  test(
    'report locks only its own row, retries and ignores a revoked session',
    () async {
      final writes = CommentWrites();
      final slow = Completer<void>();
      final pending = writes.report('a', () => slow.future);
      expect(writes.reports['a'], CommentStatus.sending);
      var count = 0;
      await writes.report('a', () async => count++);
      await writes.report('b', () async => throw StateError('offline'));
      expect(writes.reports['b'], CommentStatus.failed);
      await writes.report('b', () async => count++);
      expect(count, 1);
      expect(writes.reports['b'], CommentStatus.sent);
      writes.clear();
      await writes.report('a', () async => throw StateError('offline'));
      slow.complete();
      await pending;
      expect(writes.reports, {'a': CommentStatus.failed});
    },
  );

  test(
    'hearts handle both confirmation orders, a newer change and rejection',
    () async {
      final writes = CommentWrites();
      final slow = Completer<void>();
      final pending = writes.heart('a', true, 2, () => slow.future);
      expect(writes.hearts['a']?.liked, isTrue);
      await writes.heart('a', false, 3, () async => fail('duplicate'));
      writes.observeLikes({'a'});
      writes.observeLikes({});
      expect(writes.hearts['a']?.observed, isTrue);
      slow.complete();
      await pending;
      expect(writes.hearts, isEmpty);
      await writes.heart('b', false, 1, () async {});
      expect(writes.hearts['b']?.liked, isFalse);
      writes.observeLikes({});
      expect(writes.hearts, isEmpty);
      await expectLater(
        writes.heart('a', true, 2, () async => throw StateError('offline')),
        throwsStateError,
      );
      expect(writes.hearts, isEmpty);
    },
  );

  test('a tentative marker removal cannot swallow a rejected unlike', () async {
    final writes = CommentWrites();
    final pending = Completer<void>();
    final unlike = writes.heart('row', false, 2, () => pending.future);
    writes.observeLikes({});
    expect(writes.hearts['row']?.saved, isFalse);
    writes.observeLikes({'row'});
    pending.completeError(StateError('denied'));
    await expectLater(unlike, throwsStateError);
    expect(writes.hearts, isEmpty);
    await writes.heart('row', false, 2, () async {});
    writes.observeLikes({});
    expect(writes.hearts, isEmpty);
  });
}
