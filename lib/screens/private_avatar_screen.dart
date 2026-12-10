import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart';
import '../services/localization_service.dart';
import '../services/feed_hero_lookahead.dart';
import '../models/avatar_data.dart';
import '../widgets/media/timeline_preview_source.dart';
import '../widgets/avatar_bookmark.dart';
import '../services/account_profile_documents.dart';
import '../services/owner_start_session.dart';
import '../web/web_helpers.dart' as web;

Future<Map<String, dynamic>> avatarAccess(
  String id,
  String action, [
  Map<String, dynamic> fields = const {},
]) async {
  final login = FirebaseAuth.instance.currentUser?.uid;
  final res = await FirebaseFunctions.instance
      .httpsCallable('avatarAccess')
      .call({'avatarId': id, 'action': action, ...fields});
  if (FirebaseAuth.instance.currentUser?.uid != login)
    throw StateError('Session changed');
  return Map<String, dynamic>.from(res.data);
}

// Keep speculative bytes in memory, separate from the currently displayed
// private gallery. The foreground read confirms both grant and file generation.
typedef _PrivatePrefix = ({
  Uint8List? bytes,
  String? url,
  String mime,
  String generation,
});

class _PrivateWarmFile {
  late final Future<_PrivatePrefix?> prefix;
  int viewers = 0;
  bool retained = true;
}

final _upcomingPrivate = <(String, String), _PrivateWarmFile>{};

int _savedVideoMilliseconds(String storageKey, String generation) {
  final raw = web.getSessionStorage(storageKey);
  if (raw != null) {
    try {
      if (jsonDecode(raw) case [
        final String previous,
        final int ms,
        _,
      ] when previous == generation && ms > 0)
        return ms;
    } on FormatException {
      web.removeSessionStorage(storageKey);
    }
  }
  return 0;
}

AvatarData _grantedProfile(String id, Map<String, dynamic> grant) =>
    AvatarData.fromMap({
      'id': id,
      'firstName': grant['name'],
      'firstNamePublic': true,
      'shortBio': [
        grant['bio'],
        grant['greeting'],
      ].whereType<String>().where((text) => text.isNotEmpty).join('\n'),
    });

/// A frame already authorized for this login, access version and file.
class PrivateFeedPreview {
  PrivateFeedPreview(
    this.id,
    this.owner,
    this.scope,
    this.key,
    this.generation,
    this.grant,
    this.medium,
  );
  final OwnerLogin owner;
  final String id, scope, key, generation;
  final Map<String, dynamic> grant;
  final web.PrivateSwipeMedium medium;
  bool _held = false;
  bool get available => _held && owner == currentOwnerLogin();
  bool retainVisible() => _held || (_held = medium.retainVisible());
  void finishSwipe() {
    if (!_held) return;
    _held = false;
    medium.dispose();
  }
}

