import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/services/comment_names.dart';

void main() {
  const scope = {'avatarId': 'example'};
  testWidgets('only still visible names retry after a transient failure', (
    tester,
  ) async {
    final visible = {'a', 'b'};
    final calls = <Map>[];
    final names = visibleCommentNames(
      scope,
      ['a', 'b'],
      isVisible: visible.contains,
      request: (data) async {
        calls.add(data);
        if (calls.length == 1) {
          throw FirebaseFunctionsException(
            code: 'unavailable',
            message: 'offline',
          );
        }
        return {
          'b': {'displayName': 'Eli', 'replyToName': 'Mira'},
        };
      },
    );
    await tester.pump();
    visible.remove('a');
    await tester.pump(const Duration(milliseconds: 500));
    expect(calls.map((m) => m['ids']), [
      ['a', 'b'],
      ['b'],
    ]);
    expect(calls.every((m) => m['action'] == 'visibleNames'), isTrue);
    expect((await names)['b']['replyToName'], 'Mira');
  });

  testWidgets('closing the panel cancels the next read', (tester) async {
    var calls = 0;
    final names = visibleCommentNames(
      scope,
      ['a'],
      isVisible: (_) => false,
      request: (_) async {
        calls++;
        throw FirebaseFunctionsException(
          code: 'deadline-exceeded',
          message: 'timeout',
        );
      },
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(await names, isEmpty);
    expect(calls, 1);
  });

  testWidgets('a sustained outage has a bounded number of reads', (
    tester,
  ) async {
    var calls = 0;
    final result = expectLater(
      visibleCommentNames(
        scope,
        ['a'],
        isVisible: (_) => true,
        request: (_) async {
          calls++;
          throw FirebaseFunctionsException(
            code: 'unavailable',
            message: 'offline',
          );
        },
      ),
      throwsA(isA<FirebaseFunctionsException>()),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pump(const Duration(seconds: 2));
    await result;
    expect(calls, 3);
  });

  for (final code in [
    'invalid-argument',
    'permission-denied',
    'unauthenticated',
  ]) {
    test(
      'a rejected name lookup propagates $code without repetition',
      () async {
        var calls = 0;
        final error = FirebaseFunctionsException(
          code: code,
          message: 'rejected',
        );
        await expectLater(
          visibleCommentNames(
            scope,
            ['a'],
            isVisible: (_) => true,
            request: (_) async {
              calls++;
              throw error;
            },
          ),
          throwsA(same(error)),
        );
        expect(calls, 1);
      },
    );
  }
}
