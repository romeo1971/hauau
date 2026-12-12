import 'package:flutter/material.dart';

import '../models/avatar_data.dart';
import '../screens/deferred_avatar_chat.dart' show OwnerCardVisit;
import '../services/public_avatar_service.dart' show PublicAvatarPages;

class AvatarFeedProfiles extends StatelessWidget {
  const AvatarFeedProfiles({
    super.key,
    required this.pages,
    required this.ownerCard,
    this.restoredOwnerRows,
    this.initialOwnerRows,
    required this.builder,
  });
  final PublicAvatarPages pages;
  final OwnerCardVisit? ownerCard;
  final Stream<List<AvatarData>?>? restoredOwnerRows;
  final List<AvatarData>? initialOwnerRows;
  final AsyncWidgetBuilder<List<AvatarData>?> builder;

  @override
  Widget build(BuildContext context) {
    Widget publicDirectory() => StreamBuilder<List<AvatarData>?>(
      key: ObjectKey(pages),
      stream: pages.results,
      initialData: pages.initialData,
      builder: builder,
    );
    final card = ownerCard;
    if (card == null) {
      final rows = restoredOwnerRows;
      if (rows == null) return publicDirectory();
      return StreamBuilder<List<AvatarData>?>(
        key: ObjectKey(rows),
        stream: rows,
        initialData: initialOwnerRows,
        builder: (context, snapshot) => snapshot.data?.isEmpty == true
            ? publicDirectory()
            : builder(context, snapshot),
      );
    }
    return ListenableBuilder(
      listenable: card.changes,
      builder: (context, _) {
        final profiles = card.profiles();
        return profiles == null
            ? publicDirectory()
            : builder(
                context,
                AsyncSnapshot.withData(ConnectionState.active, profiles),
              );
      },
    );
  }
}
