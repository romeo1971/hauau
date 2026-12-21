@TestOn('browser')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart' show MaterialApp;
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/screens/private_avatar_screen.dart';
import 'package:sunriza26/web/guest_reload_video_web.dart';
import 'package:sunriza26/web/avatar_start_slot_web.dart';
import 'package:sunriza26/widgets/community_surface_web.dart';
import 'package:sunriza26/widgets/vertical_media_feed.dart';
import 'package:sunriza26/web/private_gallery_surface_web.dart';
import 'package:sunriza26/web/web_helpers.dart' as platform;
import 'package:web/web.dart' as web;

class _VideoSlotRegistry extends Fake implements ui_web.PlatformViewRegistry {
  final slot = web.HTMLDivElement();
  @override
  Object getViewById(int viewId) => slot;
}

Future<void> _browserFrame() {
  final frame = Completer<void>();
  web.window.requestAnimationFrame(((num _) => frame.complete()).toJS);
  return frame.future;
}

class _GrantedSwipeFrame extends PrivateFeedPreview {
  _GrantedSwipeFrame(platform.PrivateSwipeMedium medium)
    : super(
        'avatar',
        (project: 'fixture', uid: 'member', login: 1),
        'scope',
        'clip',
        'generation',
        {},
        medium,
      );
  bool granted = true;
  @override
  bool get current => granted;
}

void expectOriginal(web.HTMLVideoElement video, web.HTMLElement slot) {
  expect(slot.querySelector('canvas'), isNull);
  expect(slot.querySelectorAll('video').length, 1);
  expect(video.isSameNode(slot.querySelector('video')), isTrue);
  final sample = web.HTMLCanvasElement()
    ..width = 1
    ..height = 1;
  sample.context2D.drawImage(video, 0, 0, 1, 1);
  final pixel = sample.context2D.getImageData(0, 0, 1, 1).data.toDart;
  expect(pixel[1], greaterThan(140));
  expect(pixel[0], lessThan(65));
}

