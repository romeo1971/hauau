import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../models/hauau_legal_text.dart';
import '../../services/localization_service.dart';

class PrivacyWidget extends StatelessWidget {
  static final title = body.split('\n').first;

  static String localizedTitle(BuildContext context) {
    final labels = context.watch<LocalizationService?>();
    return labels != null && labels.hasLoaded(labels.activeCode)
        ? labels.t('privacy')
        : title;
  }

  static const String body = HauauLegalText.privacy;

  const PrivacyWidget({super.key});

  // Keep the original legal copy intact when viewing an editable document.
  static String localizedBody(BuildContext context, [String source = body]) {
    final labels = context.watch<LocalizationService?>();
    if (labels == null || !labels.hasLoaded(labels.activeCode)) return source;
    final keys = HauauLegalText.retentionKeys;
    if (keys.any((key) => labels.t(key) == key)) return source;
    if (source.contains('data-copy="privacy.retentionTitle"')) {
      return source.replaceAllMapped(
        RegExp(r'(<(?:h2|p) data-copy="(privacy\.retention\w+)">)[^<]*'),
        (match) => '${match[1]}${labels.t(match[2]!)}',
      );
    }
    return HauauLegalText.withRetention(source, labels.t);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Colors.white,
        title: Text(localizedTitle(context)),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: SelectableText(
          localizedBody(context),
          style: const TextStyle(
            color: Colors.white,
            fontSize: 16,
            height: 1.5,
          ),
        ),
      ),
    );
  }
}
