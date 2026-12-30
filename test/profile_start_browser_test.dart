@TestOn('browser')
library;

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:ui_web' as ui;

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/web/web_helpers.dart' as app;
import 'package:web/web.dart' as web;

class _ProfileSlots extends Fake implements ui.PlatformViewRegistry {
  final views = <int, web.HTMLElement>{};

  @override
  Object getViewById(int viewId) =>
      views.putIfAbsent(viewId, () => web.HTMLDivElement());
}

void main() {
  testWidgets('the web profile releases all connected slots after layout', (
    tester,
  ) async {
    ui.debugOverridePlatformViewRegistry(_ProfileSlots());
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(
      SystemChannels.platform_views,
      (_) async => null,
    );
    final waiting = <String>{};
    final placed = <String, web.HTMLElement>{};
    var calls = 0;
    globalContext['hauauHoldProfileStart'] = ((JSString part) {
      calls++;
      waiting.add(part.toDart);
      return (() {
        expect(waiting.remove(part.toDart), isTrue);
      }).toJS;
    }).toJS;
    globalContext['hauauRenderProfilePart'] =
        ((
              web.HTMLElement slot,
              JSString part,
              JSObject state,
              JSFunction? onAction,
            ) {
              placed[part.toDart] = slot;
              if (slot.firstElementChild != null) return;
              final block = web.HTMLDivElement()
                ..style.height = part.toDart == 'personal' ? '72px' : '56px';
              slot.appendChild(block);
            })
            .toJS;
    addTearDown(() {
      messenger.setMockMethodCallHandler(SystemChannels.platform_views, null);
      ui.debugOverridePlatformViewRegistry(null);
      globalContext.delete('hauauHoldProfileStart'.toJS);
      globalContext.delete('hauauRenderProfilePart'.toJS);
    });
    await tester.pumpWidget(
      const Directionality(
        textDirection: TextDirection.ltr,
        child: Column(
          children: [
            app.BrowserProfilePart(part: 'title', data: {}, initialHeight: 56),
            app.BrowserProfilePart(
              part: 'personal',
              data: {},
              initialHeight: 32,
            ),
            app.BrowserProfilePart(
              part: 'payment',
              data: {},
              initialHeight: 56,
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(calls, 3);
    expect(placed.keys, unorderedEquals(['title', 'personal', 'payment']));
    expect(waiting, unorderedEquals(placed.keys));
    // Attach the views after Flutter's first frame, as on a warm reload.
    for (final slot in placed.values) {
      web.document.body!.appendChild(slot);
      addTearDown(() => slot.remove());
    }
    await tester.runAsync(() async {
      final painted = Completer<void>();
      web.window.requestAnimationFrame(
        ((num _) {
          web.window.requestAnimationFrame(
            ((num _) => painted.complete()).toJS,
          );
        }).toJS,
      );
      await painted.future;
    });
    await tester.pumpAndSettle();
    expect(waiting, isEmpty);
    for (final slot in placed.values) {
      expect(slot.isConnected, isTrue);
      expect(slot.clientWidth, greaterThan(0));
    }
    expect(
      tester.getSize(find.byType(app.BrowserProfilePart).at(1)).height,
      72,
    );
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
