import 'dart:async';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/widgets/vertical_media_feed.dart';

void main() {
  late PageController pages;
  late List<int> selected;
  late List<int> visible;

  Future<void> openFeed(
    WidgetTester tester, {
    List<int>? startupSteps,
    ({Object identity, bool ready})? Function(int, int)? wheelTarget,
    bool Function(int, int)? canReplayStartupStep,
    VoidCallback? cancelWheelPreview,
    bool paintWheelNeighbors = false,
    bool? Function(int)? waitingForWheelFile,
  }) async {
    pages = PageController(initialPage: 2);
    selected = [];
    visible = [2];
    var index = 2;
    await tester.pumpWidget(
      MaterialApp(
        home: StatefulBuilder(
          builder: (context, update) => AvatarMediaPages(
            controller: pages,
            index: index,
            itemCount: 6,
            wheelTarget: wheelTarget,
            paintWheelNeighbors: paintWheelNeighbors,
            waitingForWheelFile: waitingForWheelFile,
            pageKey: paintWheelNeighbors ? (index) => ValueKey(index) : null,
            canReplayStartupStep: canReplayStartupStep,
            cancelWheelPreview: cancelWheelPreview ?? () {},
            takeStartupSteps: () {
              final steps = startupSteps;
              startupSteps = null;
              return steps;
            },
            onVisiblePageChanged: visible.add,
            onSettled: (next) => update(() {
              index = next;
              selected.add(next);
            }),
            itemBuilder: (_, page) => Center(child: Text('Avatar $page')),
          ),
        ),
      ),
    );
    addTearDown(pages.dispose);
  }

  testWidgets('crossing halfway stays under the finger until release', (
    tester,
  ) async {
    await openFeed(tester);
    final finger = await tester.startGesture(const Offset(300, 540));
    await finger.moveBy(const Offset(0, -40));
    await finger.moveBy(const Offset(0, -360));
    await tester.pump(const Duration(milliseconds: 220));
    final held = pages.page!;
    expect(held, inExclusiveRange(2.5, 2.8));
    expect(selected, isEmpty);
    await finger.up();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 32));
    expect(pages.page, inExclusiveRange(held, 3));
    await tester.pumpAndSettle();
    expect(pages.page, 3);
    expect(selected, [3]);
  });

  testWidgets('short slow drag returns, long drag can retreat before release', (
    tester,
  ) async {
    await openFeed(tester);
    final finger = await tester.startGesture(const Offset(300, 540));
    await finger.moveBy(const Offset(0, -40));
    await finger.moveBy(const Offset(0, -2200));
    await tester.pump();
    expect(pages.page, 3);
    expect(selected, isEmpty);
    await finger.moveBy(const Offset(0, 400));
    await tester.pump(const Duration(milliseconds: 200));
    expect(pages.page, inExclusiveRange(2, 2.5));
    await finger.up();
    await tester.pumpAndSettle();
    expect(pages.page, 2);
    expect(selected, isEmpty);
  });

  Future<void> scroll(
    WidgetTester tester,
    double distance, {
    int ms = 0,
  }) async {
    await tester.sendEventToBinding(
      PointerScrollEvent(
        timeStamp: Duration(milliseconds: ms),
        position: const Offset(300, 250),
        scrollDelta: Offset(0, distance),
      ),
    );
    await tester.pump(const Duration(milliseconds: 16));
  }

  testWidgets(
    'a captured Home wheel waits for motion before selecting and returning',
    (tester) async {
      var ready = false;
      final cancelled = <int>[];
      await openFeed(
        tester,
        startupSteps: [1],
        canReplayStartupStep: (_, _) => true, // A still frame is decoded.
        wheelTarget: (from, to) => (identity: (from, to), ready: ready),
        cancelWheelPreview: () => cancelled.add(selected.length),
      );
      await tester.pump(const Duration(milliseconds: 400));
      expect(pages.page, 2);
      expect(visible, [2]);
      ready = true;
      await tester.pumpAndSettle();
      expect(selected, [3]);
      ready = false;
      await scroll(tester, -700);
      await tester.pump(const Duration(milliseconds: 400));
      expect(pages.page, 3);
      ready = true;
      await tester.pumpAndSettle();
      expect(selected, [3, 2]);
      expect(cancelled, isEmpty);
    },
  );

  Finder card(int index) => find.text('Avatar $index', skipOffstage: false);

  testWidgets(
    'a mounted Home gallery keeps its player through a late grant and tab return',
    (tester) async {
      pages = PageController();
      addTearDown(pages.dispose);
      Future<void> show({int? proof, int account = 1, bool active = true}) =>
          tester.pumpWidget(
            MaterialApp(
              home: AvatarMediaPages(
                controller: pages,
                index: 0,
                itemCount: 2,
                pageKey: (index) => ValueKey((account, index, false, 0)),
                paintWheelNeighbors: true,
                wheelTarget: !active
                    ? null
                    : (from, to) => proof == null
                          ? null
                          : (identity: (from, to, proof), ready: true),
                itemBuilder: (_, page) => Center(child: Text('Avatar $page')),
                onSettled: (_) {},
              ),
            ),
          );
      await show();
      final mounted = tester.element(card(0));
      await show(proof: 1);
      expect(tester.element(card(0)), same(mounted));
      await show(proof: 1, active: false);
      await show(proof: 2);
      expect(tester.element(card(0)), same(mounted));
      await show(account: 2);
      expect(mounted.mounted, isFalse);
    },
  );

  testWidgets(
    'a slow granted predecessor retains a single step until playback',
    (tester) async {
      var loading = true;
      await openFeed(
        tester,
        paintWheelNeighbors: true,
        waitingForWheelFile: (index) => index == 1 && loading,
        wheelTarget: (from, to) => (identity: (from, to), ready: !loading),
      );
      final previous = tester.element(card(1));
      await scroll(tester, -710);
      await tester.pump(const Duration(seconds: 4));
      expect(pages.page, 2);
      expect(selected, isEmpty);
      loading = false;
      await tester.pumpAndSettle();
      expect(selected, [1]);
      expect(tester.element(card(1)), same(previous));
      await scroll(tester, 710);
      await tester.pumpAndSettle();
      expect(selected, [1, 2]);
    },
  );

  testWidgets(
    'a gallery mounted on the next frame keeps the original eight second limit',
    (tester) async {
      bool? waiting;
      var cancelled = 0;
      await openFeed(
        tester,
        waitingForWheelFile: (_) => waiting,
        wheelTarget: (from, to) =>
            (identity: (from, to), ready: waiting == false),
        cancelWheelPreview: () => cancelled++,
      );
      await scroll(tester, -710);
      waiting = true;
      await tester.pump(const Duration(seconds: 4));
      expect(cancelled, 0);
      await tester.pump(const Duration(milliseconds: 3984));
      expect(cancelled, 1);
      waiting = false;
      await tester.pumpAndSettle();
      expect(selected, isEmpty);
      expect(pages.page, 2);
    },
  );

  testWidgets(
    'a stalled gallery step expires at eight seconds and ignores a late file',
    (tester) async {
      final file = Completer<void>();
      var cancelled = 0;
      await openFeed(
        tester,
        waitingForWheelFile: (index) => index == 1 && !file.isCompleted,
        wheelTarget: (from, to) =>
            (identity: (from, to), ready: file.isCompleted),
        cancelWheelPreview: () => cancelled++,
      );
      await scroll(tester, -710);
      // scroll() already pumped the first 16 ms.
      await tester.pump(const Duration(milliseconds: 7983));
      expect(cancelled, 0);
      expect(pages.page, 2);
      await tester.pump(const Duration(milliseconds: 1));
      expect(cancelled, 1);
      file.complete();
      await tester.pumpAndSettle();
      expect(pages.page, 2);
      expect(selected, isEmpty);
      await scroll(tester, -710, ms: 9000);
      await tester.pumpAndSettle();
      expect(selected, [1]);
    },
  );

  testWidgets(
    'Home paints the requested neighbor before moving the same card into view',
    (tester) async {
      var ready = false;
      await openFeed(
        tester,
        paintWheelNeighbors: true,
        wheelTarget: (from, to) => (identity: (from, to), ready: ready),
      );
      final target = tester.element(card(3));
      await scroll(tester, 710);
      expect(pages.page, 2);
      expect(tester.element(card(3)), same(target));
      expect(tester.getRect(card(3)), tester.getRect(card(2)));
      ready = true;
      await tester.pumpAndSettle();
      expect(selected, [3]);
      expect(tester.element(card(3)), same(target));
      final previous = tester.element(card(2));
      ready = false;
      await scroll(tester, -710);
      expect(tester.getRect(card(2)), tester.getRect(card(3)));
      await tester.pump(const Duration(seconds: 3));
      await tester.pumpAndSettle();
      expect(pages.page, 3);
      expect(tester.element(card(2)), same(previous));
      expect(selected, [3]);
    },
  );

  testWidgets(
    'a Home wheel still waits after 1800 ms and accepts a confirmed photo',
    (tester) async {
      bool? photos;
      await openFeed(
        tester,
        wheelTarget: (from, to) =>
            (identity: (from, to), ready: photos == true),
      );
      await scroll(tester, 710);
      await tester.pump(const Duration(milliseconds: 1950));
      expect(pages.page, 2);
      expect(selected, isEmpty);
      photos = true;
      await tester.pumpAndSettle();
      expect(selected, [3]);
    },
  );

  testWidgets(
    'Home drops stale captured steps and releases a short wheel preview',
    (tester) async {
      var epoch = 0;
      var primed = false;
      await openFeed(
        tester,
        startupSteps: [1, 1],
        canReplayStartupStep: (_, _) => true,
        wheelTarget: (from, to) {
          primed = true;
          return (identity: (from, to, epoch), ready: epoch > 0);
        },
        cancelWheelPreview: () => primed = false,
      );
      expect(primed, isTrue);
      epoch++;
      await tester.pumpAndSettle();
      expect(primed, isFalse);
      await scroll(tester, 12);
      expect(primed, isTrue);
      await tester.pumpAndSettle();
      expect(primed, isFalse);
      expect(pages.page, 2);
      expect(selected, isEmpty);
    },
  );

  testWidgets(
    'the first guest wheel waits for the current video and commits once',
    (tester) async {
      var decoded = false;
      await openFeed(
        tester,
        wheelTarget: (from, to) => (identity: (from, to), ready: decoded),
      );
      await scroll(tester, 710);
      await scroll(tester, 160);
      await tester.pump(const Duration(milliseconds: 340));
      expect(pages.page, 2);
      expect(visible, [2]);
      expect(selected, isEmpty);
      decoded = true;
      await tester.pumpAndSettle();
      expect(pages.page, 3);
      expect(selected, [3]);
      await scroll(tester, -710);
      await tester.pumpAndSettle();
      expect(selected, [3, 2]);
    },
  );

  testWidgets(
    'reversal, version change and touch cancel deferred wheel input',
    (tester) async {
      var epoch = 0;
      await openFeed(
        tester,
        wheelTarget: (from, to) => (identity: (from, to, epoch), ready: false),
      );
      await scroll(tester, 510);
      await scroll(tester, -510);
      await tester.pumpAndSettle();
      await scroll(tester, 510);
      epoch++;
      await tester.pumpAndSettle();
      await scroll(tester, 510);
      await tester.tapAt(const Offset(300, 250));
      await tester.pumpAndSettle();
      expect(visible, [2]);
      expect(selected, isEmpty);
      expect(pages.page, 2);
    },
  );

  testWidgets('a reversal through zero also waits for the opposite video', (
    tester,
  ) async {
    var decoded = false;
    await openFeed(
      tester,
      wheelTarget: (from, to) =>
          (identity: (from, to), ready: to < from || decoded),
    );
    await scroll(tester, -8);
    await scroll(tester, 60);
    await tester.pump(const Duration(milliseconds: 350));
    expect(pages.page, 2);
    expect(visible, [2]);
    expect(selected, isEmpty);
    decoded = true;
    await tester.pumpAndSettle();
    expect(selected, [3]);
  });

  testWidgets(
    'an expired wheel never reveals an undecoded page or jumps later',
    (tester) async {
      var decoded = false;
      await openFeed(
        tester,
        wheelTarget: (from, to) => (identity: (from, to), ready: decoded),
      );
      await scroll(tester, 610);
      await tester.pump(const Duration(seconds: 3));
      await tester.pumpAndSettle();
      expect(pages.page, 2);
      expect(visible, [2]);
      decoded = true;
      await tester.pump(const Duration(milliseconds: 100));
      expect(selected, isEmpty);
      await scroll(tester, 610);
      await tester.pumpAndSettle();
      expect(selected, [3]);
    },
  );

  testWidgets(
    'the first frame after a long render pause cannot replay a wheel',
    (tester) async {
      var decoded = false;
      await openFeed(
        tester,
        wheelTarget: (from, to) => (identity: (from, to), ready: decoded),
      );
      await scroll(tester, 610);
      decoded = true;
      await tester.pump(const Duration(milliseconds: 3100));
      await tester.pumpAndSettle();
      expect(pages.page, 2);
      expect(selected, isEmpty);
    },
  );

  for (final startup in [true, false]) {
    testWidgets(
      'a trailing Home wheel keeps the pending video (startup: $startup)',
      (tester) async {
        var ready = false;
        var resets = 0;
        await openFeed(
          tester,
          paintWheelNeighbors: true,
          startupSteps: startup ? [1] : null,
          canReplayStartupStep: (_, _) => true,
          wheelTarget: (from, to) => (identity: (from, to), ready: ready),
          cancelWheelPreview: () => resets++,
        );
        if (!startup) await scroll(tester, 610, ms: 100);
        await tester.pump(const Duration(milliseconds: 220));
        await scroll(tester, 6, ms: 340);
        expect(resets, 0);
        expect(pages.page, 2);
        ready = true;
        await tester.pumpAndSettle();
        expect(selected, [3]);
      },
    );
  }

  testWidgets('repeating a Home wheel preserves the video until reversal', (
    tester,
  ) async {
    var resets = 0;
    await openFeed(
      tester,
      paintWheelNeighbors: true,
      wheelTarget: (from, to) => (identity: (from, to), ready: to == 1),
      cancelWheelPreview: () => resets++,
    );
    await scroll(tester, 610, ms: 100);
    await tester.pump(const Duration(milliseconds: 2900));
    await scroll(tester, 610, ms: 3016);
    await tester.pump(const Duration(milliseconds: 120));
    expect(resets, 0);
    await scroll(tester, -610, ms: 3152);
    expect(resets, 1);
    await tester.pumpAndSettle();
    expect(selected, [1]);
  });

  testWidgets('a fresh wheel has its own deadline even in the same direction', (
    tester,
  ) async {
    var decoded = false;
    await openFeed(
      tester,
      wheelTarget: (from, to) => (identity: (from, to), ready: decoded),
    );
    await scroll(tester, 610, ms: 100);
    await tester.pump(const Duration(milliseconds: 2934));
    await scroll(tester, 610, ms: 3050);
    await tester.pump(const Duration(milliseconds: 100));
    expect(pages.page, 2);
    decoded = true;
    await tester.pumpAndSettle();
    expect(selected, [3]);
  });

  testWidgets('small wheel steps move immediately and settle one neighbor', (
    tester,
  ) async {
    await openFeed(tester);
    final start = pages.page!;
    for (final dy in [8.0, 9.0, 8.0, 7.0]) {
      await tester.sendEventToBinding(
        PointerScrollEvent(
          position: const Offset(300, 250),
          scrollDelta: Offset(0, dy),
        ),
      );
      await tester.pump(const Duration(milliseconds: 12));
    }
    expect(pages.page, greaterThan(start));
    expect(selected, isEmpty);
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();
    expect(selected, [3]);
    // A tiny reversed nudge must not move away from the newly selected page.
    await tester.sendEventToBinding(
      const PointerScrollEvent(
        position: Offset(300, 250),
        scrollDelta: Offset(0, -4),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();
    expect(pages.page, 3);
    expect(selected, [3]);
  });

  testWidgets(
    'precision wheel follows displacement and can reverse before release',
    (tester) async {
      await openFeed(tester);
      final start = pages.position.pixels;
      for (final delta in [30.0, -10.0, -25.0]) {
        await tester.sendEventToBinding(
          PointerScrollEvent(
            position: const Offset(300, 250),
            scrollDelta: Offset(0, delta),
          ),
        );
        await tester.pump(const Duration(milliseconds: 16));
      }
      expect(pages.position.pixels, closeTo(start - 5, 1));
      expect(selected, isEmpty);
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpAndSettle();
      expect(pages.page, 2);
      expect(selected, isEmpty);
    },
  );

  testWidgets(
    'short deliberate drag still works after holding before release',
    (tester) async {
      await openFeed(tester);
      final finger = await tester.startGesture(const Offset(300, 440));
      await finger.moveBy(const Offset(0, 22));
      await finger.moveBy(const Offset(0, 64));
      await tester.pump(const Duration(milliseconds: 250));
      expect(pages.page, inExclusiveRange(1.5, 2));
      expect(selected, isEmpty);
      await finger.up();
      await tester.pumpAndSettle();
      expect(selected, [1]);
    },
  );

  testWidgets('a 42-pixel swipe advances even after holding at release', (
    tester,
  ) async {
    await openFeed(tester);
    final finger = await tester.startGesture(const Offset(300, 350));
    await finger.moveBy(const Offset(0, -21));
    await finger.moveBy(const Offset(0, -21));
    await tester.pump(const Duration(milliseconds: 250));
    expect(pages.page, greaterThan(2));
    await finger.up();
    await tester.pumpAndSettle();
    expect(selected, [3]);
  });

  testWidgets('two separate short swipes count even during the first glide', (
    tester,
  ) async {
    await openFeed(tester);
    Future<void> swipe(double dy) async {
      final finger = await tester.startGesture(const Offset(300, 350));
      await finger.moveBy(Offset(0, dy.sign * 24));
      await finger.moveBy(Offset(0, dy));
      await finger.up();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 32));
    }

    await swipe(-72);
    expect(pages.page, inExclusiveRange(2, 2.5));
    await swipe(-72);
    var last = pages.page!;
    for (var frame = 0; frame < 34; frame++) {
      await tester.pump(const Duration(milliseconds: 16));
      final page = pages.page!;
      expect(page - last, inInclusiveRange(0.0, 0.3));
      last = page;
    }
    expect(pages.page, 4);
    expect(visible, [2, 3, 4]);
    await swipe(72);
    await swipe(72);
    await tester.pumpAndSettle();
    expect(pages.page, 2);
    await swipe(-72);
    await swipe(72);
    await tester.pumpAndSettle();
    expect(pages.page, 2);
  });

  testWidgets(
    'refresh retains opposite swipes and glides through each neighbor',
    (tester) async {
      await openFeed(tester, startupSteps: [1, 1, -1, -1]);
      final crossed = <int>[2];
      var last = pages.page!;
      for (var frame = 0; frame < 80; frame++) {
        await tester.pump(const Duration(milliseconds: 16));
        final page = pages.page!;
        expect((page - last).abs(), lessThan(0.35));
        if (crossed.last != page.round()) crossed.add(page.round());
        last = page;
      }
      expect(crossed, [2, 3, 4, 3, 2]);
      expect(pages.page, 2);
    },
  );

  testWidgets('wheel momentum glides a single page in either direction', (
    tester,
  ) async {
    await openFeed(tester);
    Future<void> wheel(double delta) => tester.sendEventToBinding(
      PointerScrollEvent(
        position: const Offset(300, 250),
        scrollDelta: Offset(0, delta),
      ),
    );
    await wheel(2400);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 25));
    expect(pages.page, inExclusiveRange(2, 3));
    for (var i = 0; i < 6; i++) {
      await wheel(600);
      await tester.pump(const Duration(milliseconds: 70));
    }
    expect(selected, isEmpty);
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();
    expect(selected, [3]);
    await wheel(-3000);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 90));
    await tester.pump(const Duration(milliseconds: 180));
    await tester.pumpAndSettle();
    expect(selected, [3, 2]);
  });

  testWidgets('a second flick during the glide waits for the next Home card', (
    tester,
  ) async {
    final count = ValueNotifier(2);
    final controller = PageController();
    addTearDown(count.dispose);
    addTearDown(controller.dispose);
    var selected = 0;
    final visible = <int>[0];
    await tester.pumpWidget(
      MaterialApp(
        home: ValueListenableBuilder<int>(
          valueListenable: count,
          builder: (_, length, _) => AvatarMediaPages(
            controller: controller,
            index: selected,
            itemCount: length,
            awaitingNextPage: length == 2,
            onSettled: (index) => selected = index,
            onVisiblePageChanged: visible.add,
            itemBuilder: (_, i) => Center(child: Text('Avatar $i')),
          ),
        ),
      ),
    );
    for (var i = 0; i < 2; i++) {
      await tester.dragFrom(const Offset(300, 350), const Offset(0, -85));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 32));
    }
    await tester.pumpAndSettle();
    expect(controller.page, 1);
    count.value = 3;
    await tester.pumpAndSettle();
    expect(visible, [0, 1, 2]);
    expect(selected, 2);
  });

  testWidgets(
    'the early backwards swipe waits for Home to restore its origin from provisional page zero',
    (tester) async {
      final controller = PageController();
      addTearDown(controller.dispose);
      final committed = <int>[];
      var buffered = true;
      await tester.pumpWidget(
        MaterialApp(
          home: AvatarMediaPages(
            controller: controller,
            index: 1,
            itemCount: 2,
            takeStartupSteps: () {
              if (!buffered) return null;
              buffered = false;
              return [-1];
            },
            canReplayStartupStep: (from, to) => true,
            onSettled: committed.add,
            itemBuilder: (_, page) => Text('Avatar $page'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(buffered, isTrue);
      expect(controller.page, 0);
      controller.jumpToPage(1);
      await tester.pumpAndSettle();
      expect(buffered, isFalse);
      expect(committed, [0]);
      expect(controller.page, 0);
    },
  );

  testWidgets(
    'the same Home card stays onscreen when a confirmed predecessor arrives',
    (tester) async {
      final controller = PageController(keepPage: false);
      addTearDown(controller.dispose);
      final order = ValueNotifier(['B', 'C']);
      addTearDown(order.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: ValueListenableBuilder<List<String>>(
            valueListenable: order,
            builder: (_, ids, _) {
              final index = ids.indexOf('B');
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (controller.page != index.toDouble()) {
                  controller.jumpToPage(index);
                }
              });
              return AvatarMediaPages(
                controller: controller,
                index: index,
                itemCount: ids.length,
                pageKey: (i) => ValueKey(ids[i]),
                onSettled: (_) => fail('renumbering is not a swipe'),
                itemBuilder: (_, i) => ColoredBox(
                  color: Colors.black,
                  child: Text(ids[i], key: ValueKey(ids[i])),
                ),
              );
            },
          ),
        ),
      );
      final original = tester.element(find.text('B'));
      for (final ids in [
        ['B', 'C', 'D'],
        ['A', 'B', 'C', 'D'],
        ['B', 'C', 'D'],
        ['X', 'A', 'B', 'C', 'D'],
        ['B'],
      ]) {
        order.value = ids;
        await tester.pump();
        expect(find.text('B'), findsOneWidget, reason: ids.join());
        expect(tester.getTopLeft(find.text('B')).dy, 0, reason: ids.join());
        expect(tester.element(find.text('B')), same(original));
        await tester.pumpAndSettle();
        expect(tester.element(find.text('B')), same(original));
      }
    },
  );

  testWidgets('a changed account or publication drops the retained page', (
    tester,
  ) async {
    final controller = PageController(keepPage: false);
    addTearDown(controller.dispose);
    Future<void> show(int account, int version, bool published) =>
        tester.pumpWidget(
          MaterialApp(
            home: AvatarMediaPages(
              controller: controller,
              index: 0,
              itemCount: 1,
              pageKey: (_) => ValueKey((account, 'B', published, version)),
              onSettled: (_) => fail('replacement is not a swipe'),
              itemBuilder: (_, _) => const Text('B'),
            ),
          ),
        );
    await show(1, 1, true);
    for (final (account, version, published) in [
      (1, 2, true),
      (1, 2, false),
      (2, 2, false),
    ]) {
      final old = tester.element(find.text('B'));
      await show(account, version, published);
      expect(old.mounted, isFalse);
      expect(find.text('B'), findsOneWidget);
    }
  });

  testWidgets(
    'the first drag after renumbering reports the newly visible Home card',
    (tester) async {
      final controller = PageController(keepPage: false);
      addTearDown(controller.dispose);
      final order = ValueNotifier(['B']);
      addTearDown(order.dispose);
      final visible = <String>[];
      final committed = <String>[];
      final settled = <String>[];
      await tester.pumpWidget(
        MaterialApp(
          home: ValueListenableBuilder<List<String>>(
            valueListenable: order,
            builder: (_, ids, _) => AvatarMediaPages(
              controller: controller,
              index: ids.indexOf('B'),
              itemCount: ids.length,
              pageKey: (i) => ValueKey(ids[i]),
              onVisiblePageChanged: (i) => visible.add(ids[i]),
              onCommittedPage: (i) => committed.add(ids[i]),
              onSettled: (i) => settled.add(ids[i]),
              itemBuilder: (_, i) => Text(ids[i]),
            ),
          ),
        ),
      );
      order.value = ['A', 'B'];
      await tester.pumpAndSettle();
      expect(controller.page, 1);
      expect(settled, isEmpty);
      final finger = await tester.startGesture(const Offset(300, 80));
      await finger.moveBy(const Offset(0, 400));
      await tester.pump();
      expect(controller.page, lessThan(.5));
      expect(visible, ['A']);
      await finger.up();
      await tester.pumpAndSettle();
      expect(committed, ['A']);
      expect(settled, ['A']);
    },
  );

  for (final changed in [false, true]) {
    testWidgets(
      'a pending Home wheel follows the same pair only (changed: $changed)',
      (tester) async {
        final order = ValueNotifier(['B', 'C']);
        final controller = PageController();
        addTearDown(order.dispose);
        addTearDown(controller.dispose);
        final settled = <String>[];
        var ready = false;
        var queued = true;
        void cancel() {}
        await tester.pumpWidget(
          MaterialApp(
            home: ValueListenableBuilder<List<String>>(
              valueListenable: order,
              builder: (_, ids, _) => AvatarMediaPages(
                controller: controller,
                index: ids.indexOf('B'),
                itemCount: ids.length,
                paintWheelNeighbors: true,
                pageKey: (i) => ValueKey(ids[i]),
                cancelWheelPreview: cancel,
                takeStartupSteps: () {
                  if (!queued) return null;
                  queued = false;
                  return [1];
                },
                canReplayStartupStep: (_, _) => true,
                wheelTarget: (from, to) =>
                    (identity: (ids[from], ids[to]), ready: ready),
                onSettled: (i) => settled.add(ids[i]),
                itemBuilder: (_, i) => Text(ids[i]),
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 16));
        order.value = ['A', 'B', if (changed) 'D', 'C'];
        await tester.pump();
        expect(controller.page, 1);
        expect(settled, isEmpty);
        ready = true;
        await tester.pumpAndSettle();
        expect(settled, changed ? <String>[] : ['C']);
        expect(controller.page, changed ? 1 : 2);
      },
    );
  }

  testWidgets(
    'a buffered backwards drag survives inserting the predecessor before the restored Home card',
    (tester) async {
      final count = ValueNotifier(1);
      final controller = PageController();
      addTearDown(count.dispose);
      addTearDown(controller.dispose);
      var buffered = true;
      final settled = <int>[];
      await tester.pumpWidget(
        MaterialApp(
          home: ValueListenableBuilder<int>(
            valueListenable: count,
            builder: (_, length, _) => AvatarMediaPages(
              controller: controller,
              index: length - 1,
              itemCount: length,
              awaitingPreviousPage: length == 1,
              takeStartupSteps: () {
                if (!buffered) return null;
                buffered = false;
                return [-1];
              },
              canReplayStartupStep: (from, to) => true,
              onSettled: settled.add,
              itemBuilder: (_, page) => Text('Avatar $page'),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(buffered, isFalse);
      count.value = 2;
      await tester.pump();
      // The confirmed predecessor is now page zero. The visible origin moves
      // to page one only when Home restores its controller after this layout.
      expect(controller.page, 0);
      controller.jumpToPage(1);
      await tester.pumpAndSettle();
      expect(controller.page, 0);
      expect(settled, [0]);
    },
  );

  for (final step in [-1, 1]) {
    testWidgets(
      'a recorded Home swipe ($step) keeps its origin until the target video is ready',
      (tester) async {
        final ready = ValueNotifier(false);
        final controller = PageController(initialPage: 1);
        addTearDown(ready.dispose);
        addTearDown(controller.dispose);
        var queued = true;
        final visiblePages = <int>[];
        await tester.pumpWidget(
          MaterialApp(
            home: ValueListenableBuilder<bool>(
              valueListenable: ready,
              builder: (_, canPlay, _) => AvatarMediaPages(
                controller: controller,
                index: 1,
                itemCount: 3,
                takeStartupSteps: () {
                  if (!queued) return null;
                  queued = false;
                  return [step];
                },
                canReplayStartupStep: (from, to) =>
                    from == 1 && to == 1 + step && canPlay,
                onVisiblePageChanged: visiblePages.add,
                onSettled: (_) {},
                itemBuilder: (_, page) => Center(child: Text('Avatar $page')),
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 400));
        expect(controller.page, 1);
        expect(visiblePages, isEmpty);
        ready.value = true;
        await tester.pumpAndSettle();
        expect(controller.page, 1 + step);
        expect(visiblePages, [1 + step]);
      },
    );
  }

  for (final input in ['startup', 'wheel', 'drag']) {
    testWidgets(
      'a $input swipe at the provisional end reaches the confirmed neighbor',
      (tester) async {
        final count = ValueNotifier(2);
        final controller = PageController(initialPage: 1);
        addTearDown(count.dispose);
        addTearDown(controller.dispose);
        var startup = input == 'startup';
        var selected = 1;
        await tester.pumpWidget(
          MaterialApp(
            home: ValueListenableBuilder<int>(
              valueListenable: count,
              builder: (_, length, _) => AvatarMediaPages(
                controller: controller,
                index: selected,
                itemCount: length,
                awaitingNextPage: length == 2,
                takeStartupSteps: () {
                  if (!startup) return null;
                  startup = false;
                  return [1];
                },
                onSettled: (index) => selected = index,
                itemBuilder: (_, i) => Center(child: Text('Avatar $i')),
              ),
            ),
          ),
        );
        if (input == 'wheel') {
          await tester.sendEventToBinding(
            const PointerScrollEvent(
              position: Offset(300, 250),
              scrollDelta: Offset(0, 62),
            ),
          );
        } else if (input == 'drag') {
          await tester.dragFrom(const Offset(300, 350), const Offset(0, -90));
        }
        await tester.pump(const Duration(milliseconds: 200));
        await tester.pumpAndSettle();
        expect(controller.page, 1);
        count.value = 3;
        await tester.pumpAndSettle();
        expect(controller.page, 2);
        expect(selected, 2);
      },
    );
  }

  testWidgets(
    'a first owner favorite swipe survives delayed confirmation and plays once',
    (tester) async {
      const current = 'private-owner';
      const candidates = ['earlier', current, 'next', 'later'];
      final rows = ValueNotifier<List<String>>([current]);
      addTearDown(rows.dispose);
      var buffered = true;
      final selected = <String>[];
      await tester.pumpWidget(
        MaterialApp(
          home: ValueListenableBuilder<List<String>>(
            valueListenable: rows,
            builder: (_, confirmed, _) {
              const card = Text(current);
              if (buffered &&
                  favoriteSwipeOrderPending(candidates, current, confirmed)) {
                return card;
              }
              final index = confirmed.indexOf(current);
              return FavoriteMediaPages(
                key: ValueKey(index),
                index: index,
                ids: confirmed,
                portrait: (_) => null,
                takeStartupSteps: () {
                  if (!buffered) return null;
                  buffered = false;
                  return [1];
                },
                onSelected: selected.add,
                child: card,
              );
            },
          ),
        ),
      );
      // The next row arrives first. Replaying now would lose the gesture when
      // the preceding row moves the owner's card from page zero to one.
      rows.value = [current, 'next'];
      await tester.pumpAndSettle();
      expect(buffered, isTrue);
      rows.value = ['earlier', current, 'next'];
      await tester.pumpAndSettle();
      expect(selected, ['next']);
      rows.value = candidates;
      await tester.pumpAndSettle();
      expect(selected, ['next']);
    },
  );

  for (final input in ['startup', 'wheel', 'drag']) {
    testWidgets(
      'a $input reverse swipe survives a private Home reload before its predecessor arrives',
      (tester) async {
        final ready = ValueNotifier(false);
        final controller = PageController();
        addTearDown(ready.dispose);
        addTearDown(controller.dispose);
        var startup = input == 'startup';
        var selected = 0;
        var relocated = false;
        await tester.pumpWidget(
          MaterialApp(
            home: ValueListenableBuilder<bool>(
              valueListenable: ready,
              builder: (_, confirmed, _) {
                if (confirmed && !relocated) {
                  relocated = true;
                  selected =
                      1; // The same private ID now has a public predecessor.
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    if (controller.page != 1) controller.jumpToPage(1);
                  });
                }
                return AvatarMediaPages(
                  controller: controller,
                  index: selected,
                  itemCount: confirmed ? 3 : 2,
                  pageKey: (i) => ValueKey(confirmed ? i - 1 : i),
                  awaitingPreviousPage: !confirmed,
                  takeStartupSteps: () {
                    if (!startup) return null;
                    startup = false;
                    return [-1];
                  },
                  onSettled: (index) => selected = index,
                  itemBuilder: (_, i) => Text('Avatar $i'),
                );
              },
            ),
          ),
        );
        if (input == 'wheel') {
          await tester.sendEventToBinding(
            const PointerScrollEvent(
              position: Offset(300, 250),
              scrollDelta: Offset(0, -62),
            ),
          );
        } else if (input == 'drag') {
          await tester.dragFrom(const Offset(300, 350), const Offset(0, 90));
        }
        await tester.pump(const Duration(milliseconds: 200));
        await tester.pumpAndSettle();
        expect(controller.page, 0);
        ready.value = true;
        await tester.pumpAndSettle();
        expect(controller.page, 0);
        expect(selected, 0);
      },
    );
  }

  testWidgets(
    'four short wheel gestures can immediately reverse a settling feed',
    (tester) async {
      await openFeed(tester);
      for (final dy in [-62.0, -62.0, 62.0, 62.0]) {
        await tester.sendEventToBinding(
          PointerScrollEvent(
            position: const Offset(300, 250),
            scrollDelta: Offset(0, dy),
          ),
        );
        // Separate trackpad gestures, with the previous page still gliding.
        for (var i = 0; i < 10; i++) {
          await tester.pump(const Duration(milliseconds: 16));
        }
      }
      await tester.pump(const Duration(milliseconds: 210));
      await tester.pumpAndSettle();
      expect(visible, containsAllInOrder([1, 0, 1, 2]));
      expect(pages.page, 2);
    },
  );
}
