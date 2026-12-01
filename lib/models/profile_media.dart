typedef GalleryProfileMedia = ({
  Set<String> files,
  String? photo,
  String? video,
});

/// Ordered profile media and their URL-keyed settings from one avatar snapshot.
class ProfileMedia {
  static const imageLimit = 15;
  static const _shortImageDurations = [10, 20, 30, 40, 50];
  static final imageDurationOptions = List<int>.unmodifiable([
    ..._shortImageDurations,
    for (var minutes = 1; minutes <= 30; minutes++) minutes * 60,
  ]);
  static int imageDurationSeconds(Object? stored) =>
      stored is int && (stored >= 60 || _shortImageDurations.contains(stored))
      ? stored
      : 60;

  static const storageLimitBytes = 50 * 1024 * 1024;
  static const guideVideoLimitBytes = 50 * 1000 * 1000;
  static bool acceptsGuideVideo(int bytes) =>
      bytes > 0 && bytes <= guideVideoLimitBytes;

  final bool video;
  final List<String> urls;
  String? hero;
  final Map<String, dynamic> timeline;
  final Map<String, dynamic> audio;
  final Map<String, dynamic> durations;
  final Map<String, dynamic> active;
  final Map<String, dynamic> visible;

  ProfileMedia.fromAvatar(Map<String, dynamic> data, {required this.video})
    : urls = List<String>.from(
        data[video ? 'videoUrls' : 'imageUrls'] ?? const [],
      ),
      hero =
          (video ? (data['training']?['heroVideoUrl']) : data['avatarImageUrl'])
              as String?,
      timeline = Map.of(
        data['imageTimeline'] as Map<String, dynamic>? ?? const {},
      ),
      audio = Map.of(
        data['videoAudioEnabled'] as Map<String, dynamic>? ?? const {},
      ),
      durations = Map.of(
        data['imageTimeline']?['durations'] as Map<String, dynamic>? ??
            const {},
      ),
      active = Map.of(
        data['imageTimeline']?['active'] as Map<String, dynamic>? ?? const {},
      ),
      visible = Map.of(
        data['imageTimeline']?['explorerVisible'] as Map<String, dynamic>? ??
            const {},
      ) {
    final paths = <String>{};
    urls.removeWhere((url) => url.isEmpty || !paths.add(key(url)));
    if (hero?.isEmpty == true) hero = null;
    if (!video) hero ??= urls.firstOrNull;
    // Older avatars can have a separate cover or a rotated download token.
    final selected = hero;
    if (selected != null && (!video || urls.isNotEmpty)) {
      final index = indexOf(selected);
      if (index >= 0) {
        hero = urls.removeAt(index);
        urls.insert(0, hero!);
      } else {
        urls.insert(0, selected);
      }
    } else if (urls.isEmpty && video) {
      hero = null;
    }
  }

  static String key(String url) => url.split('?').first;
  static String galleryKey(String url) {
    final uri = Uri.tryParse(url);
    if (uri == null) return url;
    final parts = uri.pathSegments;
    String? bucket;
    String? object;
    if (uri.scheme == 'gs') {
      bucket = uri.host;
      object = parts.join('/');
    } else if (uri.host == 'storage.googleapis.com' && parts.length > 1) {
      bucket = parts.first;
      object = parts.skip(1).join('/');
    } else if (uri.host.endsWith('.storage.googleapis.com')) {
      bucket = uri.host.substring(
        0,
        uri.host.length - '.storage.googleapis.com'.length,
      );
      object = parts.join('/');
    } else if ((uri.host == 'firebasestorage.googleapis.com' ||
            (uri.scheme == 'http' &&
                const {
                  'localhost',
                  '127.0.0.1',
                  '::1',
                  '10.0.2.2',
                }.contains(uri.host))) &&
        parts.length >= 5 &&
        parts[0] == 'v0' &&
        parts[1] == 'b' &&
        parts[3] == 'o') {
      bucket = parts[2];
      object = parts.skip(4).join('/');
    }
    return bucket != null &&
            bucket.isNotEmpty &&
            object != null &&
            object.isNotEmpty
        ? 'gs://$bucket/$object'
        : url;
  }

  static Set<String> galleryExclusions(Map<String, dynamic>? profile) {
    final training = profile?['training'];
    return {
      for (final url in [
        ...?(profile?['imageUrls'] as List?),
        ...?(profile?['videoUrls'] as List?),
        profile?['avatarImageUrl'],
        if (training is Map) training['heroVideoUrl'],
      ].whereType<String>())
        if (url.isNotEmpty) galleryKey(url),
    };
  }

  static GalleryProfileMedia gallerySelection(Map<String, dynamic>? profile) {
    if (profile == null) return (files: <String>{}, photo: null, video: null);
    String? selectedKey({required bool video}) {
      final url = ProfileMedia.fromAvatar(profile, video: video).hero;
      return url == null ? null : galleryKey(url);
    }

    return (
      files: galleryExclusions(profile),
      photo: selectedKey(video: false),
      video: selectedKey(video: true),
    );
  }

  static bool isTrimmedVideo(String url) {
    final path = Uri.tryParse(url)?.pathSegments.lastOrNull ?? url;
    return RegExp(
      r'^\d+_trim(?:med)?\.mp4$',
      caseSensitive: false,
    ).hasMatch(path.split('/').last);
  }

  int indexOf(String url) => urls.indexWhere((item) => key(item) == key(url));
  bool isHero(String url) => hero != null && key(hero!) == key(url);

  void add(String url) {
    if (indexOf(url) >= 0) return;
    if (!video && urls.length >= imageLimit) throw StateError('15');
    final firstUpload = urls.isEmpty;
    if (video) {
      urls.add(url);
    } else {
      urls.insert(
        hero != null && urls.isNotEmpty && isHero(urls.first) ? 1 : 0,
        url,
      );
      durations[url] = 60;
      active[url] = true;
    }
    if (firstUpload) hero ??= urls.first;
  }

  void select(String url) {
    final index = indexOf(url);
    if (index < 0) throw StateError('Media no longer present');
    hero = urls.removeAt(index);
    urls.insert(0, hero!);
  }

  void reorder(String url, String? before) {
    final index = indexOf(url);
    if (index < 0) throw StateError('Media no longer present');
    final item = urls.removeAt(index);
    final destination = before == null ? urls.length : indexOf(before);
    if (destination < 0) throw StateError('Media order changed');
    urls.insert(destination, item);
    if (destination == 0 || isHero(item)) hero = urls.first;
  }

  void replace(String oldUrl, String newUrl) {
    final index = indexOf(oldUrl);
    if (index < 0) throw StateError('Media no longer present');
    final old = urls[index];
    if (old == newUrl) return;
    urls[index] = newUrl;
    if (isHero(old)) hero = newUrl;
    for (final settings in video ? [audio] : [durations, active, visible]) {
      if (settings.containsKey(old)) settings[newUrl] = settings.remove(old);
    }
  }

  void remove(String url) {
    final index = indexOf(url);
    if (index < 0) return;
    final old = urls.removeAt(index);
    for (final settings in video ? [audio] : [durations, active, visible]) {
      settings.remove(old);
    }
    if (isHero(old)) hero = urls.firstOrNull;
  }

  Map<String, dynamic> get imageTimeline {
    if (hero != null) {
      active[hero!] = true;
      visible[hero!] = true;
    }
    return {
      ...timeline,
      'durations': durations,
      'active': active,
      'explorerVisible': visible,
    };
  }
}