void main() {
  for (final safari in [true, false]) {
    testWidgets('native Home release after a late frame (Safari $safari)', (
      tester,
    ) async {
      // Plain cards isolate the pager from video, posters and decoding.
      ui_web.debugOverridePlatformViewRegistry(_VideoSlotRegistry());
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      const bind = 'hauauBindHomeScroll';
      final saved = globalContext[bind];
      late JSFunction move, release;
      globalContext[bind] = ((JSObject slot, JSFunction drag, JSFunction end) {
        move = drag;
        release = end;
        return (() {}).toJS;
      }).toJS;
      final pages = PageController(initialPage: 1);
      addTearDown(() {
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        if (saved == null) {
          globalContext.delete(bind.toJS);
        } else {
          globalContext[bind] = saved;
        }
        pages.dispose();
      });
      var index = 1;
      await tester.pumpWidget(
        MaterialApp(
          home: StatefulBuilder(
            builder: (_, update) => AvatarMediaPages(
              controller: pages,
              index: index,
              itemCount: 4,
              nativeHomeScroll: true,
              homeWheelInput: true,
              paintWheelNeighbors: safari,
              pageKey: (i) => ValueKey(i),
              onSettled: (next) => update(() => index = next),
              itemBuilder: (_, i) =>
                  ColoredBox(color: Color(0xff000000 + i * 0x404040)),
            ),
          ),
        ),
      );
      await tester.pump();
      void drag(double pixels) => move.callAsFunction(null, pixels.toJS);
      Future<void> lift(bool quick) async {
        release.callAsFunction(null, quick.toJS);
        await tester.pump();
      }

      final height = pages.position.viewportDimension;
      drag(6);
      expect(pages.position.pixels, closeTo(height + 6, .01));
      await lift(true);
      await tester.pump(const Duration(milliseconds: 90));
      if (!safari) {
        expect(pages.page, 2);
        return;
      }
      expect(pages.page, inExclusiveRange(1 + 6 / height, 1.3));
      final partial = pages.position.pixels;
      drag(5);
      expect(pages.position.pixels, closeTo(partial + 5, .01));
      await lift(true);
      await tester.pumpAndSettle(const Duration(milliseconds: 16));
      expect(pages.page, 3);
      expect(index, 3);

      drag(-height * .49);
      await tester.pump(const Duration(seconds: 2));
      expect(pages.page, closeTo(2.51, .001));
      await lift(false);
      await tester.pumpAndSettle(const Duration(milliseconds: 16));
      expect(pages.page, 3);
      drag(-height * .5);
      await lift(false);
      await tester.pump(const Duration(milliseconds: 90));
      expect(pages.page, inExclusiveRange(2, 2.5));
      await tester.pumpAndSettle(const Duration(milliseconds: 16));
      expect(pages.page, 2);

      drag(-6);
      await lift(true);
      await tester.pump(const Duration(milliseconds: 16));
      final reversing = pages.position.pixels;
      drag(4);
      expect(pages.position.pixels, closeTo(reversing + 4, .01));
      await lift(true);
      await tester.pumpAndSettle(const Duration(milliseconds: 16));
      expect(pages.page, 2);
    });
  }

  test(
    'a list hands off the decoded selected photo while the grant is current',
    () async {
      final photo = web.HTMLCanvasElement().toDataURL();
      final medium = platform.PrivateSwipeMedium(
        photo,
        null,
        'image/png',
        false,
      );
      addTearDown(medium.dispose);
      expect(await medium.firstFrame, isTrue);
      expect(await medium.prepareListFrame(() => true), isTrue);
      expect(await medium.prepareListFrame(() => false), isFalse);
    },
  );

  testWidgets(
    'a private Home video advances on entry and re-entry and stops on reversal or revocation',
    (tester) async {
      final registry = _VideoSlotRegistry();
      ui_web.debugOverridePlatformViewRegistry(registry);
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      registry.slot.style.cssText = 'height:160px;width:160px';
      web.document.body!.appendChild(registry.slot);
      final medium = (await tester.runAsync(() async {
        final response = await web.window
            .fetch('/support/avatar_hero_media/passwort-video.mp4'.toJS)
            .toDart;
        expect(response.ok, isTrue);
        final bytes = (await response.arrayBuffer().toDart).toDart
            .asUint8List();
        return platform.PrivateSwipeMedium(
          null,
          bytes,
          'video/mp4',
          true,
          initialMilliseconds: 500,
        );
      }))!;
      late web.HTMLVideoElement video;
      final frame = _GrantedSwipeFrame(medium);
      final prepared = Future<PrivateFeedPreview?>.value(frame);
      addTearDown(() {
        medium.dispose();
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        registry.slot.remove();
      });
      Future<void> show(bool entering) async {
        await tester.pumpWidget(
          Directionality(
            textDirection: TextDirection.ltr,
            child: PrivateFeedSwipePreview(
              id: frame.id,
              owner: frame.owner,
              prepared: prepared,
              home: true,
              entering: entering,
            ),
          ),
        );
        await tester.pump();
      }

      Future<double> presentedTime() async {
        final next = Completer<double>();
        video.requestVideoFrameCallback(
          ((num _, JSObject meta) {
            next.complete(
              meta.getProperty<JSNumber>('mediaTime'.toJS).toDartDouble,
            );
          }).toJS,
        );
        return next.future.timeout(const Duration(seconds: 5));
      }

      Future<void> expectMotion(double floor) async {
        final first = await presentedTime();
        final second = await presentedTime();
        expect(first, greaterThanOrEqualTo(floor - .1));
        expect(second, greaterThan(first));
        expect(video.currentTime, greaterThan(floor));
        expect(video.paused, isFalse);
      }

      await show(false);
      video = registry.slot.querySelector('video') as web.HTMLVideoElement;
      await tester.runAsync(() async {
        expect(
          await medium.firstFrame.timeout(const Duration(seconds: 5)),
          isTrue,
        );
      });
      expect(video.paused, isTrue);
      await tester.pumpWidget(const SizedBox());
      registry.slot.remove();
      await show(true);
      // Flutter created the platform view while its private page was offstage.
      // The decoder may be parked until the destination actually attaches.
      video.pause();
      expect(registry.slot.isConnected, isFalse);
      web.document.body!.appendChild(registry.slot);
      await tester.runAsync(() => expectMotion(.5));
      expect(registry.slot.contains(video), isTrue);
      // Simulate WebKit aborting play as the preview moves into its slot.
      // Readiness must resume this decoder, still requiring fresh frames.
      video.pause();
      expect(medium.homeWheelReady, isFalse);
      expect(video.paused, isFalse);
      await tester.runAsync(() => expectMotion(.5));
      await tester.runAsync(() => expectMotion(.5));
      expect(medium.homeWheelReady, isTrue);
      video.pause();
      expect(medium.homeWheelReady, isFalse);
      expect(video.paused, isTrue);
      medium.finishHomeWheel(cancel: false);
      await show(false);
      expect(video.paused, isTrue);
      final parked = video.currentTime;
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 150)),
      );
      expect(video.currentTime, closeTo(parked, .001));
      await show(true);
      await tester.runAsync(() => expectMotion(parked));
      frame.granted = false;
      await show(true);
      expect(video.paused, isTrue);
      expect(find.byType(HtmlElementView), findsNothing);
    },
  );

  testWidgets(
    'the favorite detail retains its swipe photo and HTML slot until the replacement frame',
    (tester) async {
      final registry = _VideoSlotRegistry();
      ui_web.debugOverridePlatformViewRegistry(registry);
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      const attach = 'hauauFavoriteSwipePreview',
          ready = 'hauauReadyFavoritePhoto';
      final old = {
        for (final name in [attach, ready]) name: globalContext[name],
      };
      final img = web.HTMLImageElement();
      globalContext[ready] =
          ((JSString id, JSString login, JSString url) => img).toJS;
      final handoffs = <String?>[];
      final released = <bool>[];
      globalContext[attach] =
          ((
                JSString id,
                web.HTMLElement slot,
                JSString login,
                JSBoolean? photos,
                JSString? url,
              ) {
                handoffs.add(url?.toDart);
                slot.appendChild(img);
                return (([JSBoolean? keep]) {
                  released.add(keep?.toDart ?? false);
                  if (keep?.toDart != true) img.remove();
                }).toJS;
              })
              .toJS;
      addTearDown(() {
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        for (final name in old.keys) {
          if (old[name] case final value?) {
            globalContext[name] = value;
          } else {
            globalContext.delete(name.toJS);
          }
        }
      });
      Widget scene(Widget child) =>
          Directionality(textDirection: TextDirection.ltr, child: child);
      await tester.pumpWidget(
        scene(favoriteSwipePreview('id', 'login', true)!),
      );
      await tester.pump();
      expect(img.parentElement?.isSameNode(registry.slot), true);
      final view = tester.element(find.byType(HtmlElementView));
      await tester.pumpWidget(
        scene(favoritePhotoHandoff('id', 'login', 'selected')!),
      );
      await tester.pump();
      expect(tester.element(find.byType(HtmlElementView)), same(view));
      expect(img.parentElement?.isSameNode(registry.slot), true);
      expect(handoffs, [null, 'selected']);
      expect(released, [true]);
      await tester.pumpWidget(const SizedBox());
      expect(img.parentElement, isNull);
      expect(released, [true, false]);
    },
  );

  testWidgets(
    'the ready favorite video stays visible on the first frame of a photo switch',
    (tester) async {
      final registry = _VideoSlotRegistry();
      ui_web.debugOverridePlatformViewRegistry(registry);
      web.document.body!.appendChild(registry.slot);
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      const attach = 'hauauFavoriteSwipePreview',
          lookup = 'hauauGuestReloadPlayer';
      final old = {
        for (final name in [attach, lookup]) name: globalContext[name],
      };
      final canvas = web.HTMLCanvasElement()
        ..width = 16
        ..height = 16;
      final paint = canvas.context2D;
      final stream = canvas.captureStream(25);
      final video = web.HTMLVideoElement()
        ..muted = true
        ..srcObject = stream;
      globalContext[lookup] =
          ((JSString id, JSString url, JSString? scope) => video).toJS;
      globalContext[attach] =
          ((
                JSString id,
                web.HTMLElement slot,
                JSString login,
                JSBoolean? photos,
                JSString? url,
              ) {
                slot.appendChild(video);
                return (([JSBoolean? keep]) {
                  if (keep?.toDart != true) video.remove();
                }).toJS;
              })
              .toJS;
      addTearDown(() {
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        for (final name in old.keys) {
          if (old[name] case final previous?) {
            globalContext[name] = previous;
          } else {
            globalContext.delete(name.toJS);
          }
        }
        registry.slot.remove();
        for (final track in stream.getTracks().toDart) {
          track.stop();
        }
      });
      Widget scene(Widget child) =>
          Directionality(textDirection: TextDirection.ltr, child: child);
      await tester.pumpWidget(
        scene(favoriteSwipePreview('dog', 'login', false)!),
      );
      await tester.pump();
      await tester.runAsync(() async {
        final drawing = Timer.periodic(
          const Duration(milliseconds: 20),
          (_) => paint.fillRect(0, 0, 16, 16),
        );
        try {
          await video.play().toDart.timeout(const Duration(seconds: 5));
        } finally {
          drawing.cancel();
        }
      });
      expect(video.readyState, greaterThanOrEqualTo(2));
      Widget switchPhoto(bool decoded) => scene(
        reloadHeroVideo(
          'dog',
          'clip',
          privateChat: false,
          scope: 'dog',
          active: !decoded,
          paused: true,
          modeReady: true,
          fallback: Text(decoded ? 'decoded dog photo' : 'person placeholder'),
          onPlayableChanged: (_) {},
        )!,
      );
      await tester.pumpWidget(switchPhoto(false));
      expect(find.text('person placeholder'), findsNothing);
      expect(registry.slot.contains(video), true);
      expect(video.paused, true);
      await tester.pumpWidget(switchPhoto(true));
      expect(find.text('decoded dog photo'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  for (final personalHeart in <bool?>[null, true, false]) {
    testWidgets(
      'the shared card hands its visible rail and pending tap to Flutter (personal heart: $personalHeart)',
      (tester) async {
        final shell = web.HTMLDivElement()..id = 'home-start';
        final rail = web.HTMLDivElement()
          ..dataset['avatarRail'] = 'avatar'
          ..dataset['controlLogin'] = 'same-login'
          ..dataset['intentLogin'] = 'same-login'
          ..dataset['railIntent'] = personalHeart == null
              ? '{"action":"fanclub","request":-1}'
              : '{"action":"heart","row":"entry","request":-1}';
        shell.appendChild(rail);
        web.document.body!.appendChild(shell);
        final registry = _VideoSlotRegistry();
        registry.slot.style.cssText = 'height:178px;width:48px';
        web.document.body!.appendChild(registry.slot);
        ui_web.debugOverridePlatformViewRegistry(registry);
        final messenger = tester.binding.defaultBinaryMessenger;
        messenger.setMockMethodCallHandler(
          SystemChannels.platform_views,
          (_) async => null,
        );
        const names = [
          'hauauFirstPanel',
          'hauauMountHomeCaption',
          'hauauMountFeedRail',
        ];
        final previous = {for (final name in names) name: globalContext[name]};
        final messages = <String>[];
        JSFunction? click;
        var mounts = 0;
        globalContext[names[0]] = JSObject();
        globalContext[names[1]] = (() {}).toJS;
        globalContext[names[2]] =
            ((web.HTMLElement host, JSString state, JSFunction input) {
              expect(host, rail);
              mounts++;
              click = input;
              return JSObject()
                ..['update'] = ((JSString _) {}).toJS
                ..['dispose'] = (() {}).toJS;
            }).toJS;
        addTearDown(() {
          messenger.setMockMethodCallHandler(
            SystemChannels.platform_views,
            null,
          );
          ui_web.debugOverridePlatformViewRegistry(null);
          rail.remove();
          shell.remove();
          registry.slot.remove();
          for (final name in names) {
            if (previous[name] case final value?) {
              globalContext[name] = value;
            } else {
              globalContext.delete(name.toJS);
            }
          }
        });
        Widget scene(bool? knownHeart) => Directionality(
          textDirection: TextDirection.ltr,
          child: CommunitySurface(
            railAvatar: 'avatar',
            railLogin: 'same-login',
            htmlSource: '',
            state: jsonEncode({
              'ready': true,
              'signedIn': true,
              'visible': true,
              'privateVisitor': personalHeart != null,
              'liked': knownHeart ?? false,
              'heartConfirmed': knownHeart != null,
            }),
            onMessage: (message) async {
              messages.add(message);
              return '{}';
            },
          ),
        );
        await tester.pumpWidget(scene(null));
        await tester.pump();
        expect(
          shell.contains(rail),
          true,
          reason: "startup retains ownership before handoff",
        );
        expect(mounts, 0);
        expect(
          web.document.querySelectorAll('[data-feed-rail-frame]').length,
          0,
        );
        expect(supportsHomeCaption, true);
        handoffAvatarStart(shell);
        await tester.pump();
        expect(
          registry.slot.contains(rail),
          true,
          reason: 'Flutter adopts the existing controls',
        );
        expect(shell.childElementCount, 0);
        expect(mounts, 1);
        if (personalHeart == null) {
          expect(messages.single, contains('fanclub'));
        } else {
          expect(messages, isEmpty);
          // Another tap before Firebase confirms cannot duplicate the write.
          click!.callAsFunction(null, 'like'.toJS);
          expect(messages, isEmpty);
          await tester.pumpWidget(scene(personalHeart));
          await tester.pump();
          expect(jsonDecode(messages.single)['liked'], !personalHeart);
        }
        click!.callAsFunction(null, 'share'.toJS);
        await tester.pump();
        expect(messages.length, 2);
        expect(messages.last, contains('share'));
        await tester.pumpWidget(const SizedBox());
      },
    );
  }
  testWidgets(
    'Home reload keeps the same playing decoder when Flutter replaces its first slot',
    (tester) async {
      const url = '/support/avatar_hero_media/wischtest-video.mp4';
      final video = web.HTMLVideoElement()
        ..muted = true
        ..playsInline = true
        ..dataset['feedReload'] = 'true';
      const lookup = 'hauauGuestReloadPlayer';
      final previous = globalContext[lookup];
      globalContext[lookup] =
          ((JSString id, JSString url, JSString? scope) => video).toJS;
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      final slots = <web.HTMLDivElement>[];
      var emptied = 0;
      final clear = video.onEmptied.listen((_) => emptied++);
      addTearDown(() async {
        await clear.cancel();
        for (final slot in slots) {
          slot.remove();
        }
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        if (previous != null) {
          globalContext[lookup] = previous;
        } else {
          globalContext.delete(lookup.toJS);
        }
        video.remove();
        video.removeAttribute('src');
        video.load();
      });

      Future<double> frame() {
        final next = Completer<double>();
        video.requestVideoFrameCallback(
          ((num _, JSObject meta) {
            next.complete(
              meta.getProperty<JSNumber>('mediaTime'.toJS).toDartDouble,
            );
          }).toJS,
        );
        return next.future.timeout(const Duration(seconds: 5));
      }

      final reports = <Object>[];
      final failedRows = <Object>[];
      Widget player(web.HTMLDivElement slot, Object row) => Directionality(
        key: ObjectKey(slot),
        textDirection: TextDirection.ltr,
        child: reloadHeroVideo(
          'avatar',
          url,
          scope: '/home',
          privateChat: false,
          active: true,
          paused: false,
          modeReady: true,
          fallback: const SizedBox(),
          playbackRow: row,
          onPlayableChanged: (ready) {
            (ready ? reports : failedRows).add(row);
          },
        )!,
      );

      var lastFrameTime = 0.0;
      Future<void> replaceSlot({required bool detachFirst}) async {
        final old = slots.lastOrNull;
        if (detachFirst) old?.remove();
        final registry = _VideoSlotRegistry();
        ui_web.debugOverridePlatformViewRegistry(registry);
        final slot = registry.slot..style.cssText = 'height:160px;width:160px';
        slots.add(slot);
        await tester.pumpWidget(player(slot, slot));
        await tester.pump();
        old?.remove();
        await tester.runAsync(() async {
          web.document.body!.appendChild(slot);
          for (var i = 0; i < 90 && !slot.contains(video); i++) {
            await _browserFrame();
          }
          expect(slot.firstElementChild, video);
          expect(old?.contains(video), isNot(true));
          final first = await frame();
          expect(
            first,
            greaterThanOrEqualTo(lastFrameTime),
            reason:
                'Flutter slot ${slots.length} must retain the presented time',
          );
          lastFrameTime = await frame();
          expect(lastFrameTime, greaterThan(first));
          expect(video.paused, isFalse);
        });
      }

      await tester.runAsync(() async {
        // Start from a presented frame, independent of HTTP range support.
        web.document.body!.appendChild(video);
        video.src = url;
        await video.play().toDart.timeout(const Duration(seconds: 5));
        do {
          lastFrameTime = await frame();
        } while (lastFrameTime < .5);
      });
      await replaceSlot(detachFirst: false);
      // A fresh directory snapshot can replace the row before the player
      // changes. Each row needs its own readiness report exactly once.
      final retained = tester.element(find.byType(HtmlElementView));
      final confirmed = Object();
      await tester.pumpWidget(player(slots.first, confirmed));
      await tester.pumpWidget(player(slots.first, confirmed));
      expect(tester.element(find.byType(HtmlElementView)), same(retained));
      expect(reports, [slots.first, confirmed]);

      const permission = 'hauauCanResumePlayer';
      final before = globalContext[permission];
      var allowed = false;
      var checks = 0;
      globalContext[permission] = ((web.HTMLVideoElement candidate) {
        checks++;
        return allowed && candidate == video;
      }).toJS;
      addTearDown(() {
        if (before == null) {
          globalContext.delete(permission.toJS);
        } else {
          globalContext[permission] = before;
        }
      });
      // Keep the laid-out Flutter slot through a browser suspension. A
      // decoder detached in the meantime needs a current publication grant.
      expect(slots.first.isConnected, isTrue);
      expect(slots.first.clientWidth, 160);
      expect(slots.first.clientHeight, 160);
      expect(video.getAttribute('data-feed-reload'), 'true');
      expect(web.document.hidden, isFalse);
      video.pause();
      video.remove();
      expect(video.isConnected, isFalse);
      void resume() {
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.inactive,
        );
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        );
      }

      resume();
      await tester.pump();
      expect(slots.first.firstElementChild, isNull);
      expect(checks, greaterThan(0));
      await tester.pumpWidget(player(slots.first, confirmed));
      expect(slots.first.firstElementChild, isNull);

      allowed = true;
      slots.first.style.width = '0px';
      resume();
      await tester.pump();
      expect(slots.first.firstElementChild, isNull);
      await tester.runAsync(() async {
        slots.first.style.width = '160px';
        for (var i = 0; i < 30 && !slots.first.contains(video); i++) {
          await _browserFrame();
        }
      });
      expect(slots.first.firstElementChild, video);
      await tester.runAsync(() async {
        final resumed = await frame();
        expect(resumed, greaterThanOrEqualTo(lastFrameTime));
        lastFrameTime = await frame();
        expect(lastFrameTime, greaterThan(resumed));
      });
      await replaceSlot(detachFirst: true);
      await replaceSlot(detachFirst: false);
      expect(emptied, 0);
      expect(failedRows, isEmpty);
      // A replacement row must also receive a persistent decoder error
      // so its existing photo fallback can be shown.
      await tester.runAsync(() async {
        final failed = video.onError.first;
        video.src = 'data:video/mp4;base64,AAAA';
        await failed.timeout(const Duration(seconds: 5));
      });
      await tester.pump();
      final nextRow = Object();
      await tester.pumpWidget(player(slots.last, nextRow));
      expect(failedRows, [slots.last, nextRow]);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'Home after login waits for a laid-out slot and a presented video frame',
    (tester) async {
      const url = '/support/avatar_hero_media/wischtest-video.mp4';
      final video = web.HTMLVideoElement()
        ..muted = true
        ..playsInline = true
        ..dataset['feedReload'] = 'true'
        ..dataset['homeLoginVideo'] = 'true';
      final registry = _VideoSlotRegistry();
      registry.slot.style.cssText = 'height:160px;width:160px';
      ui_web.debugOverridePlatformViewRegistry(registry);
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      const lookup = 'hauauGuestReloadPlayer';
      final previous = globalContext[lookup];
      globalContext[lookup] =
          ((JSString id, JSString url, JSString? scope) => video).toJS;
      addTearDown(() {
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        registry.slot.remove();
        if (previous != null) {
          globalContext[lookup] = previous;
        } else {
          globalContext.delete(lookup.toJS);
        }
        video.removeAttribute('src');
        video.load();
      });
      await tester.runAsync(() async {
        final loaded = video.onLoadedData.first;
        video.src = url;
        await loaded.timeout(const Duration(seconds: 5));
      });
      const poster = ValueKey('login poster');
      final reports = <bool>[];
      Widget home(bool paused) => Directionality(
        textDirection: TextDirection.ltr,
        child: reloadHeroVideo(
          'avatar',
          url,
          scope: '/home',
          privateChat: false,
          active: true,
          paused: paused,
          modeReady: true,
          fallback: const SizedBox(key: poster),
          onPlayableChanged: reports.add,
        )!,
      );
      await tester.pumpWidget(home(false));
      video.dispatchEvent(web.Event('loadeddata'));
      await tester.pump();
      expect(video.paused, isTrue);
      expect(reports, isEmpty);
      expect(find.byKey(poster), findsOneWidget);
      await tester.runAsync(() async {
        web.document.body!.appendChild(registry.slot);
        for (var i = 0; i < 90 && reports.isEmpty; i++) {
          await _browserFrame();
        }
        expect(registry.slot.firstElementChild, video);
        expect(video.clientWidth, 160);
        expect(video.paused, isFalse);
        expect(reports, [true]);
        final canvas = web.HTMLCanvasElement()
          ..width = 1
          ..height = 1;
        canvas.context2D.drawImage(video, 0, 0, 1, 1);
        final pixel = canvas.context2D.getImageData(0, 0, 1, 1).data.toDart;
        expect(pixel[1] + pixel[2], greaterThan(180));
      });
      await tester.pump();
      expect(find.byKey(poster), findsNothing);
      await tester.pumpWidget(home(true));
      expect(video.paused, isTrue);
      final position = video.currentTime;
      registry.slot.style.display = 'none';
      await tester.pumpWidget(home(false));
      expect(video.paused, isTrue);
      await tester.runAsync(() async {
        registry.slot.style.display = '';
        for (var i = 0; i < 90 && video.paused; i++) {
          await _browserFrame();
        }
      });
      expect(registry.slot.firstElementChild, video);
      expect(video.currentTime, greaterThanOrEqualTo(position));
      expect(video.paused, isFalse);
      expect(reports, [true]);
      await tester.pumpWidget(const SizedBox());
      // The initial Home view can be replaced while the same clip is active.
      registry.slot.remove();
      video.remove();
      reports.clear();
      await tester.pumpWidget(home(false));
      await tester.pump();
      expect(video.paused, isTrue);
      expect(reports, isEmpty);
      await tester.runAsync(() async {
        web.document.body!.appendChild(registry.slot);
        for (var i = 0; i < 90 && reports.isEmpty; i++) {
          await _browserFrame();
        }
      });
      expect(registry.slot.firstElementChild, video);
      expect(video.currentTime, greaterThanOrEqualTo(position));
      expect(reports, [true]);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'a cold public neighbor has its own drawable pixels through swipe and release',
    (tester) async {
      final video = web.HTMLVideoElement()
        ..muted = true
        ..playsInline = true
        ..dataset['feedReload'] = 'true';
      final endpoint = '/support/avatar_hero_media/wischtest-video.mp4';
      await tester.runAsync(() async {
        final loaded = video.onLoadedData.first;
        video.src = endpoint;
        video.load();
        await loaded.timeout(const Duration(seconds: 5));
      });
      expect(video.paused, isTrue);
      expect(video.currentTime, 0);
      final registry = _VideoSlotRegistry();
      final stage = web.HTMLDivElement()..id = 'public-first-presentation';
      stage.style.cssText =
          'position:fixed;left:0;top:0;width:160px;height:128px;overflow:hidden;background:rgb(24,60,130);z-index:2147483647';
      registry.slot.style.cssText =
          'width:160px;height:128px;transform:translateY(128px)';
      web.document.body!.appendChild(stage);
      stage.appendChild(registry.slot);
      final messenger = tester.binding.defaultBinaryMessenger;
      ui_web.debugOverridePlatformViewRegistry(registry);
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      const lookup = 'hauauGuestReloadPlayer';
      final previous = globalContext[lookup];
      globalContext[lookup] =
          ((JSString id, JSString url, JSString? scope) => video).toJS;
      addTearDown(() {
        stage.remove();
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        if (previous != null) {
          globalContext[lookup] = previous;
        } else {
          globalContext.delete(lookup.toJS);
        }
        video.removeAttribute('src');
        video.load();
      });
      Widget hero(bool parked) => Directionality(
        textDirection: TextDirection.ltr,
        child: reloadHeroVideo(
          'neighbor',
          endpoint,
          privateChat: false,
          scope: '/home',
          active: true,
          paused: parked,
          prepareNeighbor: parked,
          modeReady: true,
          fallback: const SizedBox(),
          onPlayableChanged: (_) {},
        )!,
      );
      // The WebKit window only requests metadata for paused neighbors. Even
      // if pixels are available, mounting the slot must not start a download.
      video.preload = 'metadata';
      await tester.pumpWidget(hero(true));
      await tester.pump();
      await tester.runAsync(() async {
        await _browserFrame();
        await _browserFrame();
      });
      expect(video.paused, isTrue, reason: 'metadata neighbor');
      expect(video.currentTime, 0, reason: 'metadata neighbor');
      video.preload = 'auto';
      await tester.pumpWidget(hero(true));
      await tester.pump();
      final pixels = web.HTMLCanvasElement()
        ..width = 1
        ..height = 1;
      void verifyPixel() {
        final frame =
            registry.slot.querySelector('canvas') as web.HTMLCanvasElement?;
        if (frame != null) {
          pixels.context2D.drawImage(frame, 0, 0, 1, 1);
        } else {
          pixels.context2D.drawImage(video, 0, 0, 1, 1);
        }
        final sample = pixels.context2D.getImageData(0, 0, 1, 1).data.toDart;
        expect(sample[1] + sample[2], greaterThan(180));
      }

      await tester.runAsync(() async {
        for (
          var i = 0;
          i < 90 && (video.currentTime == 0 || !video.paused);
          i++
        ) {
          await _browserFrame();
        }
        expect(
          video.currentTime,
          greaterThan(0),
          reason: 'the never-displayed neighbor presents before the gesture',
        );
        expect(video.paused, isTrue);
        expect(registry.slot.querySelector('canvas'), isNull);
        stage.dataset['phase'] = 'drag';
        for (final y in [112, 96, 80, 64, 48, 32, 16, 4, 0]) {
          registry.slot.style.transform = 'translateY(${y}px)';
          await _browserFrame();
          verifyPixel();
        }
      });
      await tester.pumpWidget(hero(false));
      stage.dataset['phase'] = 'released';
      await tester.runAsync(() async {
        for (var i = 0; i < 15; i++) {
          await _browserFrame();
          verifyPixel();
        }
      });
      expect(video.paused, isFalse);
      // Re-enter the same public card while its retained view is still hidden.
      // A prepared decoder is not proof of a frame in the new visible slot.
      for (final hidden in ['width', 'height']) {
        await tester.pumpWidget(hero(true));
        expect(video.paused, isTrue);
        final position = video.currentTime;
        registry.slot.style.setProperty(hidden, '0px');
        registry.slot.style.transform = 'translateY(112px)';
        await tester.pumpWidget(hero(false));
        expect(video.paused, isTrue, reason: 'zero $hidden on return');
        await tester.runAsync(() async {
          registry.slot.style.setProperty(
            hidden,
            hidden == 'width' ? '160px' : '128px',
          );
          for (final y in [96, 64, 32, 0]) {
            registry.slot.style.transform = 'translateY(${y}px)';
            await _browserFrame();
          }
          expect(registry.slot.firstElementChild, video);
          expect(video.paused, isFalse);
          var last = position;
          for (var i = 0; i < 2; i++) {
            final next = Completer<double>();
            video.requestVideoFrameCallback(
              ((num _, JSObject meta) {
                next.complete(
                  meta.getProperty<JSNumber>('mediaTime'.toJS).toDartDouble,
                );
              }).toJS,
            );
            final time = await next.future.timeout(const Duration(seconds: 5));
            expect(time, greaterThan(last));
            last = time;
            verifyPixel();
          }
        });
      }
      await tester.pumpWidget(const SizedBox());
    },
  );

  for (final connected in [false, true]) {
    testWidgets(
      'a public swipe carries its video pixels until the destination presents (connected=$connected)',
      (tester) async {
        final source = web.HTMLCanvasElement()
          ..width = 16
          ..height = 16;
        final drawing = source.context2D..fillStyle = '#22aa55'.toJS;
        final stream = source.captureStream(20);
        final video = web.HTMLVideoElement()
          ..muted = true
          ..dataset['feedReload'] = 'true'
          ..srcObject = stream;
        final lookup = 'hauauGuestReloadPlayer';
        final previous = globalContext[lookup];
        globalContext[lookup] =
            ((JSString id, JSString url, JSString? scope) => video).toJS;
        final registry = _VideoSlotRegistry();
        registry.slot.style.cssText = 'height:48px;width:48px';
        final oldSlot = web.HTMLDivElement();
        if (connected) {
          web.document.body!.appendChild(oldSlot);
          oldSlot.appendChild(video);
        }
        ui_web.debugOverridePlatformViewRegistry(registry);
        final messenger = tester.binding.defaultBinaryMessenger;
        messenger.setMockMethodCallHandler(
          SystemChannels.platform_views,
          (_) async => null,
        );
        web.document.body!.appendChild(registry.slot);

        addTearDown(() {
          messenger.setMockMethodCallHandler(
            SystemChannels.platform_views,
            null,
          );
          ui_web.debugOverridePlatformViewRegistry(null);
          registry.slot.remove();
          oldSlot.remove();
          if (previous != null) {
            globalContext[lookup] = previous;
          } else {
            globalContext.delete(lookup.toJS);
          }
          for (final track in stream.getTracks().toDart) {
            track.stop();
          }
        });
        await tester.runAsync(() async {
          final paint = Timer.periodic(
            const Duration(milliseconds: 20),
            (_) => drawing.fillRect(0, 0, 16, 16),
          );
          try {
            await video.play().toDart.timeout(const Duration(seconds: 5));
          } finally {
            paint.cancel();
          }
          video.pause();
        });
        expect(video.readyState, greaterThanOrEqualTo(2));
        Widget hero(bool paused) => Directionality(
          textDirection: TextDirection.ltr,
          child: reloadHeroVideo(
            'park',
            'https://example.invalid/park.mp4',
            privateChat: false,
            active: true,
            paused: paused,
            modeReady: true,
            fallback: const SizedBox(),
            onPlayableChanged: (_) {},
          )!,
        );
        await tester.pumpWidget(hero(true));
        await tester.pump();
        if (connected) {
          await tester.runAsync(() async {
            for (
              var i = 0;
              i < 60 && !registry.slot.isSameNode(video.parentElement);
              i++
            ) {
              final tick = Completer<void>();
              web.window.requestAnimationFrame(
                ((num _) => tick.complete()).toJS,
              );
              await tick.future;
            }
          });
        }
        expect(
          registry.slot.isSameNode(video.parentElement),
          isTrue,
          reason: 'the new Flutter slot owns this exact player',
        );
        expectOriginal(video, registry.slot);
        await tester.pumpWidget(hero(false));
        expect(video.paused, isFalse);
        expectOriginal(video, registry.slot);
        await tester.pumpWidget(const SizedBox());
      },
    );
  }

  for (final (connected, favorite) in [
    (false, false),
    (true, false),
    (false, true),
  ]) {
    testWidgets(
      'the first ${favorite ? 'favorite' : 'Home'} paint carries real clip pixels when createImageBitmap(video) rejects the decoder (connected=$connected)',
      (tester) async {
        const url = 'https://example.invalid/owner.mp4';
        final destination = favorite ? 'owner' : '/home';
        final parked = web.HTMLDivElement();
        final source = web.HTMLCanvasElement()
          ..width = 16
          ..height = 16;
        final paint = source.context2D..fillStyle = 'black'.toJS;
        final stream = source.captureStream(20);
        final video = web.HTMLVideoElement()
          ..muted = true
          ..srcObject = stream;
        web.document.body!.appendChild(parked);
        if (connected) parked.appendChild(video);
        final registry = _VideoSlotRegistry();
        registry.slot.style.cssText = 'width:32px;height:32px';
        web.document.body!.appendChild(registry.slot);
        ui_web.debugOverridePlatformViewRegistry(registry);
        final messenger = tester.binding.defaultBinaryMessenger;
        messenger.setMockMethodCallHandler(
          SystemChannels.platform_views,
          (_) async => null,
        );
        const lookup = 'hauauGuestReloadPlayer',
            waiting = 'hauauWaitForUpcomingVideo',
            accepted = 'hauauAcceptedOwnerListVideo',
            viewer = 'hauauAvatarViewer';
        final previous = {
          for (final key in [lookup, waiting, accepted, viewer])
            key: globalContext[key],
        };
        globalContext[viewer] = (() => 'owner-login'.toJS).toJS;
        globalContext[accepted] =
            ((
                  JSString viewer,
                  JSString id,
                  JSString source,
                  JSString scope,
                  JSString? preparedScope,
                ) =>
                    (viewer.toDart == 'owner-login' &&
                            id.toDart == 'owner' &&
                            source.toDart == url &&
                            scope.toDart == destination &&
                            preparedScope?.toDart ==
                                (favorite ? 'owner' : null))
                        .toJS)
                .toJS;
        globalContext[lookup] =
            ((JSString _, JSString _, JSString? _) => video).toJS;
        globalContext[waiting] =
            ((JSString _, JSString _, JSString? _) => Future.value(
              video,
            ).toJS).toJS;
        const bitmapMethod = 'createImageBitmap';
        final nativeBitmap = globalContext[bitmapMethod] as JSFunction;
        globalContext[bitmapMethod] = ((JSAny source, JSAny? options) {
          if (identical(source, video)) {
            return globalContext
                .getProperty<JSObject>('Promise'.toJS)
                .callMethod<JSPromise<web.ImageBitmap>>(
                  'reject'.toJS,
                  web.DOMException('Invalid video source', 'InvalidStateError'),
                );
          }
          return nativeBitmap.callAsFunction(web.window, source, options)
              as JSPromise<web.ImageBitmap>;
        }).toJS;
        var releases = 0;
        void Function()? cancel;
        addTearDown(() {
          cancel?.call();
          globalContext[bitmapMethod] = nativeBitmap;
          messenger.setMockMethodCallHandler(
            SystemChannels.platform_views,
            null,
          );
          ui_web.debugOverridePlatformViewRegistry(null);
          parked.remove();
          registry.slot.remove();
          for (final key in previous.keys) {
            if (previous[key] case final old?) {
              globalContext[key] = old;
            } else {
              globalContext.delete(key.toJS);
            }
          }
          for (final track in stream.getTracks().toDart) {
            track.stop();
          }
        });
        await tester.runAsync(() async {
          final drawing = Timer.periodic(
            const Duration(milliseconds: 20),
            (_) => paint.fillRect(0, 0, 16, 16),
          );
          try {
            await video.play().toDart.timeout(const Duration(seconds: 5));
            video.pause();
            await expectLater(
              web.window
                  .createImageBitmap(
                    video,
                    web.ImageBitmapOptions(resizeWidth: 16, resizeHeight: 16),
                  )
                  .toDart,
              throwsA(anything),
            );
            paint.fillStyle = '#22aa55'.toJS;
            cancel = await waitForUpcomingVideo(
              'owner',
              url,
              () => releases++,
              scope: favorite ? destination : null,
            );
          } finally {
            drawing.cancel();
          }
        });

        expect(cancel, isNotNull);
        expect(
          video.isConnected,
          connected,
          reason: 'capture restores the original DOM attachment',
        );
        expect(
          video.paused,
          isTrue,
          reason: 'capture restores the parked decoder',
        );
        expect(ownerListVideoSource('owner', scope: destination), url);
        expect(ownerListVideoSource('other', scope: destination), isNull);
        expect(releases, 0);
        // A decoded QuickTime element may temporarily lose HAVE_CURRENT_DATA
        // on a cold transfer. Its original loadeddata fired back in the list.
        var readyState = 1;
        if (!connected) {
          globalContext
              .getProperty<JSObject>('Object'.toJS)
              .callMethod<JSObject>(
                'defineProperty'.toJS,
                video,
                'readyState'.toJS,
                JSObject()
                  ..['configurable'] = true.toJS
                  ..['get'] = (() => readyState.toJS).toJS,
              );
        }
        const album = ValueKey('owner gallery original');
        Widget hero(bool videoSelected) => Directionality(
          textDirection: TextDirection.ltr,
          child: reloadHeroVideo(
            'owner',
            url,
            scope: destination,
            privateChat: false,
            active: videoSelected,
            paused: false,
            modeReady: true,
            fallback: const ColoredBox(key: album, color: Color(0xffdd0011)),
            onPlayableChanged: (_) {},
          )!,
        );
        await tester.pumpWidget(hero(true));
        expect(find.byType(RawImage), findsNothing);
        readyState = 4;
        video.dispatchEvent(web.Event('playing'));
        await tester.runAsync(() async {
          for (var i = 0; i < 60 && video.parentElement != registry.slot; i++) {
            await _browserFrame();
          }
        });
        expectOriginal(video, registry.slot);
        await tester.pump();
        expect(find.byType(RawImage), findsNothing);
        expect(releases, 1);
        await tester.pumpWidget(hero(false));
        expect(find.byKey(album), findsOneWidget);
        expect(video.paused, isTrue);
        await tester.pumpWidget(hero(true));
        expect(find.byKey(album), findsNothing);
        expect(video.parentElement!.isSameNode(registry.slot), isTrue);
        expect(video.paused, isFalse);
        await tester.pumpWidget(const SizedBox());
      },
    );
  }

  testWidgets(
    'a tapped private clip carries its own pixels onto the detail until playback presents',
    (tester) async {
      final source = web.HTMLCanvasElement()
        ..width = 16
        ..height = 16;
      final drawing = source.context2D..fillStyle = 'black'.toJS;
      final stream = source.captureStream(20);
      final video = web.HTMLVideoElement()
        ..muted = true
        ..srcObject = stream;
      final bridge = JSObject();
      final file = JSObject()
        ..['element'] = video
        ..['generation'] = '1'.toJS
        ..['url'] = 'blob:verified'.toJS;
      bridge['takeSwipe'] =
          ((JSString scope, JSString key, JSNumber proof) => file).toJS;
      bridge['ownsSwipe'] = ((JSObject element) => identical(
        element,
        video,
      )).toJS;
      bridge['releaseSwipe'] = ((JSObject element) => video.remove()).toJS;
      const name = 'hauauPrivateGalleryStart';
      final old = globalContext[name];
      globalContext[name] = bridge;
      final medium = takePresentedPrivateMedium('scope', 'video', 1)!.medium;
      final registry = _VideoSlotRegistry();
      registry.slot.style.cssText = 'height:160px;width:160px';
      ui_web.debugOverridePlatformViewRegistry(registry);
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      web.document.body!.appendChild(registry.slot);
      addTearDown(() {
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        registry.slot.remove();
        medium.dispose();
        if (old == null) {
          globalContext.delete(name.toJS);
        } else {
          globalContext[name] = old;
        }
        for (final track in stream.getTracks().toDart) {
          track.stop();
        }
      });
      await tester.runAsync(() async {
        final paint = Timer.periodic(
          const Duration(milliseconds: 20),
          (_) => drawing.fillRect(0, 0, 16, 16),
        );
        try {
          await video.play().toDart.timeout(const Duration(seconds: 5));
          video.pause();
          expect(video.isConnected, isFalse);
          expect(await medium.prepareListFrame(() => false), isFalse);
          // The parked decoder still has the old black frame. Its next
          // presentation is the selected clip's green frame.
          drawing.fillStyle = '#22aa55'.toJS;
          expect(await medium.prepareListFrame(() => true), isTrue);
          expect(video.paused, isTrue);
          expect(video.isConnected, isFalse);
        } finally {
          paint.cancel();
        }
      });
      medium.setForeground(true);
      await tester.pumpWidget(
        Directionality(
          textDirection: TextDirection.ltr,
          child: medium.surface(),
        ),
      );
      await tester.pump();
      await tester.runAsync(() async {
        for (var i = 0; i < 60 && video.parentElement != registry.slot; i++) {
          await _browserFrame();
        }
      });
      expect(find.byType(RawImage), findsNothing);
      expectOriginal(video, registry.slot);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a late Home video slot leaves the cover in charge after a photo tap',
    (tester) async {
      final cover = web.HTMLDivElement()
        ..id = 'home-start'
        ..dataset['publicAvatar'] = 'park'
        ..dataset['mediaChoice'] = 'photos';
      final video = web.HTMLVideoElement()
        ..dataset['feedReload'] = 'true'
        ..dataset['awaitingPhoto'] = '';
      cover.appendChild(video);
      final registry = _VideoSlotRegistry();
      registry.slot.style.cssText = 'height:160px;width:160px';
      web.document.body!
        ..appendChild(cover)
        ..appendChild(registry.slot);
      ui_web.debugOverridePlatformViewRegistry(registry);
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        SystemChannels.platform_views,
        (_) async => null,
      );
      const lookup = 'hauauGuestReloadPlayer';
      final previous = globalContext[lookup];
      globalContext[lookup] =
          ((JSString id, JSString url, JSString? scope) => video).toJS;
      addTearDown(() {
        if (previous != null) {
          globalContext[lookup] = previous;
        } else {
          globalContext.delete(lookup.toJS);
        }
        messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
        ui_web.debugOverridePlatformViewRegistry(null);
        registry.slot.remove();
        cover.remove();
      });
      Widget hero() => Directionality(
        textDirection: TextDirection.ltr,
        child: reloadHeroVideo(
          'park',
          'https://example.invalid/park.mp4',
          privateChat: false,
          scope: '/home',
          active: true,
          paused: true,
          modeReady: true,
          fallback: const SizedBox(),
          onPlayableChanged: (_) {},
        )!,
      );
      await tester.pumpWidget(hero());
      video.dispatchEvent(web.Event('loadeddata'));
      await tester.runAsync(() async {
        final resized = Completer<void>();
        final layout = web.ResizeObserver((() => resized.complete()).toJS)
          ..observe(registry.slot);
        try {
          await resized.future.timeout(const Duration(seconds: 5));
        } finally {
          layout.disconnect();
        }
      });
      await tester.pump();
      expect(cover.contains(video), true);
      // The preference write can acknowledge the click while the actual photo is loading.
      cover.removeAttribute('data-media-choice');
      await tester.pumpWidget(hero());
      await tester.pump();
      expect(cover.contains(video), true);
      // A user returning to the same video can transfer its original decoder again.
      registry.slot.style.width = '0px';
      video.removeAttribute('data-awaiting-photo');
      await tester.pumpWidget(hero());
      await tester.pump();
      expect(cover.contains(video), true, reason: 'zero width at first move');
      registry.slot.style.width = '160px';
      await tester.runAsync(() async {
        for (var i = 0; i < 30 && cover.contains(video); i++) {
          await _browserFrame();
        }
      });
      await tester.pump();
      expect(registry.slot.contains(video), true);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'guest reload never mounts a profile photo over a seeking decoder',
    (tester) async {
      final video = web.HTMLVideoElement()
        ..dataset['feedReload'] = 'true'
        ..dataset['guestVideoResume'] = 'true'
        ..currentTime = 3.38;
      const lookup = 'hauauGuestReloadPlayer';
      final previous = globalContext[lookup];
      globalContext[lookup] =
          ((JSString id, JSString url, JSString? scope) => video).toJS;
      addTearDown(() {
        if (previous != null) {
          globalContext[lookup] = previous;
        } else {
          globalContext.delete(lookup.toJS);
        }
      });
      const photo = ValueKey('guest profile');
      Widget hero(bool active, bool ready) => Directionality(
        textDirection: TextDirection.ltr,
        child: SizedBox.shrink(
          child: reloadHeroVideo(
            'park',
            'https://example.invalid/park.mp4',
            privateChat: false,
            active: active,
            paused: false,
            modeReady: ready,
            fallback: const SizedBox(key: photo),
            onPlayableChanged: (_) {},
          )!,
        ),
      );
      await tester.pumpWidget(hero(true, false));
      expect(find.byKey(photo, skipOffstage: false), findsNothing);
      await tester.pumpWidget(hero(true, true));
      video.dispatchEvent(web.Event('loadeddata'));
      await tester.pump();
      expect(find.byKey(photo, skipOffstage: false), findsNothing);
      expect(video.currentTime, closeTo(3.38, .035));
      await tester.pumpWidget(hero(false, true));
      expect(find.byKey(photo), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'a prepared public video cannot hide the selected photo before its view is attached',
    (tester) async {
      final oldSlot = web.HTMLDivElement();
      final video = web.HTMLVideoElement()..dataset['feedReload'] = 'true';
      oldSlot.appendChild(video);
      web.document.body!.appendChild(oldSlot);
      const lookup = 'hauauGuestReloadPlayer';
      final previous = globalContext[lookup];
      globalContext[lookup] =
          ((JSString id, JSString url, JSString? scope) => video).toJS;
      addTearDown(() {
        if (previous != null) {
          globalContext[lookup] = previous;
        } else {
          globalContext.delete(lookup.toJS);
        }
        oldSlot.remove();
      });

      const photo = ValueKey('selected photo');
      bool? playable;
      Widget hero(bool active) => Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          // The destination is still waiting for its first laid-out video slot.
          child: SizedBox.shrink(
            child: reloadHeroVideo(
              'park',
              'https://example.invalid/park.mp4',
              privateChat: false,
              scope: '/home',
              active: active,
              paused: false,
              modeReady: true,
              fallback: const SizedBox(key: photo),
              onPlayableChanged: (value) => playable = value,
            ),
          ),
        ),
      );
      await tester.pumpWidget(hero(false));
      video.dispatchEvent(web.Event('loadeddata'));
      await tester.pump();
      expect(playable, isTrue);
      expect(find.byKey(photo), findsOneWidget);
      await tester.pumpWidget(hero(true));
      expect(video.parentElement!.isSameNode(oldSlot), isTrue);
      expect(find.byKey(photo), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
