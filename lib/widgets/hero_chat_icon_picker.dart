import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';

/// Keyboard activation follows the same selection mode as touch.
class ChatMessageActions extends StatelessWidget {
  const ChatMessageActions({
    super.key,
    required this.child,
    this.onLongPress,
    this.onTap,
  });

  final Widget child;
  final VoidCallback? onLongPress;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final activate = onTap ?? onLongPress;
    if (activate == null) return child;
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.enter, includeRepeats: false):
            activate,
        const SingleActivator(LogicalKeyboardKey.space, includeRepeats: false):
            activate,
        const SingleActivator(
          LogicalKeyboardKey.contextMenu,
          includeRepeats: false,
        ): activate,
        const SingleActivator(
          LogicalKeyboardKey.f10,
          shift: true,
          includeRepeats: false,
        ): activate,
      },
      child: Focus(
        child: Builder(
          builder: (context) => DecoratedBox(
            position: DecorationPosition.foreground,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(8),
              border: Focus.of(context).hasPrimaryFocus
                  ? Border.all(
                      color: Theme.of(context).colorScheme.primary,
                      width: 2,
                    )
                  : null,
            ),
            child: GestureDetector(
              onLongPress: onLongPress,
              onTap: onTap,
              child: child,
            ),
          ),
        ),
      ),
    );
  }
}

/// Icon-Picker Dialog für Hero Chat Highlights
/// Wird AN der Chat-Blase positioniert beim Tap
class HeroChatIconPicker extends StatefulWidget {
  final String? selectedIcon;
  final Function(String) onIconSelected;
  final VoidCallback onClose;
  final bool alignRight; // true = User (rechts), false = Avatar (links)
  final VoidCallback? onDelete; // Nachricht löschen
  final VoidCallback? onMultiDeleteStart; // Mehrere Nachrichten löschen
  const HeroChatIconPicker({
    super.key,
    this.selectedIcon,
    required this.onIconSelected,
    required this.onClose,
    required this.alignRight,
    this.onDelete,
    this.onMultiDeleteStart,
  });

  @override
  State<HeroChatIconPicker> createState() => _HeroChatIconPickerState();

  /// Zeigt den Icon-Picker Dialog AN der Blase
  static void showAtPosition(
    BuildContext context, {
    required Offset position,
    required bool alignRight,
    String? selectedIcon,
    required Function(String) onIconSelected,
    required VoidCallback onRemove,
    VoidCallback? onDelete,
    VoidCallback? onMultiDeleteStart,
  }) {
    final overlay = Overlay.of(context);
    late OverlayEntry entry;

    entry = OverlayEntry(
      builder: (context) => Stack(
        children: [
          // Tap ins Leere schließt den Dialog
          Positioned.fill(
            child: GestureDetector(
              onTap: () => entry.remove(),
              child: Container(color: Colors.transparent),
            ),
          ),
          // Icon-Picker AN der Blase positioniert
          Positioned(
            left: alignRight ? null : position.dx,
            right: alignRight
                ? MediaQuery.of(context).size.width - position.dx
                : null,
            top: position.dy,
            child: Material(
              color: Colors.transparent,
              child: HeroChatIconPicker(
                selectedIcon: selectedIcon,
                alignRight: alignRight,
                onIconSelected: (icon) {
                  onIconSelected(icon);
                  entry.remove();
                },
                onClose: () {
                  if (selectedIcon != null) {
                    onRemove();
                  }
                  entry.remove();
                },
                onDelete: onDelete != null
                    ? () {
                        onDelete();
                        entry.remove();
                      }
                    : null,
                onMultiDeleteStart: onMultiDeleteStart != null
                    ? () {
                        onMultiDeleteStart();
                        entry.remove();
                      }
                    : null,
              ),
            ),
          ),
        ],
      ),
    );

    overlay.insert(entry);
  }

  /// Zeigt den Icon-Picker zentriert über dem Chat
  static void showCentered(
    BuildContext context, {
    required bool alignRight,
    String? selectedIcon,
    required Function(String) onIconSelected,
    required VoidCallback onRemove,
    VoidCallback? onDelete,
    VoidCallback? onMultiDeleteStart,
  }) {
    showDialog<void>(
      context: context,
      useRootNavigator: false,
      barrierColor: Colors.transparent,
      builder: (dialogContext) {
        void finish(VoidCallback change) {
          if (ModalRoute.isCurrentOf(dialogContext) != true) return;
          Navigator.of(dialogContext).pop();
          if (context.mounted) change();
        }

        return Center(
          child: Material(
            color: Colors.transparent,
            child: HeroChatIconPicker(
              selectedIcon: selectedIcon,
              alignRight: alignRight,
              onIconSelected: (icon) => finish(() => onIconSelected(icon)),
              onClose: () => finish(() {
                if (selectedIcon != null) onRemove();
              }),
              onDelete: onDelete == null ? null : () => finish(onDelete),
              onMultiDeleteStart: onMultiDeleteStart == null
                  ? null
                  : () => finish(onMultiDeleteStart),
            ),
          ),
        );
      },
    );
  }
}

class _HeroChatIconPickerState extends State<HeroChatIconPicker> {
  bool _showDeleteConfirm = false;

