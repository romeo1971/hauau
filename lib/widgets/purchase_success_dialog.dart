import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'purchase_receipt_button.dart';
import '../services/media_purchase_service.dart' show mediaOrderDownloadPage;
import '../services/owner_start_session.dart';

class PurchaseSuccessData {
  final String mediaName;
  final String avatarName;
  final String source; // z.B. 'timeline', 'chat', 'home'
  final String variant; // 'credits' | 'cash' | 'accept'
  final String? transactionId;
  final String? downloadUrl; // optional

  const PurchaseSuccessData({
    required this.mediaName,
    required this.avatarName,
    required this.source,
    required this.variant,
    this.transactionId,
    this.downloadUrl,
  });
}

Future<void> showPurchaseSuccessDialog({
  required BuildContext context,
  required OwnerLogin buyer,
  required PurchaseSuccessData data,
}) async {
  if (currentOwnerLogin() != buyer) return;
  final String title = data.variant == 'accept'
      ? 'Annahme bestätigt'
      : 'Zahlung bestätigt ✓';

  String actionText;
  switch (data.variant) {
    case 'cash':
      actionText = 'digital bezahlt';
      break;
    case 'credits':
      actionText = 'mit Credits bezahlt';
      break;
    case 'accept':
    default:
      actionText = 'kostenlos hinzugefügt';
  }

  final String body =
      '"${data.mediaName}" von "${data.avatarName}" wurde $actionText und zu deinen Momenten hinzugefügt.';

  final navigator = Navigator.of(context, rootNavigator: true);
  late final DialogRoute<void> route;
  bool current() => route.isCurrent && currentOwnerLogin() == buyer;
  route = DialogRoute<void>(
    context: context,
    themes: InheritedTheme.capture(from: context, to: navigator.context),
    builder: (dialogContext) {
      if (currentOwnerLogin() != buyer) return const SizedBox.shrink();
      return AlertDialog(
        backgroundColor: const Color(0xFF1A1A1A),
        title: Row(
          children: [
            Expanded(
              child: Text(
                title,
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
            IconButton(
              icon: const Icon(Icons.close, color: Colors.white70),
              onPressed: () => Navigator.of(dialogContext).pop(),
            ),
          ],
        ),
        content: Text(body, style: const TextStyle(color: Colors.white70)),
        actions: [
          if (data.variant != 'accept' && data.transactionId != null)
            PurchaseReceiptButton(
              buyerId: buyer.uid,
              buyerLogin: buyer,
              transactionId: data.transactionId!,
            ),
          if (data.downloadUrl != null && data.downloadUrl!.isNotEmpty)
            TextButton.icon(
              icon: const Icon(Icons.download),
              label: const Text(
                'Download',
                style: TextStyle(color: Color(0xFF00FF94)),
              ),
              onPressed: () async {
                if (!current()) return;
                try {
                  final uri =
                      mediaOrderDownloadPage(data.downloadUrl!) ??
                      Uri.parse(data.downloadUrl!);
                  if (await canLaunchUrl(uri) && current()) {
                    await launchUrl(
                      uri,
                      mode: LaunchMode.externalApplication,
                      webOnlyWindowName: '_blank',
                    );
                  }
                } catch (_) {}
                if (current()) navigator.pop();
              },
            ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: const Text(
              'Schließen',
              style: TextStyle(color: Colors.white),
            ),
          ),
        ],
      );
    },
  );
  final closed = navigator.push(route);
  final session = FirebaseAuth.instance.authStateChanges().listen((user) {
    if (ownerLoginFor(user) != buyer && route.isActive) {
      navigator.removeRoute(route);
    }
  });
  try {
    await closed;
  } finally {
    await session.cancel();
  }
}
