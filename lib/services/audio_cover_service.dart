import 'owner_storage.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:image/image.dart' as img;
import '../models/media_models.dart';
import 'audio_cover_draft.dart';
import 'embed_session.dart';
import 'media_service.dart';

class AudioCoverService {
  Reference get _root => FirebaseStorage.instance.ref();

  /// Older originals used "timestamp_filename" or an audio/timestamp/
  /// directory. A new "timestamp-autoId_filename" belongs only to that ID.
  static String? legacyTimestamp(String? url) {
    if (url == null) return null;
    final parts = Uri.tryParse(
      url,
    )?.pathSegments.expand((part) => part.split('/')).toList();
    if (parts == null) return null;
    final index = parts.lastIndexOf('audio');
    if (index < 0 || index + 1 >= parts.length) return null;
    return RegExp(r'^(\d+)(?:_|$)').firstMatch(parts[index + 1])?.group(1);
  }

  DocumentReference<Map<String, dynamic>> _document(
    AvatarMedia media,
    String avatarId,
  ) => MediaService()
      .collection(avatarId, AvatarMediaType.audio)
      .doc(media.documentId);

  Future<List<AudioCoverImage>> getCoverImages(
    AvatarMedia media, {
    String? avatarId,
    bool readDocument = false,
  }) async {
    // Guest embeds only use the published cover URLs supplied with the offer.
    // Never probe the owner's legacy Storage directories from this frame.
    if (EmbedSession.active) return media.coverImages ?? const [];
    final owner = avatarId ?? media.avatarId;
    if (readDocument) {
      final snapshot = await _document(
        media,
        owner,
      ).get(const GetOptions(source: Source.server));
      final data = snapshot.data();
      if (data == null || data['url'] != media.url) {
        throw const AudioCoverConflict();
      }
      final stored = data['coverImages'];
      if (stored != null && stored is! List) throw const AudioCoverConflict();
      if (stored is List) return AudioCoverImage.readList(stored)!;
    } else if (media.coverImages != null) {
      return media.coverImages!;
    }
    if (media.url.isEmpty) return [];
    final timestamp = legacyTimestamp(media.url);
    final directories = {
      if (timestamp != null) 'avatars/$owner/audio/$timestamp/coverImages',
      'avatars/$owner/audio/${media.id}/coverImages',
      if (media.documentId != media.id)
        'avatars/$owner/audio/${media.documentId}/coverImages',
      'audio/${media.id}/coverImages',
    };
    final images = await Future.wait(
      List.generate(5, (index) async {
        final number = index + 1;
        for (final directory in directories) {
          final image = _root.child('$directory/image$number.jpg');
          String url;
          try {
            url = await image.getDownloadURL();
          } on FirebaseException catch (error) {
            if (error.code == 'object-not-found' ||
                (directory.startsWith('audio/') &&
                    error.code == 'unauthorized')) {
              continue;
            }
            rethrow;
          }
          final metadata = await image.getMetadata();
          String preview;
          try {
            preview = await _root
                .child('$directory/thumbs/thumb$number.jpg')
                .getDownloadURL();
          } on FirebaseException catch (error) {
            if (error.code != 'object-not-found') rethrow;
            preview = url;
          }
          return AudioCoverImage(
            index: index,
            url: url,
            thumbUrl: preview,
            aspectRatio:
                double.tryParse(
                  metadata.customMetadata?['aspectRatio'] ?? '',
                ) ??
                16 / 9,
          );
        }
        return null;
      }),
    );
    return images.whereType<AudioCoverImage>().toList();
  }

  Future<List<AudioCoverImage>> save(AvatarMedia media, AudioCoverDraft draft) {
    final doc = _document(media, media.avatarId);
    return draft.save(
      upload: (index, change) async {
        final revision = change.revision ??= doc.parent.doc().id;
        final prefix = _root.child(
          'avatars/${media.avatarId}/audio/${doc.id}/coverImages/revisions/$revision',
        );
        final full = prefix.child('image${index + 1}.jpg');
        final thumb = prefix.child('thumb${index + 1}.jpg');
        if (!change.imageTransferred || !change.thumbTransferred) {
          final decoded = img.decodeImage(change.bytes);
          if (decoded == null) {
            throw const FormatException('Ungültiges Coverbild');
          }
          final metadata = SettableMetadata(
            contentType: 'image/jpeg',
            customMetadata: {
              'aspectRatio': change.aspectRatio.toString(),
              'mediaDocumentId': doc.id,
              'revision': revision,
            },
          );
          if (!change.imageTransferred) {
            await full.putOwnerData(
              img.encodeJpg(decoded, quality: 95),
              metadata,
            );
            change.imageTransferred = true;
          }
          if (!change.thumbTransferred) {
            final resized = img.copyResize(
              decoded,
              width: change.aspectRatio >= 1 ? 300 : null,
              height: change.aspectRatio < 1 ? 300 : null,
              interpolation: img.Interpolation.linear,
            );
            await thumb.putOwnerData(
              img.encodeJpg(resized, quality: 85),
              metadata,
            );
            change.thumbTransferred = true;
          }
        }
        return AudioCoverImage(
          index: index,
          aspectRatio: change.aspectRatio,
          url: await full.getDownloadURL(),
          thumbUrl: await thumb.getDownloadURL(),
        );
      },
      commit: (edits) async {
        final outcome = await doc.firestore
            .runTransaction<
              ({List<AudioCoverImage>? images, AudioCoverConflict? conflict})
            >((transaction) async {
              final current = (await transaction.get(doc)).data();
              if (current == null || current['url'] != media.url) {
                return (images: null, conflict: const AudioCoverConflict());
              }
              // FlutterFire Web wraps errors thrown inside a transaction. Return a
              // read-only conflict result so the dialog can name the affected slot.
              try {
                final rows = draft.merge(current['coverImages'], edits);
                if (!identical(current['coverImages'], rows)) {
                  transaction.update(doc, {'coverImages': rows});
                }
                return (images: AudioCoverImage.readList(rows), conflict: null);
              } on AudioCoverConflict catch (error) {
                return (images: null, conflict: error);
              }
            });
        if (outcome.conflict case final conflict?) throw conflict;
        return outcome.images!;
      },
    );
  }
}
