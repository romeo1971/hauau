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
import '../services/owner_start_session.dart';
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
  const CreatorPagesButton({super.key, this.openPage});
  final ValueChanged<Uri>? openPage;

  @override
  Widget build(BuildContext context) {
    final locale = context.watch<LocalizationService>();
    final title = locale.t('creatorLanding.heading');
    return ListTile(
      leading: const Icon(Icons.web_outlined),
      title: Text(title),
      onTap: () => _openOwnerPage(
        ownerOfferPage()
            .resolve('/creator-landing.html')
            .replace(queryParameters: {'lang': locale.activeCode}),
        openPage,
      ),
    );
  }
}

void _openOwnerPage(Uri page, ValueChanged<Uri>? openPage) {
  // Old installations may still have the standalone HTML cached at this URL.
  final destination = page.replace(
    queryParameters: {...page.queryParameters, 'ui': 'app'},
  );
  if (openPage != null) {
    openPage(destination);
  } else {
    launchUrl(destination, mode: LaunchMode.externalApplication);
  }
}

class OwnerOffersButton extends StatefulWidget {
  const OwnerOffersButton({super.key, this.openPage});
  final ValueChanged<Uri>? openPage;
  @override
  State<OwnerOffersButton> createState() => _OwnerOffersButtonState();
}

class _OwnerOffersButtonState extends State<OwnerOffersButton> {
  // Drawers are disposed when closed. Keep only visibility of the generic
  // link for this sign-in. Offer titles still come from the active inbox.
  static OwnerLogin? _lastOwner;
  static bool? _lastAvailable;
  static Future<bool>? _checking;
  late final owner = currentOwnerLogin();
  late final available = _checkAvailability();

  Future<bool> _checkAvailability() {
    if (owner != _lastOwner) {
      _lastOwner = owner;
      _lastAvailable = null;
      _checking = null;
    }
    return _checking ??= _readAvailability();
  }

  Future<bool> _readAvailability() async {
    try {
      final response = await promotion('hasInvitations');
      if (_lastOwner != owner || currentOwnerLogin() != owner) return false;
      return _lastAvailable = response['available'] == true;
    } catch (_) {
      if (_lastOwner == owner) _lastAvailable = null;
      rethrow;
    } finally {
      if (_lastOwner == owner) _checking = null;
    }
  }

  late final inbox = FirebaseFirestore.instance
      .collection('users')
      .doc(FirebaseAuth.instance.currentUser!.uid)
      .collection('campaignInvitations')
      .orderBy('createdAt', descending: true)
      .limit(4)
      .snapshots();

  @override
  Widget build(BuildContext context) {
    final locale = context.watch<LocalizationService>();
    final label = locale.t('campaign.offers');
    final offers = ownerOfferPage().replace(
      queryParameters: {'lang': locale.activeCode},
    );
    final all = ListTile(
      leading: const Icon(Icons.campaign_outlined),
      title: Text(label),
      onTap: () => _openOwnerPage(offers, widget.openPage),
    );
    return StreamBuilder(
      stream: inbox,
      builder: (context, result) {
        final messages = result.data?.docs;
        if (messages == null || messages.isEmpty) {
          return FutureBuilder(
            future: available,
            initialData: owner == _lastOwner ? _lastAvailable : null,
            builder: (context, access) {
              if (access.data == true) return all;
              if (access.connectionState == ConnectionState.waiting &&
                  access.data == null) {
                // Reserve the real tile's height while resolving first access
                // so a click here cannot land on the payments row underneath.
                return Visibility(
                  visible: false,
                  maintainState: true,
                  maintainAnimation: true,
                  maintainSize: true,
                  child: all,
                );
              }
              return const SizedBox.shrink();
            },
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
                onTap: () => _openOwnerPage(
                  offers.replace(
                    queryParameters: {
                      ...offers.queryParameters,
                      'offer': message.id,
                    },
                  ),
                  widget.openPage,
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
                    : () {
                        final buyer = ownerLoginFor(user.data);
                        if (buyer == null ||
                            currentOwnerLogin() != buyer ||
                            ModalRoute.isCurrentOf(context) != true) {
                          return;
                        }
                        showDialog<void>(
                          context: context,
                          builder: (_) => MediaPurchaseDialog(
                            buyer: buyer,
                            media: media,
                            occurrence: {
                              'campaignId': widget.id,
                              'avatarName': item['owner'],
                              'sellerDisclosure': item['sellerDisclosure'],
                              'sellerReady': item['sellerReady'],
                              'cardSellerReady': item['cardSellerReady'],
                              'licensedDownload': item['licensedDownload'],
                              'musicTdmReserved': item['musicTdmReserved'],
                            },
                          ),
                        );
                      },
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
