import 'dart:async';
import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../models/media_models.dart';
import '../services/localization_service.dart';
import 'media_purchase_dialog.dart';

Future<Map<String, dynamic>> promotion(
  String action, [
  Map<String, dynamic> input = const {},
]) async {
  final r = await FirebaseFunctions.instanceFor(
    region: 'us-central1',
  ).httpsCallable('promotionAction').call({'action': action, ...input});
  return Map<String, dynamic>.from(jsonDecode(jsonEncode(r.data)) as Map);
}

Uri ownerOfferPage() {
  final origin = kIsWeb
      ? Uri.base
      : Uri.https('${Firebase.app().options.projectId}.web.app', '');
  return origin.resolve('/promotion.html');
}

class CreatorPagesButton extends StatelessWidget {
  const CreatorPagesButton({super.key});

  @override
  Widget build(BuildContext context) {
    final locale = context.watch<LocalizationService>();
    final title = locale.t('creatorLanding.heading');
    return ListTile(
      leading: const Icon(Icons.web_outlined),
      title: Text(title == 'creatorLanding.heading' ? 'Landingpages' : title),
      onTap: () => launchUrl(
        ownerOfferPage()
            .resolve('/creator-landing.html')
            .replace(queryParameters: {'lang': locale.activeCode}),
        mode: LaunchMode.externalApplication,
      ),
    );
  }
}

class OwnerOffersButton extends StatefulWidget {
  const OwnerOffersButton({super.key});
  @override
  State<OwnerOffersButton> createState() => _OwnerOffersButtonState();
}

class _OwnerOffersButtonState extends State<OwnerOffersButton> {
  late final available = promotion('hasInvitations');
  late final inbox = FirebaseFirestore.instance
      .collection('users')
      .doc(FirebaseAuth.instance.currentUser!.uid)
      .collection('campaignInvitations')
      .orderBy('createdAt', descending: true)
      .limit(4)
      .snapshots();

  @override
  Widget build(BuildContext context) {
    final label = context.watch<LocalizationService>().t('campaign.offers');
    final all = ListTile(
      leading: const Icon(Icons.campaign_outlined),
      title: Text(label),
      onTap: () =>
          launchUrl(ownerOfferPage(), mode: LaunchMode.externalApplication),
    );
    return StreamBuilder(
      stream: inbox,
      builder: (context, result) {
        final messages = result.data?.docs;
        if (messages == null || messages.isEmpty) {
          return FutureBuilder(
            future: available,
            builder: (context, old) =>
                old.data?['available'] == true ? all : const SizedBox.shrink(),
          );
        }
        return Column(
          children: [
            all,
            for (final message in messages)
              ListTile(
                leading: const Icon(Icons.mail_outline),
                title: Text(message.data()['title'] as String),
                subtitle: Text((message.data()['media'] as List).join(' · ')),
                onTap: () => launchUrl(
                  ownerOfferPage().replace(
                    queryParameters: {'offer': message.id},
                  ),
                  mode: LaunchMode.externalApplication,
                ),
              ),
          ],
        );
      },
    );
  }
}

class CampaignProduct extends StatefulWidget {
  final String id;
  final int index;
  const CampaignProduct({super.key, required this.id, required this.index});
  @override
  State<CampaignProduct> createState() => _CampaignProductState();
}

