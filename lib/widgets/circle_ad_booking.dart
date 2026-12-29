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
  bool busy = false, booked = false;
  Future<void> book() async {
    if (busy) return;
    setState(() => busy = true);
    final loc = context.read<LocalizationService>(),
        login = currentOwnerLogin();
    bool current() => mounted && login == currentOwnerLogin();
    final api = FirebaseFunctions.instanceFor(
      region: 'us-central1',
    ).httpsCallable('timelineAdAction');
    final scope = {
      'kind': 'circle',
      'avatarId': widget.avatarId,
      'circleId': widget.circle['id'],
    };
    try {
      String? after;
      while (current()) {
        final draft = CircleRow.from(
          (await api.call({
                ...scope,
                'id': id ??= CircleService.newId(),
                'action': 'save',
                'after': ?after,
              })).data
              as Map,
        );
        if (!mounted || !current()) return;
        if (draft['approved'] == true) {
          // A lost response must not start another purchase.
          id = null;
          setState(() => booked = draft['state'] == 'active');
          return;
        }
        final publication = draft['publication'] as Map;
        // Two editions can share both the Circle title and the post titles.
        // The server compares the full revision, including on retries.
        String edition(Map row) {
          final revision = row['revision'] as String;
          return '#${revision.length > 10 ? revision.substring(0, 10) : revision}';
        }

        final quote = draft['quote'];
        final packages = draft['packages'] as List;
        final price = quote == null
            ? null
            : NumberFormat.simpleCurrency(
                locale: loc.activeCode,
                name: 'EUR',
              ).format(quote['cents'] / 100);
        final choice = await showDialog<CircleRow>(
          context: context,
          builder: (ctx) => AlertDialog(
            scrollable: true,
            title: Text(publication['title']),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text("${loc.t('circles.published')} · ${edition(publication)}"),
                for (final title in publication['postTitles']) Text('• $title'),
                for (final row in packages) ...[
                  const Divider(),
                  Text(
                    "${row['title']} ${edition(row)} · ${row['remaining']} / 1.000 ${loc.t('timelineAd.view')}",
                  ),
                  if (row['state'] == 'active' &&
                      row['revision'] == publication['revision'])
                    Text(loc.t('timelineAd.active'))
                  else
                    TextButton.icon(
                      icon: const Icon(Icons.play_arrow),
                      label: Text(
                        row['revision'] == publication['revision']
                            ? loc.t('timelineAd.resume')
                            : "${loc.t('timelineAd.resume')} → ${publication['title']} ${edition(publication)}",
                      ),
                      onPressed: () => Navigator.pop(ctx, {
                        'action': 'reactivate',
                        'id': row['id'],
                        'previous': row['previous'],
                      }),
                    ),
                ],
                if (draft['next'] != null)
                  TextButton(
                    onPressed: () => Navigator.pop(ctx, {'action': 'more'}),
                    child: Text(loc.t('timelineAd.more')),
                  ),
                if (price != null) ...[
                  const Divider(),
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
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: Text(loc.t('buttons.cancel')),
              ),
              if (quote != null)
                FilledButton(
                  onPressed: () => Navigator.pop(ctx, {
                    'action': 'fund',
                    'id': draft['id'],
                    'signature': draft['signature'],
                    'quote': quote,
                  }),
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
        if (choice == null || !current()) return;
        if (choice['action'] == 'more') {
          after = draft['next'] as String;
          continue;
        }
        await api.call({
          ...scope,
          ...choice,
          'revision': publication['revision'],
          'approved': true,
        });
        if (current()) {
          setState(() {
            if (choice['action'] == 'fund') id = null;
            booked = true;
          });
        }
        return;
      }
    } catch (e) {
      if (mounted && current()) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Align(
    alignment: AlignmentDirectional.centerStart,
    child: TextButton.icon(
      onPressed: busy ? null : book,
      icon: Icon(booked ? Icons.check : Icons.campaign_outlined),
      label: Text(
        context.watch<LocalizationService>().t(
          booked ? 'timelineAd.active' : 'timelineAd.title',
        ),
      ),
    ),
  );
}
