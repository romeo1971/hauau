import 'dart:async';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/embed_community.dart';

class _Discussion {
  final feed = StreamController<int?>.broadcast();
  final panels = <String?>[];
  String? selected;
  final requests = <({String? after, Completer<Map> result})>[];
}

class _Embed extends EmbedCommunity {
  _Embed(this.discussion, String id)
    : super(
        avatarId: id,
        heading: 'Artist',
        bio: 'Biography',
        timeline: const Icon(Icons.queue_music),
        onPanel: discussion.panels.add,
      );

  final _Discussion discussion;

  @override
  Stream<int?> watchComments() => discussion.feed.stream;

  @override
  Future<Map> readComments(String? after) {
    final result = Completer<Map>();
    discussion.requests.add((after: after, result: result));
    return result.future;
  }
}

Future<_Discussion> _mount(WidgetTester tester, {String id = 'a'}) async {
  final model = _Discussion();
  addTearDown(model.feed.close);
  await tester.pumpWidget(
    ChangeNotifierProvider(
      create: (_) => LocalizationService(),
      child: MaterialApp(
        home: Scaffold(
          body: SelectionArea(
            onSelectionChanged: (value) => model.selected = value?.plainText,
            child: _Embed(model, id),
          ),
        ),
      ),
    ),
  );
  model.feed.add(2);
  await tester.pump();
  return model;
}

const _first = {
  'id': 'first',
  'displayName': 'Erin',
  'comment': 'Hello',
  'authorDeleted': true,
  'createdAt': null,
};

const _reply = {
  'id': 'second',
  'displayName': 'Robin',
  'comment': 'Hi',
  'parentCommentId': 'first',
  'replyToName': 'Erin',
  'replyToDeleted': true,
  'createdAt': 1700000000000,
};

Future<void> _open(WidgetTester tester) async {
  await tester.tap(find.byTooltip('feed.show'));
  await tester.pump();
}