class _CampaignProductState extends State<CampaignProduct> {
  late final Future<Map<String, dynamic>> page = promotion('landing', {
    'id': widget.id,
  });
  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return Scaffold(
      appBar: AppBar(title: Text(loc.t('campaign.offer'))),
      body: FutureBuilder(
        future: page,
        builder: (context, snap) {
          if (snap.hasError) {
            return Center(child: Text(loc.t('campaign.unavailable')));
          }
          if (!snap.hasData) {
            return const Center(child: CircularProgressIndicator());
          }
          final items = snap.data!['items'] as List;
          if (widget.index < 0 || widget.index >= items.length) {
            return Center(child: Text(loc.t('campaign.unavailable')));
          }
          final item = Map<String, dynamic>.from(items[widget.index] as Map);
          final media = AvatarMedia.fromMap({
            ...item,
            'id': item['mediaId'],
            'type': item['mediaType'],
            'originalFileName': item['name'],
            'price': (item['cents'] as num) / 100,
            'isFree': item['cents'] == 0,
          }, documentId: item['documentId'] as String);
          return Center(
            child: StreamBuilder<User?>(
              stream: FirebaseAuth.instance.authStateChanges(),
              initialData: FirebaseAuth.instance.currentUser,
              builder: (context, user) => FilledButton(
                onPressed: user.data == null
                    ? null
                    : () => showDialog<void>(
                        context: context,
                        builder: (_) => MediaPurchaseDialog(
                          media: media,
                          occurrence: {
                            'campaignId': widget.id,
                            'avatarName': item['owner'],
                            'sellerDisclosure': item['sellerDisclosure'],
                            'sellerReady': item['sellerReady'],
                          },
                        ),
                      ),
                child: Text(
                  user.data == null
                      ? loc.t('campaign.signIn')
                      : item['name'] as String,
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

class ChatSponsor extends StatefulWidget {
  final String avatarId;
  const ChatSponsor({super.key, required this.avatarId});
  @override
  State<ChatSponsor> createState() => _ChatSponsorState();
}

class _ChatSponsorState extends State<ChatSponsor> with WidgetsBindingObserver {
  String? partner;
  Map<String, dynamic>? booking;
  Timer? timer;
  AppLifecycleState? lifecycle;
  late final StreamSubscription<User?> account;
  String? uid;
  int revision = 0;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    lifecycle = WidgetsBinding.instance.lifecycleState;
    account = FirebaseAuth.instance.authStateChanges().listen((u) {
      uid = u?.uid;
      _load();
    });
  }

  @override
  void didUpdateWidget(ChatSponsor old) {
    super.didUpdateWidget(old);
    if (old.avatarId != widget.avatarId) _load();
  }

  Future<void> _load() async {
    final version = ++revision;
    timer?.cancel();
    if (mounted) {
      setState(() {
        partner = null;
        booking = null;
      });
    }
    if (uid == null) return;
    try {
      final r = await promotion('sponsor', {'avatarId': widget.avatarId});
      if (!mounted || version != revision || r['partner'] == null) return;
      setState(() {
        booking = r;
        partner = r['partner'] as String;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && version == revision) _observe();
      });
    } on FirebaseFunctionsException {
      /* A missing sponsorship never interrupts a chat. */
    }
  }

  void _observe() {
    timer?.cancel();
    if (booking == null ||
        lifecycle != AppLifecycleState.resumed ||
        ModalRoute.of(context)?.isCurrent != true ||
        !TickerMode.valuesOf(context).enabled) {
      return;
    }
    timer = Timer(const Duration(milliseconds: 1300), () async {
      if (!mounted ||
          lifecycle != AppLifecycleState.resumed ||
          ModalRoute.of(context)?.isCurrent != true ||
          !TickerMode.valuesOf(context).enabled) {
        return;
      }
      final current = booking;
      if (current == null) return;
      try {
        await promotion('impression', {
          'avatarId': widget.avatarId,
          'id': current['id'],
          'nonce': current['nonce'],
        });
        if (identical(booking, current)) booking = null;
      } on FirebaseFunctionsException {
        /* A failed acknowledgement remains unbilled. */
      }
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _observe();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    lifecycle = state;
    _observe();
  }

  @override
  void dispose() {
    timer?.cancel();
    account.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => partner == null
      ? const SizedBox.shrink()
      : Material(
          color: Colors.black87,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            child: Text(
              context.watch<LocalizationService>().t(
                'campaign.sponsored',
                params: {'partner': partner!},
              ),
              textAlign: TextAlign.center,
            ),
          ),
        );
}