Future<PrivateFeedPreview?> preparePrivateFeedHero(
  String id,
  OwnerLogin owner,
  FeedHeroLease lease,
  ValueChanged<AvatarData> onProfile,
) async {
  final info = await avatarAccess(id, 'open');
  if (!lease.active ||
      currentOwnerLogin() != owner ||
      info['state'] != 'granted') {
    return null;
  }
  onProfile(_grantedProfile(id, info));
  final scope = jsonEncode([
    owner.project,
    owner.uid,
    owner.login,
    id,
    info['version'],
  ]);
  final media = info['media'] as List;
  if (media.isEmpty) return null;
  final saved = web.getSessionStorage('private.selection.$scope');
  final item = media.firstWhere(
    (item) => item['key'] == saved,
    orElse: () => media.first,
  );
  final key = item['key'] as String;
  final slot = (scope, key);
  Future<_PrivatePrefix?> fetch(_PrivateWarmFile file) async {
    final cached = await web.privateGalleryFile(scope, key, existingOnly: true);
    if (!file.retained || currentOwnerLogin() != owner) return null;
    final out = BytesBuilder(copy: false);
    String? generation;
    late String mime;
    do {
      final result = await avatarAccess(id, 'media', {
        'key': key,
        'offset': out.length,
        'generation': generation,
        if (out.isEmpty && cached != null)
          'knownGeneration': cached['generation'],
      });
      if (currentOwnerLogin() != owner || !file.retained) return null;
      generation = result['generation'].toString();
      mime = result['mime'] as String;
      if (cached != null &&
          result['unchanged'] == true &&
          generation == cached['generation']) {
        return (
          url: cached['url'] as String,
          bytes: null,
          generation: generation,
          mime: mime,
        );
      }
      final chunk = base64Decode(result['bytes']);
      if (chunk.isEmpty) return null;
      out.add(chunk);
      if (item['type'] == 'video' || out.length >= result['length']) break;
    } while (file.retained);
    return (
      url: null,
      bytes: out.takeBytes(),
      generation: generation,
      mime: mime,
    );
  }

  // Only the foreground may adopt a released prefix during the handoff.
  // A new preview must validate the file again before painting any frame.
  if (_upcomingPrivate[slot]?.viewers == 0) _upcomingPrivate.remove(slot);
  final file = _upcomingPrivate.putIfAbsent(slot, () {
    final entry = _PrivateWarmFile();
    entry.prefix = fetch(entry);
    return entry;
  });
  file.viewers++;
  lease.onRelease = () {
    if (--file.viewers > 0) return;
    // The destination still has to verify its grant before taking the prefix.
    Timer(const Duration(seconds: 2), () {
      if (file.viewers == 0 && identical(_upcomingPrivate[slot], file)) {
        _upcomingPrivate.remove(slot);
        file.retained = false;
      }
    });
  };
  final prefix = await file.prefix;
  if (prefix == null ||
      !lease.active ||
      currentOwnerLogin() != owner ||
      !web.supportsPrivateGallerySurface) {
    return null;
  }
  final preview = web.PrivateSwipeMedium(
    prefix.url,
    prefix.bytes,
    prefix.mime,
    item['type'] == 'video',
    initialMilliseconds: item['type'] == 'video' && prefix.url != null
        ? _savedVideoMilliseconds(
            'private.video.$scope.$key',
            prefix.generation,
          )
        : 0,
  );
  final releaseFile = lease.onRelease;
  lease.onRelease = () {
    preview.dispose();
    releaseFile?.call();
  };
  return PrivateFeedPreview(
    id,
    owner,
    scope,
    key,
    prefix.generation,
    info,
    preview,
  );
}

class PrivateFeedSwipePreview extends StatefulWidget {
  const PrivateFeedSwipePreview({
    super.key,
    required this.id,
    required this.owner,
    this.prepared,
  });
  final String id;
  final OwnerLogin owner;
  final Future<PrivateFeedPreview?>? prepared;
  @override
  PrivateFeedSwipePreviewState createState() => PrivateFeedSwipePreviewState();
}

class PrivateFeedSwipePreviewState extends State<PrivateFeedSwipePreview> {
  FeedHeroLease? _ownLease;
  late Future<PrivateFeedPreview?> _medium;
  PrivateFeedPreview? _shown;

  PrivateFeedPreview? takeVisible() {
    final frame = _shown;
    return frame != null &&
            frame.owner == currentOwnerLogin() &&
            frame.retainVisible()
        ? frame
        : null;
  }

  void _prepare() {
    _ownLease?.release();
    _ownLease = null;
    _medium =
        widget.prepared ??
        preparePrivateFeedHero(
          widget.id,
          widget.owner,
          _ownLease = FeedHeroLease(),
          (_) {},
        );
  }

  @override
  void initState() {
    super.initState();
    _prepare();
  }

