import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/widgets.dart';

import '../services/account_profile_documents.dart';
import '../services/owner_start_session.dart';

/// Financial displays use the server-confirmed document of the current login.
class ConfirmedAccountProfile extends StatefulWidget {
  ConfirmedAccountProfile({required this.uid, required this.builder})
    : super(key: ValueKey((ConfirmedAccountProfile, uid, currentOwnerLogin())));

  final String uid;
  final AsyncWidgetBuilder<DocumentSnapshot<Map<String, dynamic>>> builder;

  @override
  State<ConfirmedAccountProfile> createState() =>
      _ConfirmedAccountProfileState();
}

class _ConfirmedAccountProfileState extends State<ConfirmedAccountProfile> {
  late final _documents = AccountProfileDocuments.instance;
  late final _updates = _documents
      .watch(widget.uid)
      .where(
        (doc) => !doc.metadata.isFromCache && !doc.metadata.hasPendingWrites,
      );

  @override
  Widget build(BuildContext context) =>
      StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
        stream: _updates,
        initialData: _documents.confirmed(widget.uid),
        builder: widget.builder,
      );
}
