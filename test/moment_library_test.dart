import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/moment.dart';
import 'package:sunriza26/services/moments_service.dart';

void main() {
  test(
    'receipt-only actions and colliding Moment IDs keep their own physical source',
    () {
      final rows = mergeMomentLibrary(
        'buyer',
        {
          'same': {
            'avatarId': 'a',
            'type': 'video',
            'mediaId': 'different',
            'acquiredAt': 3,
            'originalUrl': 'v',
            'storedUrl': 'v',
          },
        },
        {
          'same': {
            'avatarId': 'a',
            'type': 'video',
            'mediaId': 'other',
            'purchasedAt': 2,
            'mediaUrl': 'prior',
            'downloadCount': 2,
            'maxDownloads': 5,
          },
        },
      ).map(Moment.fromMap).toList();
      expect(rows.map((m) => m.libraryKey), [
        ('buyer', false, 'same'),
        ('buyer', true, 'same'),
      ]);
      expect(rows.last.downloadCount, 2);
    },
  );

  test(
    'a historical receipt never borrows the counter or URL of a newer incarnation',
    () {
      final rows = mergeMomentLibrary(
        'buyer',
        {
          'same': {
            'avatarId': 'a',
            'type': 'image',
            'documentId': 'doc',
            'mediaId': 'logical',
            'sourceCreatedAt': Timestamp.fromMillisecondsSinceEpoch(200),
            'originalUrl': 'same-url',
            'acquiredAt': 300,
          },
        },
        {
          'same': {
            'avatarId': 'a',
            'type': 'image',
            'documentId': 'doc',
            'mediaId': 'logical',
            'mediaUrl': 'same-url',
            'purchasedAt': 100,
            'downloadCount': 3,
          },
        },
      ).map(Moment.fromMap).toList();
      expect(rows.map((m) => m.libraryKey), [
        ('buyer', false, 'same'),
        ('buyer', true, 'same'),
      ]);
      expect(rows.last.downloadCount, 3);
    },
  );

  test(
    'combines old receipts and current Moments with their acquired versions',
    () {
      const avatar = 'avatar';
      final saved = <String, Map<String, dynamic>>{
        'modern-moment': {
          'id': 'modern-moment',
          'userId': 'buyer',
          'avatarId': avatar,
          'type': 'audio',
          'mediaId': 'modern-media',
          'documentId': 'modern-doc',
          'storedUrl': '/buyer/modern',
          'originalUrl': '/seller/new',
          'acquiredAt': 300,
        },
        'random-old-key': {
          'id': 'old-client-field',
          'userId': 'buyer',
          'avatarId': avatar,
          'type': 'audio',
          'storedUrl': '/buyer/untrimmed',
          'originalUrl': '/seller/untrimmed',
          'acquiredAt': 100,
        },
        'other-type': {
          'userId': 'buyer',
          'avatarId': avatar,
          'type': 'video',
          'mediaId': 'receipt-only',
          'storedUrl': '/buyer/video',
          'originalUrl': '/seller/video',
          'acquiredAt': 20,
        },
      };
      final receipts = <String, Map<String, dynamic>>{
        'media_hash': {
          'momentId': 'modern-moment',
          'avatarId': avatar,
          'type': 'audio',
          'mediaId': 'modern-media',
          'delivery': {},
        },
        'historical-logical-id': {
          'avatarId': avatar,
          'type': 'audio',
          'mediaId': 'historical-logical-id',
          'mediaUrl': '/seller/untrimmed',
          'purchasedAt': 100,
        },
        'receipt-only': {
          'avatarId': avatar,
          'type': 'audio',
          'mediaUrl': '/seller/original-of-second-song',
          'storedUrl': '/buyer/second-song',
          'price': 3,
          'purchasedAt': Timestamp.fromMillisecondsSinceEpoch(200),
        },
        'deleted-modern': {
          'momentId': 'deleted-by-buyer',
          'avatarId': avatar,
          'type': 'audio',
          'mediaId': 'deleted',
          'delivery': {},
        },
      };
      final items = mergeMomentLibrary(
        'buyer',
        saved,
        receipts,
      ).map(Moment.fromMap).toList();
      expect(items.map((m) => m.id), [
        'modern-moment',
        'receipt-only',
        'random-old-key',
        'other-type',
      ]);
      expect(items.map((m) => m.storedUrl), [
        '/buyer/modern',
        '/buyer/second-song',
        '/buyer/untrimmed',
        '/buyer/video',
      ]);
      expect(items[1].mediaId, 'receipt-only');
    },
  );

  test(
    'explicit receipt links and scoped document IDs do not conflate two siblings',
    () {
      final rows = mergeMomentLibrary(
        'buyer',
        {
          'random': {
            'avatarId': 'a',
            'type': 'video',
            'mediaId': 'same',
            'documentId': 'A',
            'acquiredAt': 10,
            'originalUrl': 'old-a',
            'storedUrl': 'saved-a',
          },
        },
        {
          'alias-alone': {
            'avatarId': 'a',
            'type': 'video',
            'momentId': 'random',
            'mediaId': 'same',
            'mediaUrl': 'old-a',
          },
          'other-receipt': {
            'avatarId': 'a',
            'type': 'video',
            'mediaId': 'same',
            'documentId': 'B',
            'mediaUrl': 'old-b',
            'purchasedAt': 20,
          },
        },
      );
      expect(rows.map((m) => m['storedUrl']), ['old-b', 'saved-a']);
    },
  );
}
