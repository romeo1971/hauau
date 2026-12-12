import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;

import 'owner_start_session.dart';

/// Project only the legacy fields that decide rank and substring membership.
/// RunQuery applies the same Firebase user's Firestore rules as the SDK query.
class OwnerListProjection {
  OwnerListProjection(this.store, this.owner);
  final FirebaseFirestore store;
  final OwnerLogin owner;
  static const names = [
    'firstName',
    'nickname',
    'lastName',
    'city',
    'postalCode',
    'country',
  ];
  static Map<String, dynamic> request(
    String project,
    String database,
    String uid, {
    required bool search,
    required int limit,
    Object? created,
    String? id,
  }) {
    final parent = 'projects/$project/databases/$database/documents';
    return {
      'structuredQuery': {
        'from': [
          {'collectionId': 'avatars'},
        ],
        'where': {
          'fieldFilter': {
            'field': {'fieldPath': 'userId'},
            'op': 'EQUAL',
            'value': {'stringValue': uid},
          },
        },
        'orderBy': [
          for (final path in ['createdAt', '__name__'])
            {
              'field': {'fieldPath': path},
              'direction': 'DESCENDING',
            },
        ],
        'select': {
          'fields': [
            for (final path in [
              'createdAt',
              'avatarImageUrl',
              'imageUrls',
              if (search) ...names,
            ])
              {'fieldPath': path},
          ],
        },
        'limit': limit,
        if (id != null)
          'startAt': {
            'before': false,
            'values': [
              _value(created),
              {'referenceValue': '$parent/avatars/$id'},
            ],
          },
      },
    };
  }

  static Map<String, dynamic> _value(Object? v) => switch (v) {
    final Timestamp t => {
      'timestampValue':
          '${DateTime.fromMillisecondsSinceEpoch(t.seconds * 1000, isUtc: true).toIso8601String().split('.').first}.${t.nanoseconds.toString().padLeft(9, '0')}Z',
    },
    final String s => {'stringValue': s},
    final int i => {'integerValue': i.toString()},
    final double d => {'doubleValue': d},
    null => {'nullValue': null},
    _ => throw const FormatException('Unsupported owner-list creation date'),
  };

  static dynamic _read(Map value) {
    if (value.containsKey('timestampValue')) {
      final s = value['timestampValue'] as String;
      final date = DateTime.parse(s).toUtc();
      final nanos =
          RegExp(r'\.(\d{1,9})Z$').firstMatch(s)?.group(1)?.padRight(9, '0') ??
          '0';
      final seconds =
          DateTime.utc(
            date.year,
            date.month,
            date.day,
            date.hour,
            date.minute,
            date.second,
          ).millisecondsSinceEpoch ~/
          1000;
      return Timestamp(seconds, int.parse(nanos));
    }
    if (value.containsKey('integerValue')) {
      return int.parse(value['integerValue'].toString());
    }
    if (value.containsKey('arrayValue')) {
      return [
        for (final e in value['arrayValue']['values'] ?? []) _read(e as Map),
      ];
    }
    return value['stringValue'] ?? value['doubleValue'];
  }

  static List<Map<String, dynamic>> decode(
    String response,
    String parent,
    String uid,
    int limit,
  ) {
    final prefix = '$parent/avatars/';
    final rows = <Map<String, dynamic>>[];
    for (final item in jsonDecode(response) as List) {
      if (item['error'] != null) {
        throw const FormatException('Owner-list query failed');
      }
      final doc = item['document'];
      if (doc == null) continue;
      final name = doc['name'] as String;
      final id = name.startsWith(prefix) ? name.substring(prefix.length) : '';
      if (id.isEmpty || id.contains('/') || rows.length >= limit) {
        throw const FormatException('Unexpected owner-list row');
      }
      rows.add({
        for (final e in (doc['fields'] as Map).entries)
          e.key as String: _read(e.value as Map),
        'id': id,
        'userId': uid,
      });
    }
    return rows;
  }

  Future<List<Map<String, dynamic>>> read({
    required bool search,
    required int limit,
    Object? created,
    String? id,
  }) async {
    final user = FirebaseAuth.instanceFor(app: store.app).currentUser;
    if (user == null || currentOwnerLogin() != owner) {
      throw FirebaseException(
        plugin: 'cloud_firestore',
        code: 'unauthenticated',
      );
    }
    final token = await user.getIdToken();
    if (token == null || currentOwnerLogin() != owner) {
      throw FirebaseException(
        plugin: 'cloud_firestore',
        code: 'unauthenticated',
      );
    }
    final project = owner.project, database = store.databaseId;
    final parent = 'projects/$project/databases/$database/documents';
    final settings = store.settings;
    final host = settings.host ?? 'firestore.googleapis.com';
    final uri = (settings.sslEnabled == false ? Uri.http : Uri.https)(
      host,
      '/v1/$parent:runQuery',
      {'prettyPrint': 'false'},
    );
    final response = await http.post(
      uri,
      headers: {
        'Authorization': 'Bearer $token',
        'Content-Type': 'application/json',
      },
      body: jsonEncode(
        request(
          project,
          database,
          owner.uid,
          search: search,
          limit: limit,
          created: created,
          id: id,
        ),
      ),
    );
    if (currentOwnerLogin() != owner) {
      throw FirebaseException(
        plugin: 'cloud_firestore',
        code: 'unauthenticated',
      );
    }
    if (response.statusCode != 200) {
      throw FirebaseException(
        plugin: 'cloud_firestore',
        code: switch (response.statusCode) {
          401 => 'unauthenticated',
          403 => 'permission-denied',
          429 => 'resource-exhausted',
          _ => 'unavailable',
        },
      );
    }
    return decode(utf8.decode(response.bodyBytes), parent, owner.uid, limit);
  }
}