  @override
  void didUpdateWidget(PrivateFeedSwipePreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.prepared != widget.prepared ||
        oldWidget.owner != widget.owner ||
        oldWidget.id != widget.id) {
      _prepare();
    }
  }

  @override
  void dispose() {
    _ownLease?.release();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<PrivateFeedPreview?>(
    future: _medium,
    builder: (_, snapshot) {
      _shown =
          snapshot.connectionState == ConnectionState.done &&
              currentOwnerLogin() == widget.owner
          ? snapshot.data
          : null;
      return _shown?.medium.surface() ?? const SizedBox.expand();
    },
  );
}

// Only data released by avatarAccess enters the fullscreen feed.
class PrivateAvatarFeed {
  const PrivateAvatarFeed(
    this.avatar,
    this.photos,
    this.switchMode,
    this.hero,
    this.favorite, {
    this.accessScope,
  });
  final String? accessScope;
  final AvatarData avatar;
  final bool photos;
  final VoidCallback? switchMode;
  final Widget Function(ValueChanged<String> onTool) hero;
  final AvatarFavoriteButton favorite;
}

class PrivateAvatarScreen extends StatefulWidget {
  const PrivateAvatarScreen({
    super.key,
    required this.id,
    required this.feedBuilder,
    this.ownerPhotos,
    this.gateWrapper,
    this.swipeFrame,
  });
  final String id;
  final Widget Function(PrivateAvatarFeed) feedBuilder;
  final bool? ownerPhotos;
  final Widget Function(Widget)? gateWrapper;
  final PrivateFeedPreview? swipeFrame;

  // A retained file only identifies which access check to start first.
  static bool hasWarmVisit(String id) {
    final viewer = currentOwnerLogin();
    final raw = web.getSessionStorage('hauau.privateGallery.connection.v1');
    if (viewer == null || raw == null) return false;
    try {
      final marker = jsonDecode(raw);
      if (marker is! Map || marker['scope'] is! String) return false;
      return switch (jsonDecode(marker['scope'])) {
        [final project, final uid, final login, final avatar, _] =>
          project == viewer.project &&
              uid == viewer.uid &&
              login == viewer.login &&
              avatar == id,
        _ => false,
      };
    } on FormatException {
      return false;
    }
  }

  @override
  State<PrivateAvatarScreen> createState() => _PrivateAvatarScreenState();
}

class _PrivateAvatarScreenState extends State<PrivateAvatarScreen> {
  PrivateFeedPreview? get incoming {
    final frame = widget.swipeFrame;
    return frame != null && frame.available && frame.id == widget.id
        ? frame
        : null;
  }

  final password = TextEditingController();
  final favorites = AvatarFavorites();
  late final StreamSubscription<User?> account;
  final subscriptions = <StreamSubscription>[];
  Map<String, dynamic>? result;
  bool busy = false;
  int generation = 0, index = 0;
  String? galleryScope, selectedKey, lastPhoto;
  Timer? photoTimer;
  void forgetGallery() {
    final old = galleryScope;
    if (old == null) return;
    photoTimer?.cancel();
    lastPhoto = null;
    galleryScope = null;
    selectedKey = null;
    web.clearPrivateGallery(old);
    web.removeSessionStorage('private.selection.$old');
    for (final key in web.sessionKeys('private.video.$old.')) {
      web.removeSessionStorage(key);
    }
  }

  @override
  void initState() {
    super.initState();
    account = FirebaseAuth.instance.authStateChanges().listen(bind);
  }

