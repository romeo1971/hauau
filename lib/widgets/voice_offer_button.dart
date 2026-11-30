import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import 'storage_plan_card.dart';

class VoiceOfferButton extends StatelessWidget {
  const VoiceOfferButton({
    super.key,
    required this.avatarId,
    this.forAnswer = false,
    this.onOpenVoice,
    this.onReturn,
  });
  final String avatarId;
  final bool forAnswer;
  final VoidCallback? onOpenVoice;
  final VoidCallback? onReturn;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final label = loc.t('training.offerVoice');
    return TextButton.icon(
      icon: const Icon(Icons.record_voice_over_outlined),
      label: Text(label),
      onPressed: () async {
        final euros = NumberFormat.simpleCurrency(
          locale: loc.activeCode,
          name: 'EUR',
        );
        final credits = loc.t('campaignShop.creditUnit');
        final action = await showDialog<String>(
          context: context,
          builder: (ctx) => AlertDialog(
            scrollable: true,
            title: Text(label),
            content: Text(
              [
                loc.t(
                  forAnswer ? 'qa.answerVoicePrice' : 'training.audioPremium',
                ),
                "${loc.t('shop.monthly')} · ${euros.format(1.99)}",
                "${loc.t('storage.year')} · ${euros.format(23.88)}",
                if (!forAnswer) "${loc.t('qa.record')} · 2 $credits",
              ].join('\n'),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: Text(loc.t('buttons.cancel')),
              ),
              TextButton(
                onPressed: () => Navigator.pop(ctx, 'premium'),
                child: const Text('Premium'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, 'voice'),
                child: Text(loc.t('voiceSelection')),
              ),
            ],
          ),
        );
        if (!context.mounted || action == null) return;
        if (action == 'premium') {
          final uid = FirebaseAuth.instance.currentUser?.uid;
          if (uid != null) await showEditorPremiumPlans(context, uid);
        } else if (onOpenVoice != null) {
          onOpenVoice!();
        } else {
          await Navigator.pushNamed(
            context,
            '/avatar-details',
            arguments: {'avatarId': avatarId, 'showVoice': true},
          );
        }
        if (context.mounted) onReturn?.call();
      },
    );
  }
}
