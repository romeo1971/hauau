import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../models/user_profile.dart'
    show hasStandardSellerFeeConsent, sellerFeeVersion;
import '../theme/app_theme.dart';
import 'media_price_amount.dart' show SellerFeeExample;
import 'profile_contact_fields.dart';

Future<bool?> editSellerInformation(
  BuildContext context,
  String uid,
  Map<String, dynamic> profile, {
  bool onboarding = false,
  bool negotiatedRates = false,
}) => showDialog<bool>(
  context: context,
  builder: (context) => TextSelectionTheme(
    data: TextSelectionTheme.of(
      context,
    ).copyWith(selectionColor: const Color(0xFF355F82)),
    child: _IdentityEditor(uid, profile, onboarding, negotiatedRates),
  ),
);

class _IdentityEditor extends StatefulWidget {
  final String uid;
  final Map<String, dynamic> profile;
  final bool onboarding, negotiatedRates;
  const _IdentityEditor(
    this.uid,
    this.profile,
    this.onboarding,
    this.negotiatedRates,
  );
  @override
  State<_IdentityEditor> createState() => _IdentityEditorState();
}

class _IdentityEditorState extends State<_IdentityEditor> {
  late final Map previous;
  bool declared = false;
  bool get requiresDeclaration {
    final old = widget.profile['sellerDeclaration'];
    return old is! Map || old['version'] != 'seller-professional-v1';
  }

  bool confirmed = false, saving = false, failed = false;
  bool feesAccepted = false;
  bool get pendingFeeVersion =>
      widget.profile['sellerDeclaration']?['feeVersion'] != sellerFeeVersion;
  bool get requiresFees =>
      !hasStandardSellerFeeConsent(widget.profile) ||
      widget.negotiatedRates && pendingFeeVersion;
  String? accountEmail;
  String? phoneRegion;
  bool _phoneEdited = false;
  final form = GlobalKey<FormState>();
  final controllers = <String, TextEditingController>{};
  static const labels = {
    'name': 'seller.company',
    'street': 'profile.streetAndNumber',
    'postalCode': 'profile.postalCode',
    'city': 'profile.city',
    'country': 'profile.country',
    'phone': 'seller.businessPhone',
    'register': 'seller.register',
  };

