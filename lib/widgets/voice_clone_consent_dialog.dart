import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/avatar_training_service.dart';
import '../services/localization_service.dart';

class VoiceCloneConsentDialog extends StatefulWidget {
  const VoiceCloneConsentDialog({super.key, required this.sampleName});

  static const version = 'own-voice-v1';
  final String sampleName;

  @override
  State<VoiceCloneConsentDialog> createState() =>
      _VoiceCloneConsentDialogState();
}

class _VoiceCloneConsentDialogState extends State<VoiceCloneConsentDialog> {
  bool accepted = false;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return AlertDialog(
      scrollable: true,
      title: Text(loc.t('avatars.details.cloneVoiceButton')),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(widget.sampleName),
          Text(
            "${AvatarTrainingService.voiceCloneCredits} ${loc.t('campaignShop.creditUnit')}",
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            value: accepted,
            onChanged: (value) => setState(() => accepted = value == true),
            title: Text(loc.t('training.ownVoiceConsent')),
          ),
          Wrap(
            children: [
              TextButton(
                onPressed: () => Navigator.pushNamed(context, '/legal-terms'),
                child: Text(loc.t('terms')),
              ),
              TextButton(
                onPressed: () => Navigator.pushNamed(context, '/legal-privacy'),
                child: Text(loc.t('privacy')),
              ),
            ],
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: Text(loc.t('buttons.cancel')),
        ),
        FilledButton(
          onPressed: accepted ? () => Navigator.pop(context, true) : null,
          child: Text(loc.t('avatars.details.cloneVoiceButton')),
        ),
      ],
    );
  }
}