  void bind(User? user) {
    ++generation;
    forgetGallery();
    for (final sub in subscriptions) {
      sub.cancel();
    }
    subscriptions.clear();
    password.clear();
    favorites.reset();
    index = 0;
    busy = false;
    if (user == null || user.isAnonymous) {
      web.dismissPrivateGalleryStart(widget.id);
      setState(() => result = {'state': 'guest'});
      return;
    }
    setState(() => result = null);
    final root = FirebaseFirestore.instance
        .collection('avatars')
        .doc(widget.id);
    subscriptions.add(
      AccountProfileDocuments.instance
          .watch(user.uid)
          .listen(
            (doc) {
              if (mounted && FirebaseAuth.instance.currentUser?.uid == user.uid)
                favorites.acceptProfile(doc);
            },
            onError: (_) {
              if (mounted) favorites.reset();
            },
          ),
    );
    final confirmed = <String, Map<String, dynamic>?>{};
    final warm =
        incoming != null || PrivateAvatarScreen.hasWarmVisit(widget.id);
    if (warm) unawaited(load());
    for (final path in ['accessState/current', 'avatarMembers/${user.uid}']) {
      subscriptions.add(
        FirebaseFirestore.instance
            .doc('${root.path}/$path')
            .snapshots(includeMetadataChanges: true)
            .listen(
              (doc) {
                if (!mounted ||
                    FirebaseAuth.instance.currentUser?.uid != user.uid)
                  return;
                if (doc.metadata.isFromCache) {
                  if (warm && !confirmed.containsKey(path)) return;
                  confirmed.remove(path);
                  incoming?.finishSwipe();
                  web.dismissPrivateGalleryStart(widget.id);
                  ++generation;
                  setState(() => result = null);
                  return;
                }
                final prior = confirmed[path],
                    had = confirmed.containsKey(path);
                confirmed[path] = doc.data();
                if (had &&
                    path.startsWith('avatarMembers/') &&
                    prior?['version'] == doc.data()?['version'] &&
                    prior?['joined'] == doc.data()?['joined'] &&
                    prior?['blocked'] == doc.data()?['blocked'])
                  return;
                if (confirmed['avatarMembers/${user.uid}']?['blocked'] ==
                    true) {
                  ++generation;
                  incoming?.finishSwipe();
                  web.dismissPrivateGalleryStart(widget.id);
                  forgetGallery();
                  setState(() => result = {'state': 'blocked'});
                  return;
                }
                if (confirmed.length != 2) return;
                final member = confirmed['avatarMembers/${user.uid}'];
                final frame = incoming;
                if (frame != null &&
                    ((confirmed['accessState/current']?['revision'] ??
                                'initial') !=
                            frame.grant['version'] ||
                        (frame.grant['isOwner'] != true &&
                            (member?['joined'] != true ||
                                member?['version'] !=
                                    frame.grant['version'])))) {
                  frame.finishSwipe();
                }
                final sameGrant =
                    warm &&
                    !had &&
                    result?['state'] == 'granted' &&
                    (result?['isOwner'] == true ||
                        (member?['joined'] == true &&
                            member?['version'] == result?['version'])) &&
                    (confirmed['accessState/current']?['revision'] ??
                            'initial') ==
                        result?['version'];
                unawaited(load(keepGranted: sameGrant));
              },
              onError: (_) {
                if (mounted &&
                    FirebaseAuth.instance.currentUser?.uid == user.uid) {
                  ++generation;
                  incoming?.finishSwipe();
                  web.dismissPrivateGalleryStart(widget.id);
                  setState(() => result = {'state': 'error'});
                }
              },
            ),
      );
    }
  }

  Future<void> load({bool unlock = false, bool keepGranted = false}) async {
    if (unlock && busy) return;
    final current = ++generation;
    if (unlock) {
      setState(() => busy = true);
    } else if (!keepGranted) {
      setState(() => result = null);
    }
    try {
      final r = await avatarAccess(
        widget.id,
        unlock ? 'unlock' : 'open',
        unlock ? {'password': password.text} : {},
      );
      if (!mounted || current != generation) return;
      if (r['state'] == 'granted') {
        password.clear();
        final login = currentOwnerLogin();
        if (login == null) return;
        final scope = jsonEncode([
          login.project,
          login.uid,
          login.login,
          widget.id,
          r['version'],
        ]);
        if (galleryScope != scope) forgetGallery();
        galleryScope = scope;
        restoreSelection(r, scope);
        final frame = incoming;
        if (frame != null &&
            (frame.scope != scope || frame.key != selectedKey)) {
          frame.finishSwipe();
        }
      } else {
        incoming?.finishSwipe();
        web.dismissPrivateGalleryStart(widget.id);
        forgetGallery();
      }
      setState(() => result = r);
    } catch (_) {
      if (mounted && current == generation) {
        incoming?.finishSwipe();
        web.dismissPrivateGalleryStart(widget.id);
        setState(() => result = {'state': 'error'});
      }
    } finally {
      if (mounted && unlock) setState(() => busy = false);
    }
  }

