import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../models/media_money.dart';
import '../services/avatar_bundle_service.dart';
import '../services/localization_service.dart';
import '../services/media_rights.dart';
import '../widgets/custom_currency_select.dart';
import '../widgets/media_credit_loss_dialog.dart';

class AvatarBundleEditor extends StatefulWidget {
  const AvatarBundleEditor({super.key, required this.service});
  final AvatarBundleService service;
  @override
  State<AvatarBundleEditor> createState() => _AvatarBundleEditorState();
}

class _AvatarBundleEditorState extends State<AvatarBundleEditor> {
  final title = TextEditingController(),
      price = TextEditingController(),
      credits = TextEditingController();
  final proofs = <BundleFileKey, MediaRights>{};
  String currency = 'EUR';
  List<BundleEntry> entries = [];
  BundleCatalog? catalog;
  final fileCursors = <String, String?>{};
  final fileKeys = <String, List<BundleFileKey>>{};
  final fileReads = <String, Future<void>>{};
  AvatarBundle? draft;
  bool busy = false, failed = false, conflict = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    title.dispose();
    price.dispose();
    credits.dispose();
    super.dispose();
  }

  String label(String key) => context.read<LocalizationService>().t(key);

  Future<void> _load({bool more = false}) async {
    setState(() {
      busy = true;
      failed = false;
    });
    try {
      final before = draft;
      final detail = before != null && conflict;
      final value = detail
          ? await widget.service.load(id: before.id, selected: entries)
          : await widget.service.load(after: more ? catalog?.next : null);
      if (mounted) {
        setState(() {
          if (before != null && detail) {
            final latest = value.bundles
                .where((item) => item.id == before.id)
                .firstOrNull;
            if (latest == null && before.revision > 0) {
              // Preserve local edits as a new draft when another tab deleted the original.
              draft = AvatarBundle(
                widget.service.newId(),
                0,
                before.title,
                before.price,
                before.currency,
                before.credits,
                [],
              );
            } else if (latest != null) {
              if (title.text.trim() == before.title) title.text = latest.title;
              if (parseMediaPrice(price.text) == before.price) {
                price.text = latest.price.toStringAsFixed(2);
              }
              if (currency == before.currency) currency = latest.currency;
              if (int.tryParse(credits.text) == before.credits) {
                credits.text = latest.credits?.toString() ?? '';
              }
              final unchanged =
                  entries.length == before.entries.length &&
                  entries.indexed.every(
                    (part) => identical(part.$2, before.entries[part.$1]),
                  );
              if (unchanged) entries = [...latest.entries];
              draft = latest;
            }
            proofs.removeWhere(
              (key, _) =>
                  catalog?.files[key]?.version != value.files[key]?.version,
            );
            fileCursors.clear();
            fileKeys.clear();
            conflict = false;
          }
          final files = {...?catalog?.files, ...value.files};
          if (detail) {
            for (final e in entries) {
              if (!value.files.containsKey(e.key)) files.remove(e.key);
            }
          }
          final visible = {
            if (more || detail)
              for (final b in catalog!.bundles)
                if (!detail || b.id != before.id) b.id: b,
            for (final b in value.bundles) b.id: b,
          };
          catalog = (
            bundles: visible.values.toList(),
            files: files,
            maxFiles: value.maxFiles,
            next: detail ? catalog?.next : value.next,
          );
        });
      }
    } catch (_) {
      if (mounted) setState(() => failed = true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _edit(AvatarBundle value) async {
    if (value.revision > 0 && value.entries.isEmpty) {
      setState(() {
        busy = true;
        failed = false;
      });
      try {
        final detail = await widget.service.load(id: value.id);
        if (!mounted) return;
        if (detail.bundles.isEmpty) {
          await _load();
          return;
        }
        value = detail.bundles.single;
        catalog!.files.addAll(detail.files);
        final slot = catalog!.bundles.indexWhere((b) => b.id == value.id);
        if (slot >= 0) catalog!.bundles[slot] = value;
      } catch (_) {
        if (mounted) setState(() => failed = true);
        return;
      } finally {
        if (mounted) setState(() => busy = false);
      }
    }
    title.text = value.title;
    price.text = value.revision == 0 ? '' : value.price.toStringAsFixed(2);
    credits.text = value.credits?.toString() ?? '';
    setState(() {
      draft = value;
      entries = [...value.entries];
      currency = value.currency;
      proofs.clear();
      failed = false;
      conflict = false;
    });
  }

  void _leaveDraft() {
    setState(() {
      draft = null;
      failed = false;
      conflict = false;
      proofs.clear();
    });
  }

  Future<void> _files(String type, {bool more = false}) {
    if (fileReads[type] != null) return fileReads[type]!;
    if (fileCursors.containsKey(type) && (!more || fileCursors[type] == null)) {
      return Future.value();
    }
    return fileReads[type] = widget.service
        .load(mediaType: type, after: fileCursors[type])
        .then((page) {
          if (!mounted) return;
          catalog!.files.addAll(page.files);
          (fileKeys[type] ??= []).addAll(page.files.keys);
          fileCursors[type] = page.next;
        })
        .whenComplete(() {
          fileReads.remove(type);
        });
  }

  Future<void> _pickFiles() async {
    final selected = entries.map((e) => e.key).toSet();
    var type = 'audio';
    var result = _files(type);
    final picked = await showModalBottomSheet<List<BundleFileKey>>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, refresh) => FractionallySizedBox(
          heightFactor: .8,
          child: Column(
            children: [
              ListTile(
                title: Text(label('gallery.bundle.addFiles')),
                subtitle: Text('${selected.length} / ${catalog!.maxFiles}'),
                trailing: TextButton(
                  onPressed: () => Navigator.pop(ctx, selected.toList()),
                  child: Text(MaterialLocalizations.of(ctx).okButtonLabel),
                ),
              ),
              SegmentedButton<String>(
                showSelectedIcon: false,
                segments: [
                  for (final key in ['audio', 'image', 'video', 'document'])
                    ButtonSegment(
                      value: key,
                      icon: Icon(_fileIcon(key)),
                      tooltip: label('campaignShop.$key'),
                    ),
                ],
                selected: {type},
                onSelectionChanged: (v) => refresh(() {
                  type = v.single;
                  result = _files(type);
                }),
              ),
              Expanded(
                child: FutureBuilder<void>(
                  future: result,
                  builder: (ctx, status) {
                    final keys = fileKeys[type] ?? const [];
                    return ListView.builder(
                      key: PageStorageKey(type),
                      itemCount: keys.length + 1,
                      itemBuilder: (_, i) {
                        if (i == keys.length) {
                          if (status.connectionState != ConnectionState.done) {
                            return const Center(
                              child: CircularProgressIndicator(),
                            );
                          }
                          if (status.hasError || fileCursors[type] != null) {
                            return IconButton(
                              tooltip: status.hasError
                                  ? label('creatorAd.refresh')
                                  : MaterialLocalizations.of(
                                      ctx,
                                    ).nextPageTooltip,
                              icon: Icon(
                                status.hasError
                                    ? Icons.refresh
                                    : Icons.expand_more,
                              ),
                              onPressed: () => refresh(
                                () => result = _files(type, more: true),
                              ),
                            );
                          }
                          return const SizedBox.shrink();
                        }
                        final file = catalog!.files[keys[i]]!,
                            checked = selected.contains(file.key);
                        return CheckboxListTile(
                          value: checked,
                          title: Text(file.name),
                          secondary: Icon(_fileIcon(file.key.$1)),
                          onChanged:
                              !checked && selected.length >= catalog!.maxFiles
                              ? null
                              : (v) => refresh(() {
                                  if (v == true) {
                                    selected.add(file.key);
                                  } else {
                                    selected.remove(file.key);
                                  }
                                }),
                        );
                      },
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
    if (picked == null || !mounted) return;
    final old = {for (final entry in entries) entry.key: entry};
    setState(
      () => entries = [
        for (final key in picked)
          if (old[key] != null &&
              (catalog!.files[key] == null ||
                  old[key]!.version == catalog!.files[key]!.version))
            old[key]!
          else if (catalog!.files[key] != null)
            BundleEntry(
              key,
              catalog!.files[key]!.version,
              old[key]?.only ?? false,
            ),
      ],
    );
  }

  bool get savable =>
      !busy &&
      !conflict &&
      supportedMediaCurrency(currency) &&
      title.text.trim().isNotEmpty &&
      price.text.trim().isNotEmpty &&
      parseMediaPrice(price.text) != null &&
      (credits.text.trim().isEmpty ||
          readCreditPriceEurCents(int.tryParse(credits.text)) != null) &&
      entries.length >= 2 &&
      entries.length <= catalog!.maxFiles &&
      entries.every(
        (item) => catalog!.files[item.key]?.version == item.version,
      );

  Future<void> _save() async {
    if (!savable) return;
    final current = draft!,
        amount = parseMediaPrice(price.text)!,
        uid = widget.service.currentUid;
    if (uid == null) return;
    setState(() {
      busy = true;
      failed = false;
    });
    try {
      final paid = amount > 0;
      final creditPrice = paid ? int.tryParse(credits.text) : null;
      final effective = mediaPriceCredits(amount, currency, creditPrice);
      if (creditSaleLosesMoney(effective) &&
          effective !=
              mediaPriceCredits(
                current.price,
                current.currency,
                current.credits,
              )) {
        if (!await confirmCreditLoss(context, [effective]) ||
            !mounted ||
            uid != widget.service.currentUid ||
            current != draft ||
            conflict) {
          return;
        }
      }
      if (paid && !await MediaRights.ensureSeller(context)) return;
      for (final entry in entries) {
        final file = catalog!.files[entry.key]!;
        if (file.rights == 'paid' || !paid && file.rights == 'free') continue;
        if (proofs[entry.key]?.paid == paid && proofs[entry.key]?.uid == uid) {
          continue;
        }
        if (!mounted) return;
        final rights = await MediaRights.ask(
          context,
          file.name,
          paid: paid,
          confirmedSellerUid: paid ? uid : null,
        );
        if (rights == null) return;
        proofs[entry.key] = rights;
      }
      if (!mounted || uid != widget.service.currentUid) return;
      final next = AvatarBundle(
        current.id,
        current.revision,
        title.text.trim(),
        amount,
        currency,
        creditPrice,
        [...entries],
      );
      final revision = await widget.service.save(next, proofs);
      if (!mounted) return;
      final saved = AvatarBundle(
        next.id,
        revision,
        next.title,
        next.price,
        next.currency,
        next.credits,
        next.entries,
      );
      setState(() {
        final files = {...catalog!.files};
        for (final e in next.entries) {
          final proof = proofs[e.key], file = files[e.key]!;
          if (proof != null) {
            files[e.key] = BundleFile(
              e.key,
              file.name,
              file.version,
              proof.paid ? 'paid' : 'free',
            );
          }
        }
        final bundles = [
          ...catalog!.bundles.where((b) => b.id != next.id),
          saved,
        ]..sort((a, b) => a.title.compareTo(b.title));
        catalog = (
          bundles: bundles,
          files: files,
          maxFiles: catalog!.maxFiles,
          next: catalog!.next,
        );
      });
      _leaveDraft();
    } catch (e) {
      if (mounted) {
        setState(() {
          failed = true;
          conflict = e is FirebaseFunctionsException && e.code == 'aborted';
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _delete() async {
    final current = draft!;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(label('avatars.details.delete')),
        content: Text(current.title),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(label('buttons.cancel')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(label('avatars.details.delete')),
          ),
        ],
      ),
    );
    if (!mounted || ok != true) return;
    setState(() {
      busy = true;
      failed = false;
    });
    try {
      await widget.service.delete(current);
      if (!mounted) return;
      catalog = (
        maxFiles: catalog!.maxFiles,
        next: catalog!.next,
        bundles: catalog!.bundles.where((b) => b.id != current.id).toList(),
        files: catalog!.files,
      );
      _leaveDraft();
    } catch (e) {
      if (mounted) {
        setState(() {
          failed = true;
          conflict = e is FirebaseFunctionsException && e.code == 'aborted';
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  static IconData _fileIcon(String type) => switch (type) {
    'audio' => Icons.audiotrack_outlined,
    'video' => Icons.movie_outlined,
    'image' => Icons.image_outlined,
    _ => Icons.description_outlined,
  };
  Widget _error() => Row(
    children: [
      Expanded(child: Text(label('avatars.details.saveFailed'))),
      if (conflict || draft == null)
        TextButton(
          onPressed: busy ? null : _load,
          child: Text(label('creatorAd.refresh')),
        ),
    ],
  );

  Widget _overview() {
    final data = catalog;
    if (data == null) {
      return failed
          ? _error()
          : const Center(child: CircularProgressIndicator());
    }
    return ListView(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      children: [
        if (failed) _error(),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton.icon(
            onPressed: busy
                ? null
                : () => _edit(
                    AvatarBundle(
                      widget.service.newId(),
                      0,
                      '',
                      0,
                      'EUR',
                      null,
                      [],
                    ),
                  ),
            icon: const Icon(Icons.add),
            label: Text(label('gallery.bundle.add')),
          ),
        ),
        for (final bundle in data.bundles)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(bundle.title),
            subtitle: Text(
              '${bundle.price.toStringAsFixed(2)} ${mediaCurrencySymbol(bundle.currency)}',
            ),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _edit(bundle),
          ),
        if (data.next != null)
          IconButton(
            tooltip: MaterialLocalizations.of(context).nextPageTooltip,
            icon: const Icon(Icons.expand_more),
            onPressed: busy ? null : () => _load(more: true),
          ),
      ],
    );
  }

  Widget _form() {
    final localizations = MaterialLocalizations.of(context);
    return Column(
      children: [
        if (busy) const LinearProgressIndicator(),
        Expanded(
          child: ReorderableListView.builder(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            buildDefaultDragHandles: false,
            itemCount: entries.length,
            header: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: title,
                  maxLength: 160,
                  buildCounter:
                      (
                        _, {
                        required currentLength,
                        required isFocused,
                        maxLength,
                      }) => null,
                  decoration: InputDecoration(labelText: label('common.name')),
                  onChanged: (_) => setState(() {}),
                ),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: price,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: InputDecoration(
                          labelText: label('gallery.bundle.price'),
                        ),
                        onChanged: (_) => setState(() {}),
                      ),
                    ),
                    CustomCurrencySelect(
                      value: mediaCurrencySymbol(currency),
                      onChanged: (v) => setState(
                        () => currency = mediaCurrencyCode(v).toUpperCase(),
                      ),
                    ),
                  ],
                ),
                if (currency != 'EUR' || credits.text.isNotEmpty)
                  TextField(
                    controller: credits,
                    keyboardType: TextInputType.number,
                    decoration: InputDecoration(
                      labelText: label('gallery.price.creditAmount'),
                    ),
                    onChanged: (_) => setState(() {}),
                  ),
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: TextButton.icon(
                    onPressed: _pickFiles,
                    icon: const Icon(Icons.add),
                    label: Text(label('gallery.bundle.addFiles')),
                  ),
                ),
              ],
            ),
            onReorder: (from, to) => setState(() {
              final moved = entries.removeAt(from);
              entries.insert(to > from ? to - 1 : to, moved);
            }),
            itemBuilder: (_, i) {
              final entry = entries[i], file = catalog!.files[entry.key];
              return ListTile(
                key: ValueKey(entry.key),
                contentPadding: EdgeInsets.zero,
                leading: ReorderableDragStartListener(
                  index: i,
                  child: const Icon(Icons.drag_handle),
                ),
                title: Text(
                  file?.name ?? entry.key.$2,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
                subtitle: Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (file?.version != entry.version)
                      Text(label('gallery.bundle.unavailable')),
                    Checkbox(
                      value: entry.only,
                      visualDensity: VisualDensity.compact,
                      semanticLabel: label('gallery.bundle.only'),
                      onChanged: (v) => setState(
                        () => entries[i] = BundleEntry(
                          entry.key,
                          entry.version,
                          v == true,
                        ),
                      ),
                    ),
                    GestureDetector(
                      onTap: () => setState(
                        () => entries[i] = BundleEntry(
                          entry.key,
                          entry.version,
                          !entry.only,
                        ),
                      ),
                      child: Text(label('gallery.bundle.only')),
                    ),
                  ],
                ),
                trailing: IconButton(
                  tooltip: label('profile.remove'),
                  icon: const Icon(Icons.close),
                  onPressed: () => setState(() => entries.removeAt(i)),
                ),
              );
            },
          ),
        ),
        if (failed)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: _error(),
          ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 6, 16, 8),
            child: Row(
              children: [
                if (draft!.revision > 0)
                  IconButton(
                    icon: const Icon(Icons.delete_outline),
                    tooltip: label('avatars.details.delete'),
                    onPressed: _delete,
                  ),
                const Spacer(),
                TextButton(
                  onPressed: _leaveDraft,
                  child: Text(localizations.cancelButtonLabel),
                ),
                FilledButton(
                  onPressed: savable ? _save : null,
                  child: Text(label('avatars.details.saveTooltip')),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    context.watch<LocalizationService>();
    return PopScope(
      canPop: draft == null && !busy,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && draft != null && !busy) _leaveDraft();
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(
            label(
              draft == null ? 'gallery.bundle.bundles' : 'gallery.bundle.title',
            ),
          ),
        ),
        body: AbsorbPointer(
          absorbing: busy,
          child: draft == null ? _overview() : _form(),
        ),
      ),
    );
  }
}
