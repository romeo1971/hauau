import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../models/media_models.dart';
import '../models/media_money.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart';
import 'custom_currency_select.dart';
import 'custom_price_field.dart';
import 'media_credit_loss_dialog.dart';
import 'media_price_amount.dart';
import 'media_music_rights.dart';
import 'media/parental_advisory.dart';

const _priceGradient = AppColors.brandAccentGradient;

String describeMediaPrice(ResolvedMediaPrice price, LocalizationService loc) {
  final key = switch (price.source) {
    MediaPriceSource.global => 'gallery.audioPrice.usingGlobal',
    MediaPriceSource.individual => 'gallery.audioPrice.ownActive',
    MediaPriceSource.free => 'gallery.price.free',
    MediaPriceSource.unset => 'gallery.audioPrice.unset',
  };
  return loc.t(
    key,
    params: {'price': localizedMediaAmount(price.amount, price.currency, loc)},
  );
}

/// The gallery keeps inline drafts when an audio card scrolls out of view.
/// A modal owns its draft for the lifetime of that dialog.
class MediaPriceDraft {
  bool? _useGlobal;
  String _ownText = '';
  String _currency = '€';
  String _creditText = '';
  bool _creditDetails = false;
  int? _initialCreditPrice;
  int? get _creditPrice => readCreditPriceEurCents(int.tryParse(_creditText));
  bool get _validCreditPrice => _creditText.isEmpty || _creditPrice != null;

  bool get _editing => _useGlobal != null;
  double? get _ownAmount => parseMediaPrice(_ownText);

  void _start(AvatarMedia media, Map? standard) {
    final own = media.resolvePrice(null);
    final hasOwn = own.source == MediaPriceSource.individual;
    _useGlobal =
        (media.useGlobalPrice || !hasOwn) && standard?['enabled'] == true;
    _ownText = hasOwn ? own.amount.toStringAsFixed(2).replaceAll('.', ',') : '';
    _currency = mediaCurrencySymbol(own.currency);
    _initialCreditPrice = media.creditPriceEurCents;
    _creditText = _initialCreditPrice?.toString() ?? '';
    _creditDetails = false;
  }
}

class MediaPriceEditor extends StatefulWidget {
  const MediaPriceEditor({
    super.key,
    required this.media,
    required this.standard,
    required this.draft,
    required this.onSave,
    this.sellerUid,
  });

  final AvatarMedia media;
  final String? sellerUid;
  final Map? standard;
  final MediaPriceDraft draft;
  final Future<bool> Function(Map<String, dynamic> changes) onSave;

  @override
  State<MediaPriceEditor> createState() => _MediaPriceEditorState();
}

class _MediaPriceEditorState extends State<MediaPriceEditor> {
  final _controller = TextEditingController();
  bool _saving = false;
  MediaPriceDraft get draft => widget.draft;
  bool get _canComparePrices =>
      widget.media.type == AvatarMediaType.audio ||
      widget.standard?['enabled'] == true;
  bool get _showsGlobal => draft._useGlobal == true && _canComparePrices;
  String get _selectionCurrency => _showsGlobal
      ? mediaCurrencySymbol(widget.standard?['currency'] as String?)
      : draft._currency;

  @override
  void initState() {
    super.initState();
    _syncField();
  }

  @override
  void didUpdateWidget(MediaPriceEditor oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncField();
  }

