import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../theme/app_theme.dart';
import '../../services/localization_service.dart';

/// Stimmwahl ExpansionTile
class VoiceSelectionExpansionTile extends StatelessWidget {
  final Widget voiceSelectWidget;
  final ExpansibleController? controller;
  final VoidCallback? onAddAudio;
  final Widget? audioFilesList;
  final Widget? voiceParamsWidget;
  final bool hasVoiceId;
  final bool initiallyExpanded;
  final bool busy;
  final Widget? uploadStatus;
  final String? cloneVoiceId;
  final VoidCallback? onReadGreeting;
  final Widget? greetingAudio;

  const VoiceSelectionExpansionTile({
    super.key,
    required this.voiceSelectWidget,
    this.controller,
    this.onAddAudio,
    this.audioFilesList,
    this.voiceParamsWidget,
    required this.hasVoiceId,
    this.initiallyExpanded = false,
    this.busy = false,
    this.uploadStatus,
    this.cloneVoiceId,
    this.onReadGreeting,
    this.greetingAudio,
  });

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final sampleControls = <Widget>[
      if (onAddAudio != null)
        SizedBox(
          width: double.infinity,
          child: ElevatedButton(
            onPressed: busy ? null : onAddAudio,
            style: ElevatedButton.styleFrom(
              alignment: Alignment.centerLeft,
              backgroundColor: Colors.white,
              foregroundColor: Colors.white,
              shadowColor: Colors.transparent,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
              ),
            ),
            child: ShaderMask(
              shaderCallback: (bounds) => const LinearGradient(
                colors: [AppColors.magenta, AppColors.lightBlue],
              ).createShader(bounds),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    loc.t('avatars.details.audioUploadTitle'),
                    style: const TextStyle(
                      fontWeight: FontWeight.w700,
                      fontSize: 16,
                      color: Colors.white,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    loc.t('avatars.details.audioUploadSubtitle'),
                    style: const TextStyle(
                      fontWeight: FontWeight.w300,
                      fontSize: 13,
                      color: Colors.white,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      if (onAddAudio != null) const SizedBox(height: 12),
      ?uploadStatus,
      ?audioFilesList,
    ];
    return Theme(
      data: Theme.of(context).copyWith(
        dividerColor: Colors.white24,
        listTileTheme: const ListTileThemeData(iconColor: AppColors.magenta),
      ),
      child: ExpansionTile(
        controller: controller,
        initiallyExpanded: initiallyExpanded,
        collapsedBackgroundColor: Colors.white.withValues(alpha: 0.04),
        backgroundColor: Colors.black.withValues(alpha: 0.95),
        collapsedIconColor: AppColors.magenta,
        iconColor: AppColors.lightBlue,
        title: Text(
          loc.t('voiceSelection'),
          style: const TextStyle(color: Colors.white),
        ),
        children: [
          AbsorbPointer(
            absorbing: busy,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  voiceSelectWidget,
                  const SizedBox(height: 12),
                  if (cloneVoiceId == null)
                    ...sampleControls
                  else ...[
                    Row(
                      children: [
                        Expanded(
                          child: Semantics(
                            liveRegion: true,
                            child: Text(
                              loc.t('avatars.details.voiceClonedSaved'),
                              style: const TextStyle(
                                color: AppColors.lightBlue,
                                height: 1.35,
                              ),
                            ),
                          ),
                        ),
                        if (greetingAudio != null)
                          greetingAudio!
                        else if (onReadGreeting != null)
                          IconButton(
                            tooltip: loc.t(
                              'avatars.details.readGreetingTooltip',
                            ),
                            icon: const Icon(Icons.volume_up_rounded),
                            iconSize: 36,
                            color: Colors.white,
                            onPressed: busy ? null : onReadGreeting,
                          ),
                      ],
                    ),
                    ExpansionTile(
                      key: ValueKey(cloneVoiceId),
                      iconColor: AppColors.lightBlue,
                      tilePadding: EdgeInsets.zero,
                      expandedCrossAxisAlignment: CrossAxisAlignment.start,
                      title: Text(loc.t('avatars.setup.voice')),
                      children: sampleControls,
                    ),
                  ],
                  const SizedBox(height: 12),
                  // Stimmeinstellungen (nur anzeigen, wenn ein Klon/Voice-ID vorhanden ist)
                  if (hasVoiceId && voiceParamsWidget != null)
                    voiceParamsWidget!,
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
