import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/screens/private_avatar_screen.dart';
import 'package:sunriza26/web/web_helpers.dart';

class _Medium extends PrivateSwipeMedium {
  _Medium(this.firstFrame) : super(null, null, 'video/mp4', true);
  @override
  final Future<bool> firstFrame;
  var disposed = false;
  @override
  void dispose() => disposed = true;
}

void main() {
  test('concurrent selections use the same original decoder', () async {
    final medium = _Medium(Future.value(true));
    final ready = Future.value(
      PrivateFeedPreview(
        'id',
        (project: 'demo', uid: 'user', login: 1),
        'scope',
        'key',
        'v1',
        {},
        medium,
      ),
    );
    final selected = await Future.wait([
      PrivateFeedPreview.decoded(ready, selected: () => true),
      PrivateFeedPreview.decoded(ready, selected: () => true),
    ]);
    expect(selected.map((frame) => frame?.medium), [medium, medium]);
    expect(medium.disposed, isFalse);
  });
  test('a change of selection during decode discards the result', () async {
    final pixels = Completer<bool>();
    final medium = _Medium(pixels.future);
    final ready = Future.value(
      PrivateFeedPreview(
        'id',
        (project: 'demo', uid: 'user', login: 1),
        'scope',
        'key',
        'v1',
        {},
        medium,
      ),
    );
    var active = true;
    final result = PrivateFeedPreview.decoded(ready, selected: () => active);
    await Future<void>.delayed(Duration.zero);
    active = false;
    pixels.complete(true);
    expect(await result, isNull);
  });
}
