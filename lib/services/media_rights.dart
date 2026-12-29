import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'localization_service.dart';
import '../models/media_models.dart';
import '../models/user_profile.dart'
    show hasStandardSellerFeeConsent, sellerFeeVersion;
import '../theme/app_theme.dart';
import '../widgets/seller_disclosure.dart' show editSellerInformation;

export '../models/user_profile.dart' show sellerFeeVersion;

class MediaRights {
  final String uid, locale, text;
  final bool paid, explicitContent;
  // Applies only to this confirmed upload, never to later tag updates.
  final bool allowImageAnalysis;
  const MediaRights.confirmed(
    this.uid,
    this.locale,
    this.text,
    this.paid, {
    this.explicitContent = false,
    this.allowImageAnalysis = false,
  });
  static const version = 'media-rights-v1';
  static const statement =
      'Ich bestätige, dass ich über alle erforderlichen Rechte verfüge, diesen Inhalt einschließlich aller enthaltenen Bestandteile über Hauau wie angegeben anzubieten. Das umfasst die Veröffentlichung und bei einem kostenpflichtigen Angebot auch den Verkauf.';

  static Future<bool> ensureSeller(
    BuildContext context, {
    bool negotiatedRates = false,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return false;
    final ref = FirebaseFirestore.instance.collection('users').doc(uid);
    Map<String, dynamic>? seller;
    Future<bool> confirmed() async {
      final row = (await ref.get(
        const GetOptions(source: Source.server),
      )).data();
      seller = row;
      return FirebaseAuth.instance.currentUser?.uid == uid &&
          row?['sellerDeclaration']?['version'] == 'seller-professional-v1' &&
          (negotiatedRates
              ? row?['sellerDeclaration']?['feeVersion'] == sellerFeeVersion
              : hasStandardSellerFeeConsent(row));
    }

    if (await confirmed()) return true;
    if (!context.mounted || FirebaseAuth.instance.currentUser?.uid != uid) {
      return false;
    }
    if (negotiatedRates && hasStandardSellerFeeConsent(seller)) {
      final accepted = await editSellerInformation(
        context,
        uid,
        seller!,
        negotiatedRates: true,
      );
      return accepted == true && await confirmed();
    }
    final loc = context.read<LocalizationService>();
    final open = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(loc.t('seller.connect')),
        content: Text(loc.t('seller.professionalDeclaration')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(loc.t('buttons.cancel')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: FilledButton.styleFrom(backgroundColor: Colors.white),
            child: ShaderMask(
              blendMode: BlendMode.srcIn,
              shaderCallback: AppColors.brandAccentGradient.createShader,
              child: Text(loc.t('seller.connect')),
            ),
          ),
        ],
      ),
    );
    if (open != true ||
        !context.mounted ||
        FirebaseAuth.instance.currentUser?.uid != uid) {
      return false;
    }
    await Navigator.of(context).pushNamed('/seller-onboarding');
    return confirmed();
  }

  static Future<MediaRights?> askForStored(
    BuildContext context,
    DocumentReference<Map<String, dynamic>> target,
    AvatarMediaType type,
    String fallbackName,
  ) async {
    final avatar = target.parent.parent!;
    final docs = await Future.wait([target.get(), avatar.get()]);
    final row = docs.first.data();
    if (!context.mounted) return null;
    final medium = row == null ? null : AvatarMedia.fromMap(row);
    final standard = docs.last.data()?['globalPricing']?[type.name] as Map?;
    return ask(
      context,
      row?['originalFileName'] as String? ?? fallbackName,
      paid: (medium?.resolvePrice(standard).amount ?? 0) > 0,
    );
  }

  static Future<MediaRights?> ask(
    BuildContext context,
    String filename, {
    required bool paid,
    String? confirmedSellerUid,
    bool forUpload = false,
    bool offerImageAnalysis = false,
    AnimationStyle? animationStyle,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return null;
    if (paid && confirmedSellerUid != uid && !await ensureSeller(context)) {
      return null;
    }
    if (!context.mounted || FirebaseAuth.instance.currentUser?.uid != uid) {
      return null;
    }
    final loc = context.read<LocalizationService>();
    final message = loc.t('seller.mediaRights');
    final language = loc.activeCode;
    bool checked = false, explicitContent = false, allowAnalysis = false;
    final accepted = await showDialog<bool>(
      context: context,
      animationStyle: animationStyle,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, refresh) => AlertDialog(
          title: Text(filename),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(loc.t(paid ? 'gallery.price.paid' : 'gallery.price.free')),
                if (forUpload)
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    value: explicitContent,
                    title: Text(loc.t('release.advisory')),
                    subtitle: Text(loc.t('release.explicit')),
                    onChanged: (value) =>
                        refresh(() => explicitContent = value == true),
                  ),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: checked,
                  title: Text(message),
                  onChanged: (v) => refresh(() => checked = v == true),
                ),
                if (offerImageAnalysis)
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    value: allowAnalysis,
                    title: Text(loc.t('gallery.analyzeImage')),
                    onChanged: (v) => refresh(() => allowAnalysis = v == true),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(loc.t('buttons.cancel')),
            ),
            FilledButton(
              onPressed: checked ? () => Navigator.pop(ctx, true) : null,
              child: Text(loc.t('avatars.details.confirmApply')),
            ),
          ],
        ),
      ),
    );
    return accepted == true && FirebaseAuth.instance.currentUser?.uid == uid
        ? MediaRights.confirmed(
            uid,
            language,
            message,
            paid,
            explicitContent: explicitContent,
            allowImageAnalysis: offerImageAnalysis && allowAnalysis,
          )
        : null;
  }

  Map<String, dynamic> record(
    Transaction tx,
    DocumentReference<Map<String, dynamic>> target,
    String receiptId,
    String source, {
    String? url,
    String? checksum,
  }) {
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Upload owner changed');
    }
    final ref = target.firestore
        .collection('users')
        .doc(uid)
        .collection('mediaDeclarations')
        .doc(receiptId);
    final fields = {
      if (explicitContent) 'explicitContent': true,
      'rightsReceipt': receiptId,
      'rightsUid': uid,
      'rightsMode': paid ? 'paid' : 'free',
      'rightsAt': FieldValue.serverTimestamp(),
    };
    tx.set(ref, {
      'target': target.path,
      'source': source,
      'url': ?url,
      'checksum': ?checksum,
      'version': version,
      'accepted': true,
      'statement': statement,
      'locale': locale,
      'text': text,
      ...fields,
    });
    return {...fields, 'saleSuspended': false};
  }
}
