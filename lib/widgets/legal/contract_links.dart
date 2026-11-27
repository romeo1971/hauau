import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

class ContractLinks extends StatelessWidget {
  const ContractLinks({super.key});
  @override
  Widget build(BuildContext context) {
    final base = kIsWeb
        ? Uri.base
        : Uri.https('${Firebase.app().options.projectId}.web.app', '/');
    return Wrap(
      alignment: WrapAlignment.center,
      children: [
        for (final entry in const {
          'kuendigen': 'Verträge hier kündigen',
          'widerrufen': 'Vertrag widerrufen',
        }.entries)
          TextButton(
            onPressed: () => launchUrl(
              base.resolve('/vertrag.html?aktion=${entry.key}'),
              mode: LaunchMode.externalApplication,
            ),
            child: Text(entry.value),
          ),
      ],
    );
  }
}
