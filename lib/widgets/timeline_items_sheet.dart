import '../models/media_money.dart';
import '../services/media_purchase_service.dart';
import 'package:flutter/material.dart';
import 'seller_disclosure.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../services/moments_service.dart';
import '../models/media_models.dart';
import '../theme/app_theme.dart';
import 'media_purchase_dialog.dart';
import 'immediate_delivery_consent.dart';
import 'purchase_receipt_button.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import 'media/timeline_media_overlay.dart';

enum _TimelineFilter { free, paid }

class TimelineItemsSheet extends StatefulWidget {
  final String avatarId;
  const TimelineItemsSheet({super.key, required this.avatarId});

  @override
  State<TimelineItemsSheet> createState() => _TimelineItemsSheetState();
}

class _TimelineItemsSheetState extends State<TimelineItemsSheet> {
  final FirebaseFirestore _fs = FirebaseFirestore.instance;
  final _purchases = MediaPurchaseService();
  int _userCredits = 0;

  // Confirm-Progress State
  bool _confirmProcessing = false;
  final Map<String, String> _confirmStatusById =
      <String, String>{}; // pending|running|done|error
  List<_TimelineVm> _confirmItems = <_TimelineVm>[];
  int _confirmDone = 0;
  int _confirmTotal = 0;

  bool _loading = true;
  String? _error;
  List<_TimelineVm> _items = <_TimelineVm>[];
  _TimelineFilter _filter = _TimelineFilter.free;
  final Set<String> _selected = <String>{};

  @override
  void initState() {
    super.initState();
    _loadData();
    _loadUserCredits();
  }

  // GMBC Spinner (Magenta → LightBlue → Cyan)
  Widget _gmbcSpinner({double size = 32, double strokeWidth = 3}) {
    return SizedBox(
      width: size,
      height: size,
      child: ShaderMask(
        blendMode: BlendMode.srcIn,
        shaderCallback: (bounds) => const LinearGradient(
          colors: [Color(0xFFE91E63), AppColors.lightBlue, Color(0xFF00E5FF)],
          stops: [0.0, 0.5, 1.0],
        ).createShader(Rect.fromLTWH(0, 0, bounds.width, bounds.height)),
        child: CircularProgressIndicator(
          strokeWidth: strokeWidth,
          valueColor: const AlwaysStoppedAnimation<Color>(Colors.white),
        ),
      ),
    );
  }

  @override
  void dispose() {
    super.dispose();
  }

  int? _selectedCreditPrice(List<_TimelineVm> items, Map<String, bool> isCash) {
    var total = 0;
    for (final item in items.where((item) => isCash[item.id] != true)) {
      final quote = item.media.priceInCredits;
      if (quote == null) return null;
      total += quote;
    }
    return total;
  }

