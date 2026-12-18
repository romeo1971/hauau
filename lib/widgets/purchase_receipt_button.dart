import 'package:cloud_functions/cloud_functions.dart';
import 'package:file_picker/file_picker.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';

class PurchaseReceiptButton extends StatefulWidget {
  const PurchaseReceiptButton({
    super.key,
    required this.buyerId,
    this.buyerLogin,
    required this.transactionId,
  });

  final String buyerId;
  final OwnerLogin? buyerLogin;
  final String transactionId;

  @override
  State<PurchaseReceiptButton> createState() => _PurchaseReceiptButtonState();
}

class _PurchaseReceiptButtonState extends State<PurchaseReceiptButton> {
  bool _busy = false;

  Future<void> _download() async {
    final uid = widget.buyerId;
    final login = widget.buyerLogin ?? currentOwnerLogin();
    if (login == null || login.uid != uid) return;
    final transactionId = widget.transactionId;
    bool current() =>
        mounted &&
        widget.transactionId == transactionId &&
        widget.buyerId == uid &&
        (widget.buyerLogin == null || widget.buyerLogin == login) &&
        currentOwnerLogin() == login;
    if (_busy || !current()) return;
    setState(() => _busy = true);
    try {
      final result = await FirebaseFunctions.instance
          .httpsCallable('ensureInvoiceFiles')
          .call({'transactionId': transactionId, 'format': 'private'});
      if (!current()) return;
      final number = result.data['invoiceNumber'] as String;
      final path = result.data['invoicePdfPath'] as String;
      if (number.isEmpty ||
          number.contains('/') ||
          path != 'invoices/$uid/$number.pdf') {
        throw const FormatException('Invalid invoice reference');
      }
      final file = FirebaseStorage.instance.ref(path);
      final length = (await file.getMetadata()).size;
      if (!current()) return;
      if (length == null || length < 1) {
        throw const FormatException('Empty invoice');
      }
      final bytes = await file.getData(length);
      if (!current()) return;
      if (bytes == null || bytes.length != length) {
        throw const FormatException('Incomplete invoice');
      }
      await FilePicker.platform.saveFile(
        fileName: '$number.pdf',
        type: FileType.custom,
        allowedExtensions: const ['pdf'],
        bytes: bytes,
      );
    } catch (_) {
      if (mounted && current()) {
        final message = context.read<LocalizationService>().t(
          'moments.downloadFailed',
        );
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(message)));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => TextButton.icon(
    onPressed: _busy ? null : _download,
    icon: _busy
        ? const SizedBox.square(
            dimension: 16,
            child: CircularProgressIndicator(strokeWidth: 2),
          )
        : const Icon(Icons.download),
    label: const Text('PDF'),
  );
}