  void _syncField() {
    if (!draft._editing) return;
    final text = _showsGlobal
        ? ((widget.standard?['price'] as num?) ?? 0)
              .toStringAsFixed(2)
              .replaceAll('.', ',')
        : draft._ownText;
    if (text != _controller.text) {
      _controller.value = TextEditingValue(
        text: text,
        selection: TextSelection.collapsed(offset: text.length),
      );
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _save(Map<String, dynamic> changes) async {
    if (_saving) return;
    setState(() => _saving = true);
    FocusScope.of(context).unfocus();
    final submitted = draft;
    try {
      final media = widget.media;
      final seller = widget.sellerUid;
      final affectsPrice =
          changes.isEmpty ||
          changes.keys.any(
            (key) => const {
              'isFree',
              'price',
              'currency',
              'useGlobalPrice',
              'creditPriceEurCents',
            }.contains(key),
          );
      if (affectsPrice) {
        int? resultingPrice() => effectiveMediaCredits(
          AvatarMedia.fromMap({...widget.media.toMap(), ...changes}),
          widget.standard,
        );
        final next = resultingPrice();
        final changed =
            next != effectiveMediaCredits(media, widget.standard) ||
            changes.containsKey('creditPriceEurCents') ||
            !media.hasSaleRightsFor(seller);
        if (changed && creditSaleLosesMoney(next)) {
          final accepted = await confirmCreditLoss(context, [next]);
          if (!mounted ||
              !accepted ||
              seller != widget.sellerUid ||
              !identical(submitted, draft) ||
              !media.isSamePriceSource(widget.media) ||
              next != resultingPrice()) {
            return;
          }
        }
      }
      if (await widget.onSave(changes)) submitted._useGlobal = null;
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _saveSelection() {
    final global = _showsGlobal;
    final amount = draft._ownAmount;
    if ((!global && amount == null) ||
        !supportedMediaCurrency(_selectionCurrency)) {
      return;
    }
    _save({
      'useGlobalPrice': global,
      if (!global) 'price': amount,
      if (!global) 'currency': draft._currency,
      if (draft._creditPrice != draft._initialCreditPrice)
        'creditPriceEurCents': draft._creditPrice,
    });
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final price = widget.media.resolvePrice(widget.standard);
    final editing = draft._editing;
    return AbsorbPointer(
      absorbing: _saving,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (editing) ...[
            _input(loc),
            SelectionArea(
              child: _PriceHelp(
                status: describeMediaPrice(price, loc),
                globalEnabled: widget.standard?['enabled'] == true,
                invalidAmount: !_showsGlobal && draft._ownAmount == null,
              ),
            ),
          ] else
            _summary(price),
          if (!editing &&
              price.amount > 0 &&
              !widget.media.hasSaleRightsFor(widget.sellerUid))
            TextButton(
              onPressed: _saving ? null : () => _save({}),
              child: Text(loc.t('seller.saleRightsAction')),
            ),
        ],
      ),
    );
  }

  Widget _summary(ResolvedMediaPrice price) {
    final loc = context.watch<LocalizationService>();
    final freeOverride = price.source == MediaPriceSource.free;
    final amount = MediaPriceAmount(
      amount: price.amount,
      symbol: mediaCurrencySymbol(price.currency),
      isGlobal: price.source == MediaPriceSource.global,
    );
    final label = Text(
      context.watch<LocalizationService>().t(
        price.amount == 0 ? 'gallery.price.free' : 'gallery.price.paid',
      ),
      style: TextStyle(
        color: freeOverride ? Colors.white54 : Colors.white,
        fontSize: 12,
        fontWeight: FontWeight.w500,
      ),
    );
    final toggle = InkWell(
      onTap:
          _saving ||
              freeOverride &&
                  !supportedMediaCurrency(
                    AvatarMedia.fromMap({
                      ...widget.media.toMap(),
                      'isFree': false,
                    }).resolvePrice(widget.standard).currency,
                  )
          ? null
          : () => _save({'isFree': !freeOverride}),
      child: Center(
        child: freeOverride
            ? label
            : ShaderMask(
                shaderCallback: _priceGradient.createShader,
                child: label,
              ),
      ),
    );
    final actions = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (!freeOverride && price.source != MediaPriceSource.unset)
          ShaderMask(
            shaderCallback: _priceGradient.createShader,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  mediaPriceCredits(
                        price.amount,
                        price.currency,
                        widget.media.creditPriceEurCents,
                      )?.toString() ??
                      '—',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(width: 3),
                const Icon(Icons.diamond, size: 12, color: Colors.white),
              ],
            ),
          ),
        if (!freeOverride)
          IconButton(
            onPressed: _saving
                ? null
                : () {
                    ScaffoldMessenger.maybeOf(context)?.removeCurrentSnackBar();
                    setState(() {
                      draft._start(widget.media, widget.standard);
                      _syncField();
                    });
                  },
            icon: Badge(
              isLabelVisible: price.source == MediaPriceSource.individual,
              backgroundColor: AppColors.magenta,
              child: const Icon(
                Icons.edit_outlined,
                size: 18,
                color: Colors.white70,
              ),
            ),
            visualDensity: VisualDensity.compact,
          ),
        PopupMenuButton<String>(
          enabled: !_saving,
          icon: const Icon(Icons.more_horiz, size: 20),
          tooltip:
              '${loc.t('music.title')} · ${loc.t('release.date')} · ${loc.t('release.explicit')}',
          onSelected: (choice) async {
            if (choice == 'music') {
              await showMediaMusicRights(
                context,
                widget.media,
                widget.sellerUid,
                paid: price.amount > 0,
              );
              return;
            }
            if (choice == 'explicit') {
              await _save({'explicitContent': !widget.media.explicitContent});
              return;
            }
            if (choice == 'clear') {
              await _save({'releaseDate': null});
              return;
            }
            final today = DateUtils.dateOnly(DateTime.now());
            final current = DateTime.tryParse(widget.media.releaseDate ?? '');
            final date = await showDatePicker(
              context: context,
              initialDate: current != null && !current.isAfter(today)
                  ? current
                  : today,
              firstDate: DateTime(1),
              lastDate: today,
              helpText: loc.t('release.date'),
            );
            if (!mounted || date == null) return;
            await _save({
              'releaseDate': date.toIso8601String().substring(0, 10),
            });
          },
          itemBuilder: (ctx) => [
            PopupMenuItem(value: 'music', child: Text(loc.t('music.title'))),
            PopupMenuItem(
              value: 'date',
              child: Text(
                [loc.t('release.date'), ?widget.media.releaseDate].join(' · '),
              ),
            ),
            if (widget.media.releaseDate != null)
              PopupMenuItem(
                value: 'clear',
                child: Text(
                  '${MaterialLocalizations.of(ctx).deleteButtonTooltip} · ${loc.t('release.date')}',
                ),
              ),
            CheckedPopupMenuItem(
              value: 'explicit',
              checked: widget.media.explicitContent,
              child: Text(loc.t('release.advisory')),
            ),
          ],
        ),
      ],
    );
    return ColoredBox(
      color: const Color(0x20FFFFFF),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final narrow = constraints.maxWidth < 264;
            return Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (widget.media.explicitContent) const ParentalAdvisory(),
                SizedBox(
                  height: 40,
                  child: Row(
                    children: [
                      Expanded(
                        child: Align(
                          alignment: AlignmentDirectional.centerStart,
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: amount,
                          ),
                        ),
                      ),
                      if (narrow)
                        const Spacer()
                      else
                        Expanded(flex: 2, child: toggle),
                      actions,
                    ],
                  ),
                ),
                if (narrow)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: toggle,
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _input(LocalizationService loc) {
    final audio = widget.media.type == AvatarMediaType.audio;
    final standard = widget.standard;
    final global = _showsGlobal;
    final globalEnabled = standard?['enabled'] == true;
    final globalCurrency = mediaCurrencySymbol(
      standard?['currency'] as String?,
    );
    final currency = _selectionCurrency;
    final ownLabel = loc.t('gallery.price.myPrice');
    final globalLabel = loc.t('gallery.price.global');
    final own = draft._ownAmount;
    final field = Row(
      mainAxisSize: audio ? MainAxisSize.min : MainAxisSize.max,
      children: [
        Flexible(
          fit: audio ? FlexFit.loose : FlexFit.tight,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SizedBox(
                height: 22,
                child: CustomPriceField(
                  isEditing: true,
                  autofocus: true,
                  hintText: '0,00',
                  controller: _controller,
                  readOnly: _saving,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  onChanged: (text) => setState(() {
                    draft._ownText = text;
                    draft._currency = currency;
                    draft._useGlobal = false;
                  }),
                ),
              ),
              Text(
                global ? globalLabel : ownLabel,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: Colors.black87, fontSize: 9),
              ),
            ],
          ),
        ),
        CustomCurrencySelect(
          value: currency,
          onChanged: (value) {
            if (value == null || value == currency) return;
            setState(() {
              draft._ownText = _controller.text;
              draft._currency = value;
              draft._useGlobal = false;
            });
          },
        ),
      ],
    );
    final switchPrice = Semantics(
      button: true,
      child: InkWell(
        onTap: () => setState(() {
          draft._useGlobal = !global;
          _syncField();
        }),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.swap_horiz, size: 16, color: Colors.white),
              const SizedBox(width: 3),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 66),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        global ? ownLabel : globalLabel,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                        ),
                      ),
                      Text(
                        global
                            ? (own == null
                                  ? '—'
                                  : localizedMediaAmount(
                                      own,
                                      draft._currency,
                                      loc,
                                    ))
                            : localizedMediaAmount(
                                (standard?['price'] as num?) ?? 0,
                                globalCurrency,
                                loc,
                              ),
                        style: const TextStyle(
                          color: Colors.black87,
                          fontSize: 10,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
    final creditToggle = IconButton(
      tooltip: loc.t('gallery.price.creditAmount'),
      isSelected: draft._creditDetails,
      icon: const Icon(Icons.diamond, color: Colors.white, size: 16),
      onPressed: () =>
          setState(() => draft._creditDetails = !draft._creditDetails),
    );
    final actions = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          icon: const Icon(Icons.close),
          tooltip: loc.t('buttons.cancel'),
          onPressed: _saving
              ? null
              : () => setState(() => draft._useGlobal = null),
        ),
        IconButton(
          icon: const Icon(Icons.check),
          tooltip: loc.t('avatars.details.saveTooltip'),
          onPressed:
              _saving ||
                  !supportedMediaCurrency(currency) ||
                  (global ? !globalEnabled : own == null) ||
                  !draft._validCreditPrice
              ? null
              : _saveSelection,
        ),
      ],
    );
    return DecoratedBox(
      decoration: const BoxDecoration(gradient: _priceGradient),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final wrap = constraints.maxWidth < (audio ? 304 : 250);
            return Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  textDirection: TextDirection.ltr,
                  mainAxisAlignment: audio
                      ? MainAxisAlignment.spaceBetween
                      : MainAxisAlignment.start,
                  children: [
                    Flexible(
                      fit: audio ? FlexFit.loose : FlexFit.tight,
                      child: audio
                          ? Padding(
                              padding: const EdgeInsets.only(left: 12),
                              child: field,
                            )
                          : field,
                    ),
                    if (_canComparePrices) switchPrice,
                    if (audio && !wrap) creditToggle,
                    if (!wrap) actions,
                  ],
                ),
                if (!audio)
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 210),
                      child: _creditField(loc),
                    ),
                  ),
                if (wrap)
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [if (audio) creditToggle, actions],
                  ),
                if (audio && draft._creditDetails)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(4, 2, 4, 8),
                    child: Row(
                      children: [
                        SizedBox(
                          width: 96,
                          child: _creditField(loc, inlineAudio: true),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            loc.t('campaign.creditValue'),
                            style: const TextStyle(
                              color: Colors.black87,
                              fontSize: 12,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _creditField(LocalizationService loc, {bool inlineAudio = false}) =>
      TextFormField(
        initialValue: draft._creditText,
        keyboardType: TextInputType.number,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly],
        decoration: InputDecoration(
          labelText: inlineAudio
              ? loc.t('campaignShop.creditUnit')
              : loc.t('gallery.price.creditAmount'),
          isDense: inlineAudio ? true : null,
          helperText: inlineAudio ? null : loc.t('campaign.creditValue'),
        ),
        onChanged: (value) => setState(() => draft._creditText = value),
      );
}

class _PriceHelp extends StatelessWidget {
  const _PriceHelp({
    required this.status,
    required this.globalEnabled,
    required this.invalidAmount,
  });

  final String status;
  final bool globalEnabled;
  final bool invalidAmount;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();

    Widget line(IconData icon, String text) => Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 16, color: Colors.white70),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            text,
            style: const TextStyle(
              color: Colors.white70,
              fontSize: 10,
              height: 1.35,
            ),
          ),
        ),
      ],
    );

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          line(Icons.remove_circle_outline, loc.t('gallery.price.commission')),
          const SizedBox(height: 4),
          line(Icons.lightbulb_outline, loc.t('seller.priceTip')),
          const SellerFeeExample(),
          const SizedBox(height: 4),
          if (!globalEnabled)
            line(
              Icons.visibility_off,
              '$status ${loc.t('gallery.price.enableHint')}',
            )
          else
            line(Icons.swap_horiz, loc.t('gallery.audioPrice.switch')),
          if (invalidAmount) ...[
            const SizedBox(height: 4),
            Semantics(
              liveRegion: true,
              child: line(
                Icons.info_outline,
                loc.t('gallery.price.enterAmount'),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class MediaPriceDialog extends StatefulWidget {
  const MediaPriceDialog({
    super.key,
    required this.media,
    required this.draft,
    required this.standard,
    required this.preview,
    required this.onSave,
    this.sellerUid,
  });

  final AvatarMedia media;
  final String? sellerUid;
  final MediaPriceDraft draft;
  final Map? standard;
  final Widget preview;
  final Future<bool> Function(Map<String, dynamic> changes) onSave;

  @override
  State<MediaPriceDialog> createState() => _MediaPriceDialogState();
}

class _MediaPriceDialogState extends State<MediaPriceDialog> {
  bool _saving = false;

  Future<bool> _save(Map<String, dynamic> changes) async {
    if (_saving) return false;
    setState(() => _saving = true);
    try {
      return await widget.onSave(changes);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final title = context.watch<LocalizationService>().t(
      'gallery.price.${widget.media.type.name}Title',
    );
    final landscape = (widget.media.aspectRatio ?? 9 / 16) >= 1;
    return PopScope(
      canPop: !_saving,
      child: Dialog(
        backgroundColor: const Color(0xFF1E1E1E),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
        clipBehavior: Clip.antiAlias,
        child: SizedBox(
          width: 328,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 8, 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        title,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 18,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    IconButton(
                      icon: const Icon(Icons.close, color: Colors.white70),
                      onPressed: _saving
                          ? null
                          : () => Navigator.of(context).pop(),
                    ),
                  ],
                ),
              ),
              Flexible(
                child: LayoutBuilder(
                  builder: (context, available) {
                    return Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Flexible(
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxHeight: 328),
                            child: AspectRatio(
                              aspectRatio: landscape ? 16 / 9 : 9 / 16,
                              child: widget.preview,
                            ),
                          ),
                        ),
                        ConstrainedBox(
                          constraints: BoxConstraints(
                            maxHeight: available.maxHeight,
                          ),
                          child: SingleChildScrollView(
                            child: MediaPriceEditor(
                              media: widget.media,
                              sellerUid: widget.sellerUid,
                              standard: widget.standard,
                              draft: widget.draft,
                              onSave: _save,
                            ),
                          ),
                        ),
                      ],
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class MediaPriceBadge extends StatelessWidget {
  const MediaPriceBadge({
    super.key,
    required this.price,
    required this.onPressed,
    this.inViewer = false,
  });

  final ResolvedMediaPrice price;
  final VoidCallback onPressed;
  final bool inViewer;

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final unset = price.source == MediaPriceSource.unset;
    return Tooltip(
      message: loc.t('gallery.price.myPrice'),
      child: InkWell(
        onTap: onPressed,
        child: Container(
          padding: EdgeInsets.symmetric(
            horizontal: inViewer ? 10 : 8,
            vertical: inViewer ? 4 : 3,
          ),
          decoration: BoxDecoration(
            gradient: _priceGradient,
            borderRadius: BorderRadius.circular(inViewer ? 10 : 8),
            border: Border.all(color: Colors.white),
          ),
          child: unset
              ? const Icon(Icons.sell_outlined, size: 14, color: Colors.white)
              : Text(
                  price.source == MediaPriceSource.free
                      ? loc.t('gallery.price.free')
                      : mediaPriceAmountText(
                          price.amount,
                          mediaCurrencySymbol(price.currency),
                        ),
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: inViewer ? 12 : 11,
                    fontWeight: FontWeight.w600,
                    height: 1,
                  ),
                ),
        ),
      ),
    );
  }
}
