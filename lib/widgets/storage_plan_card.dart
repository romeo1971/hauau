import 'dart:async';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import '../web/web_helpers.dart' as web;
import 'legal/contract_links.dart';

Future<bool> _planDialog(
  BuildContext context,
  OwnerLogin owner,
  WidgetBuilder builder,
) async {
  if (currentOwnerLogin() != owner) return false;
  final navigator = Navigator.of(context, rootNavigator: true);
  final route = DialogRoute<bool>(
    context: context,
    themes: InheritedTheme.capture(from: context, to: navigator.context),
    builder: (ctx) =>
        currentOwnerLogin() == owner ? builder(ctx) : const SizedBox.shrink(),
  );
  final result = navigator.push(route);
  void close() {
    if (route.isActive) navigator.removeRoute(route, false);
  }

  final session = FirebaseAuth.instance.authStateChanges().listen((user) {
    if (ownerLoginFor(user) != owner || currentOwnerLogin() != owner) close();
  }, onError: (Object _) => close());
  try {
    return await result == true && currentOwnerLogin() == owner;
  } finally {
    unawaited(session.cancel());
  }
}

Future<bool> showEditorPremiumPlans(BuildContext context, String uid) async {
  final owner = currentOwnerLogin();
  if (owner == null || owner.uid != uid) return false;
  final loc = context.read<LocalizationService>();
  return _planDialog(
    context,
    owner,
    (ctx) => AlertDialog(
      scrollable: true,
      contentPadding: const EdgeInsets.fromLTRB(8, 12, 8, 0),
      content: SizedBox(
        width: 360,
        child: StoragePlanCard(
          uid: uid,
          onCheckoutOpened: () {
            if (ModalRoute.isCurrentOf(ctx) == true) {
              Navigator.pop(ctx, true);
            }
          },
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, false),
          child: Text(loc.t('avatars.setup.back')),
        ),
      ],
    ),
  );
}

class StoragePlanCard extends StatefulWidget {
  const StoragePlanCard({super.key, required this.uid, this.onCheckoutOpened});
  final String uid;
  final VoidCallback? onCheckoutOpened;
  @override
  State<StoragePlanCard> createState() => _StoragePlanCardState();
}

