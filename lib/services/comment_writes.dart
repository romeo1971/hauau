import 'package:flutter/foundation.dart';

enum CommentStatus { sending, sent, failed }

class LocalComment {
  LocalComment({
    required this.id,
    required this.text,
    required this.name,
    this.authorAvatarId,
    this.root,
    this.replyTo,
    this.replyName,
  });

  final String id, text, name;
  final String? authorAvatarId;
  final String? root, replyTo, replyName;
  final int createdAt = DateTime.now().millisecondsSinceEpoch;
  CommentStatus status = CommentStatus.sending;

  Map<String, Object> get request => {
    'action': 'comment',
    'requestId': id,
    'text': text,
    'authorAvatarId': ?authorAvatarId,
    'rootId': ?root,
    'replyTo': ?replyTo,
  };
}

/// Owned by one authorized discussion, independent of its open/closed view.
/// A server row with the request ID supersedes the local copy, even when
/// the callable is still in flight or its response was lost.
class CommentWrites extends ChangeNotifier {
  final comments = <String, LocalComment>{};
  final reports = <String, CommentStatus>{};
  final hearts = <String, CommentHeart>{};

  Future<void> send(
    LocalComment comment,
    Future<void> Function(Map<String, Object>) save,
  ) async {
    final id = comment.id;
    final current = comments[id];
    if (current != null &&
        (current != comment || current.status != CommentStatus.failed)) {
      return;
    }
    comments[id] = comment;
    comment.status = CommentStatus.sending;
    notifyListeners();
    try {
      await save(comment.request);
      if (comments[id] != comment) return;
      comment.status = CommentStatus.sent;
    } catch (_) {
      if (comments[id] != comment) return;
      comment.status = CommentStatus.failed;
    }
    notifyListeners();
  }

  Future<void> report(String id, Future<void> Function() save) async {
    if (reports[id] != null && reports[id] != CommentStatus.failed) return;
    reports[id] = CommentStatus.sending;
    final session = _session;
    notifyListeners();
    try {
      await save();
      if (_session != session) return;
      reports[id] = CommentStatus.sent;
    } catch (_) {
      if (_session != session) return;
      reports[id] = CommentStatus.failed;
    }
    notifyListeners();
  }

  Future<void> heart(
    String id,
    bool liked,
    int count,
    Future<void> Function() save,
  ) async {
    if (hearts[id]?.saved == false) return;
    final change = CommentHeart(liked, count);
    final session = _session;
    hearts[id] = change;
    notifyListeners();
    try {
      await save();
      if (hearts[id] != change) return;
      change.saved = true;
      if (change.observed) hearts.remove(id);
    } catch (_) {
      if (hearts[id] != change) return;
      hearts.remove(id);
      // A local delete can leave the marker query before the batch commits.
      // Its absence alone cannot confirm a successful unlike.
      rethrow;
    } finally {
      if (session == _session) notifyListeners();
    }
  }

  // Called as part of applying a new server snapshot. The caller redraws.
  void observeLikes(Set<String> likes) {
    hearts.removeWhere((id, change) {
      if (likes.contains(id) == change.liked) change.observed = true;
      return change.observed && change.saved;
    });
  }

  int _session = 0;
  void clear() {
    _session++;
    comments.clear();
    reports.clear();
    hearts.clear();
  }

  @override
  void dispose() {
    clear();
    super.dispose();
  }
}

class CommentHeart {
  CommentHeart(this.liked, this.count);
  final bool liked;
  final int count;
  bool observed = false, saved = false;
}
