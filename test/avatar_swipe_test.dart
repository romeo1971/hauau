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
    bool atHomeEntry = false,
    String Function(Duration)? wheelPhase,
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
            wheelPhase: wheelPhase ?? (_) => '',
            paintWheelNeighbors: paintWheelNeighbors,
            homeWheelInput: atHomeEntry,
            atHomeEntry: atHomeEntry && index == 2,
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

  for (final width in [390.0, 1200.0]) {
    testWidgets(
      'Safari Home trackpad moves during read-only preview at $width',
      (tester) async {
        await tester.binding.setSurfaceSize(Size(width, 720));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        final key = GlobalKey<AvatarMediaPagesState>();
        pages = PageController();
        addTearDown(pages.dispose);
        var index = 0, taps = 0;
        final settled = <int>[];
        Future<void> show({bool preview = true, bool locked = true}) =>
            tester.pumpWidget(
              MaterialApp(
                home: StatefulBuilder(
                  builder: (_, update) => HomePreviewInput(
                    locked: locked,
                    previewPager: preview ? () => key.currentState : null,
                    child: Center(
                      child: SizedBox(
                        width: 390,
                        child: AvatarMediaPages(
                          key: key,
                          controller: pages,
                          index: index,
                          itemCount: 3,
                          pageKey: (i) => ValueKey(i),
                          wheelTarget: (from, to) =>
                              (identity: (from, to), ready: true),
                          paintWheelNeighbors: true,
                          onSettled: (next) => update(() {
                            index = next;
                            settled.add(next);
                          }),
                          itemBuilder: (_, i) => GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: () => taps++,
                            child: Center(child: Text('Avatar $i')),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            );
        final center = Offset(width / 2, 300);
        Future<void> packet(double dy, {double dx = 0, Offset? at}) async {
          await tester.sendEventToBinding(
            PointerScrollEvent(
              position: at ?? center,
              scrollDelta: Offset(dx, dy),
            ),
          );
          await tester.pump(const Duration(milliseconds: 16));
        }

        await show(preview: false);
        await packet(45);
        expect(pages.page, 0);
        await show();
        final pager = key.currentState;
        await tester.tapAt(center);
        await tester.dragFrom(center, const Offset(0, -180));
        await packet(30, dx: 50);
        if (width > 390) await packet(40, at: const Offset(40, 300));
        expect(pages.page, 0);
        expect(taps, 0);
        await packet(8);
        expect(pages.position.pixels, 8);
        await packet(12);
        await packet(9);
        expect(pages.position.pixels, 29);
        await packet(340);
        await tester.pumpAndSettle();
        expect(settled, [1]);
        await packet(-10);
        await show(locked: false);
        expect(key.currentState, same(pager));
        await packet(-20);
        await packet(-340);
        await tester.pumpAndSettle();
        expect(settled, [1, 0]);
        await tester.tapAt(center);
        expect(taps, 1);
      },
    );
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

  for (final safari in [false, true]) {
    for (final input in ['touch', 'wheel', 'startup']) {
      testWidgets(
        'Home opens upward only even at a restored index ($input, Safari $safari)',
        (tester) async {
          await openFeed(
            tester,
            atHomeEntry: true,
            paintWheelNeighbors: safari,
            startupSteps: input == 'startup' ? [-1] : null,
          );
          final origin = pages.position.pixels;
          if (input == 'touch') {
            final finger = await tester.startGesture(const Offset(300, 80));
            await finger.moveBy(const Offset(0, 60));
            await finger.moveBy(const Offset(0, 360));
            expect(pages.position.pixels, origin);
            await finger.up();
          } else if (input == 'wheel') {
            await scroll(tester, -700, ms: 100);
            expect(pages.position.pixels, origin);
          }
          await tester.pumpAndSettle();
          expect(pages.page, 2);
          expect(selected, isEmpty);
          await scroll(tester, 710, ms: 116);
          await tester.pumpAndSettle();
          await scroll(tester, -710, ms: 148);
          await tester.pumpAndSettle();
          expect(selected, [3, 2]);
        },
      );
    }
  }

  Finder card(int index) => find.text('Avatar $index', skipOffstage: false);

  for (final width in [390.0, 1200.0]) {
    testWidgets('Home reuses a visited card two steps back at $width', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(Size(width, 600));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await openFeed(tester, paintWheelNeighbors: true);
      final first = tester.element(card(2));
      for (final delta in [600.0, 600.0, -600.0, -600.0]) {
        await scroll(tester, delta);
        await tester.pumpAndSettle();
      }
      expect(selected, [3, 4, 3, 2]);
      expect(tester.element(card(2)), same(first));
    });
  }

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
    'live Home trackpad moves while a granted file is still loading',
    (tester) async {
      var loading = true;
      await openFeed(
        tester,
        paintWheelNeighbors: true,
        waitingForWheelFile: (i) => loading,
        wheelTarget: (from, to) => (identity: (from, to), ready: !loading),
      );
      final previous = tester.element(card(1));
      final start = pages.position.pixels;
      await scroll(tester, -7);
      expect(pages.position.pixels, start - 7);
      await scroll(tester, -149);
      expect(pages.position.pixels, start - 156);
      await scroll(tester, -160);
      await tester.pumpAndSettle();
      expect(selected, [1]);
      expect(tester.element(card(1)), same(previous));
      await scroll(tester, 44);
      await scroll(tester, 270);
      await tester.pumpAndSettle();
      expect(selected, [1, 2]);
      loading = false;
      await tester.pump(const Duration(seconds: 9));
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

  for (final ready in [true, false]) {
    testWidgets(
      'live Home trackpad applies every packet in the same frame (ready: $ready)',
      (tester) async {
        await openFeed(
          tester,
          paintWheelNeighbors: true,
          wheelTarget: (from, to) => (identity: (from, to), ready: ready),
        );
        final start = pages.position.pixels;
        var distance = 0.0;
        for (final dy in [3.0, 9.0, 147.0, -21.0, -160.0, -10.0]) {
          await tester.sendEventToBinding(
            PointerScrollEvent(
              position: const Offset(300, 250),
              scrollDelta: Offset(0, dy),
            ),
          );
          distance += dy;
          expect(pages.position.pixels, start + distance);
        }
        await tester.pumpAndSettle();
        expect(selected, isEmpty);
        expect(pages.page, 2);
      },
    );
  }

  for (final delayed in [false, true]) {
    testWidgets(
      'captured Home scroll keeps intermediate positions after a stalled frame (delayed: $delayed)',
      (tester) async {
        var ready = !delayed;
        await openFeed(
          tester,
          paintWheelNeighbors: true,
          startupSteps: [1],
          canReplayStartupStep: (_, _) => true,
          wheelTarget: (from, to) => (identity: (from, to), ready: ready),
        );
        if (delayed) {
          await tester.pump(const Duration(milliseconds: 310));
          expect(pages.page, 2);
          ready = true;
          await tester.pump();
        }
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 260));
        expect(pages.page!, inExclusiveRange(2, 2.5));
        final first = pages.page!;
        await tester.pump(const Duration(milliseconds: 16));
        expect(pages.page!, inExclusiveRange(first, 3));
        await tester.pumpAndSettle();
        expect(selected, [3]);
        await scroll(tester, -710, ms: 1500);
        await tester.pumpAndSettle();
        expect(selected, [3, 2]);
      },
    );
  }

  testWidgets('captured Home steps still check the next card in order', (
    tester,
  ) async {
    var ready = false;
    final checked = <(int, int)>[];
    await openFeed(
      tester,
      paintWheelNeighbors: true,
      startupSteps: [1, 1],
      canReplayStartupStep: (_, _) => true,
      wheelTarget: (from, to) {
        checked.add((from, to));
        return (identity: (from, to), ready: to != 4 || ready);
      },
    );
    for (var i = 0; i < 32; i++) {
      await tester.pump(const Duration(milliseconds: 16));
      expect(pages.page!, lessThanOrEqualTo(3.0));
    }
    expect(checked, contains((3, 4)));
    expect(selected, [3]);
    ready = true;
    await tester.pumpAndSettle();
    expect(selected, [3, 4]);
  });

  testWidgets('live Home trackpad takes over from a pending startup step', (
    tester,
  ) async {
    var ready = false;
    await openFeed(
      tester,
      paintWheelNeighbors: true,
      startupSteps: [1],
      canReplayStartupStep: (_, _) => true,
      wheelTarget: (from, to) => (identity: (from, to), ready: ready),
    );
    await tester.pump();
    expect(tester.getRect(card(3)), tester.getRect(card(2)));
    final start = pages.position.pixels;
    await scroll(tester, -36);
    expect(pages.position.pixels, start - 36);
    await scroll(tester, -300);
    ready = true;
    await tester.pumpAndSettle();
    expect(selected, [1]);
  });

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

  testWidgets('live Home trackpad interrupts a glide while video is pending', (
    tester,
  ) async {
    await openFeed(
      tester,
      paintWheelNeighbors: true,
      wheelTarget: (from, to) => (identity: (from, to), ready: false),
    );
    await scroll(tester, 80, ms: 100);
    await tester.pump(const Duration(milliseconds: 110));
    await tester.pump(const Duration(milliseconds: 16));
    final mid = pages.position.pixels;
    expect(pages.page, inExclusiveRange(2, 3));
    await scroll(tester, -40, ms: 242);
    expect(pages.position.pixels, closeTo(mid - 40, .01));
    await tester.pumpAndSettle();
    expect(pages.page, 2);
    expect(selected, isEmpty);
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

  testWidgets(
    'Home uses the distance at release even if momentum would pass halfway',
    (tester) async {
      var phase = 'start';
      await openFeed(
        tester,
        paintWheelNeighbors: true,
        wheelPhase: (_) => phase,
      );
      final start = pages.position.pixels;
      for (final ms in [100, 145, 190, 235, 280, 325]) {
        await scroll(tester, 26, ms: ms);
      }
      expect(pages.position.pixels, start + 156);
      phase = 'momentum';
      await scroll(tester, 87, ms: 341);
      expect(pages.position.pixels, lessThanOrEqualTo(start + 156));
      await scroll(tester, 60, ms: 357);
      expect(pages.position.pixels, lessThan(start + 156));
      await tester.pumpAndSettle();
      expect(selected, isEmpty);
      expect(pages.page, 2);
      phase = 'start';
      await scroll(tester, 11, ms: 373);
      phase = 'momentum';
      await scroll(tester, 800, ms: 389);
      await tester.pumpAndSettle();
      expect(selected, [3]);
      await scroll(tester, 11, ms: 405);
      expect(pages.page, 3);
    },
  );

  for (final sign in [-1.0, 1.0]) {
    for (final first in [25.0, 180.0, 610.0]) {
      testWidgets(
        'Safari accepts a renewed push in an unmarked tail ($sign, $first)',
        (tester) async {
          await openFeed(tester, paintWheelNeighbors: true);
          await scroll(tester, sign * first, ms: 100);
          var ms = 116;
          for (final dy in [8, 6, 4, 3, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1]) {
            await scroll(tester, sign * dy, ms: ms);
            ms += 16;
          }
          expect(pages.page, 2 + sign);
          for (final dy in [9, 17, 7, 5, 3, 2, 2, 1]) {
            await scroll(tester, sign * dy, ms: ms);
            ms += 16;
          }
          await tester.pumpAndSettle();
          expect(pages.page, 2 + sign * 2);
          expect(selected, [2 + sign, 2 + sign * 2]);
        },
      );
    }

    testWidgets(
      'Home reaches the next card within 190 ms of a quick 25 px push ($sign)',
      (tester) async {
        await openFeed(tester, paintWheelNeighbors: true);
        await scroll(tester, sign * 25, ms: 100);
        for (var i = 0; i < 10; ++i) {
          await tester.pump(const Duration(milliseconds: 16));
        }
        expect(pages.page, 2 + sign);
      },
    );

    testWidgets('Home distinguishes fast and slow 25 px strokes ($sign)', (
      tester,
    ) async {
      await openFeed(tester, paintWheelNeighbors: true);
      final start = pages.position.pixels;
      for (final (ms, interval) in [(100, 55), (400, 16)]) {
        await scroll(tester, sign * 8, ms: ms);
        await scroll(tester, sign * 9, ms: ms + interval);
        await scroll(tester, sign * 8, ms: ms + 2 * interval);
        expect(pages.position.pixels, start + sign * 25);
        await tester.pumpAndSettle();
        expect(pages.page, interval == 55 ? 2 : 2 + sign);
      }
      expect(selected, [2 + sign]);
    });

    for (final tail in ['momentum', '']) {
      testWidgets(
        'Home releases a short flick once despite a long tail ($sign, "$tail")',
        (tester) async {
          var phase = 'start';
          await openFeed(
            tester,
            paintWheelNeighbors: true,
            wheelPhase: (_) => phase,
          );
          await scroll(tester, sign * 25, ms: 100);
          phase = tail;
          for (var i = 0; i < 20; i++) {
            await scroll(tester, sign * 4, ms: 116 + 16 * i);
          }
          expect(pages.page, 2 + sign);
          expect(selected, [2 + sign]);
          phase = 'start';
          await scroll(tester, -sign * 25, ms: 436);
          await tester.pumpAndSettle();
          expect(selected, [2 + sign, 2]);
        },
      );
    }

    for (final second in [sign, -sign]) {
      testWidgets(
        'Home accepts a new 25 px stroke during snap ($sign, $second)',
        (tester) async {
          await openFeed(tester, paintWheelNeighbors: true);
          await scroll(tester, sign * 25, ms: 100);
          await tester.pump(const Duration(milliseconds: 80));
          await tester.pump(const Duration(milliseconds: 16));
          final moving = pages.position.pixels;
          expect((pages.page! - 2).abs(), inExclusiveRange(25 / 600, .5));
          await scroll(tester, second * 25, ms: 212);
          expect(pages.position.pixels, closeTo(moving + second * 25, .01));
          await tester.pumpAndSettle();
          expect(pages.page, 2 + sign + second);
        },
      );
    }

    testWidgets('Home retains slow precise start packets ($sign)', (
      tester,
    ) async {
      await openFeed(
        tester,
        paintWheelNeighbors: true,
        wheelPhase: (_) => 'start',
      );
      final start = pages.position.pixels;
      for (var i = 0; i < 8; i++) {
        await scroll(tester, sign * 8, ms: 100 + i * 55);
        await tester.pump(const Duration(milliseconds: 39));
        expect(pages.position.pixels, start + sign * 8 * (i + 1));
      }
      await tester.pumpAndSettle();
      expect(selected, isEmpty);
    });

    testWidgets('Home separates strokes delivered in one frame ($sign)', (
      tester,
    ) async {
      final received = <int>[];
      await openFeed(
        tester,
        paintWheelNeighbors: true,
        wheelPhase: (stamp) {
          received.add(stamp.inMilliseconds);
          return '';
        },
      );
      final start = pages.position.pixels;
      for (final (ms, dy) in [(100, 600), (116, 30), (220, 30)]) {
        await tester.sendEventToBinding(
          PointerScrollEvent(
            timeStamp: Duration(milliseconds: ms),
            position: const Offset(300, 250),
            scrollDelta: Offset(0, sign * dy),
          ),
        );
        expect(received.last, ms);
        expect(pages.position.pixels, start + sign * (ms == 220 ? 630 : 600));
      }
      await tester.pumpAndSettle();
      expect(pages.page, 2 + 2 * sign);
    });

    testWidgets('Home cancels a quick stroke on reversal ($sign)', (
      tester,
    ) async {
      await openFeed(tester, paintWheelNeighbors: true);
      final start = pages.position.pixels;
      await scroll(tester, sign * 12, ms: 100);
      await scroll(tester, sign * 14, ms: 116);
      await scroll(tester, -sign * 4, ms: 132);
      expect(pages.position.pixels, start + sign * 22);
      await tester.pumpAndSettle();
      expect(selected, isEmpty);
    });

    testWidgets(
      'a small Home movement follows the fingers then stays on the nearest card ($sign)',
      (tester) async {
        await openFeed(tester, paintWheelNeighbors: true);
        final start = pages.position.pixels;
        for (final distance in [24.0, 65.0, 299.0]) {
          await scroll(tester, sign * distance);
          expect(pages.position.pixels, start + sign * distance);
          await tester.pumpAndSettle();
          expect(pages.page, 2);
        }
        expect(selected, isEmpty);
        await scroll(tester, sign * 301);
        await tester.pumpAndSettle();
        expect(selected, [2 + sign]);
      },
    );

    for (final first in [530.0, 600.0]) {
      testWidgets('one Home stroke cannot skip its neighbor ($sign, $first)', (
        tester,
      ) async {
        await openFeed(tester, paintWheelNeighbors: true);
        for (final dy in [
          first,
          110.0,
          90.0,
          60.0,
          30.0,
          15.0,
          8.0,
          4.0,
          2.0,
        ]) {
          await scroll(tester, sign * dy);
        }
        await tester.pumpAndSettle();
        expect(pages.page, 2 + sign);
        expect(visible, [2, 2 + sign]);
        expect(selected, [2 + sign]);
      });
    }
  }

  testWidgets(
    'Home stops at the neighbor and reverses from the first return pixel',
    (tester) async {
      await openFeed(tester, paintWheelNeighbors: true);
      final start = pages.position.pixels;
      var distance = 0.0;
      for (final dy in [180.0, 170.0, 180.0, 87.0, -7.0, -15.0]) {
        await scroll(tester, dy);
        distance = (distance + dy).clamp(0, 600);
        expect(pages.position.pixels, closeTo(start + distance, .01));
      }
      await tester.pumpAndSettle();
      expect(pages.page, 3);
    },
  );

  testWidgets('Home accepts a fresh stroke while the previous one coasts', (
    tester,
  ) async {
    var phase = 'start';
    await openFeed(tester, paintWheelNeighbors: true, wheelPhase: (_) => phase);
    await scroll(tester, 350);
    phase = 'momentum';
    await scroll(tester, 160);
    final previous = pages.position.pixels;
    phase = 'start';
    await scroll(tester, 30);
    expect(pages.position.pixels, closeTo(previous + 30, .01));
    await scroll(tester, 500);
    await tester.pumpAndSettle();
    expect(pages.page, 4);
    expect(visible, [2, 3, 4]);
  });

  testWidgets(
    'live Home trackpad follows eight distinct strokes with no pause after momentum',
    (tester) async {
      var phase = 'start';
      await openFeed(
        tester,
        paintWheelNeighbors: true,
        wheelPhase: (_) => phase,
        wheelTarget: (from, to) => (identity: (from, to), ready: true),
      );
      var ms = 100;
      for (final step in [1, 1, -1, -1, 1, -1, 1, -1]) {
        final start = pages.page!;
        for (var i = 0; i < 10; i++) {
          phase = i == 0
              ? 'start'
              : i < 8
              ? ''
              : 'momentum';
          await scroll(tester, step * 60.0, ms: ms);
          ms += 16;
        }
        expect(pages.page, start + step);
        expect(selected.last, start + step);
        await scroll(tester, step * 45.0, ms: ms);
        ms += 16;
        expect(pages.page, start + step);
      }
      phase = 'start';
      await scroll(tester, -12, ms: ms);
      expect(pages.page!, lessThan(2));
      await scroll(tester, -318, ms: ms + 16);
      await tester.pumpAndSettle();
      expect(selected, [3, 4, 3, 2, 3, 2, 3, 2, 1]);
    },
  );

  testWidgets('live Home trackpad turns around at the end of the feed', (
    tester,
  ) async {
    await openFeed(
      tester,
      paintWheelNeighbors: true,
      wheelTarget: (from, to) => (identity: (from, to), ready: true),
    );
    for (var i = 0; i < 2; ++i) {
      await scroll(tester, -330);
      await tester.pumpAndSettle();
    }
    expect(selected, [1, 0]);
    for (var i = 0; i < 12; ++i) {
      await scroll(tester, -40);
    }
    await scroll(tester, 12);
    expect(pages.position.pixels, 12);
    await scroll(tester, 16);
    expect(pages.position.pixels, 28);
    await scroll(tester, 300);
    await tester.pumpAndSettle();
    expect(selected, [1, 0, 1]);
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
