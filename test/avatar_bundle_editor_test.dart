import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/avatar_bundle_editor.dart';
import 'package:sunriza26/services/avatar_bundle_service.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/media_rights.dart';

class _Labels extends LocalizationService {
  @override
  String t(String key, {Map<String, String>? params}) => key.split('.').last;
}

class _Service extends AvatarBundleService {
  _Service() : super('avatar');
  int reads = 0;
  final existing = <AvatarBundle>[];
  final saved = <AvatarBundle>[];
  @override
  String get currentUid => 'seller';
  @override
  String newId() => 'new';
  @override
  Future<BundleCatalog> load({
    String? after,
    String? mediaType,
    String? id,
    List<BundleEntry> selected = const [],
  }) async {
    reads++;
    const one = BundleFile(('audio', '01'), 'First song', '1', 'free');
    const two = BundleFile(('image', '02'), 'Cover art', '2', 'paid');
    return (
      maxFiles: 120,
      next: null,
      bundles: [...existing],
      files: {
        if (mediaType == 'audio' || existing.isNotEmpty) one.key: one,
        if (mediaType == 'image' || existing.isNotEmpty) two.key: two,
      },
    );
  }

  @override
  Future<int> save(
    AvatarBundle bundle,
    Map<BundleFileKey, MediaRights> proofs,
  ) async {
    saved.add(bundle);
    return bundle.revision + 1;
  }
}

void main() {
  testWidgets(
    'a legacy bundle shows its old currency and requires an explicit new choice before saving',
    (tester) async {
      final service = _Service()
        ..existing.add(
          AvatarBundle('old', 1, 'Altes Paket', 3, 'CHF', null, [
            BundleEntry(('audio', '01'), '1', false),
            BundleEntry(('image', '02'), '2', false),
          ]),
        );
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>.value(
          value: _Labels(),
          child: MaterialApp(home: AvatarBundleEditor(service: service)),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Altes Paket'));
      await tester.pumpAndSettle();
      final save = find.widgetWithText(FilledButton, 'saveTooltip');
      final select = find.byType(DropdownButton<String>);
      expect(tester.widget<FilledButton>(save).onPressed, isNull);
      expect(
        (tester.widget<DropdownButton<String>>(select).hint as Text).data,
        'CHF',
      );
      await tester.tap(select);
      await tester.pumpAndSettle();
      await tester.tap(find.text(r'$').last);
      await tester.pumpAndSettle();
      expect(tester.widget<FilledButton>(save).onPressed, isNotNull);
      expect(service.saved, isEmpty);
      expect(service.existing.single.currency, 'CHF');
    },
  );
  testWidgets(
    'a seller selects existing files, saves an exclusive item and reopens without another read',
    (tester) async {
      tester.view.physicalSize = const Size(430, 780);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final service = _Service();
      await tester.pumpWidget(
        ChangeNotifierProvider<LocalizationService>.value(
          value: _Labels(),
          child: MaterialApp(home: AvatarBundleEditor(service: service)),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('add'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'Live set');
      await tester.enterText(find.byType(TextField).at(1), '0');
      await tester.tap(find.text('addFiles'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('First song'));
      await tester.pump();
      await tester.tap(find.byTooltip('image'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cover art'));
      await tester.pump();
      expect(find.text('2 / 120'), findsOneWidget);
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('only').first);
      await tester.pump();
      final handles = find.byIcon(Icons.drag_handle);
      final start = tester.getCenter(handles.last);
      final finish = tester.getCenter(handles.first) - const Offset(0, 40);
      await tester.timedDragFrom(
        start,
        finish - start,
        const Duration(milliseconds: 600),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('saveTooltip'));
      await tester.pumpAndSettle();
      expect(service.saved.single.entries.map((e) => e.key.$2), ['02', '01']);
      expect(service.saved.single.entries.last.only, isTrue);
      expect(service.saved.single.price, 0);
      await tester.tap(find.text('Live set'));
      await tester.pumpAndSettle();
      expect(
        tester.widget<TextField>(find.byType(TextField).first).controller!.text,
        'Live set',
      );
      expect(tester.widget<Checkbox>(find.byType(Checkbox).last).value, isTrue);
      expect(service.reads, 3);
      expect(tester.takeException(), isNull);
    },
  );
}