class _StoragePlanCardState extends State<StoragePlanCard>
    with WidgetsBindingObserver {
  Map<String, dynamic>? _data;
  bool _busy = false;
  bool _error = false;
  bool _returned = false;
  final _owner = currentOwnerLogin();
  bool get _current =>
      mounted && _owner?.uid == widget.uid && currentOwnerLogin() == _owner;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _action('status');
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _returned) {
      _returned = false;
      _action('status');
    }
  }

  Future<void> _action(String action, {String? plan}) async {
    if (_busy || !_current) return;
    setState(() {
      _busy = true;
      _error = false;
    });
    try {
      final cancelCheckout = action == 'cancel';
      final cancelSubscription = action == 'cancelSubscription';
      final orderId = _data?['orderId'];
      if (cancelCheckout || cancelSubscription) {
        final loc = context.read<LocalizationService>();
        final ok = await _planDialog(
          context,
          _owner!,
          (ctx) => AlertDialog(
            title: Text(
              cancelCheckout
                  ? MaterialLocalizations.of(ctx).cancelButtonLabel
                  : loc.t('shop.cancelSubscription'),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(MaterialLocalizations.of(ctx).cancelButtonLabel),
              ),
              TextButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(MaterialLocalizations.of(ctx).okButtonLabel),
              ),
            ],
          ),
        );
        if (!ok || !_current) {
          return;
        }
      }
      Future<Map<String, dynamic>?> request() async {
        if (!_current) return null;
        final r = await FirebaseFunctions.instance
            .httpsCallable('manageStorageSubscription')
            .call({
              'expectedUserId': widget.uid,
              'action': action,
              'plan': ?plan,
              if (cancelCheckout || cancelSubscription) 'orderId': orderId,
            });
        if (!_current) {
          return null;
        }
        final result = Map<String, dynamic>.from(r.data as Map);
        setState(() => _data = result);
        return result;
      }

      if (action == 'start' && widget.onCheckoutOpened != null) {
        final opened = await web.openEditorCheckout(() async {
          final result = await request();
          if (result?['url'] case final String url) {
            final returnOrigin = result?['returnOrigin'];
            if (returnOrigin is! String) return Uri.parse(url);
            final origin = Uri.parse(returnOrigin);
            return origin
                .resolve('/premium-checkout.html')
                .replace(
                  fragment: Uri(queryParameters: {'checkout': url}).query,
                );
          }
          return null;
        });
        if (opened && _current) widget.onCheckoutOpened?.call();
        return;
      }
      final result = await request();
      if (!_current) return;
      if (result?['url'] case final String url) {
        _returned = true;
        if (!await launchUrl(
          Uri.parse(url),
          mode: LaunchMode.externalApplication,
        )) {
          throw StateError('Checkout');
        }
      }
    } catch (_) {
      if (_current) {
        setState(() => _error = true);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_current) return const SizedBox.shrink();
    final loc = context.watch<LocalizationService>();
    final data = _data, status = data?['status'];
    final inEditor = widget.onCheckoutOpened != null;
    final language = Localizations.localeOf(context).toString();
    final decimal = NumberFormat.decimalPatternDigits(
      locale: language,
      decimalDigits: 1,
    );
    String size(num bytes) => bytes >= 1e9
        ? '${decimal.format(bytes / 1e9)} GB'
        : '${decimal.format(bytes / 1e6)} MB';
    final currency = NumberFormat.simpleCurrency(locale: language, name: 'EUR');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  inEditor
                      ? Icons.workspace_premium_outlined
                      : Icons.cloud_outlined,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(inEditor ? 'Premium' : loc.t('storage.plan')),
                ),
                IconButton(
                  tooltip: MaterialLocalizations.of(
                    context,
                  ).refreshIndicatorSemanticLabel,
                  onPressed: _busy ? null : () => _action('status'),
                  icon: const Icon(Icons.refresh),
                ),
              ],
            ),
            if (_busy) const LinearProgressIndicator(),
            if (_error) Text(loc.t('shop.subscriptionError')),
            if (data != null) ...[
              if (data['giftUntil'] case final int until
                  when until > DateTime.now().millisecondsSinceEpoch)
                Text(
                  loc.t(
                    'storage.giftUntil',
                    params: {
                      'date': MaterialLocalizations.of(context)
                          .formatMediumDate(
                            DateTime.fromMillisecondsSinceEpoch(until),
                          ),
                    },
                  ),
                ),
              if (!inEditor)
                Text(
                  loc.t(
                    'storage.used',
                    params: {
                      'used': size(data['usedBytes']),
                      'limit': size(data['limitBytes']),
                    },
                  ),
                ),
              for (final plan in ['month', 'year'])
                if (status == 'none' || plan == data['plan'])
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      loc.t(plan == 'month' ? 'shop.monthly' : 'storage.year'),
                    ),
                    subtitle: Text(size(data['plans'][plan]['bytes'])),
                    trailing: Text(
                      currency.format(data['plans'][plan]['cents'] / 100),
                    ),
                    onTap: !_busy && (status == 'none' || status == 'open')
                        ? () => _action('start', plan: plan)
                        : null,
                  ),
              if (status == 'open' ||
                  status == 'active' ||
                  status == 'paymentPending')
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => _action(
                          status == 'open' ? 'cancel' : 'cancelSubscription',
                        ),
                  child: Text(
                    status == 'open'
                        ? MaterialLocalizations.of(context).cancelButtonLabel
                        : loc.t('shop.cancelSubscription'),
                  ),
                ),
              if (status == 'ending' && data['periodEnd'] is int)
                Text(
                  loc.t(
                    'shop.endsOn',
                    params: {
                      'date': MaterialLocalizations.of(context)
                          .formatMediumDate(
                            DateTime.fromMillisecondsSinceEpoch(
                              data['periodEnd'] * 1000,
                            ),
                          ),
                    },
                  ),
                ),
              if (status == 'paymentPending' || data['paymentPending'] == true)
                Text(loc.t('shop.paymentPending')),
              if (!inEditor) const ContractLinks(),
            ],
          ],
        ),
      ),
    );
  }
}
