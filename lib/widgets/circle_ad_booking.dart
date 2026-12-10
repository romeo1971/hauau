import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/circle_service.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';

class CircleAdBooking extends StatefulWidget {
  const CircleAdBooking({
    super.key,
    required this.avatarId,
    required this.circle,
  });
  final String avatarId;
  final CircleRow circle;
  @override
  State<CircleAdBooking> createState() => _CircleAdBookingState();
}

class _CircleAdBookingState extends State<CircleAdBooking> {
  String? id;
  CircleRow? draft;
  bool busy = false, booked = false;
  Future<void> book() async {
    if (busy || booked) return;
    setState(() => busy = true);
    final loc = context.read<LocalizationService>(),
        login = currentOwnerLogin();
    bool current() => mounted && login == currentOwnerLogin();
    final api = FirebaseFunctions.instanceFor(
      region: 'us-central1',
    ).httpsCallable('timelineAdAction');
    final fields = {
      'kind': 'circle',
      'avatarId': widget.avatarId,
      'circleId': widget.circle['id'],
      'id': id ??= CircleService.newId(),
    };
    try {
      draft ??= CircleRow.from(
        (await api.call({...fields, 'action': 'save'})).data as Map,
      );
      if (!current()) return;
      final quote = draft!['quote'],
          price = NumberFormat.simpleCurrency(
            locale: loc.activeCode,
            name: 'EUR',
          ).format(quote['cents'] / 100);
      final accepted = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(widget.circle['title']),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('1.000 ${loc.t('timelineAd.view')} · $price'),
              TextButton(
                onPressed: () => launchUrl(
                  Uri.parse(
                    'https://${FirebaseFunctions.instance.app.options.projectId}.web.app/terms.html',
                  ),
                ),
                child: Text(loc.t('campaignShop.terms')),
              ),
              Text(loc.t('timelineAd.bookNow')),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(loc.t('buttons.cancel')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(
                loc.t(
                  'campaignShop.payCredits',
                  params: {'count': quote['cents'].toString()},
                ),
              ),
            ),
          ],
        ),
      );
      if (accepted != true || !current()) return;
      await api.call({
        ...fields,
        'action': 'fund',
        'signature': draft!['signature'],
        'approved': true,
        'quote': quote,
      });
      if (current()) setState(() => booked = true);
    } catch (e) {
      if (e is FirebaseFunctionsException && e.code == 'failed-precondition')
        draft = null;
      if (current())
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Align(
    alignment: AlignmentDirectional.centerStart,
    child: TextButton.icon(
      onPressed: busy || booked ? null : book,
      icon: Icon(booked ? Icons.check : Icons.campaign_outlined),
      label: Text(
        context.watch<LocalizationService>().t(
          booked ? 'timelineAd.active' : 'timelineAd.title',
        ),
      ),
    ),
  );
}
