import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/localization_service.dart';
import 'legal/contract_links.dart';

class StoragePlanCard extends StatefulWidget {
  const StoragePlanCard({super.key, required this.uid});
  final String uid;
  @override
  State<StoragePlanCard> createState() => _StoragePlanCardState();
}

class _StoragePlanCardState extends State<StoragePlanCard>
    with WidgetsBindingObserver {
  Map<String, dynamic>? _data;
  bool _busy = false;
  bool _error = false;
  bool _returned = false;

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
    if (_busy || FirebaseAuth.instance.currentUser?.uid != widget.uid) return;
    setState(() {
      _busy = true;
      _error = false;
    });
    try {
      if (action == 'cancel') {
        final loc = context.read<LocalizationService>();
        final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(
              _data?['status'] == 'open'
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
        if (ok != true ||
            !mounted ||
            FirebaseAuth.instance.currentUser?.uid != widget.uid) {
          return;
        }
      }
      final r = await FirebaseFunctions.instance
          .httpsCallable('manageStorageSubscription')
          .call({
            'action': action,
            'plan': ?plan,
            if (action == 'cancel') 'orderId': _data?['orderId'],
          });
      if (!mounted || FirebaseAuth.instance.currentUser?.uid != widget.uid) {
        return;
      }
      final result = Map<String, dynamic>.from(r.data as Map);
      setState(() => _data = result);
      if (result['url'] case final String url) {
        _returned = true;
        if (!await launchUrl(
          Uri.parse(url),
          mode: LaunchMode.externalApplication,
        )) {
          throw StateError('Checkout');
        }
      }
    } catch (_) {
      if (mounted && FirebaseAuth.instance.currentUser?.uid == widget.uid) {
        setState(() => _error = true);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final data = _data, status = data?['status'];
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
                const Icon(Icons.cloud_outlined),
                const SizedBox(width: 8),
                Expanded(child: Text(loc.t('storage.plan'))),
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
                  onPressed: _busy ? null : () => _action('cancel'),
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
              if (status == 'paymentPending')
                Text(loc.t('shop.paymentPending')),
              const ContractLinks(),
            ],
          ],
        ),
      ),
    );
  }
}
