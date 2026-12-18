import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/screens/private_avatar_screen.dart';
import 'package:sunriza26/services/feed_hero_lookahead.dart';
import 'package:sunriza26/web/web_helpers.dart';

class _Medium extends PrivateSwipeMedium {
  _Medium(this.firstFrame) : super(null, null, 'video/mp4', true);
  @override
  final Future<bool> firstFrame;
  var disposed = false;
  @override
  void dispose() => disposed = true;
}

class _ExpiredFrame extends PrivateFeedPreview {
  _ExpiredFrame()
    : super(
        'id',
        (project: 'demo', uid: 'user', login: 1),
        'scope',
        'key',
        'v1',
        {},
        _Medium(Future.value(true)),
      );
  @override
  bool get current => false;
}

class _WheelPreview extends PrivateFeedSwipePreview {
  const _WheelPreview({required super.prepared})
    : super(
        id: 'id',
        owner: (project: 'demo', uid: 'user', login: 1),
        home: true,
      );

  @override
  _WheelState createState() => _WheelState();
}

class _WheelState extends PrivateFeedSwipePreviewState {
  @override
  int? homeWheelProof = 1;
  final attempts = <Completer<PrivateFeedPreview?>>[];
  late ValueChanged<int> confirmEmpty;

  @override
  Future<PrivateFeedPreview?> prepareMedium(
    FeedHeroLease lease,
    ValueChanged<int> onEmpty,
  ) {
    confirmEmpty = onEmpty;
    final next = Completer<PrivateFeedPreview?>();
    attempts.add(next);
    return next.future;
  }
}

void main() {
  test('a gallery needs an advancing presentation in the same live slot', () {
    final slot = Object(), replacement = Object();
    final frames = PrivateSwipeFrames(slot, 0);
    frames.presented(slot, 0);
    frames.presented(null, .1);
    frames.presented(replacement, .2);
    expect(frames.readyIn(slot), isFalse);
    frames.presented(slot, .3);
    expect(frames.readyIn(slot), isTrue);
    expect(frames.readyIn(null), isFalse);
    expect(frames.readyIn(replacement), isFalse);
  });

  test('a looping gallery confirms movement after the wrap frame', () {
    final slot = Object();
    final frames = PrivateSwipeFrames(slot, 2.98);
    frames.presented(slot, 0, loopDuration: 3);
    expect(frames.readyIn(slot), isFalse);
    frames.presented(slot, .04, loopDuration: 3);
    expect(frames.readyIn(slot), isTrue);
  });

  testWidgets(
    'a completed but expired gallery file cannot extend the gesture',
    (tester) async {
      final incoming = Completer<PrivateFeedPreview?>();
      final frame = _ExpiredFrame();
      final key = GlobalKey<PrivateFeedSwipePreviewState>();
      await tester.pumpWidget(
        PrivateFeedSwipePreview(
          key: key,
          id: frame.id,
          owner: frame.owner,
          home: true,
          prepared: incoming.future,
        ),
      );
      expect(key.currentState!.waitingForFile, isTrue);
      incoming.complete(frame);
      await tester.pumpAndSettle();
      expect(key.currentState!.waitingForFile, isFalse);
      expect(key.currentState!.prepareHomeWheel(1, incoming.future), isFalse);
    },
  );

  testWidgets('a failed private preload cannot greenlight an empty page', (
    tester,
  ) async {
    final incoming = Future<PrivateFeedPreview?>.value(null);
    final key = GlobalKey<PrivateFeedSwipePreviewState>();
    await tester.pumpWidget(
      PrivateFeedSwipePreview(
        key: key,
        id: 'id',
        owner: (project: 'demo', uid: 'user', login: 1),
        home: true,
        prepared: incoming,
      ),
    );
    await tester.pumpAndSettle();
    expect(key.currentState!.waitingForFile, isFalse);
    expect(key.currentState!.prepareHomeWheel(1, incoming), isFalse);
  });

  testWidgets('a new live proof retries an expired preload once per gesture', (
    tester,
  ) async {
    final incoming = Completer<PrivateFeedPreview?>();
    await tester.pumpWidget(_WheelPreview(prepared: incoming.future));
    final state = tester.state<_WheelState>(find.byType(_WheelPreview));
    state.homeWheelProof = 2;
    expect(state.prepareHomeWheel(2, incoming.future), isFalse);
    expect(state.attempts, isEmpty);
    incoming.complete(_ExpiredFrame());
    await tester.pumpAndSettle();
    expect(state.prepareHomeWheel(1, incoming.future), isFalse);
    expect(state.attempts, isEmpty);
    expect(state.prepareHomeWheel(2, incoming.future), isFalse);
    expect(state.waitingForFile, isTrue);
    state.attempts.single.complete(null);
    await tester.pumpAndSettle();
    expect(state.prepareHomeWheel(2, incoming.future), isFalse);
    expect(state.attempts, hasLength(1));
    state.cancelHomeWheel();
    expect(state.prepareHomeWheel(2, incoming.future), isFalse);
    expect(state.attempts, hasLength(2));
  });

  testWidgets('an empty card is visible only with its current gallery proof', (
    tester,
  ) async {
    final incoming = Future<PrivateFeedPreview?>.value(null);
    Widget card() => Directionality(
      textDirection: TextDirection.ltr,
      child: _WheelPreview(prepared: incoming),
    );
    await tester.pumpWidget(card());
    await tester.pumpAndSettle();
    final state = tester.state<_WheelState>(find.byType(_WheelPreview));
    expect(state.prepareHomeWheel(1, incoming), isFalse);
    expect(find.byIcon(Icons.person_outline), findsNothing);
    state.confirmEmpty(1);
    state.attempts.single.complete(null);
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.person_outline), findsOneWidget);
    expect(state.prepareHomeWheel(1, incoming), isTrue);
    state.homeWheelProof = null;
    expect(state.prepareHomeWheel(1, incoming), isFalse);
    await tester.pumpWidget(card());
    expect(find.byIcon(Icons.person_outline), findsNothing);
    state.homeWheelProof = 2;
    await tester.pumpWidget(card());
    expect(state.prepareHomeWheel(2, incoming), isFalse);
    expect(find.byIcon(Icons.person_outline), findsNothing);
  });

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