  static const List<String> _icons = [
    '🐣',
    '🔥',
    '🍻',
    '🌈',
    '🍀',
    '❤️',
    '😂',
    '😱',
    '💪',
    '👍',
    '🥰',
    '🥳',
    '😘',
    '🖖',
    '😢',
    '😡',
    '🤯',
    '🤮',
    '🫶',
    '🙌',
    '👏',
    '😎',
    '🤪',
    '🤓',
  ];

  @override
  Widget build(BuildContext context) {
    return Container(
      constraints: const BoxConstraints(maxWidth: 240),
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.85),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(
          color: Colors.white.withValues(alpha: 0.2),
          width: 1,
        ),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.4),
            blurRadius: 16,
            offset: const Offset(0, -2),
          ),
        ],
      ),
      child: Material(
        type: MaterialType.transparency,
        child: SingleChildScrollView(
          primary: false,
          child: _showDeleteConfirm
              ? _buildDeleteConfirm()
              : _buildIconPicker(),
        ),
      ),
    );
  }

  Widget _buildIconPicker() {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        // Icons Grid (kompakter)
        Wrap(
          spacing: 4,
          runSpacing: 4,
          alignment: WrapAlignment.center,
          children: _icons.map((icon) => _buildIconButton(icon)).toList(),
        ),
        // Remove Button (wenn Icon bereits gesetzt)
        if (widget.selectedIcon != null) ...[
          const SizedBox(height: 6),
          _buildRemoveButton(),
        ],
        // Delete Button (Nachricht löschen)
        if (widget.onDelete != null) ...[
          const SizedBox(height: 6),
          _buildDeleteButton(),
        ],
        // Multi-Delete Button (Mehrere Nachrichten löschen)
        if (widget.onMultiDeleteStart != null) ...[
          const SizedBox(height: 6),
          _buildMultiDeleteButton(),
        ],
      ],
    );
  }

  Widget _buildDeleteConfirm() {
    final loc = context.watch<LocalizationService>();
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          loc.t('chat.delete'),
          style: const TextStyle(
            color: Colors.white,
            fontSize: 16,
            fontWeight: FontWeight.w600,
          ),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 8),
        Text(
          loc.t('chat.deleteWarning', params: const {'count': '1'}),
          style: const TextStyle(color: Colors.white70, fontSize: 12),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: InkWell(
                autofocus: true,
                focusColor: Colors.white30,
                onTap: () => setState(() => _showDeleteConfirm = false),
                child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    loc.t('buttons.cancel'),
                    style: const TextStyle(color: Colors.white70, fontSize: 13),
                    textAlign: TextAlign.center,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: InkWell(
                focusColor: Colors.white30,
                onTap: () {
                  if (widget.onDelete != null) widget.onDelete!();
                },
                child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  decoration: BoxDecoration(
                    color: Colors.red.withValues(alpha: 0.3),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(
                      color: Colors.red.withValues(alpha: 0.6),
                    ),
                  ),
                  child: Text(
                    loc.t('avatars.details.delete'),
                    style: const TextStyle(
                      color: Colors.red,
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                    textAlign: TextAlign.center,
                  ),
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildIconButton(String icon) {
    final isSelected = widget.selectedIcon == icon;
    return InkWell(
      autofocus: icon == _icons.first,
      focusColor: Colors.white30,
      onTap: () => widget.onIconSelected(icon),
      child: Container(
        width: 34,
        height: 34,
        decoration: BoxDecoration(
          color: isSelected
              ? Colors.white.withValues(alpha: 0.2)
              : Colors.transparent,
          borderRadius: BorderRadius.circular(6),
          border: isSelected
              ? Border.all(
                  color: Colors.white.withValues(alpha: 0.5),
                  width: 1.5,
                )
              : null,
        ),
        child: Center(child: Text(icon, style: const TextStyle(fontSize: 20))),
      ),
    );
  }

  Widget _buildRemoveButton() {
    return InkWell(
      focusColor: Colors.white30,
      onTap: widget.onClose,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 8),
        decoration: BoxDecoration(
          color: Colors.red.withValues(alpha: 0.2),
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: Colors.red.withValues(alpha: 0.4),
            width: 1,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.close, color: Colors.red, size: 14),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                context.watch<LocalizationService>().t('chat.clearSelection'),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: Colors.red,
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildDeleteButton() {
    return InkWell(
      focusColor: Colors.white30,
      onTap: () => setState(() => _showDeleteConfirm = true),
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 8),
        decoration: BoxDecoration(
          color: Colors.red.withValues(alpha: 0.3),
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: Colors.red.withValues(alpha: 0.6),
            width: 1,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.delete_outline, color: Colors.red, size: 14),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                context.watch<LocalizationService>().t('chat.delete'),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: Colors.red,
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMultiDeleteButton() {
    return InkWell(
      focusColor: Colors.white30,
      onTap: widget.onMultiDeleteStart,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 8),
        decoration: BoxDecoration(
          color: Colors.orange.withValues(alpha: 0.2),
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: Colors.orange.withValues(alpha: 0.5),
            width: 1,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.checklist, color: Colors.orange, size: 14),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                context.watch<LocalizationService>().t('chat.deleteMany'),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: Colors.orange,
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
