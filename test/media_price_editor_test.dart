import 'dart:async';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/services/media_purchase_service.dart';
import 'package:sunriza26/widgets/media_price_editor.dart';
import 'package:sunriza26/widgets/custom_price_field.dart';
import 'package:sunriza26/widgets/media_credit_loss_dialog.dart';

const standard = {'enabled': true, 'price': 4.0, 'currency': 'EUR'};
const own = {'price': 2.0, 'currency': 'USD'};

// Short, stable labels keep the interaction tests independent of platform assets.
class _TestLabels extends LocalizationService {
  @override
  String t(String key, {Map<String, String>? params}) => key.split('.').last;
}

// The badge opens the production dialog. Audio mounts the same inline editor.
class Fixture {
  Fixture(this.type, this.data, {this.global = standard});

  final AvatarMediaType type;
  final Map<String, dynamic> data;
  final Map<String, dynamic> global;
  final writes = <Map<String, dynamic>>[];
  final draft = MediaPriceDraft();
  Future<bool> Function()? result;

  Future<void> mount(WidgetTester tester, {LocalizationService? labels}) async {
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: labels ?? _TestLabels(),
        child: MaterialApp(
          theme: ThemeData.dark(),
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, refreshGallery) {
                AvatarMedia current() =>
                    AvatarMedia.fromMap({'type': type.name, ...data});
                Future<bool> save(Map<String, dynamic> changes) async {
                  writes.add(changes);
                  if (result != null && !await result!()) return false;
                  refreshGallery(() => data.addAll(changes));
                  return true;
                }

                if (type == AvatarMediaType.audio) {
                  return Center(
                    child: SizedBox(
                      width: 328,
                      child: MediaPriceEditor(
                        media: current(),
                        standard: global,
                        draft: draft,
                        onSave: save,
                      ),
                    ),
                  );
                }
                return Center(
                  child: MediaPriceBadge(
                    price: current().resolvePrice(global),
                    onPressed: () {
                      showDialog<void>(
                        context: context,
                        builder: (context) => StatefulBuilder(
                          builder: (context, refreshDialog) => MediaPriceDialog(
                            media: current(),
                            standard: global,
                            draft: draft,
                            preview: const ColoredBox(color: Colors.blueGrey),
                            onSave: (changes) async {
                              final ok = await save(changes);
                              if (ok) refreshDialog(() {});
                              return ok;
                            },
                          ),
                        ),
                      );
                    },
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
    if (type != AvatarMediaType.audio) {
      await tester.tap(find.byType(MediaPriceBadge));
      await tester.pumpAndSettle();
    }
  }
}

Future<void> edit(WidgetTester tester) async {
  await tester.tap(find.byIcon(Icons.edit_outlined));
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Finder get cashPriceField => find.descendant(
  of: find.byType(CustomPriceField),
  matching: find.byType(TextField),
);

String field(WidgetTester tester) =>
    tester.widget<TextField>(cashPriceField).controller!.text;

Finder get switchPrice => find.descendant(
  of: find.byType(InkWell),
  matching: find.byIcon(Icons.swap_horiz),
);

void main() {
  test('credit coverage failure shows the localized buyer message', () {
    final error = FirebaseFunctionsException(
      code: 'failed-precondition',
      details: const {'reason': 'credit_sale_unavailable'},
      message: 'server fallback',
    );
    expect(mediaPurchaseError(error, _TestLabels()), 'creditsUnavailable');
  });

  test('the seller minimum only produces a loss from 1 through 6 credits', () {
    for (final price in [null, 0, 1, 6, 7, 8]) {
      expect(creditSaleLosesMoney(price), price == 1 || price == 6);
    }
  });

  testWidgets(
    'a free file reactivates a low euro price only after explicit consent',
    (tester) async {
      final fixture = Fixture(AvatarMediaType.audio, {
        'isFree': true,
        'price': 0.01,
        'currency': 'EUR',
      });
      await fixture.mount(tester);
      await tap(tester, find.text('free'));
      await tap(tester, find.text('cancel'));
      expect(fixture.writes, isEmpty);
      await tap(tester, find.text('free'));
      await tap(tester, find.text('acceptLoss'));
      expect(fixture.writes, [
        {'isFree': false},
      ]);
      expect(fixture.data['price'], .01);
    },
  );

  for (final type in AvatarMediaType.values) {
    testWidgets(
      'release metadata can be revised independently of the $type price',
      (tester) async {
        final fixture = Fixture(type, {...own, 'releaseDate': '2020-04-03'});
        await fixture.mount(tester);
        final actions = find.byIcon(Icons.more_horiz);
        await tap(tester, actions);
        await tap(tester, find.byType(CheckedPopupMenuItem<String>));
        expect(fixture.writes.single, {'explicitContent': true});
        await tap(tester, actions);
        expect(
          tester
              .widget<CheckedPopupMenuItem<String>>(
                find.byType(CheckedPopupMenuItem<String>),
              )
              .checked,
          isTrue,
        );
        await tap(tester, find.text('date · 2020-04-03'));
        await tap(tester, find.text('4').last);
        await tap(tester, find.text('OK'));
        expect(fixture.writes.last, {'releaseDate': '2020-04-04'});
        await tap(tester, actions);
        await tap(tester, find.text('Delete · date'));
        expect(fixture.writes.last, {'releaseDate': null});
        expect(fixture.data['price'], own['price']);
        expect(fixture.data['currency'], own['currency']);
        expect(tester.takeException(), isNull);
      },
    );
  }
  testWidgets(
    'audio compares the inactive global price and keeps the individual draft',
    (tester) async {
      final fixture = Fixture(
        AvatarMediaType.audio,
        {...own},
        global: {...standard, 'enabled': false},
      );
      await fixture.mount(tester);
      await edit(tester);
      await tester.enterText(cashPriceField, '3,25');
      await tap(tester, switchPrice);
      expect(field(tester), '4,00');
      expect(
        tester
            .widget<IconButton>(find.widgetWithIcon(IconButton, Icons.check))
            .onPressed,
        isNull,
      );
      expect(find.textContaining('enableHint'), findsOneWidget);
      await tap(tester, switchPrice);
      expect(field(tester), '3,25');
      expect(fixture.writes, isEmpty);
    },
  );

  testWidgets(
    'a legacy price stays in yen until its owner chooses a supported currency',
    (tester) async {
      final fixture = Fixture(AvatarMediaType.audio, {
        'price': 3.0,
        'currency': 'JPY',
      });
      await fixture.mount(tester);
      await edit(tester);
      final save = find.widgetWithIcon(IconButton, Icons.check);
      final selector = find.byType(DropdownButton<String>);
      final old = tester.widget<DropdownButton<String>>(selector);
      expect(old.value, isNull);
      expect((old.hint as Text).data, '¥');
      expect(old.items!.map((i) => i.value), ['€', r'$']);
      expect(tester.widget<IconButton>(save).onPressed, isNull);
      expect(fixture.writes, isEmpty);
      await tap(tester, selector);
      await tap(tester, find.text(r'$').last);
      await tap(tester, save);
      expect(fixture.data['currency'], r'$');
      expect(fixture.data['price'], 3.0);
    },
  );

  for (final (currency, cash, credits) in [('€', 0.29, 19), (r'$', 3.0, 4)]) {
    testWidgets(
      'owner sets, reopens and removes the credit price of a $currency offer',
      (tester) async {
        final fixture = Fixture(AvatarMediaType.audio, {
          'price': cash,
          'currency': currency,
        });
        await fixture.mount(tester);
        await edit(tester);
        expect(find.byType(TextFormField), findsNothing);
        expect(find.text('commission'), findsOneWidget);
        await tap(tester, find.byTooltip('creditAmount'));
        expect(find.text('commission'), findsOneWidget);
        final alternate = find.descendant(
          of: find.byType(TextFormField),
          matching: find.byType(TextField),
        );
        final confirm = find.byTooltip('saveTooltip');
        await tester.enterText(alternate, '0');
        await tester.pump();
        expect(
          tester
              .widget<IconButton>(find.widgetWithIcon(IconButton, Icons.check))
              .onPressed,
          isNull,
        );
        await tester.enterText(alternate, credits.toString());
        await tester.pump();
        await tap(tester, find.byTooltip('creditAmount'));
        expect(alternate, findsNothing);
        expect(find.text('commission'), findsOneWidget);
        await tap(tester, find.byTooltip('creditAmount'));
        expect(
          tester.widget<TextField>(alternate).controller!.text,
          credits.toString(),
        );
        await tap(tester, confirm);
        if (credits < 7) {
          expect(fixture.writes, isEmpty);
          await tap(tester, find.text('cancel'));
          expect(fixture.writes, isEmpty);
          expect(
            tester.widget<TextField>(alternate).controller!.text,
            credits.toString(),
          );
          await tap(tester, confirm);
          await tap(tester, find.text('acceptLoss'));
        }
        expect(fixture.data['creditPriceEurCents'], credits);
        expect(fixture.data['price'], cash);
        await edit(tester);
        await tap(tester, find.byTooltip('creditAmount'));
        expect(
          tester.widget<TextField>(alternate).controller!.text,
          credits.toString(),
        );
        await tester.enterText(alternate, '');
        await tester.pump();
        await tap(tester, confirm);
        expect(fixture.data['creditPriceEurCents'], isNull);
        expect(fixture.data['price'], cash);
      },
    );
  }

  for (final type in AvatarMediaType.values) {
    testWidgets(
      '${type.name} rejects overflow and saves all zero forms as an editable zero',
      (tester) async {
        final fixture = Fixture(type, {...own});
        await fixture.mount(tester);
        await edit(tester);
        final confirm = find.widgetWithIcon(IconButton, Icons.check);
        final input = cashPriceField;
        await tester.enterText(input, '90071992547410');
        await tester.pump();
        expect(tester.widget<IconButton>(confirm).onPressed, isNull);
        expect(find.text('enterAmount'), findsOneWidget);
        await tap(tester, confirm);
        expect(fixture.writes, isEmpty);
        await tap(tester, switchPrice);
        expect(field(tester), '4,00');
        expect(tester.widget<IconButton>(confirm).onPressed, isNotNull);
        expect(find.text('enterAmount'), findsNothing);
        await tap(tester, switchPrice);
        expect(tester.widget<IconButton>(confirm).onPressed, isNull);
        await tap(tester, find.byTooltip('cancel'));
        expect(fixture.writes, isEmpty);
        expect(fixture.data, own);

        for (final zero in ['', ',', '.', '0', '0,00']) {
          await edit(tester);
          expect(field(tester), fixture.writes.isEmpty ? '2,00' : '0,00');
          await tester.enterText(input, zero);
          await tester.pump();
          expect(find.text('enterAmount'), findsNothing);
          expect(tester.widget<IconButton>(confirm).onPressed, isNotNull);
          await tap(tester, confirm);
          expect(fixture.writes.last, {
            'useGlobalPrice': false,
            'price': 0.0,
            'currency': r'$',
          });
          expect(find.text('free'), findsOneWidget);
          expect(find.text('paid'), findsNothing);
        }
        await edit(tester);
        expect(field(tester), '0,00');
        await tap(tester, find.byTooltip('cancel'));
        expect(fixture.writes, hasLength(5));
      },
    );

    testWidgets(
      '${type.name} compares both sources, cancels and saves the selected source',
      (tester) async {
        final fixture = Fixture(type, {...own, 'useGlobalPrice': true});
        await fixture.mount(tester);
        await edit(tester);
        expect(field(tester), '4,00');
        expect(find.text('switch'), findsOneWidget);
        expect(find.text('discard'), findsNothing);
        expect(find.text('save'), findsNothing);
        expect(find.byTooltip('cancel'), findsOneWidget);
        expect(find.byTooltip('saveTooltip'), findsOneWidget);
        await tap(tester, switchPrice);
        expect(field(tester), '2,00');
        await tester.enterText(cashPriceField, '3.259');
        expect(field(tester), '3,25');
        await tap(tester, find.byTooltip('cancel'));
        expect(fixture.writes, isEmpty);
        await edit(tester);
        await tap(tester, switchPrice);
        expect(field(tester), '2,00');
        await tester.enterText(cashPriceField, '3,25');
        await tap(tester, find.byTooltip('saveTooltip'));
        expect(fixture.writes.single, {
          'price': 3.25,
          'currency': r'$',
          'useGlobalPrice': false,
        });
        await edit(tester);
        await tap(tester, switchPrice);
        expect(field(tester), '4,00');
        await tap(tester, find.byTooltip('saveTooltip'));
        expect(fixture.writes.last, {'useGlobalPrice': true});
        expect(fixture.data['price'], 3.25);
        expect(fixture.data['currency'], r'$');
        await tap(tester, find.text('paid'));
        expect(fixture.writes.last, {'isFree': true});
        await tap(
          tester,
          find.descendant(
            of: find.byType(MediaPriceEditor),
            matching: find.text('free'),
          ),
        );
        expect(fixture.writes.last, {'isFree': false});
        expect(fixture.data['useGlobalPrice'], true);
      },
    );
  }

  testWidgets(
    'first document price on a narrow screen with disabled global price',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 420);
      addTearDown(tester.view.reset);
      final fixture = Fixture(
        AvatarMediaType.document,
        {},
        global: {...standard, 'enabled': false},
      );
      await fixture.mount(tester);
      await edit(tester);
      expect(field(tester), isEmpty);
      expect(find.byIcon(Icons.swap_horiz), findsNothing);
      expect(find.textContaining('enableHint'), findsOneWidget);
      expect(find.text('enterAmount'), findsNothing);
      await tester.enterText(cashPriceField, '0');
      await tester.pump();
      expect(find.text('enterAmount'), findsNothing);
      await tap(tester, find.byTooltip('saveTooltip'));
      expect(fixture.writes.single, {
        'price': 0.0,
        'currency': '€',
        'useGlobalPrice': false,
      });
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'changing only the currency turns the displayed global price into an individual price',
    (tester) async {
      final fixture = Fixture(AvatarMediaType.video, {});
      await fixture.mount(tester);
      await edit(tester);
      await tap(tester, find.byType(DropdownButton<String>));
      await tap(tester, find.text(r'$').last);
      expect(field(tester), '4,00');
      await tap(tester, find.byTooltip('saveTooltip'));
      expect(fixture.writes.single, {
        'useGlobalPrice': false,
        'price': 4.0,
        'currency': r'$',
      });
    },
  );

  testWidgets('a zero global price can be selected with no individual amount', (
    tester,
  ) async {
    final fixture = Fixture(
      AvatarMediaType.audio,
      {},
      global: {...standard, 'price': 0.0},
    );
    await fixture.mount(tester);
    await edit(tester);
    await tap(tester, switchPrice);
    expect(field(tester), isEmpty);
    expect(find.text('enterAmount'), findsNothing);
    await tap(tester, switchPrice);
    await tap(tester, find.byTooltip('saveTooltip'));
    expect(fixture.writes.single, {'useGlobalPrice': true});
    expect(find.text('free'), findsOneWidget);
    expect(find.byIcon(Icons.edit_outlined), findsOneWidget);
  });

  testWidgets(
    'editing an inherited amount creates an override and failed writes can retry',
    (tester) async {
      final fixture = Fixture(AvatarMediaType.image, {});
      await fixture.mount(tester);
      await edit(tester);
      await tester.enterText(cashPriceField, '1,20');
      final completion = Completer<bool>();
      fixture.result = () => completion.future;
      final confirm = find.byTooltip('saveTooltip');
      await tester.tap(confirm);
      await tester.tap(confirm);
      await tester.pump();
      expect(fixture.writes, hasLength(1));
      expect(tester.widget<TextField>(cashPriceField).readOnly, isTrue);
      expect(
        tester
            .widget<IconButton>(
              find.widgetWithIcon(IconButton, Icons.close).first,
            )
            .onPressed,
        isNull,
      );
      await tester.binding.handlePopRoute();
      await tester.pump();
      expect(find.byType(MediaPriceDialog), findsOneWidget);
      completion.complete(false);
      await tester.pumpAndSettle();
      expect(field(tester), '1,20');
      fixture.result = null;
      await tap(tester, confirm);
      expect(fixture.writes, hasLength(2));
      expect(fixture.writes.last, {
        'price': 1.2,
        'currency': '€',
        'useGlobalPrice': false,
      });
    },
  );
}
