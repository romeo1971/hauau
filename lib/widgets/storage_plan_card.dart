import 'dart:async';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import '../theme/app_theme.dart';
import '../web/web_helpers.dart' as web;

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
  String? _selection;

  void _select(String? plan) {
    if (!_current || _busy) return;
    setState(() {
      _selection = plan;
      _error = null;
    });
  }

  bool _busy = false;
  String? _error;
  String? _checkout;
  bool _away = false;
  bool _returnPending = false;
  late final VoidCallback _stopListening;
  final _owner = currentOwnerLogin();
  bool get _current =>
      mounted && _owner?.uid == widget.uid && currentOwnerLogin() == _owner;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _stopListening = web.onPremiumReturn(_onReturn);
    _refresh();
  }

  @override
  void dispose() {
    _stopListening();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (_checkout == null) return;
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden) {
      _away = true;
    } else if (state == AppLifecycleState.resumed && _away) {
      _onReturn();
    }
  }

  void _onReturn() {
    if (_checkout == null || !_current) return;
    _away = false;
    if (_busy) {
      _returnPending = true;
      return;
    }
    unawaited(_refresh());
  }

  Future<void> _refresh() async {
    if (_busy || !_current) return;
    final uri = Uri.base;
    final cancelled =
        web.isWeb &&
            widget.onCheckoutOpened == null &&
            uri.fragment == '/subscription'
        ? RegExp(
            r'^premium_cancel=([a-zA-Z0-9]{20})$',
          ).firstMatch(uri.query)?.group(1)
        : null;
    final id = cancelled ?? _checkout;
    if (id == null) return _action('status', discardOpen: true);
    _checkout = null;
    await _action('cancel', stripeOrder: id);
    if (cancelled == null) return;
    if (_current && _error == null && Uri.base == uri) {
      web.finishPremiumCancellation();
    }
  }

  Future<void> _action(
    String action, {
    String? plan,
    String? stripeOrder,
    bool discardOpen = false,
  }) async {
    if (_busy || !_current) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final uid = widget.uid;
    final route = action == 'start' ? ModalRoute.of(context) : null;
    final cancelSubscription = action == 'cancelSubscription';
    final renewedYear = cancelSubscription && _data?['renewedYear'] == true;
    String? submitted;
    String? cancelling;
    bool answered = false;
    Future<Map<String, dynamic>> send(String operation, {String? id}) async {
      submitted = operation;
      cancelling = operation == 'cancel' ? id : null;
      answered = false;
      final response = await FirebaseFunctions.instance
          .httpsCallable('manageStorageSubscription')
          .call({
            'expectedUserId': uid,
            'action': operation,
            if (operation == 'start') ...{
              'plan': plan,
              if (web.isWeb) 'origin': Uri.base.origin,
            },
            if (operation == 'cancelSubscription') 'renewedYear': renewedYear,
            'orderId': ?id,
          });
      answered = true;
      return Map<String, dynamic>.from(response.data as Map);
    }

    bool sameOffer(Map<String, dynamic> result) {
      final before = _data?['plans']?[_selection];
      final after = result['plans']?[_selection];
      return result['status'] == 'none' &&
          before != null &&
          before['cents'] == after?['cents'] &&
          before['bytes'] == after?['bytes'];
    }

    void apply(Map<String, dynamic> result) {
      if (!_current) return;
      setState(() {
        if (submitted != 'status' || !sameOffer(result)) {
          _selection = null;
        }
        _data = result;
      });
    }

    try {
      if (cancelSubscription) {
        final paymentPending =
            _data?['status'] == 'paymentPending' ||
            _data?['paymentPending'] == true;
        final loc = context.read<LocalizationService>();
        final ok = await _planDialog(
          context,
          _owner!,
          (ctx) => AlertDialog(
            title: Text(
              loc.t(renewedYear ? 'storage.cancel' : 'shop.cancelSubscription'),
            ),
            scrollable: true,
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (renewedYear) ...[
                  Text(
                    loc.t(
                      paymentPending
                          ? 'contract.soonest'
                          : 'storage.cancelRenewedYear',
                    ),
                  ),
                  const SizedBox(height: 12),
                ],
                Text(loc.t('storage.afterEnd')),
              ],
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
      if (action != 'start') {
        var result = await send(
          action,
          id: cancelSubscription ? _data!['orderId'] as String : stripeOrder,
        );
        // Only a fresh visit may discard an abandoned checkout. A stale
        // Stripe return must never be redirected to a newer order.
        if (discardOpen &&
            result['status'] == 'open' &&
            currentOwnerLogin() == _owner) {
          result = await send('cancel', id: result['orderId'] as String);
        }
        apply(result);
        return;
      }

      final editor = widget.onCheckoutOpened;
      String? started;
      Future<Uri?> start() async {
        if (!_current) return null;
        // A stale return can leave a different checkout untouched. Only an
        // explicit new payment may replace it, after checking the offer again.
        if (_data?['status'] == 'open') {
          final cleared = await send('cancel', id: _data!['orderId'] as String);
          if (!_current || route?.isCurrent == false) return null;
          if (!sameOffer(cleared)) {
            apply(cleared);
            return null;
          }
        }
        final result = await send('start');
        if (result['status'] != 'open') {
          apply(result);
          return null;
        }
        started = result['orderId'] as String;
        if (!_current || route?.isCurrent == false) return null;
        final url = result['url'] as String;
        final returnOrigin = result['returnOrigin'];
        if (editor == null || returnOrigin is! String) return Uri.parse(url);
        return Uri.parse(returnOrigin)
            .resolve('/premium-checkout.html')
            .replace(fragment: Uri(queryParameters: {'checkout': url}).query);
      }

      var opened = false;
      try {
        if (editor != null) {
          opened = await web.openEditorCheckout(start);
          if (opened && _current) editor();
        } else {
          final uri = await start();
          if (uri == null) return;
          _checkout = started;
          opened = await launchUrl(
            uri,
            mode: LaunchMode.externalApplication,
            webOnlyWindowName: '_self',
          );
          if (!opened) throw StateError('Checkout');
        }
      } finally {
        // The editor closes its own dialog on a successful handoff. Only
        // release a start that never reached Stripe, even after a route pop.
        if (!opened && started != null && currentOwnerLogin() == _owner) {
          _checkout = null;
          apply(await send('cancel', id: started));
        }
      }
    } catch (error) {
      if (!_current) return;
      final details = error is FirebaseFunctionsException
          ? error.details
          : null;
      final reason = details is Map ? details['reason'] : null;
      final key = switch (reason) {
        'cardDeclined' => 'storage.cardDeclined',
        'stripeUnavailable' => 'storage.stripeUnavailable',
        _ => switch (cancelling == null || answered ? action : 'cancel') {
          'start' => 'storage.startFailed',
          'cancel' => 'storage.cancelCheckoutFailed',
          'cancelSubscription' => 'storage.cancelFailed',
          _ => 'storage.statusFailed',
        },
      };
      // If the server may have committed the action before we lost contact,
      // reconcile the existing order once. Never submit the action twice.
      if (submitted != null &&
          !answered &&
          submitted != 'status' &&
          error is FirebaseFunctionsException &&
          (cancelling != null && error.code == 'failed-precondition' ||
              const {
                'deadline-exceeded',
                'unavailable',
                'internal',
                'unknown',
              }.contains(error.code))) {
        setState(() => _busy = false);
        await _action('status', discardOpen: submitted == 'start');
        if (!_current) return;
        final status = _data?['status'];
        if (_error == null &&
            status != null &&
            switch (submitted) {
              'start' => status == 'active' || status == 'paymentPending',
              'cancel' => status != 'open' || _data?['orderId'] != cancelling,
              'cancelSubscription' => status == 'ending' || status == 'none',
              _ => false,
            }) {
          return;
        }
      }
      setState(() => _error = key);
    } finally {
      if (mounted) setState(() => _busy = false);
      if (_returnPending) {
        _returnPending = false;
        _onReturn();
      }
    }
  }

  Widget _failure(LocalizationService loc) => Row(
    children: [
      Expanded(
        child: Text(
          loc.t(_error!),
          style: const TextStyle(color: Colors.white70),
        ),
      ),
      IconButton(
        tooltip: loc.t('offer.retry'),
        onPressed: _busy ? null : _refresh,
        icon: const Icon(Icons.refresh, color: Colors.white70),
      ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    if (!_current) return const SizedBox.shrink();
    final loc = context.watch<LocalizationService>();
    final data = _data, status = data?['status'];
    final inEditor = widget.onCheckoutOpened != null;
    final oneTimeYear =
        status == 'ending' &&
        (data?['oneTimeYear'] == true ||
            (data?['plan'] == 'year' &&
                data?['oneTimeYear'] == null &&
                data?['renewedYear'] == null));
    final language = Localizations.localeOf(context).toString();
    final decimal = NumberFormat.decimalPattern(language)
      ..maximumFractionDigits = 1;
    String size(num bytes) => bytes >= 1e9
        ? '${decimal.format(bytes / 1e9)} GB'
        : '${decimal.format(bytes / 1e6)} MB';
    final currency = NumberFormat.simpleCurrency(locale: language, name: 'EUR');
    final labels = MaterialLocalizations.of(context);
    String date(int ms) =>
        labels.formatMediumDate(DateTime.fromMillisecondsSinceEpoch(ms));
    final refresh = IconButton(
      tooltip: labels.refreshIndicatorSemanticLabel,
      onPressed: _busy ? null : _refresh,
      icon: const Icon(Icons.refresh, size: 20, color: Colors.white60),
    );
    if (data == null) {
      return _error != null ? _failure(loc) : const LinearProgressIndicator();
    }

    final choosing = status == 'none' || status == 'open';
    final plan = choosing ? _selection : data['plan'] as String;
    final plans = data['plans'];
    final gift = data['giftUntil'] as int?;
    final gifted = gift != null && gift > DateTime.now().millisecondsSinceEpoch;
    final basicBytes =
        data['basicBytes'] ?? (choosing && !gifted ? data['limitBytes'] : null);
    final premium = loc.t('storage.premium');
    final periodEnd = data['periodEnd'];
    final pending =
        status == 'paymentPending' || data['paymentPending'] == true;
    final submit = choosing && plan != null;
    final annual = plan == 'year' && !oneTimeYear;
    const hint = TextStyle(color: Colors.white70, fontSize: 13, height: 1.4);
    final locked =
        data['limitBytes'] == basicBytes && (data['premiumUsedBytes'] ?? 0) > 0;
    final used = locked ? data['basicUsedBytes'] : data['usedBytes'];
    Widget feature(String label) => Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Row(
        children: [
          const Icon(Icons.check_rounded, size: 21, color: Colors.greenAccent),
          const SizedBox(width: 12),
          Expanded(child: Text(label, style: const TextStyle(fontSize: 14))),
        ],
      ),
    );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (choosing) ...[
          Text(
            loc.t('storage.choosePlan'),
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 18),
        ],
        _PlanTile(
          key: const ValueKey('select-basic'),
          title: loc.t('storage.basic'),
          price: loc.t('campaignShop.free'),
          capacity: basicBytes == null ? null : size(basicBytes),
          basic: true,
          selected: plan == null,
          onTap: _busy || !choosing ? null : () => _select(null),
        ),
        const SizedBox(height: 22),
        Row(
          children: [
            const BrandGradientIcon(Icons.workspace_premium_outlined),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                premium,
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 19,
                ),
              ),
            ),
            if (inEditor && status != 'none') refresh,
          ],
        ),
        const SizedBox(height: 12),
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final period in ['month', 'year']) ...[
                if (period == 'year') const SizedBox(width: 12),
                Expanded(
                  child: _PlanTile(
                    key: ValueKey('select-$period'),
                    title: loc.t(
                      period == 'month'
                          ? 'storage.monthly'
                          : oneTimeYear
                          ? 'storage.year'
                          : 'storage.yearly',
                    ),
                    price: currency.format(plans[period]['cents'] / 100),
                    capacity: size(plans[period]['bytes']),
                    selected: plan == period,
                    onTap: _busy || !choosing ? null : () => _select(period),
                  ),
                ),
              ],
            ],
          ),
        ),
        if (basicBytes != null) ...[
          const SizedBox(height: 12),
          Text(
            loc.t('storage.storageLimit', params: {'size': size(basicBytes)}),
            style: hint,
          ),
        ],
        if (choosing &&
            !oneTimeYear &&
            plans['year']['bytes'] == 2 * plans['month']['bytes'] &&
            !inEditor &&
            plan != 'month') ...[
          const SizedBox(height: 12),
          Text(
            loc.t(
              'storage.yearValue',
              params: {'price': currency.format(plans['year']['cents'] / 1200)},
            ),
            style: hint,
          ),
        ],
        if (periodEnd is int &&
            (status == 'ending' || (status == 'active' && !pending)))
          Text(
            loc.t(
              status == 'ending' ? 'shop.endsOn' : 'storage.renewsOn',
              params: {'date': date(periodEnd * 1000)},
            ),
          ),
        if (pending) Text(loc.t('shop.paymentPending')),
        if (_busy) const LinearProgressIndicator(),
        if (!inEditor) ...[
          feature(loc.t('storage.privateChat')),
          feature(loc.t('storage.embed')),
        ],
        if (_error != null) _failure(loc),
        if (!oneTimeYear && (submit || (annual && status == 'active')))
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Text(
              loc.t(annual ? 'storage.yearTerms' : 'storage.monthTerms'),
              style: hint,
            ),
          ),
        if (submit) ...[
          const SizedBox(height: 16),
          FilledButton(
            key: ValueKey('subscribe-$plan'),
            style: FilledButton.styleFrom(
              backgroundColor: Colors.white,
              foregroundColor: Colors.black,
              minimumSize: const Size.fromHeight(48),
              visualDensity: VisualDensity.standard,
              textStyle: const TextStyle(
                fontWeight: FontWeight.w700,
                fontSize: 16,
              ),
              foregroundBuilder: (context, states, child) => ShaderMask(
                blendMode: BlendMode.srcIn,
                shaderCallback: AppColors.brandAccentGradient.createShader,
                child: child,
              ),
            ),
            onPressed: _busy || _checkout != null
                ? null
                : () => _action('start', plan: annual ? 'annual' : plan),
            child: Text(loc.t('creatorAd.pay'), textAlign: TextAlign.center),
          ),
        ],
        if (status == 'active' || status == 'paymentPending')
          TextButton(
            style: TextButton.styleFrom(foregroundColor: Colors.white70),
            onPressed: _busy ? null : () => _action('cancelSubscription'),
            child: Text(loc.t('storage.cancel')),
          ),
        if (!inEditor) ...[
          const Divider(height: 40, color: Colors.white12),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(loc.t('storage.currentPlan'), style: hint),
                    Text(
                      choosing
                          ? (gifted ? premium : loc.t('storage.basic'))
                          : premium,
                      style: const TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 16,
                      ),
                    ),
                  ],
                ),
              ),
              refresh,
            ],
          ),
          const SizedBox(height: 10),
          LinearProgressIndicator(
            borderRadius: BorderRadius.circular(4),
            backgroundColor: Colors.white12,
            color: AppColors.lightBlue,
            value: (used / data['limitBytes']).clamp(0.0, 1.0),
          ),
          const SizedBox(height: 8),
          Text(
            loc.t(
              'storage.used',
              params: {'used': size(used), 'limit': size(data['limitBytes'])},
            ),
            style: hint,
          ),
          if (locked) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                const Icon(Icons.lock_outline, color: Colors.white70, size: 16),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    '$premium · ${size(data['premiumUsedBytes'])}',
                    style: hint,
                  ),
                ),
              ],
            ),
            Text(loc.t('storage.afterEnd'), style: hint),
          ],
        ],
        if (gifted)
          Text(loc.t('storage.giftUntil', params: {'date': date(gift)})),
      ],
    );
  }
}

