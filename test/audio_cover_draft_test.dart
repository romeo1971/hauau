import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/services/audio_cover_draft.dart';
import 'package:sunriza26/services/audio_cover_service.dart';

AudioCoverImage cover(int i, String path) => AudioCoverImage(
  index: i,
  url: path,
  thumbUrl: '$path-thumb',
  aspectRatio: 16 / 9,
);
AvatarMedia media(List<AudioCoverImage>? covers) => AvatarMedia(
  id: 'old-id',
  firestoreDocumentId: 'actual-id',
  avatarId: 'av',
  type: AvatarMediaType.audio,
  url: 'gs://bucket/avatars/av/audio/123_song.mp3',
  createdAt: 1,
  coverImages: covers,
);

void main() {
  final bytes = Uint8List.fromList([1, 2, 3]);

  test('cancel discards additions, replacements and removals locally', () {
    final old = cover(0, 'old');
    final draft = AudioCoverDraft([old]);
    draft.replace(0, bytes, 9 / 16);
    draft.replace(1, bytes, 16 / 9);
    expect(draft.bytesAt(0), same(bytes));
    draft.remove(0);
    expect(draft.at(0), isNull);
    final reopened = AudioCoverDraft(draft.baseline);
    expect(reopened.at(0), same(old));
    expect(reopened.at(1), isNull);
    expect(reopened.isChanged, isFalse);
  });

  test('delete of a local addition is a no-op when confirmed', () async {
    final draft = AudioCoverDraft([]);
    draft.replace(3, bytes, 9 / 16);
    draft.remove(3);
    expect(
      await draft.save(
        upload: (_, _) => fail('unexpected upload'),
        commit: (_) => fail('unexpected commit'),
      ),
      isEmpty,
    );
  });

  test(
    'changed slots merge concurrent edits and preserve unknown metadata',
    () {
      final old = cover(0, 'old');
      final other = cover(1, 'new-concurrent');
      final next = cover(0, 'revision');
      final draft = AudioCoverDraft([old, cover(1, 'older')]);
      final unknown = {
        'index': 7,
        'futureField': ['preserve'],
      };
      final rows = draft.merge(
        [
          {...old.toMap(), 'caption': 'neuer Text'},
          {...other.toMap(), 'credit': 42},
          unknown,
        ],
        {0: next},
      );
      expect(rows, [
        {...next.toMap(), 'caption': 'neuer Text'},
        {...other.toMap(), 'credit': 42},
        unknown,
      ]);
      expect(draft.merge(rows, {0: next}), rows);
      expect(draft.merge(null, {0: null}), [cover(1, 'older').toMap()]);
    },
  );

  test('same-slot replace or delete conflicts preserve concurrent version', () {
    final old = cover(1, 'old');
    final draft = AudioCoverDraft([old]);
    final changed = [cover(1, 'concurrent').toMap()];
    for (final edited in [cover(1, 'mine'), null]) {
      expect(
        () => draft.merge(changed, {1: edited}),
        throwsA(isA<AudioCoverConflict>()),
      );
      expect(changed.single['url'], 'concurrent');
    }
    expect(
      () => draft.merge([old.toMap(), old.toMap()], {1: null}),
      throwsA(isA<AudioCoverConflict>()),
    );
  });

  test(
    'failed confirmation retains original, retries identical uploaded revision',
    () async {
      final baseline = [cover(0, 'legacy')];
      final draft = AudioCoverDraft(baseline)..replace(0, bytes, 9 / 16);
      var transfers = 0;
      var commits = 0;
      dynamic stored = baseline.map((c) => c.toMap()).toList();
      Future<List<AudioCoverImage>> attempt() => draft.save(
        upload: (index, change) async {
          transfers++;
          return cover(index, 'new-revision');
        },
        commit: (edits) async {
          if (++commits == 1) throw StateError('offline');
          stored = draft.merge(stored, edits);
          return AudioCoverImage.readList(stored)!;
        },
      );
      await expectLater(attempt(), throwsStateError);
      expect(stored.single['url'], 'legacy');
      final output = await attempt();
      expect(transfers, 1);
      expect(commits, 2);
      expect(output.single.url, 'new-revision');
      expect(AudioCoverDraft(output).at(0)!.url, 'new-revision');
    },
  );

  test(
    'explicit empty and stored covers survive reopening without Storage access',
    () async {
      final svc = AudioCoverService();
      for (final covers in [
        <AudioCoverImage>[],
        [cover(4, 'revision')],
      ]) {
        final reopened = AvatarMedia.fromMap(
          media(covers).toMap(),
          documentId: 'actual-id',
        );
        expect(
          (await svc.getCoverImages(reopened)).map((c) => c.url),
          covers.map((c) => c.url),
        );
        expect(reopened.documentId, 'actual-id');
      }
      expect(media(null).toMap().containsKey('coverImages'), isFalse);
    },
  );
}
