import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../services/localization_service.dart';

class ContractLinks extends StatelessWidget {
  const ContractLinks({super.key});
  @override
  Widget build(BuildContext context) {
    final locale = context.watch<LocalizationService>();
    final base = kIsWeb
        ? Uri.base
        : Uri.https('${Firebase.app().options.projectId}.web.app', '/');
    return Wrap(
      alignment: WrapAlignment.center,
      children: [
        for (final entry in const {
          'kuendigen': 'contract.cancelLink',
          'widerrufen': 'contract.withdraw',
        }.entries)
          TextButton(
            onPressed: () => launchUrl(
              base
                  .resolve('/vertrag.html')
                  .replace(
                    queryParameters: {
                      'aktion': entry.key,
                      'lang': locale.activeCode,
                    },
                  ),
              mode: LaunchMode.externalApplication,
            ),
            child: Text(locale.t(entry.value)),
          ),
      ],
    );
  }
}