  // Credits-Summe und Verfügbarkeit
  Widget _creditsSummary(List<_TimelineVm> selected, Map<String, bool> isCash) {
    final needed = _selectedCreditPrice(selected, isCash);
    if (needed == null)
      return Text(
        context.watch<LocalizationService>().t('media.noCreditPrice'),
      );
    if (needed == 0) return const SizedBox.shrink();
    final bool enough = _userCredits >= needed;
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        const Text('Benötigt', style: TextStyle(color: Colors.white70)),
        Text(
          '$needed Credits',
          style: TextStyle(color: enough ? Colors.white : Colors.redAccent),
        ),
      ],
    );
  }

  bool _canConfirm(List<_TimelineVm> selected, Map<String, bool> isCash) {
    final needed = _selectedCreditPrice(selected, isCash);
    return needed != null && _userCredits >= needed;
  }

  Widget _buildProcessingList() {
    final double progress = _confirmTotal == 0
        ? 0
        : _confirmDone / _confirmTotal;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16.0, vertical: 8),
          child: Row(
            children: [
              _gmbcSpinner(size: 24, strokeWidth: 3),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Annahme läuft...',
                      style: TextStyle(color: Colors.white),
                    ),
                    const SizedBox(height: 6),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(4),
                      child: LinearProgressIndicator(
                        value: progress,
                        minHeight: 6,
                        color: AppColors.lightBlue,
                        backgroundColor: Colors.white12,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text(
                '${(_confirmDone)}/$_confirmTotal',
                style: const TextStyle(color: Colors.white70),
              ),
            ],
          ),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: ListView.builder(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            itemCount: _confirmItems.length,
            itemBuilder: (_, i) {
              final vm = _confirmItems[i];
              final st = _confirmStatusById[vm.id] ?? 'pending';
              Color border = Colors.white12;
              Widget trailing;
              if (st == 'running') {
                trailing = const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                );
              } else if (st == 'done') {
                border = Colors.green.withOpacity(0.4);
                trailing = const Icon(Icons.check_circle, color: Colors.green);
              } else if (st == 'error') {
                border = Colors.red.withOpacity(0.4);
                trailing = const Icon(Icons.error, color: Colors.redAccent);
              } else {
                trailing = const Icon(Icons.more_horiz, color: Colors.white24);
              }

              return Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFF1E1E1E),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: border),
                ),
                child: Row(
                  children: [
                    _buildThumb(vm.media),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        vm.media.originalFileName ?? 'Media',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: st == 'done' ? Colors.green : Colors.white70,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    trailing,
                  ],
                ),
              );
            },
          ),
        ),
      ],
    );
  }

  Future<void> _loadUserCredits() async {
    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null) return;
      final doc = await _fs.collection('users').doc(uid).get();
      final data = doc.data();
      if (mounted &&
          FirebaseAuth.instance.currentUser?.uid == uid &&
          data != null) {
        setState(() => _userCredits = walletCredits(data));
      }
    } catch (_) {}
  }

  Future<void> _loadData() async {
    setState(() {
      _loading = true;
      _error = null;
      _items = <_TimelineVm>[];
      _selected.clear();
      _filter = _TimelineFilter.free;
    });

    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      final avatarId = widget.avatarId;
      final offers = await _purchases.timeline(avatarId);
      if (!mounted ||
          widget.avatarId != avatarId ||
          FirebaseAuth.instance.currentUser?.uid != uid)
        return;
      final items = <String, _TimelineVm>{};
      for (final offer in offers) {
        items.putIfAbsent(
          offer.key,
          () => _TimelineVm(
            id: offer.key,
            media: offer.media,
            occurrence: offer.occurrence,
          ),
        );
      }
      setState(() {
        _items = items.values.toList();
        _loading = false;
      });
    } catch (_) {
      if (mounted)
        setState(() {
          _error = 'Fehler beim Laden';
          _loading = false;
        });
    }
  }

  List<_TimelineVm> _filtered() {
    return _items.where((e) {
      final isFree = (e.media.price ?? 0.0) <= 0.0;
      return _filter == _TimelineFilter.free ? isFree : !isFree;
    }).toList();
  }

  Future<void> _removeById(String id) async {
    setState(() {
      _items.removeWhere((e) => e.id == id);
      _selected.remove(id);
    });
  }

  Future<String?> _acquire(_TimelineVm vm, bool accepted, String uid) async {
    final purchase = await _purchases.purchaseMediaWithCredits(
      immediateDelivery: accepted,
      userId: uid,
      media: vm.media,
      occurrence: vm.occurrence,
    );
    if (purchase == null || uid != FirebaseAuth.instance.currentUser?.uid) {
      throw StateError('Media purchase failed');
    }
    if (mounted) await _confirmPurchased(vm);
    MomentsService.refreshTicker.value++;
    return purchase.transactionId;
  }

  Future<void> _confirmPurchased(_TimelineVm vm) async {
    await _removeById(vm.id);
  }

  Future<void> _confirmAndProcess(BuildContext ctx) async {
    final selectedItems = _filtered()
        .where((e) => _selected.contains(e.id))
        .toList();
    final buyer = FirebaseAuth.instance.currentUser?.uid;
    if (selectedItems.isEmpty || buyer == null) return;
    final receipts = <String, String>{};
    bool failed = false;
    bool sameBuyer() => FirebaseAuth.instance.currentUser?.uid == buyer;
    Future<void> acquire(_TimelineVm vm, bool accepted) async {
      final id = await _acquire(vm, accepted, buyer);
      if (id != null && (vm.media.price ?? 0) > 0) {
        receipts[id] = vm.media.originalFileName ?? vm.media.id;
      }
    }

    bool accepted = false;
    final pricedItems = selectedItems.where((vm) => (vm.media.price ?? 0) > 0);
    final seller =
        pricedItems.firstOrNull?.occurrence['sellerDisclosure'] as Map?;
    final available = pricedItems.every(
      (vm) =>
          vm.occurrence['sellerReady'] == true &&
          vm.occurrence['sellerDisclosure']?['revision'] == seller?['revision'],
    );
    final Map<String, bool> isCash = {
      for (final vm in selectedItems)
        vm.id:
            vm.media.priceInCredits == null &&
            mediaCardAvailable(vm.media.price ?? 0, vm.media.currency),
    };

    await showModalBottomSheet(
      context: ctx,
      isDismissible: false,
      enableDrag: false,
      isScrollControlled: true,
      backgroundColor: const Color(0xFF1A1A1A),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (bCtx) {
        return StatefulBuilder(
          builder: (bCtx, setStateConfirm) {
            final cashItems = selectedItems
                .where((vm) => isCash[vm.id] == true)
                .toList();
            final creditItems = selectedItems
                .where((vm) => isCash[vm.id] != true)
                .toList();
            final totals = <String, int>{};
            for (final vm in cashItems) {
              final currency = mediaCurrencySymbol(vm.media.currency);
              totals.update(
                currency,
                (cents) => cents + mediaPriceCents(vm.media.price ?? 0),
                ifAbsent: () => mediaPriceCents(vm.media.price ?? 0),
              );
            }
            return PopScope(
              canPop: !_confirmProcessing,
              child: SafeArea(
                child: SizedBox(
                  height: MediaQuery.of(bCtx).size.height * 0.8,
                  width: double.infinity,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const SizedBox(height: 8),
                      Container(
                        width: 36,
                        height: 4,
                        decoration: BoxDecoration(
                          color: Colors.white24,
                          borderRadius: BorderRadius.circular(2),
                        ),
                      ),
                      const SizedBox(height: 12),
                      const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 16),
                        child: Text(
                          'Bestätigung',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),

                      // Stripe (Cash) Zusammenfassung
                      if (cashItems.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 16.0),
                          child: Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: const Color(0xFF222222),
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: Colors.white12),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                const Text(
                                  'Stripe (Kauf)',
                                  style: TextStyle(
                                    color: Colors.white70,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                const SizedBox(height: 8),
                                for (final total in totals.entries)
                                  Row(
                                    mainAxisAlignment:
                                        MainAxisAlignment.spaceBetween,
                                    children: [
                                      const Text(
                                        'Gesamt',
                                        style: TextStyle(color: Colors.white),
                                      ),
                                      Text(
                                        '${(total.value / 100).toStringAsFixed(2)} ${total.key}',
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontWeight: FontWeight.bold,
                                        ),
                                      ),
                                    ],
                                  ),
                              ],
                            ),
                          ),
                        ),

                      if (cashItems.isNotEmpty) const SizedBox(height: 12),
                      Expanded(
                        child: _confirmProcessing
                            ? _buildProcessingList()
                            : ListView(
                                children: [
                                  if (pricedItems.isNotEmpty)
                                    SellerOfferDetails(seller),
                                  if (available &&
                                      creditItems.any(
                                        (v) => (v.media.price ?? 0) > 0,
                                      ))
                                    ImmediateDeliveryConsent(
                                      accepted,
                                      (v) =>
                                          setStateConfirm(() => accepted = v),
                                      privateSale: seller?['kind'] == 'private',
                                    ),
                                  // CASH-Liste
                                  if (cashItems.isNotEmpty)
                                    Padding(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 16.0,
                                      ),
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.stretch,
                                        children: [
                                          const Text(
                                            'Kauf (Stripe)',
                                            style: TextStyle(
                                              color: Colors.white70,
                                            ),
                                          ),
                                          const SizedBox(height: 8),
                                          ...cashItems.map(
                                            (vm) => _buildConfirmRow(
                                              vm,
                                              isCash,
                                              setStateConfirm,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  const SizedBox(height: 12),
                                  // CREDITS-Liste
                                  Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 16.0,
                                    ),
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                        Text(
                                          'Credits (Konto: $_userCredits)',
                                          style: const TextStyle(
                                            color: Colors.white70,
                                          ),
                                        ),
                                        const SizedBox(height: 8),
                                        _creditsSummary(selectedItems, isCash),
                                        const SizedBox(height: 8),
                                        if (creditItems.isEmpty)
                                          const Text(
                                            'Keine Items ausgewählt',
                                            style: TextStyle(
                                              color: Colors.white38,
                                            ),
                                          )
                                        else
                                          ...creditItems.map(
                                            (vm) => _buildConfirmRow(
                                              vm,
                                              isCash,
                                              setStateConfirm,
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                      ),

                      // Bottom-Bar
                      Container(
                        padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                        decoration: const BoxDecoration(
                          color: Color(0xFF121212),
                          boxShadow: [
                            BoxShadow(color: Colors.black54, blurRadius: 6),
                          ],
                        ),
                        child: Row(
                          children: [
                            TextButton(
                              onPressed: _confirmProcessing
                                  ? null
                                  : () => Navigator.pop(bCtx),
                              child: const Text('Abbrechen'),
                            ),
                            const Spacer(),
                            ElevatedButton(
                              onPressed:
                                  (selectedItems.isEmpty ||
                                      !available ||
                                      !_canConfirm(selectedItems, isCash) ||
                                      (!accepted &&
                                          creditItems.any(
                                            (v) => (v.media.price ?? 0) > 0,
                                          )) ||
                                      _confirmProcessing)
                                  ? null
                                  : () async {
                                      if (_confirmProcessing) return;
                                      _confirmProcessing = true;
                                      // Nur Credits/Free → zeige Fortschritt
                                      final onlyCreditsOrFree = !selectedItems
                                          .any((vm) => isCash[vm.id] == true);
                                      if (onlyCreditsOrFree) {
                                        _confirmItems = List<_TimelineVm>.from(
                                          selectedItems,
                                        );
                                        _confirmStatusById
                                          ..clear()
                                          ..addEntries(
                                            _confirmItems.map(
                                              (e) => MapEntry(e.id, 'pending'),
                                            ),
                                          );
                                        _confirmDone = 0;
                                        _confirmTotal = _confirmItems.length;
                                        setStateConfirm(() {});

                                        for (final vm in _confirmItems) {
                                          if (!bCtx.mounted || !sameBuyer()) {
                                            break;
                                          }
                                          _confirmStatusById[vm.id] = 'running';
                                          setStateConfirm(() {});
                                          try {
                                            await acquire(vm, accepted);
                                            _confirmStatusById[vm.id] = 'done';
                                          } catch (error) {
                                            if (bCtx.mounted &&
                                                error
                                                    is FirebaseFunctionsException) {
                                              ScaffoldMessenger.of(
                                                bCtx,
                                              ).showSnackBar(
                                                SnackBar(
                                                  content: Text(
                                                    mediaPurchaseError(
                                                      error,
                                                      bCtx
                                                          .read<
                                                            LocalizationService
                                                          >(),
                                                    ),
                                                  ),
                                                ),
                                              );
                                            }
                                            failed = true;
                                            _confirmStatusById[vm.id] = 'error';
                                          }
                                          _confirmDone += 1;
                                          if (bCtx.mounted) {
                                            setStateConfirm(() {});
                                          }
                                        }

                                        _confirmProcessing = false;
                                        if (bCtx.mounted) {
                                          Navigator.of(bCtx).pop();
                                        }
                                        return;
                                      }

                                      // Mit Cash → gleiches Verhalten wie zuvor
                                      for (final vm in List<_TimelineVm>.from(
                                        selectedItems.where(
                                          (e) => isCash[e.id] != true,
                                        ),
                                      )) {
                                        if (!bCtx.mounted || !sameBuyer()) {
                                          break;
                                        }
                                        try {
                                          await acquire(vm, accepted);
                                        } catch (_) {
                                          failed = true;
                                        }
                                      }
                                      for (final vm in List<_TimelineVm>.from(
                                        selectedItems.where(
                                          (e) => isCash[e.id] == true,
                                        ),
                                      )) {
                                        if (!mounted ||
                                            !bCtx.mounted ||
                                            !sameBuyer()) {
                                          break;
                                        }
                                        await showDialog(
                                          context: context,
                                          builder: (_) => MediaPurchaseDialog(
                                            media: vm.media,
                                            occurrence: vm.occurrence,
                                            onPurchaseSuccess: () =>
                                                _confirmPurchased(vm),
                                          ),
                                        );
                                      }
                                      _confirmProcessing = false;
                                      if (bCtx.mounted)
                                        Navigator.of(bCtx).pop();
                                    },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: AppColors.lightBlue,
                              ),
                              child: _confirmProcessing
                                  ? const SizedBox(
                                      width: 20,
                                      height: 20,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        color: Colors.white,
                                      ),
                                    )
                                  : Text(
                                      selectedItems.any(
                                            (vm) => (vm.media.price ?? 0) > 0,
                                          )
                                          ? 'Zahlungspflichtig kaufen'
                                          : 'Annehmen',
                                    ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
    if (!mounted || FirebaseAuth.instance.currentUser?.uid != buyer) return;
    if (failed) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('training.failed'),
          ),
        ),
      );
    }
    if (receipts.isNotEmpty) {
      await showDialog<void>(
        context: context,
        builder: (dialogContext) => SimpleDialog(
          title: const Text('PDF'),
          children: [
            for (final entry in receipts.entries)
              ListTile(
                title: Text(entry.value),
                trailing: PurchaseReceiptButton(
                  buyerId: buyer,
                  transactionId: entry.key,
                ),
              ),
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: CloseButton(
                onPressed: () => Navigator.of(dialogContext).pop(),
              ),
            ),
          ],
        ),
      );
    }
  }

  Widget _buildConfirmRow(
    _TimelineVm vm,
    Map<String, bool> isCash,
    void Function(void Function()) setStateConfirm,
  ) {
    final price = vm.media.price ?? 0.0;
    final currency = mediaCurrencySymbol(vm.media.currency);
    final canToggle =
        vm.media.priceInCredits != null &&
        mediaCardAvailable(price, vm.media.currency);
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: const Color(0xFF1E1E1E),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: Colors.white12),
      ),
      child: Row(
        children: [
          _buildThumb(vm.media),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  vm.media.originalFileName ?? 'Media',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: Colors.white),
                ),
                const SizedBox(height: 2),
                if (price <= 0.0)
                  const Text('Gratis', style: TextStyle(color: Colors.white60))
                else
                  Row(
                    children: [
                      Text(
                        isCash[vm.id] == true
                            ? '${price.toStringAsFixed(2)} $currency inkl. MwSt'
                            : '${price.toStringAsFixed(2)} $currency',
                        style: const TextStyle(color: Colors.white60),
                      ),
                      const SizedBox(width: 8),
                      ShaderMask(
                        shaderCallback: (bounds) => const LinearGradient(
                          colors: [
                            Color(0xFFE91E63),
                            AppColors.lightBlue,
                            Color(0xFF00E5FF),
                          ],
                        ).createShader(bounds),
                        child: const Icon(
                          Icons.diamond,
                          color: Colors.white,
                          size: 14,
                        ),
                      ),
                      const SizedBox(width: 3),
                      Text(
                        vm.media.priceInCredits?.toString() ?? '—',
                        style: const TextStyle(color: Colors.white60),
                      ),
                    ],
                  ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          if (price > 0.0)
            Row(
              children: [
                Text(
                  'Credits',
                  style: TextStyle(
                    color: Colors.white.withOpacity(canToggle ? 0.6 : 0.3),
                  ),
                ),
                const SizedBox(width: 6),
                Switch(
                  value: isCash[vm.id] == true,
                  onChanged: canToggle
                      ? (v) => setStateConfirm(() => isCash[vm.id] = v)
                      : null,
                  activeThumbColor: AppColors.lightBlue,
                ),
                const SizedBox(width: 6),
                const Text('Cash', style: TextStyle(color: Colors.white70)),
              ],
            ),
        ],
      ),
    );
  }

  Widget _buildThumb(AvatarMedia media) {
    String? url;
    if (media.coverImages != null && media.coverImages!.isNotEmpty) {
      url = media.coverImages!.first.thumbUrl.isNotEmpty == true
          ? media.coverImages!.first.thumbUrl
          : media.coverImages!.first.url;
    } else if (media.thumbUrl != null && media.thumbUrl!.isNotEmpty) {
      url = media.thumbUrl;
    } else if (media.type == AvatarMediaType.image) {
      url = media.url;
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: Container(
        color: Colors.black,
        width: 80,
        height: 80,
        child: (url != null && url.isNotEmpty)
            ? Image.network(
                url,
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => Center(
                  child: Icon(
                    media.type == AvatarMediaType.video
                        ? Icons.videocam
                        : (media.type == AvatarMediaType.audio
                              ? Icons.audiotrack
                              : (media.type == AvatarMediaType.document
                                    ? Icons.description
                                    : Icons.image)),
                    color: Colors.white38,
                    size: 28,
                  ),
                ),
              )
            : Center(
                child: Icon(
                  media.type == AvatarMediaType.video
                      ? Icons.videocam
                      : (media.type == AvatarMediaType.audio
                            ? Icons.audiotrack
                            : (media.type == AvatarMediaType.document
                                  ? Icons.description
                                  : Icons.image)),
                  color: Colors.white38,
                  size: 28,
                ),
              ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.7,
        child: Column(
          children: [
            const SizedBox(height: 8),
            Container(
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: Colors.white24,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            const SizedBox(height: 12),
            const Text(
              'Aktuelle Timeline',
              style: TextStyle(
                color: Colors.white,
                fontSize: 16,
                fontWeight: FontWeight.bold,
              ),
            ),
            const SizedBox(height: 8),

            // Content area: loading, error, empty, list
            if (_loading)
              Expanded(
                child: Center(child: _gmbcSpinner(size: 42, strokeWidth: 3)),
              )
            else if (_error != null)
              Expanded(
                child: Center(
                  child: Text(
                    _error!,
                    style: const TextStyle(color: Colors.white70),
                  ),
                ),
              )
            else ...[
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12.0),
                child: Row(
                  children: [
                    Expanded(
                      child: SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: [
                            ChoiceChip(
                              label: const Text('Kostenlos'),
                              selected: _filter == _TimelineFilter.free,
                              onSelected: (_) {
                                setState(() {
                                  _filter = _TimelineFilter.free;
                                  _selected.clear();
                                });
                              },
                            ),
                            const SizedBox(width: 8),
                            ChoiceChip(
                              label: const Text('Kostenpflichtig'),
                              selected: _filter == _TimelineFilter.paid,
                              onSelected: (_) {
                                setState(() {
                                  _filter = _TimelineFilter.paid;
                                  _selected.clear();
                                });
                              },
                            ),
                          ],
                        ),
                      ),
                    ),
                    TextButton(
                      onPressed: () {
                        final list = _filtered();
                        if (list.isEmpty) return;
                        final allSelected = list.every(
                          (e) => _selected.contains(e.id),
                        );
                        setState(() {
                          if (allSelected) {
                            for (final e in list) {
                              _selected.remove(e.id);
                            }
                          } else {
                            for (final e in list) {
                              _selected.add(e.id);
                            }
                          }
                        });
                      },
                      child: const Text('Alle'),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: _filtered().isEmpty
                    ? const Center(
                        child: Text(
                          'Keine Items (bereits gekauft?)',
                          style: TextStyle(color: Colors.white60),
                        ),
                      )
                    : ListView.separated(
                        itemCount: _filtered().length,
                        separatorBuilder: (_, __) =>
                            const Divider(height: 1, color: Colors.white12),
                        itemBuilder: (_, i) {
                          final vm = _filtered()[i];
                          final isFree = (vm.media.price ?? 0.0) <= 0.0;
                          return InkWell(
                            onTap: () {
                              setState(() {
                                _selected.contains(vm.id)
                                    ? _selected.remove(vm.id)
                                    : _selected.add(vm.id);
                              });
                            },
                            child: Container(
                              constraints: const BoxConstraints(minHeight: 80),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                                vertical: 8,
                              ),
                              child: Row(
                                children: [
                                  _buildThumb(vm.media),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      mainAxisAlignment:
                                          MainAxisAlignment.center,
                                      children: [
                                        Text(
                                          vm.media.originalFileName ?? 'Media',
                                          maxLines: 3,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            color: Colors.white,
                                          ),
                                        ),
                                        const SizedBox(height: 6),
                                        if (isFree)
                                          const Text(
                                            'Gratis',
                                            style: TextStyle(
                                              color: Colors.white60,
                                            ),
                                          )
                                        else
                                          Row(
                                            children: [
                                              Text(
                                                '${(vm.media.price ?? 0).toStringAsFixed(2)} ${mediaCurrencySymbol(vm.media.currency)}',
                                                style: const TextStyle(
                                                  color: Colors.white60,
                                                ),
                                              ),
                                              const SizedBox(width: 8),
                                              ShaderMask(
                                                shaderCallback: (bounds) =>
                                                    const LinearGradient(
                                                      colors: [
                                                        Color(0xFFE91E63),
                                                        AppColors.lightBlue,
                                                        Color(0xFF00E5FF),
                                                      ],
                                                    ).createShader(bounds),
                                                child: const Icon(
                                                  Icons.diamond,
                                                  color: Colors.white,
                                                  size: 14,
                                                ),
                                              ),
                                              const SizedBox(width: 3),
                                              Text(
                                                vm.media.priceInCredits
                                                        ?.toString() ??
                                                    '—',
                                                style: const TextStyle(
                                                  color: Colors.white60,
                                                ),
                                              ),
                                            ],
                                          ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  MediaOfferPreviewButton(
                                    media: vm.media,
                                    occurrence: vm.occurrence,
                                  ),
                                  Checkbox(
                                    value: _selected.contains(vm.id),
                                    onChanged: (v) {
                                      setState(() {
                                        v == true
                                            ? _selected.add(vm.id)
                                            : _selected.remove(vm.id);
                                      });
                                    },
                                    activeColor: AppColors.lightBlue,
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
              ),
              Container(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
                decoration: const BoxDecoration(
                  color: Color(0xFF121212),
                  boxShadow: [BoxShadow(color: Colors.black54, blurRadius: 6)],
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        '${_selected.length} ausgewählt',
                        style: const TextStyle(color: Colors.white70),
                      ),
                    ),
                    ElevatedButton(
                      onPressed: _selected.isEmpty
                          ? null
                          : () => _confirmAndProcess(context),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: _filter == _TimelineFilter.free
                            ? Colors.green
                            : AppColors.lightBlue,
                      ),
                      child: Text(
                        _filter == _TimelineFilter.free ? 'Annehmen' : 'Kaufen',
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _TimelineVm {
  final String id; // mediaId
  final AvatarMedia media;
  final Map<String, dynamic> occurrence;
  _TimelineVm({
    required this.id,
    required this.media,
    required this.occurrence,
  });
}
