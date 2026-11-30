import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../theme/app_theme.dart';
import '../../services/localization_service.dart';
import '../custom_text_field.dart';

/// Begrüßungstext ExpansionTile
class GreetingTextExpansionTile extends StatelessWidget {
  final TextEditingController greetingController;
  final Widget? audioControl;
  final Widget? voiceOffer;
  final VoidCallback onSaveGreeting;
  final bool showSaveButton;
  final VoidCallback onChanged;
  final Widget roleDropdown;

  const GreetingTextExpansionTile({
    super.key,
    required this.greetingController,
    this.audioControl,
    this.voiceOffer,
    required this.onSaveGreeting,
    required this.showSaveButton,
    required this.onChanged,
    required this.roleDropdown,
  });

  @override
  Widget build(BuildContext context) {
    return Theme(
      data: Theme.of(context).copyWith(
        dividerColor: Colors.white24,
        listTileTheme: const ListTileThemeData(
          iconColor: AppColors.magenta, // GMBC Arrow
        ),
      ),
      child: ExpansionTile(
        initiallyExpanded: false,
        maintainState: true,
        collapsedBackgroundColor: Colors.white.withValues(alpha: 0.04),
        backgroundColor: Colors.black.withValues(alpha: 0.95),
        collapsedIconColor: AppColors.magenta, // GMBC Arrow collapsed
        iconColor: AppColors.lightBlue, // GMBC Arrow expanded
        title: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              context.read<LocalizationService>().t('greetingText'),
              style: const TextStyle(color: Colors.white),
            ),
            if (showSaveButton)
              Padding(
                padding: const EdgeInsets.only(left: 8.0),
                child: TextButton.icon(
                  style: TextButton.styleFrom(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    minimumSize: Size.zero,
                    visualDensity: VisualDensity.compact,
                  ),
                  onPressed: onSaveGreeting,
                  icon: const Icon(Icons.save_outlined, size: 14),
                  label: const Text(
                    'Speichern',
                    style: TextStyle(fontSize: 11),
                  ),
                ),
              ),
          ],
        ),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8.0, vertical: 6.0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CustomTextField(
                  suffixIcon: audioControl,
                  keyboardType: TextInputType.multiline,
                  textCapitalization: TextCapitalization.sentences,
                  label: context.read<LocalizationService>().t(
                    'avatars.details.greetingLabel',
                  ),
                  controller: greetingController,
                  hintText: context.read<LocalizationService>().t(
                    'avatars.details.greetingHint',
                  ),
                  minLines: 3,
                  maxLines: 6,
                  onChanged: (_) => onChanged(),
                ),
                ?voiceOffer,
                const SizedBox(height: 16),
                roleDropdown,
              ],
            ),
          ),
        ],
      ),
    );
  }
}
