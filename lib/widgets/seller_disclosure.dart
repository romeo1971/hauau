import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';

class SellerDisclosureButton extends StatefulWidget {
  const SellerDisclosureButton({super.key});
  @override
  State<SellerDisclosureButton> createState() => _SellerDisclosureButtonState();
}

class _SellerDisclosureButtonState extends State<SellerDisclosureButton> {
  bool loading = false;

  Future<void> edit() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null || loading) return;
    setState(() => loading = true);
    try {
      final profile =
          (await FirebaseFirestore.instance
                  .collection('users')
                  .doc(uid)
                  .get(const GetOptions(source: Source.server)))
              .data();
      if (!mounted ||
          profile == null ||
          FirebaseAuth.instance.currentUser?.uid != uid) {
        return;
      }
      await showDialog<void>(
        context: context,
        builder: (_) => _IdentityEditor(uid, profile),
      );
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.read<LocalizationService>().t(
                'avatars.details.saveFailed',
              ),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => OutlinedButton.icon(
    icon: const Icon(Icons.storefront_outlined),
    onPressed: loading ? null : edit,
    label: Text(context.watch<LocalizationService>().t('seller.offerIdentity')),
  );
}

class _IdentityEditor extends StatefulWidget {
  final String uid;
  final Map<String, dynamic> profile;
  const _IdentityEditor(this.uid, this.profile);
  @override
  State<_IdentityEditor> createState() => _IdentityEditorState();
}

class _IdentityEditorState extends State<_IdentityEditor> {
  late final Map previous;
  String? kind;
  bool confirmed = false, saving = false, failed = false;
  final form = GlobalKey<FormState>();
  final controllers = <String, TextEditingController>{};
  static const labels = {
    'name': 'common.name',
    'street': 'profile.streetAndNumber',
    'postalCode': 'profile.postalCode',
    'city': 'profile.city',
    'country': 'profile.country',
    'email': 'auth.email',
    'phone': 'seller.businessPhone',
    'register': 'seller.register',
  };

  @override
  void initState() {
    super.initState();
    previous = widget.profile['sellerDisclosure'] as Map? ?? {};
    kind = previous['kind'] as String?;
    for (final key in labels.keys) {
      final profileKey = 'business${key[0].toUpperCase()}${key.substring(1)}';
      final suggestion = widget.profile[profileKey];
      controllers[key] = TextEditingController(
        text: (previous[key] ?? (suggestion is String ? suggestion : ''))
            .toString(),
      );
    }
  }

  @override
  void dispose() {
    for (final c in controllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> save() async {
    if (saving ||
        kind == null ||
        !confirmed ||
        !form.currentState!.validate() ||
        FirebaseAuth.instance.currentUser?.uid != widget.uid) {
      return;
    }
    setState(() {
      saving = true;
      failed = false;
    });
    try {
      await FirebaseFunctions.instanceFor(
        region: 'us-central1',
      ).httpsCallable('setSellerDisclosure').call({
        'publish': true,
        'previousRevision': previous['revision'],
        'party': {
          'kind': kind,
          for (final e in controllers.entries)
            if (kind == 'trader' || e.key == 'name') e.key: e.value.text.trim(),
        },
      });
      if (mounted) Navigator.of(context).pop();
    } catch (_) {
      if (mounted) {
        setState(() {
          failed = true;
          saving = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return AlertDialog(
      title: Text(loc.t('seller.offerIdentity')),
      content: SingleChildScrollView(
        child: Form(
          key: form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              DropdownButtonFormField<String>(
                initialValue: kind,
                isExpanded: true,
                decoration: InputDecoration(
                  labelText: loc.t('seller.chooseSellerType'),
                ),
                items: [
                  for (final k in ['private', 'trader'])
                    DropdownMenuItem(
                      value: k,
                      child: Text(
                        loc.t(
                          k == 'private'
                              ? 'seller.privateTrader'
                              : 'seller.commercialTrader',
                        ),
                      ),
                    ),
                ],
                onChanged: saving
                    ? null
                    : (k) => setState(() {
                        kind = k;
                        confirmed = false;
                      }),
              ),
              if (kind != null)
                for (final e in labels.entries)
                  if (kind == 'trader' || e.key == 'name')
                    TextFormField(
                      controller: controllers[e.key],
                      enabled: !saving,
                      keyboardType: e.key == 'email'
                          ? TextInputType.emailAddress
                          : e.key == 'phone'
                          ? TextInputType.phone
                          : TextInputType.text,
                      decoration: InputDecoration(labelText: loc.t(e.value)),
                      onChanged: (_) {
                        if (confirmed) setState(() => confirmed = false);
                      },
                      validator: (v) {
                        if (e.key == 'register') return null;
                        if ((v ?? '').trim().isEmpty) return loc.t(e.value);
                        if (e.key == 'email' &&
                            !RegExp(
                              r'^[^\s@]+@[^\s@]+\.[^\s@]+$',
                            ).hasMatch(v!.trim())) {
                          return loc.t('auth.errorInvalidEmail');
                        }
                        return null;
                      },
                    ),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: confirmed,
                title: Text(loc.t('seller.publicIdentityConsent')),
                onChanged: saving || kind == null
                    ? null
                    : (v) => setState(() => confirmed = v == true),
              ),
              if (failed)
                Text(
                  loc.t('avatars.details.saveFailed'),
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: saving ? null : () => Navigator.pop(context),
          child: Text(loc.t('buttons.cancel')),
        ),
        FilledButton(
          onPressed: saving || !confirmed ? null : save,
          child: Text(loc.t('avatars.details.saveTooltip')),
        ),
      ],
    );
  }
}

class SellerOfferDetails extends StatelessWidget {
  final Map? seller;
  const SellerOfferDetails(this.seller, {super.key});
  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    if (seller == null) return Text(loc.t('seller.identityUnavailable'));
    final s = seller!, private = s['kind'] == 'private';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            loc.t('seller.offerIdentity'),
            style: Theme.of(context).textTheme.labelMedium,
          ),
          SelectableText(
            [
              s['name'],
              loc.t(
                private ? 'seller.privateTrader' : 'seller.commercialTrader',
              ),
            ].join(' · '),
          ),
          if (private)
            Text(loc.t('seller.privateConsumerNotice'))
          else
            SelectableText(
              [
                s['street'],
                [s['postalCode'], s['city']].join(' '),
                s['country'],
                s['email'],
                s['phone'],
                s['register'],
              ].whereType<String>().join('\n'),
            ),
        ],
      ),
    );
  }
}