void main() {
  testWidgets(
    'a compact guest frame reads only on demand and keeps both pages on return',
    (tester) async {
      tester.view.physicalSize = const Size(320, 500);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final model = await _mount(tester);
      expect(find.byIcon(Icons.queue_music), findsOneWidget);
      await tester.tap(find.text('Biography'));
      await tester.pumpAndSettle();
      expect(model.panels, ['caption']);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(model.requests, isEmpty);
      await _open(tester);
      expect(model.requests.single.after, isNull);
      await tester.tap(find.byType(CloseButton));
      await tester.pumpAndSettle();
      await _open(tester);
      model.requests.single.result.complete({
        'items': [_first],
        'next': 'first',
      });
      await tester.pumpAndSettle();
      expect(find.text('Erin · feed.deletedUser'), findsOneWidget);
      await tester.tap(find.text('timelineAd.more'));
      await tester.pump();
      expect(model.requests.last.after, 'first');
      model.requests.last.result.complete({
        'items': [_reply],
        'next': null,
      });
      await tester.pumpAndSettle();
      expect(find.text('@Erin · feed.deletedUser Hi'), findsOneWidget);
      expect(find.byType(EditableText), findsNothing);
      expect(find.byType(IconButton), findsOneWidget);
      expect(find.byType(TextButton), findsNothing);
      await tester.tap(find.byType(CloseButton));
      await tester.pumpAndSettle();
      model.feed.add(2);
      await _open(tester);
      expect(model.requests, hasLength(2));
      expect(find.text('Hello'), findsOneWidget);
      expect(find.text('@Erin · feed.deletedUser Hi'), findsOneWidget);
      expect(model.panels, [
        'caption',
        null,
        'comments',
        null,
        'comments',
        null,
        'comments',
      ]);
    },
  );

  testWidgets(
    'guests select comment text and resume reading at their last scroll position',
    (tester) async {
      final model = await _mount(tester);
      model.feed.add(30);
      await tester.pumpAndSettle();
      expect(tester.getSize(find.text('30')).height, greaterThan(0));
      await _open(tester);
      model.requests.single.result.complete({
        'items': List.generate(
          30,
          (i) => {..._first, 'id': '$i', 'comment': 'Comment $i'},
        ),
        'next': null,
      });
      await tester.pumpAndSettle();
      final text = tester.getRect(find.text('Comment 0'));
      await tester.dragFrom(
        text.centerLeft,
        Offset(text.width, 0),
        kind: PointerDeviceKind.mouse,
      );
      await tester.pumpAndSettle();
      expect(model.selected, contains('Comment'));
      await tester.drag(find.byType(ListView), const Offset(0, -340));
      await tester.pumpAndSettle();
      double offset() => tester
          .state<ScrollableState>(find.byType(Scrollable))
          .position
          .pixels;
      final before = offset();
      expect(before, greaterThan(0));
      await tester.tap(find.byType(CloseButton));
      await tester.pumpAndSettle();
      await _open(tester);
      await tester.pumpAndSettle();
      expect(offset(), before);
      expect(model.requests, hasLength(1));
    },
  );

  testWidgets(
    'visibility loss clears replies, including a late page, and rejects stale cursors',
    (tester) async {
      final model = await _mount(tester);
      await _open(tester);
      model.requests.single.result.complete({
        'items': [_first],
        'next': 'first',
      });
      await tester.pumpAndSettle();
      await tester.tap(find.text('timelineAd.more'));
      await tester.pump();
      model.feed.add(null);
      await tester.pumpAndSettle();
      expect(model.panels.last, isNull);
      expect(find.text('Hello'), findsNothing);
      expect(find.byTooltip('feed.show'), findsNothing);
      model.feed.add(2);
      await tester.pumpAndSettle();
      await _open(tester);
      expect(model.requests.last.after, isNull);
      model.requests[1].result.complete({
        'items': [_reply],
        'next': null,
      });
      model.requests.last.result.complete({'items': [], 'next': null});
      await tester.pumpAndSettle();
      expect(find.text('sharedMoments.empty'), findsOneWidget);
      expect(find.textContaining('Erin'), findsNothing);
      model.feed.add(3);
      await tester.pump();
      model.requests.last.result.completeError(
        FirebaseFunctionsException(
          code: 'permission-denied',
          message: 'Hidden',
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byTooltip('feed.show'), findsNothing);
      expect(model.panels.last, isNull);
    },
  );

  testWidgets(
    'failed reads retry and an invalidated cursor restarts at the first page',
    (tester) async {
      final model = await _mount(tester);
      await _open(tester);
      model.requests.single.result.completeError(StateError('offline'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('offer.retry'));
      await tester.pump();
      model.requests.last.result.complete({
        'items': [_first],
        'next': 'first',
      });
      await tester.pumpAndSettle();
      await tester.tap(find.text('timelineAd.more'));
      await tester.pump();
      model.requests.last.result.completeError(
        FirebaseFunctionsException(
          code: 'failed-precondition',
          message: 'Cursor removed',
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Hello'), findsNothing);
      await tester.tap(find.text('offer.retry'));
      await tester.pump();
      expect(model.requests.last.after, isNull);
      model.requests.last.result.complete({
        'items': [_first],
        'next': null,
      });
      await tester.pumpAndSettle();
      expect(find.text('Hello'), findsOneWidget);
    },
  );

  testWidgets(
    'changing the avatar discards the previous response and open panel',
    (tester) async {
      final old = await _mount(tester);
      await _open(tester);
      final current = await _mount(tester, id: 'b');
      await _open(tester);
      current.requests.single.result.complete({'items': [], 'next': null});
      old.requests.single.result.complete({
        'items': [_first],
        'next': null,
      });
      await tester.pumpAndSettle();
      expect(find.text('Hello'), findsNothing);
      expect(find.text('sharedMoments.empty'), findsOneWidget);
      expect(old.feed.hasListener, isFalse);
      expect(old.panels, ['comments', null]);
      expect(current.panels, ['comments']);
    },
  );
}
