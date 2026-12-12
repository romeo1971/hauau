import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/widgets/vertical_media_feed.dart';

void main() {
  late PageController pages;
  late List<int> selected;
  late List<int> visible;

  Future<void> openFeed(WidgetTester tester, {List<int>? startupSteps}) async {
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
                  WidgetsBinding.instance.addPostFrameCallback(
                    (_) => controller.jumpToPage(1),
                  );
                }
                return AvatarMediaPages(
                  controller: controller,
                  index: selected,
                  itemCount: confirmed ? 3 : 2,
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
