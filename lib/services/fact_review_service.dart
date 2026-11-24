import 'dart:convert';

import 'package:cloud_functions/cloud_functions.dart';

class FactHistoryEntry {
  final String action;
  final int at;
  final String? by;
  final String? note;

  FactHistoryEntry({
    required this.action,
    required this.at,
    this.by,
    this.note,
  });

  factory FactHistoryEntry.fromJson(Map<String, dynamic> json) =>
      FactHistoryEntry(
        action: (json['action'] as String?) ?? 'unknown',
        at: (json['at'] as num?)?.toInt() ?? 0,
        by: json['by'] as String?,
        note: json['note'] as String?,
      );
}

class FactItem {
  final String factId;
  final String factText;
  final double confidence;
  final String scope;
  final String status;
  final int createdAt;
  final int updatedAt;
  final String? authorEmail;
  final String? authorDisplayName;
  final String? authorHash;
  final List<FactHistoryEntry> history;

  FactItem({
    required this.factId,
    required this.factText,
    required this.confidence,
    required this.scope,
    required this.status,
    required this.createdAt,
    required this.updatedAt,
    this.authorEmail,
    this.authorDisplayName,
    this.authorHash,
    required this.history,
  });

  factory FactItem.fromJson(Map<String, dynamic> json) {
    final history =
        (json['history'] as List<dynamic>?)
            ?.whereType<Map<String, dynamic>>()
            .map(FactHistoryEntry.fromJson)
            .toList() ??
        const [];
    return FactItem(
      factId: (json['fact_id'] as String?) ?? '',
      factText: (json['fact_text'] as String?) ?? '',
      confidence: (json['confidence'] as num?)?.toDouble() ?? 0.0,
      scope: (json['scope'] as String?) ?? 'avatar',
      status: (json['status'] as String?) ?? 'pending',
      createdAt: (json['created_at'] as num?)?.toInt() ?? 0,
      updatedAt: (json['updated_at'] as num?)?.toInt() ?? 0,
      authorEmail: json['author_email'] as String?,
      authorDisplayName: json['author_display_name'] as String?,
      authorHash: json['author_hash'] as String?,
      history: history,
    );
  }
}

class FactListResponse {
  final List<FactItem> items;
  final bool hasMore;
  final String? nextCursor;

  FactListResponse({
    required this.items,
    required this.hasMore,
    required this.nextCursor,
  });

  factory FactListResponse.fromJson(Map<String, dynamic> json) =>
      FactListResponse(
        items:
            (json['items'] as List<dynamic>?)
                ?.whereType<Map<String, dynamic>>()
                .map(FactItem.fromJson)
                .toList() ??
            const [],
        hasMore: json['has_more'] == true,
        nextCursor: json['next_cursor'] as String?,
      );
}

class FactReviewService {
  final _functions = FirebaseFunctions.instanceFor(region: 'us-central1');

  Future<FactListResponse> fetchFacts(
    String avatarId, {
    String status = 'pending',
    int limit = 20,
    String? cursor,
  }) async {
    final result = await _functions.httpsCallable('listAvatarFacts').call({
      'avatar_id': avatarId,
      'status': status,
      'limit': limit,
      'cursor': ?cursor,
    });
    return FactListResponse.fromJson(_response(result.data));
  }

  Future<FactItem> updateFact(
    String avatarId, {
    required String factId,
    required String newStatus,
    String? note,
  }) async {
    final result = await _functions.httpsCallable('updateAvatarFact').call({
      'avatar_id': avatarId,
      'fact_id': factId,
      'new_status': newStatus,
      'note': ?note,
    });
    return FactItem.fromJson(
      _response(result.data)['fact'] as Map<String, dynamic>,
    );
  }

  // Callable results can contain nested platform maps on Android and iOS.
  Map<String, dynamic> _response(dynamic value) =>
      jsonDecode(jsonEncode(value)) as Map<String, dynamic>;
}