  @override
  void initState() {
    super.initState();
    previous = widget.profile['sellerDisclosure'] as Map? ?? {};
    final profile = widget.profile;
    accountEmail = _verifiedAccountEmail();
    final declaration = profile['sellerDeclaration'] as Map?;
    String? text(Object? value) =>
        value is String && value.trim().isNotEmpty ? value.trim() : null;
    for (final key in labels.keys) {
      final profileKey = 'business${key[0].toUpperCase()}${key.substring(1)}';
      final saved =
          (previous['kind'] == 'private' ? null : text(previous[key])) ??
          (key == 'name' || key == 'register' ? text(declaration?[key]) : null);
      final business = text(profile[profileKey]);
      final fallback = switch (key) {
        'name' => text(profile['companyName']),
        'phone' => text(profile['phoneNumber']),
        'street' || 'city' || 'postalCode' || 'country' => text(profile[key]),
        _ => null,
      };
      controllers[key] = TextEditingController(
        text: saved ?? business ?? fallback ?? '',
      );
      if (key == 'phone' &&
          saved == null &&
          business == null &&
          fallback != null) {
        phoneRegion = text(profile['phoneCountryCode']);
      }
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final phone = controllers['phone']!.text;
    if (phone.isNotEmpty && !phone.startsWith('+') && !phone.startsWith('00')) {
      phoneRegion ??= addressRegion.isEmpty ? 'DE' : addressRegion;
    }
  }

  @override
  void dispose() {
    for (final c in controllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  String get addressRegion =>
      profileCountry(context, controllers['country']!.text)?.countryCode ?? '';

  String? _verifiedAccountEmail() {
    final user = FirebaseAuth.instance.currentUser;
    return user != null && user.uid == widget.uid && user.emailVerified
        ? user.email
        : null;
  }

  String? get publicPhone {
    final value = controllers['phone']!.text.trim();
    // Keep an already published contact intact when editing another field.
    if (value.isNotEmpty && value == previous['phone'] && !_phoneEdited) {
      return value;
    }
    return internationalSellerPhone(
      value,
      phoneRegion ?? (addressRegion.isEmpty ? 'DE' : addressRegion),
    );
  }

  Future<void> save() async {
    if (saving ||
        accountEmail == null ||
        (requiresDeclaration && !declared) ||
        (requiresFees && !feesAccepted) ||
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
      final loc = context.read<LocalizationService>();
      final country = addressRegion;
      await FirebaseFunctions.instanceFor(
        region: 'us-central1',
      ).httpsCallable('setSellerDisclosure').call({
        'publish': true,
        'previousRevision': previous['revision'],
        if (pendingFeeVersion && feesAccepted)
          'fees': {
            'version': sellerFeeVersion,
            'accepted': feesAccepted,
            'locale': loc.activeCode,
            'text':
                '${loc.t('seller.feeConsent')}\n${loc.t('seller.gemaRate')}\n${loc.t('seller.feeExample')}',
          },
        if (requiresDeclaration)
          'declaration': {
            'accepted': declared,
            'version': 'seller-professional-v1',
            'text': loc.t('seller.professionalDeclaration'),
            'locale': loc.activeCode,
          },
        'party': {
          'kind': 'trader',
          for (final e in controllers.entries) e.key: e.value.text.trim(),
          'email': accountEmail,
          'country': country,
          'phone': publicPhone,
        },
      });
      if (mounted) Navigator.of(context).pop(true);
    } catch (error) {
      final details = error is FirebaseFunctionsException
          ? error.details
          : null;
      final emailChanged =
          details is Map &&
          (details['reason'] == 'email_changed' ||
              details['reason'] == 'unverified_email');
      if (emailChanged) {
        final user = FirebaseAuth.instance.currentUser;
        if (user?.uid == widget.uid) {
          try {
            await user!.reload();
          } on FirebaseAuthException {
            // The seller can retry once the account is reachable again.
          }
        }
      }
      if (mounted) {
        setState(() {
          if (emailChanged) {
            accountEmail = _verifiedAccountEmail();
            confirmed = false;
          }
          failed = true;
          saving = false;
        });
      }
    }
  }

  Widget _field(String key, LocalizationService loc) {
    if (key == 'email') {
      return InputDecorator(
        key: const ValueKey('email'),
        decoration: sellerContactDecoration(context, loc.t('auth.email'))
            .copyWith(
              suffixIconConstraints: const BoxConstraints(minWidth: 24),
              suffixIcon: Tooltip(
                message: loc.t('seller.emailSupportOnly'),
                child: const Icon(
                  Icons.lock_outline,
                  size: 14,
                  color: Colors.white60,
                ),
              ),
            ),
        child: SelectableText(
          accountEmail ?? loc.t('seller.verifyAccountEmail'),
          style: const TextStyle(fontSize: 14, color: Colors.white),
        ),
      );
    }
    final label = loc.t(labels[key]!);
    if (key == 'country') {
      return SellerCountryField(
        key: const ValueKey('country'),
        value: controllers[key]!.text,
        label: label,
        onChanged: saving
            ? null
            : (code) => setState(() {
                controllers[key]!.text = code;
                confirmed = false;
              }),
      );
    }
    if (key == 'phone') {
      return SellerPhoneField(
        key: const ValueKey('phone'),
        value: controllers[key]!.text,
        label: loc.t('profile.phoneNumber'),
        countryCode: phoneRegion,
        defaultCountry: addressRegion.isEmpty ? 'DE' : addressRegion,
        enabled: !saving,
        validator: (_) =>
            publicPhone == null ? loc.t('profile.phoneInvalid') : null,
        onChanged: (number, region) => setState(() {
          controllers[key]!.text = number;
          phoneRegion = region;
          _phoneEdited = true;
          confirmed = false;
        }),
      );
    }
    final identity = key == 'name' || key == 'register';
    return TextFormField(
      key: ValueKey(key),
      controller: controllers[key],
      enabled: !saving,
      readOnly: identity && !requiresDeclaration,
      style: const TextStyle(fontSize: 14, color: Colors.white),
      cursorColor: const Color(0xFF00FF94),
      textInputAction: TextInputAction.next,
      decoration: sellerContactDecoration(context, label).copyWith(
        helperText: key == 'register' && requiresDeclaration
            ? loc.t(
                'seller.registerExample',
                params: const {'entry': 'Amtsgericht Hamburg, HRB 12345'},
              )
            : null,
        helperStyle: const TextStyle(fontSize: 9, color: Colors.white70),
        helperMaxLines: 5,
      ),
      onChanged: (_) => setState(() {
        confirmed = false;
        if (identity) declared = false;
      }),
      validator: (v) {
        if (key == 'register') return null;
        if ((v ?? '').trim().isEmpty) return label;
        return null;
      },
    );
  }

  Widget _confirmation(String text, bool value, ValueChanged<bool> change) =>
      CheckboxListTile(
        dense: true,
        visualDensity: VisualDensity.compact,
        controlAffinity: ListTileControlAffinity.leading,
        contentPadding: EdgeInsets.zero,
        selected: value,
        selectedTileColor: const Color(0xFFD8EDE0),
        activeColor: const Color(0xFF265C40),
        checkColor: Colors.white,
        checkboxScaleFactor: 0.9,
        checkboxShape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(3),
        ),
        side: const BorderSide(color: Colors.white60, width: 1.2),
        value: value,
        title: Text(
          text,
          style: TextStyle(
            fontSize: 10,
            height: 1.3,
            color: value ? const Color(0xFF34463C) : const Color(0xFFBDBDBD),
            fontWeight: FontWeight.normal,
          ),
        ),
        onChanged: saving ? null : (v) => setState(() => change(v == true)),
      );

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final feeTerms = loc.t('seller.feeConsent').split('\n');
    const feeStyle = TextStyle(
      fontSize: 10,
      height: 1.35,
      color: Colors.white70,
      fontWeight: FontWeight.normal,
    );
    final canSave =
        !saving &&
        accountEmail != null &&
        confirmed &&
        (!requiresFees || feesAccepted) &&
        (!requiresDeclaration || declared);
    final actionLabel = Text(
      loc.t(
        widget.onboarding
            ? 'avatars.setup.next'
            : 'avatars.details.saveTooltip',
      ),
    );
    final gradient =
        (Theme.of(context).extension<AppGradients>() ??
                AppGradients.defaultDark())
            .magentaBlue;
    return AlertDialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      constraints: const BoxConstraints(maxWidth: 430),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      shadowColor: Colors.black54,
      elevation: 5,
      titlePadding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
      title: SelectableText(
        loc.t('seller.offerIdentity'),
        style: const TextStyle(fontSize: 16, fontWeight: FontWeight.normal),
      ),
      contentPadding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
      actionsPadding: const EdgeInsets.fromLTRB(12, 4, 12, 10),
      content: SizedBox(
        width: 398,
        child: SingleChildScrollView(
          child: Form(
            key: form,
            child: LayoutBuilder(
              builder: (context, constraints) {
                final scaled = MediaQuery.textScalerOf(context).scale(14) / 14;
                final width = constraints.maxWidth / scaled;
                final addressRow = width >= 320;
                final contactRow = width >= 350;
                Widget fields(List<(String, int)> parts) => Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (final (index, part) in parts.indexed) ...[
                      if (index > 0) const SizedBox(width: 8),
                      Expanded(flex: part.$2, child: _field(part.$1, loc)),
                    ],
                  ],
                );
                return Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _field('name', loc),
                    const SizedBox(height: 8),
                    _field('street', loc),
                    const SizedBox(height: 8),
                    if (addressRow)
                      fields([('postalCode', 2), ('city', 4), ('country', 3)])
                    else ...[
                      if (width >= 220)
                        fields([('postalCode', 2), ('city', 4)])
                      else ...[
                        _field('postalCode', loc),
                        const SizedBox(height: 8),
                        _field('city', loc),
                      ],
                      const SizedBox(height: 8),
                      _field('country', loc),
                    ],
                    const SizedBox(height: 8),
                    if (contactRow)
                      fields([('email', 6), ('phone', 5)])
                    else ...[
                      _field('email', loc),
                      const SizedBox(height: 8),
                      _field('phone', loc),
                    ],
                    if (requiresDeclaration ||
                        controllers['register']!.text.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      _field('register', loc),
                    ],
                    const SizedBox(height: 6),
                    // Field drags and keyboard shortcuts belong to the editable
                    // text. Keep cross-paragraph selection within the terms.
                    SelectionArea(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _confirmation(
                            loc.t('seller.publicIdentityConsent'),
                            confirmed,
                            (v) => confirmed = v,
                          ),
                          if (requiresDeclaration)
                            _confirmation(
                              loc.t('seller.professionalDeclaration'),
                              declared,
                              (v) => declared = v,
                            ),
                          if (pendingFeeVersion)
                            _confirmation(
                              feeTerms.first,
                              feesAccepted,
                              (v) => feesAccepted = v,
                            ),
                          const SizedBox(height: 10),
                          for (final paragraph in [
                            if (feeTerms.length > 1) feeTerms[1],
                            loc.t('seller.gemaRate'),
                            ...feeTerms.skip(2),
                          ])
                            Padding(
                              padding: const EdgeInsets.only(bottom: 5),
                              child: Text(paragraph, style: feeStyle),
                            ),
                          const SizedBox(height: 4),
                          Text(
                            loc.t('seller.priceTip'),
                            style: feeStyle.copyWith(color: Colors.white),
                          ),
                          const SellerFeeExample(),
                        ],
                      ),
                    ),
                    if (failed)
                      Text(
                        loc.t('avatars.details.saveFailed'),
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                  ],
                );
              },
            ),
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: saving ? null : () => Navigator.pop(context),
          style: TextButton.styleFrom(
            foregroundColor: Colors.grey.shade400,
            textStyle: const TextStyle(fontWeight: FontWeight.normal),
          ),
          child: Text(loc.t('buttons.cancel')),
        ),
        FilledButton(
          onPressed: canSave ? save : null,
          style: FilledButton.styleFrom(
            textStyle: const TextStyle(fontWeight: FontWeight.normal),
            backgroundColor: Colors.white,
            disabledBackgroundColor: Colors.white54,
            disabledForegroundColor: Colors.black54,
          ),
          child: canSave
              ? ShaderMask(
                  blendMode: BlendMode.srcIn,
                  shaderCallback: gradient.createShader,
                  child: actionLabel,
                )
              : actionLabel,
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
