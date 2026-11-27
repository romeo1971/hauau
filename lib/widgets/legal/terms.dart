import 'package:flutter/material.dart';
import '../../models/hauau_legal_text.dart';
import 'contract_links.dart';

class TermsWidget extends StatelessWidget {
  static const String title = 'AGB';
  static const String body = HauauLegalText.terms;

  const TermsWidget({super.key});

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
        child: const Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ContractLinks(),
            SelectableText(
              body,
              style: TextStyle(color: Colors.white, fontSize: 16, height: 1.5),
            ),
          ],
        ),
      ),
    );
  }
}
