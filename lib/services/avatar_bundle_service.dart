import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../models/media_money.dart';

import 'media_rights.dart';

typedef BundleFileKey = (String, String);

class BundleFile {
  const BundleFile(this.key, this.name, this.version, this.rights);
  final BundleFileKey key;
  final String name, version;
  final String? rights;
  factory BundleFile.fromMap(Map row) => BundleFile(
    (row['mediaType'] as String, row['documentId'] as String),
    row['name'] as String,
    row['version'] as String,
    row['rights'] as String?,
  );
}

class BundleEntry {
  const BundleEntry(this.key, this.version, this.only);
  final BundleFileKey key;
  final String version;
  final bool only;
  factory BundleEntry.fromMap(Map row) => BundleEntry(
    (row['mediaType'] as String, row['documentId'] as String),
    row['version'] as String,
    row['bundleOnly'] == true,
  );
  Map<String, dynamic> toMap(MediaRights? rights) => {
    'mediaType': key.$1,
    'documentId': key.$2,
    'version': version,
    'bundleOnly': only,
    if (rights != null)
      'declaration': {
        'accepted': true,
        'version': MediaRights.version,
        'text': rights.text,
        'locale': rights.locale,
      },
  };
}

class AvatarBundle {
  const AvatarBundle(
    this.id,
    this.revision,
    this.title,
    this.price,
    this.currency,
    this.credits,
    this.entries,
  );
  final String id, title, currency;
  final int revision;
  final double price;
  final int? credits;
  final List<BundleEntry> entries;
  factory AvatarBundle.fromMap(Map row) => AvatarBundle(
    row['id'] as String,
    row['revision'] as int,
    row['title'] as String,
    (row['price'] as num).toDouble(),
    row['currency'] as String,
    row['creditPriceEurCents'] as int?,
    (row['items'] as List? ?? const [])
        .cast<Map>()
        .map(BundleEntry.fromMap)
        .toList(),
  );
}

typedef BundleCatalog = ({
  int maxFiles,
  String? next,
  List<AvatarBundle> bundles,
  Map<BundleFileKey, BundleFile> files,
});

class AvatarBundleService {
  AvatarBundleService(this.avatarId);
  final String avatarId;
  String? get currentUid => FirebaseAuth.instance.currentUser?.uid;
  FirebaseFunctions get _functions =>
      FirebaseFunctions.instanceFor(region: 'us-central1');
  String newId() => FirebaseFirestore.instance
      .collection('avatars')
      .doc(avatarId)
      .collection('bundles')
      .doc()
      .id;

  Future<BundleCatalog> load({
    String? after,
    String? mediaType,
    String? id,
    List<BundleEntry> selected = const [],
  }) async {
    final response = await _functions
        .httpsCallable('getAvatarBundleEditor')
        .call({
          'avatarId': avatarId,
          'after': ?after,
          'view': id != null
              ? 'details'
              : mediaType != null
              ? 'files'
              : 'bundles',
          'mediaType': ?mediaType,
          'id': ?id,
          if (id != null)
            'selected': [
              for (final e in selected)
                {'mediaType': e.key.$1, 'documentId': e.key.$2},
            ],
        });
    final catalog = response.data as Map;
    final files = (catalog['files'] as List).cast<Map>().map(
      BundleFile.fromMap,
    );
    final bundles =
        (catalog['bundles'] as List)
            .cast<Map>()
            .map(AvatarBundle.fromMap)
            .toList()
          ..sort((a, b) => a.title.compareTo(b.title));
    return (
      maxFiles: catalog['maxFiles'] as int,
      next: catalog['next'] as String?,
      bundles: bundles,
      files: {for (final file in files) file.key: file},
    );
  }

  Future<int> save(
    AvatarBundle bundle,
    Map<BundleFileKey, MediaRights> proofs,
  ) async {
    if (!supportedMediaCurrency(bundle.currency)) {
      throw StateError('Unsupported offer currency');
    }
    final result = await _functions.httpsCallable('setAvatarBundle').call({
      'avatarId': avatarId,
      'id': bundle.id,
      'revision': bundle.revision,
      'price': bundle.price,
      'currency': bundle.currency,
      'title': bundle.title,
      'creditPriceEurCents': ?bundle.credits,
      'items': [
        for (final entry in bundle.entries) entry.toMap(proofs[entry.key]),
      ],
    });
    return (result.data as Map)['revision'] as int;
  }

  Future<void> delete(AvatarBundle bundle) async {
    await _functions.httpsCallable('setAvatarBundle').call({
      'avatarId': avatarId,
      'id': bundle.id,
      'revision': bundle.revision,
      'remove': true,
    });
  }
}