  void restoreSelection(Map<String, dynamic> grant, String scope) {
    final media = grant['media'] as List;
    final key =
        selectedKey ?? web.getSessionStorage('private.selection.$scope');
    index = media.indexWhere((item) => item['key'] == key);
    final ownerPhotos = widget.ownerPhotos;
    if (grant['isOwner'] == true && ownerPhotos != null) {
      final type = ownerPhotos ? 'image' : 'video';
      if (index < 0 || media[index]['type'] != type) {
        index = media.indexWhere((item) => item['type'] == type);
      }
    }
    if (index < 0) index = 0;
    selectedKey = media.isEmpty ? null : media[index]['key'] as String;
  }

  @override
  void didUpdateWidget(PrivateAvatarScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.ownerPhotos != oldWidget.ownerPhotos &&
        result?['isOwner'] == true &&
        galleryScope != null) {
      photoTimer?.cancel();
      restoreSelection(result!, galleryScope!);
    }
  }

  @override
  void dispose() {
    ++generation;
    photoTimer?.cancel();
    account.cancel();
    for (final s in subscriptions) {
      s.cancel();
    }
    password.dispose();
    favorites.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    final frame = incoming;
    // Only the already displayed neighbour can cover a foreground check.
    // A direct visit or a reload always follows the normal access gate.
    final showingPreview = result == null && frame != null;
    final profile = result ?? frame?.grant;
    final state = profile?['state'];
    final media = (profile?['media'] as List?) ?? [];
    final selected = showingPreview
        ? media.indexWhere((item) => item['key'] == frame.key)
        : index < media.length
        ? index
        : 0;
    if (state == 'granted') {
      final scope = showingPreview ? frame.scope : galleryScope!;
      final images = media.where((item) => item['type'] == 'image').toList();
      final video = media.indexWhere((item) => item['type'] == 'video');
      final photos = media.isEmpty || media[selected]['type'] != 'video';
      final key = showingPreview ? frame.key : selectedKey;
      bool current() =>
          mounted &&
          galleryScope == scope &&
          selectedKey == key &&
          result?['state'] == 'granted';
      void select(int next) {
        if (!current() || next < 0 || next >= media.length) return;
        incoming?.finishSwipe();
        photoTimer?.cancel();
        if (photos) lastPhoto = key;
        selectedKey = media[next]['key'] as String;
        web.setSessionStorage('private.selection.$scope', selectedKey!);
        setState(() => index = next);
      }

      void photoReady() {
        if (!current() || !photos || images.length < 2) return;
        photoTimer?.cancel();
        photoTimer = Timer(const Duration(seconds: 2), () {
          if (!current() || ModalRoute.isCurrentOf(context) == false) return;
          final next =
              (images.indexWhere((item) => item['key'] == key) + 1) %
              images.length;
          select(media.indexOf(images[next]));
        });
      }

      return widget.feedBuilder(
        PrivateAvatarFeed(
          _grantedProfile(widget.id, profile!),
          photos,
          images.isEmpty || video < 0
              ? null
              : () {
                  final image = images.firstWhere(
                    (item) => item['key'] == lastPhoto,
                    orElse: () => images.first,
                  );
                  select(photos ? video : media.indexOf(image));
                },
          (onTool) => showingPreview
              ? frame.medium.surface()
              : media.isEmpty
              ? const Center(child: Icon(Icons.person_outline))
              : _PrivateMedium(
                  key: ValueKey((scope, key)),
                  id: widget.id,
                  scope: scope,
                  item: Map.from(media[selected]),
                  frame: frame,
                  onReady: photoReady,
                  onStartAction: (action) {
                    if (current()) onTool(action);
                  },
                ),
          AvatarFavoriteButton(
            id: widget.id,
            favorites: favorites,
            signedIn: true,
            onPressed: () => favorites.toggleForViewer(context, widget.id),
          ),
          accessScope: scope,
        ),
      );
    }
    final gate = SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          if (state == null) const LinearProgressIndicator(),
          if (state == 'guest') ...[
            Text(loc.t('access.membersOnly')),
            TextButton(
              onPressed: () => Navigator.pushNamed(context, '/sign-in'),
              child: Text(loc.t('auth.login')),
            ),
          ],
          if (state == 'blocked') Text(loc.t('access.blocked')),
          if (state == 'missing') Text(loc.t('access.missing')),
          if (state == 'error' || state == 'public')
            IconButton(
              tooltip: loc.t('creatorLanding.retry'),
              onPressed: load,
              icon: const Icon(Icons.refresh),
            ),
          if (state == 'password' || state == 'wrong' || state == 'join') ...[
            if (state != 'join')
              TextField(
                controller: password,
                obscureText: true,
                onSubmitted: busy ? null : (_) => load(unlock: true),
                decoration: InputDecoration(
                  labelText: loc.t('auth.password'),
                  errorText: state == 'wrong'
                      ? loc.t('auth.errorWrongPassword')
                      : null,
                ),
              ),
            FilledButton(
              onPressed: busy ? null : () => load(unlock: true),
              child: Text(loc.t('access.openAvatar')),
            ),
          ],
        ],
      ),
    );
    return Scaffold(
      appBar: AppBar(),
      body: widget.gateWrapper?.call(gate) ?? gate,
    );
  }
}

