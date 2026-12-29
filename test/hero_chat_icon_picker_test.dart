import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:sunriza26/screens/avatar_chat_screen.dart' show ChatMessage;
import 'package:sunriza26/services/localization_service.dart';
import 'package:sunriza26/widgets/chat_bubbles/avatar_message_bubble.dart';
import 'package:sunriza26/widgets/chat_bubbles/user_message_bubble.dart';
import 'package:sunriza26/widgets/hero_chat_icon_picker.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final loc = LocalizationService();
  setUpAll(() => loc.useLanguageCode('te'));
  tearDownAll(loc.dispose);

  testWidgets('keyboard opens, cancels and confirms the focused message only', (
    tester,
  ) async {
    final user = ChatMessage(
      messageId: 'u',
      text: 'Hi',
      isUser: true,
      highlightIcon: '🔥',
    );
    final avatar = ChatMessage(messageId: 'a', text: 'Hi!', isUser: false);
    final changes = <String?>[];
    final deleted = <ChatMessage>[];
    final selected = <String>[];
    var selecting = false;
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: loc,
        child: MaterialApp(
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, update) => Column(
                children: [
                  UserMessageBubble(
                    message: user,
                    onIconChanged: (_, icon) => changes.add(icon),
                    onDelete: deleted.add,
                    onMultiDeleteStart: () => update(() => selecting = true),
                    isMultiDeleteMode: selecting,
                    onSelectionToggle: selected.add,
                  ),
                  AvatarMessageBubble(
                    message: avatar,
                    onIconChanged: (_, icon) => changes.add(icon),
                    onDelete: deleted.add,
                    isMultiDeleteMode: selecting,
                    onSelectionToggle: selected.add,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    Future<void> key(LogicalKeyboardKey key) async {
      await tester.sendKeyEvent(key);
      await tester.pumpAndSettle();
    }

    await key(LogicalKeyboardKey.tab);
    await key(LogicalKeyboardKey.contextMenu);
    expect(find.byType(HeroChatIconPicker), findsOneWidget);
    await key(LogicalKeyboardKey.escape);
    expect(find.byType(HeroChatIconPicker), findsNothing);
    expect(changes, isEmpty);
    await key(LogicalKeyboardKey.enter);
    await key(LogicalKeyboardKey.enter);
    expect(changes, ['🐣']);
    await key(LogicalKeyboardKey.tab);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await key(LogicalKeyboardKey.f10);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    expect(find.byType(HeroChatIconPicker), findsOneWidget);
    // The avatar has no selected icon. Its last action is Delete.
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await key(LogicalKeyboardKey.tab);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await key(LogicalKeyboardKey.enter);
    expect(find.text(loc.t('buttons.cancel')), findsOneWidget);
    expect(deleted, isEmpty);
    await key(LogicalKeyboardKey.tab);
    await key(LogicalKeyboardKey.enter);
    expect(deleted, [avatar]);
    await tester.longPress(find.text(user.text));
    await tester.pumpAndSettle();
    await tester.tap(find.text(loc.t('chat.deleteMany')));
    await tester.pumpAndSettle();
    await key(LogicalKeyboardKey.space);
    expect(selected, [avatar.messageId]);
    await tester.tap(find.text(user.text));
    expect(selected, [avatar.messageId, user.messageId]);
    expect(find.byType(HeroChatIconPicker), findsNothing);
  });

  testWidgets(
    'long chat labels wrap and only a confirmed deletion removes a message',
    (tester) async {
      expect(loc.activeCode, 'te');
      await tester.binding.setSurfaceSize(const Size(320, 360));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      var deletions = 0, selections = 0, removals = 0;
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: loc,
          child: MaterialApp(
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(
                context,
              ).copyWith(textScaler: TextScaler.linear(1.8)),
              child: child!,
            ),
            home: Scaffold(
              body: Builder(
                builder: (context) => IconButton(
                  icon: const Icon(Icons.more_vert),
                  onPressed: () => HeroChatIconPicker.showCentered(
                    context,
                    alignRight: true,
                    selectedIcon: '🔥',
                    onIconSelected: (_) {},
                    onRemove: () => removals++,
                    onDelete: () => deletions++,
                    onMultiDeleteStart: () => selections++,
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      Future<void> tap(Finder target) async {
        await tester.ensureVisible(target);
        await tester.pumpAndSettle();
        await tester.tap(target);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      }

      final open = find.byIcon(Icons.more_vert);
      final delete = find.text(loc.t('chat.delete'));
      await tap(open);
      await tap(delete);
      expect(
        find.text(loc.t('chat.deleteWarning', params: const {'count': '1'})),
        findsOneWidget,
      );
      await tap(find.text(loc.t('buttons.cancel')));
      expect(deletions, 0);
      await tap(find.text(loc.t('chat.deleteMany')));
      expect(selections, 1);
      expect(deletions, 0);
      await tap(open);
      await tap(find.text(loc.t('chat.clearSelection')));
      expect(removals, 1);
      await tap(open);
      await tap(delete);
      await tap(find.text(loc.t('avatars.details.delete')));
      expect(deletions, 1);
      expect(find.byType(HeroChatIconPicker), findsNothing);
    },
  );
}