class _PlanTile extends StatelessWidget {
  const _PlanTile({
    super.key,
    required this.title,
    required this.price,
    required this.capacity,
    required this.selected,
    required this.onTap,
    this.basic = false,
  });

  final String title;
  final String price;
  final String? capacity;
  final bool selected;
  final VoidCallback? onTap;
  final bool basic;

  @override
  Widget build(BuildContext context) {
    final indicator = Icon(
      selected ? Icons.check_circle : Icons.radio_button_unchecked,
      color: selected ? AppColors.lightBlue : Colors.white38,
      size: 19,
    );
    final heading = Text(
      title,
      style: const TextStyle(
        fontSize: 16,
        color: Colors.white,
        fontWeight: FontWeight.w600,
      ),
    );
    final volume = Text(
      capacity ?? '',
      style: TextStyle(
        fontSize: basic ? 15 : 24,
        fontWeight: basic ? FontWeight.w500 : FontWeight.w700,
        color: basic ? Colors.white70 : Colors.white,
      ),
    );
    final amount = Text(
      price,
      style: TextStyle(
        color: basic ? Colors.white70 : Colors.white,
        fontSize: basic ? 14 : 16,
        fontWeight: FontWeight.w600,
      ),
    );
    return Semantics(
      selected: selected,
      inMutuallyExclusiveGroup: true,
      button: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: selected ? AppColors.brandAccentGradient : null,
          color: selected ? null : Colors.white24,
        ),
        child: Padding(
          padding: const EdgeInsets.all(1.5),
          child: Material(
            color: const Color(0xff151515),
            borderRadius: BorderRadius.circular(16.5),
            clipBehavior: Clip.antiAlias,
            child: Ink(
              decoration: BoxDecoration(
                gradient: basic
                    ? null
                    : const LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: [
                          Color(0xff291828),
                          Color(0xff1a1b29),
                          Color(0xff112833),
                        ],
                      ),
              ),
              child: InkWell(
                onTap: onTap,
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 15,
                  ),
                  child: basic
                      ? Row(
                          children: [
                            Expanded(
                              child: Wrap(
                                alignment: WrapAlignment.spaceBetween,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                spacing: 10,
                                runSpacing: 4,
                                children: [
                                  heading,
                                  if (capacity != null) volume,
                                  amount,
                                ],
                              ),
                            ),
                            const SizedBox(width: 12),
                            indicator,
                          ],
                        )
                      : Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(child: heading),
                                indicator,
                              ],
                            ),
                            const SizedBox(height: 12),
                            const Spacer(),
                            volume,
                            Text(
                              context.watch<LocalizationService>().t(
                                'storage.totalStorage',
                              ),
                              style: const TextStyle(
                                fontSize: 12,
                                color: Colors.white70,
                              ),
                            ),
                            const SizedBox(height: 12),
                            amount,
                          ],
                        ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
