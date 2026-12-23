@TestOn('browser')
library;

import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/models/media_models.dart';
import 'package:sunriza26/models/playlist_models.dart';
import 'package:sunriza26/services/gallery_session_cache.dart';
import 'package:sunriza26/web/web_helpers.dart' as web;

void main() {
  test('gallery, playlist, login and revision', () {
    GallerySessionCache open([int login = 7]) =>
        GallerySessionCache('fixture', 'user', 'av', login);
    const t = AvatarMediaType.video;
    final c = open()
      ..savePlaylistOrigin('media')
      ..showTotalSize = true
      ..saveSettings({
        'imageUrls': ['image'],
      })
      ..savePlaylists([
        Playlist(
          id: 'p',
          avatarId: 'av',
          name: 'list',
          showAfterSec: 2,
          createdAt: 1,
          updatedAt: 2,
        ),
      ])
      ..saveMedia(t, [
        AvatarMedia(
          id: 'v',
          avatarId: 'av',
          type: t,
          url: 'clip',
          createdAt: 1,
        ),
      ])
      ..saveFileSizes(t, {'v': 4})
      ..confirmPoster('clip', 'poster', 42);
    List<Object?> check(GallerySessionCache s) => [
      s.playlistOrigin,
      s.showTotalSize,
      s.settings?['imageUrls']?.first,
      s.playlists?.first.name,
      s.media(t)?.first.id,
      s.fileSizes(t)['v'],
      s.posterPosition('clip', 'poster'),
    ];
    const expected = ['media', true, 'image', 'list', 'v', 4, 42];
    const empty = [null, false, null, null, null, null, null];
    expect(check(open()), expected);
    for (final part in [
      'playlistOrigin',
      'totalSizeView',
      'settings',
      'playlists',
      'video',
      'sizes.video',
      'posterPositions',
    ]) {
      final k = 'gallery.rows.v3.["fixture","user","av"].$part';
      final d = jsonDecode(web.getSessionStorage(k)!);
      d['saved'] -= const Duration(hours: 12).inMilliseconds;
      web.setSessionStorage(k, jsonEncode(d));
    }
    final after = check(open());
    expect(check(GallerySessionCache('fixture', 'other', 'av', 7)), empty);
    expect(check(GallerySessionCache('fixture', 'user', 'other', 7)), empty);
    expect(check(GallerySessionCache('fixture', 'user', 'av', null)), empty);
    expect(check(open()), expected);
    expect(open().posterPosition('clip', 'other'), isNull);
    expect(check(open(8)), empty);
    c.clear();
    expect(after, expected);
  });
}
