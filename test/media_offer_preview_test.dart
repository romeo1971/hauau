@TestOn('vm')
library;

import 'dart:async';
import 'package:cloud_functions_platform_interface/cloud_functions_platform_interface.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/widgets/media/timeline_media_overlay.dart';

class PreviewFunctions extends FirebaseFunctionsPlatform {
  PreviewFunctions() : super(null, 'us-central1');
  final requests = <Map>[];
  late Completer<dynamic> result;

  @override
  FirebaseFunctionsPlatform delegateFor({
    FirebaseApp? app,
    required String region,
  }) => this;

  @override
  HttpsCallablePlatform httpsCallable(
    String? origin,
    String name,
    HttpsCallableOptions options,
  ) {
    expect(name, 'getMediaOfferPreview');
    return PreviewCall(this, options);
  }
}

class PreviewCall extends HttpsCallablePlatform {
  PreviewCall(this.backend, HttpsCallableOptions options)
    : super(backend, null, 'getMediaOfferPreview', options, null);
  final PreviewFunctions backend;

  @override
  Future<dynamic> call([dynamic parameters]) {
    backend.requests.add(parameters as Map);
    return backend.result.future;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  final backend = PreviewFunctions();
  FirebaseFunctionsPlatform.instance = backend;
  setUpAll(() => Firebase.initializeApp());
  const occurrence = {'playlistId': 'p', 'itemId': 'i'};
  for (final type in [AvatarMediaType.audio, AvatarMediaType.video]) {
    testWidgets('${type.name} requests one typed preview only when opened', (
      tester,
    ) async {
      backend.requests.clear();
      backend.result = Completer<dynamic>();
      final media = AvatarMedia(
        id: 'old-id',
        firestoreDocumentId: 'actual-id',
        avatarId: 'a',
        type: type,
        url: '',
        price: 3,
        createdAt: 1,
      );
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MediaOfferPreviewButton(media: media, occurrence: occurrence),
          ),
        ),
      );
      expect(backend.requests, isEmpty);
      await tester.tap(find.byTooltip('Vorschau öffnen'));
      await tester.pump();
      expect(backend.requests.single, containsPair('documentId', 'actual-id'));
      expect(backend.requests.single, containsPair('mediaType', type.name));
      expect(backend.requests.single, containsPair('itemId', 'i'));
      expect(find.byType(TimelineMediaOverlay), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 300));
      expect(backend.requests.length, 1);
      await tester.tap(find.byIcon(Icons.close));
      await tester.pumpAndSettle();
      backend.result.complete({'url': 'https://preview.invalid/clip'});
      await tester.pump();
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets(
    'audio controls return from a version-checked preview on a phone',
    (tester) async {
      tester.view.physicalSize = const Size(360, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final media = AvatarMedia(
        id: 'sample',
        avatarId: 'a',
        type: AvatarMediaType.audio,
        url: '',
        price: 3,
        createdAt: 1,
      );
      backend.requests.clear();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MediaOfferPreviewButton(media: media, occurrence: occurrence),
          ),
        ),
      );
      for (final reopen in [false, true]) {
        backend.result = Completer<dynamic>();
        await tester.tap(find.byTooltip('Vorschau öffnen'));
        await tester.pump();
        expect(
          backend.requests.last['knownVersion'],
          reopen ? 'sample-v1' : null,
        );
        backend.result.complete(
          reopen
              ? {'version': 'sample-v1', 'unchanged': true}
              : {'version': 'sample-v1', 'url': 'data:audio/mpeg;base64,SUQz'},
        );
        await tester.pumpAndSettle();
        expect(find.byIcon(Icons.play_arrow), findsOneWidget);
        expect(find.byIcon(Icons.music_note), findsOneWidget);
        expect(find.text('Vorschau erneut laden'), findsNothing);
        expect(tester.takeException(), isNull);
        await tester.tap(find.byIcon(Icons.close));
        await tester.pumpAndSettle();
      }
      expect(backend.requests.length, 2);
    },
  );
}