class _PrivateMedium extends StatefulWidget {
  const _PrivateMedium({
    super.key,
    required this.id,
    required this.item,
    required this.scope,
    required this.onStartAction,
    required this.onReady,
    this.frame,
  });
  final String id, scope;
  final Map<String, dynamic> item;
  final ValueChanged<String> onStartAction;
  final VoidCallback onReady;
  final PrivateFeedPreview? frame;
  @override
  State<_PrivateMedium> createState() => _PrivateMediumState();
}

class _PrivateMediumState extends State<_PrivateMedium> {
  TimelinePreviewSource? source;
  VideoPlayerController? player;
  Object? error;
  String? fileGeneration;
  String? browserGeneration;
  String get videoKey => 'private.video.${widget.scope}.${widget.item['key']}';
  int? lastSecond;
  bool? lastPlaying;
  void rememberVideo() {
    final value = player?.value;
    if (value == null || !value.isInitialized || fileGeneration == null) return;
    if (lastSecond == value.position.inMilliseconds ~/ 250 &&
        lastPlaying == value.isPlaying)
      return;
    lastSecond = value.position.inMilliseconds ~/ 250;
    lastPlaying = value.isPlaying;
    web.setSessionStorage(
      videoKey,
      jsonEncode([
        fileGeneration,
        value.position.inMilliseconds,
        value.isPlaying,
      ]),
    );
  }

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final out = BytesBuilder(copy: false);
      Map<String, dynamic> r = {};
      final key = widget.item['key'] as String;
      final cached = await web.privateGalleryFile(widget.scope, key);
      if (!mounted) return;
      final pending = _upcomingPrivate.remove((widget.scope, key));
      final prefix = cached == null && pending != null
          ? await pending.prefix.catchError((Object _) => null)
          : null;
      if (!mounted) return;
      final known =
          cached?['generation'] ??
          (prefix?.bytes != null ? prefix?.generation : null);
      String? url;
      do {
        r = await avatarAccess(widget.id, 'media', {
          'key': widget.item['key'],
          'offset': out.length,
          'generation': r['generation'],
          if (out.isEmpty && known != null) 'knownGeneration': known,
        });
        if (!mounted) return;
        if (widget.frame case final frame?
            when frame.generation != r['generation'].toString() &&
                frame._held) {
          setState(frame.finishSwipe);
        }
        if (cached != null &&
            r['unchanged'] == true &&
            r['generation'].toString() == cached['generation']) {
          url = cached['url'] as String;
          break;
        }
        final chunk =
            r['unchanged'] == true &&
                prefix?.bytes != null &&
                prefix!.generation == r['generation'].toString()
            ? prefix.bytes!
            : base64Decode(r['bytes']);
        if (chunk.isEmpty) throw StateError('Empty media');
        out.add(chunk);
      } while (out.length < r['length']);
      final version = r['generation'].toString();
      if (url == null) {
        final bytes = out.takeBytes();
        final kept = await web.privateGalleryFile(
          widget.scope,
          key,
          generation: version,
          mime: r['mime'],
          bytes: bytes,
        );
        if (!mounted) return;
        url =
            kept?['url'] as String? ??
            Uri.dataFromBytes(bytes, mimeType: r['mime']).toString();
      }
      final loaded = await TimelinePreviewSource.open(url);
      if (!mounted) {
        await loaded.dispose();
        return;
      }
      source = loaded;
      if (widget.item['type'] == 'image') widget.onReady();
      if (url.startsWith('blob:') && web.supportsPrivateGallerySurface) {
        setState(() => browserGeneration = version);
        return;
      }
      if (widget.item['type'] == 'video') {
        player = loaded.video();
        await player!.initialize();
        if (!mounted) return;
        fileGeneration = version;
        final ms = _savedVideoMilliseconds(videoKey, version);
        await player!.setVolume(0);
        if (!mounted) return;
        await player!.setLooping(true);
        if (!mounted) return;
        if (ms > 0 && ms < player!.value.duration.inMilliseconds) {
          await player!.seekTo(Duration(milliseconds: ms));
          if (!mounted) return;
        }
        await player!.play();
        if (!mounted) return;
        player!.addListener(rememberVideo);
        web.bindPrivateGalleryVideo(videoKey, loaded.url, version);
      }
      if (mounted) setState(() {});
    } catch (e) {
      if (mounted)
        setState(() {
          widget.frame?.finishSwipe();
          error = e;
        });
    }
  }

  @override
  void dispose() {
    player?.removeListener(rememberVideo);
    if (fileGeneration != null)
      web.bindPrivateGalleryVideo(videoKey, null, fileGeneration!);
    final file = source;
    unawaited(
      (player?.dispose() ?? Future<void>.value()).whenComplete(
        () => file?.dispose(),
      ),
    );
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final frame = widget.frame;
    if (error != null) return const Icon(Icons.broken_image_outlined);
    if (browserGeneration case final version?) {
      final surface = web.privateGallerySurface(
        widget.scope,
        widget.item['key'] as String,
        version,
        source!.url,
        widget.item['type'] == 'video',
        widget.onStartAction,
        frame == null || !frame._held
            ? null
            : () {
                if (mounted && frame._held) {
                  setState(frame.finishSwipe);
                }
              },
      );
      return Stack(
        fit: StackFit.expand,
        children: [
          if (frame != null && frame._held) frame.medium.surface(),
          KeyedSubtree(key: ValueKey(version), child: surface),
        ],
      );
    }
    final video = player;
    if (video?.value.isInitialized == true) {
      return FittedBox(
        fit: BoxFit.cover,
        clipBehavior: Clip.hardEdge,
        child: SizedBox(
          width: video!.value.size.width,
          height: video.value.size.height,
          child: VideoPlayer(video),
        ),
      );
    }
    if (source != null && widget.item['type'] == 'image') {
      return Image(image: source!.image, fit: BoxFit.cover);
    }
    return frame != null && frame._held
        ? frame.medium.surface()
        : const SizedBox.expand();
  }
}
