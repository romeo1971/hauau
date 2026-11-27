import 'package:flutter/material.dart';
import '../../models/hauau_legal_text.dart';

class PrivacyWidget extends StatelessWidget {
  static const String title = 'Datenschutz';
  static const String body = HauauLegalText.privacy;

  const PrivacyWidget({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Colors.white,
        title: const Text(title),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: SelectableText(
          body,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 16,
            height: 1.5,
          ),
        ),
      ),
    );
  }
}
