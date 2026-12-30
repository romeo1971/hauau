part of 'explore_screen.dart';

// Keep the video shade behind the fixed caption, outside the scrolling pages.
const _videoCaptionShade = Positioned(
  left: 0,
  right: 0,
  bottom: 0,
  height: CommunityActions.captionHeight * 2,
  child: IgnorePointer(
    child: DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.bottomCenter,
          end: Alignment.topCenter,
          stops: [0, .5, .8, 1],
          colors: [
            Color(0xF0000000),
            Color(0x99000000),
            Color(0x26000000),
            Colors.transparent,
          ],
        ),
      ),
    ),
  ),
);

extension _ExploreAvatarCard on ExploreScreenState {
  Widget _buildFullscreenAvatarPage(
    AvatarData avatar, {
    Widget Function(Widget)? pages,
    PrivateAvatarFeed? grant,
  }) {
    final page = _buildAvatarPage(avatar, grant: grant);
    // The guest timeline sheet belongs to the confirmed gallery grant.
    final guestScope = _signedIn ? null : grant?.accessScope;
    if (widget.publicEntry && guestScope != _directGuestScope) {
      _directGuestScope = guestScope;
      _homeScaffold = GlobalKey<ScaffoldState>();
    }
    return Scaffold(
      key: (grant != null || widget.ownerPreview) && widget.publicEntry
          ? _homeScaffold
          : guestScope == null
          ? null
          : ValueKey(guestScope),
      backgroundColor: Colors.black,
      extendBodyBehindAppBar: true,
      drawer: page.showDrawer ? const AppDrawer() : null,
      appBar: page.appBar,
      body: _withFeedActions(
        Stack(
          fit: StackFit.expand,
          children: [
            pages?.call(page.body) ?? page.body,
            if (!page.privateChat && _socialOverlayUrl == null) ...[
              const AvatarHeaderShade(),
              if (page.showVideo) _videoCaptionShade,
            ],
          ],
        ),
        avatar,
        grant: grant,
        swipe: pages != null,
      ),
    );
  }

  ({
    Widget body,
    PreferredSizeWidget? appBar,
    bool showDrawer,
    bool privateChat,
    bool showVideo,
  })
  _buildAvatarPage(AvatarData avatar, {PrivateAvatarFeed? grant}) {
    final panel = _activePanel;
    final panelOpen = panel != null && panel.avatarId == avatar.id;
    final pauseForPanel = panelOpen && panel.pausesVideo;
    final photos = grant?.photos ?? _showsPhotos(avatar);
    final current = _currentAvatarId == avatar.id;
    final visit =
        current && _keptChatId == avatar.id && avatar.offersPrivateChat
        ? _privateDrafts[avatar.id]
        : null;
    final private =
        _privateOpen && visit != null && visit.login == currentOwnerLogin();
    final visible =
        TickerMode.valuesOf(context).enabled &&
        ModalRoute.isCurrentOf(context) != false;
    final discovery = grant == null ? _guestVisit : null;
    final source = avatar.training?['heroVideoUrl'];
    final ownerClip =
        heroVideoSourceUrl(source) ??
        (source == null &&
                discovery?.memberHome == true &&
                avatar.isPublic == true &&
                avatar.hasFeedVideo
            ? web.readyHomeClip(avatar.id, avatar.publicationEpoch)
            : null) ??
        (source == null &&
                widget.embeddedPages == null &&
                current &&
                visible &&
                avatar.isPublic == true &&
                avatar.hasFeedVideo
            ? web.ownerListVideoSource(
                avatar.id,
                scope: discovery?.browserScope,
              )
            : null);
    if (source == null && ownerClip != null) {
      _clipFor(avatar).remember(ownerClip);
    }
    final guestFeed = discovery != null && discovery.browserScope == null;
    final guestWheel =
        kIsWeb &&
        guestFeed &&
        avatar.hasFeedVideo &&
        !widget.inHomeNavigation &&
        !widget.publicEntry &&
        web.checksGuestWheelFrame;
    final desktopHome =
        discovery?.memberHome == true &&
        avatar.isPublic == true &&
        (web.checksHomeWheelFrame || web.supportsHomeScrollEnd);
    final waitingForPhoto =
        grant?.hasVideoCover ??
        (photos &&
            _videoAwaitingPhoto == (avatar.id, _heroUrl(avatar)) &&
            !(desktopHome &&
                discovery!.hasDecodedPhoto(_feedImageUrl(avatar))));
    final showVideo = !photos || waitingForPhoto;
    final direct =
        grant != null ||
        widget.embeddedPages != null ||
        _directVisit?.directAvatar == avatar.id ||
        (current && visible && _directVisit?.memberHome == true);
    final playable = _heroPlayable(avatar);
    if (grant == null && current && visible && !photos && playable != null) {
      _homeContentReady(avatar.id);
    }
    final canSwitchMedia = grant != null
        ? !liveVoiceChat && grant.switchMode != null
        : !liveVoiceChat &&
              avatar.setupPhotoUrl != null &&
              (playable == true ||
                  (guestFeed && avatar.hasFeedVideo && playable != false) ||
                  ((direct || widget.ownerPreview) &&
                      avatar.hasFeedVideo &&
                      (ownerClip != null ||
                          _ownerStorageSource(
                            avatar,
                            avatar.training?['heroVideoUrl'],
                          )) &&
                      playable != false));
    void toolbarAction(String action) {
      if (widget.embeddedPages != null &&
          action != 'photos' &&
          action != 'video') {
        return;
      }
      final swipe = _visibleSwipe.value;
      if (!mounted ||
          (grant == null && _currentAvatarId != avatar.id) ||
          ((action == 'photos' || action == 'video') &&
              swipe?.from == avatar.id &&
              swipe?.to != avatar.id) ||
          ModalRoute.isCurrentOf(context) != true ||
          _privateOpen ||
          _searchOpen ||
          _activePanel != null) {
        return;
      }
      final tab = HomeTabBar.routes.indexOf(action);
      if (tab >= 0) {
        _selectPublicTab(tab);
        return;
      }
      switch (action) {
        case 'favorite':
          if (grant?.favorite.enabled == true) grant!.favorite.onPressed();
        case 'menu':
          _homeScaffold.currentState?.openDrawer();
        case 'search':
          _showSearch();
        case 'cart':
          showTimelineCart(
            context,
            cart: TimelineCart.forAuth(FirebaseAuth.instance),
          );
        case 'photos':
        case 'video':
          if (grant != null && canSwitchMedia) {
            grant.applyStartupMode(action == 'photos');
            return;
          }
          if (canSwitchMedia &&
              _knownHeroPhotos(avatar.id) != null &&
              (action == 'photos') != _showsPhotos(avatar)) {
            _toggleFeedHero(avatar, targetPhotos: action == 'photos');
          }
      }
    }

    var switchingToVideo = false;
    if (widget.embeddedPages == null &&
        (direct || widget.ownerPreview || guestFeed) &&
        current &&
        visible &&
        !panelOpen &&
        !private &&
        !_searchOpen) {
      final action = web.takeAvatarToolbarAction(
        avatar.id,
        _heroModeReady && canSwitchMedia,
      );
      if (action.isNotEmpty) {
        switchingToVideo = action == 'video' && photos;
        final version = _accountVersion;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (version == _accountVersion) toolbarAction(action);
        });
      }
    }
    final mediaReady = _knownHeroPhotos(avatar.id) != null;
    final swipeFeed = discovery?.memberHome == true || guestFeed;
    final homeSwipe =
        swipeFeed &&
        avatar.isPublic == true &&
        _incomingHomeAvatar == avatar.id;
    if ((current || homeSwipe || (swipeFeed && mediaReady && !photos)) &&
        visible &&
        !pauseForPanel &&
        !liveVoiceChat &&
        grant == null &&
        avatar.hasFeedVideo &&
        ownerClip == null &&
        !_ownerStorageSource(avatar, avatar.training?['heroVideoUrl'])) {
      _feedClip(avatar);
    }
    final clip = _feedClips[avatar]?.request;
    final guestStart =
        current && visible && _guestVisit != null && web.hasHomeStart;
    final photoStart =
        current &&
        visible &&
        !switchingToVideo &&
        web.hasHomeStart &&
        (!guestStart || (mediaReady && photos));
    final mediaAccount = _accountVersion;
    bool sameCard() =>
        _accountVersion == mediaAccount && _currentAvatarId == avatar.id;
    void finishPhotoStart(String? url) {
      _finishGuestStart(
        stillSelected: () =>
            sameCard() &&
            (!guestStart || _showsPhotos(avatar)) &&
            (_currentImage[avatar.id] ?? avatar.avatarImageUrl) == url,
      );
    }

    if (guestStart && mediaReady && !photos) {
      final url = _heroUrl(avatar);
      // On Safari the loadeddata event can precede Flutter's listener.
      // Register the frame observer now. It verifies the actual playing
      // element in its mounted destination before releasing the start view.
      final observeGuest =
          guestWheel && web.primesGuestWheelVideo && playable == null;
      if (url != null && (playable == true || observeGuest)) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted ||
              !web.hasHomeStart ||
              _currentAvatarId != avatar.id ||
              _showsPhotos(avatar))
            return;
          web.onGuestVideoFrame(url, () {
            if (mounted &&
                _currentAvatarId == avatar.id &&
                !_showsPhotos(avatar)) {
              _finishGuestStart(
                stillSelected: () =>
                    sameCard() &&
                    !_showsPhotos(avatar) &&
                    _heroUrl(avatar) == url,
              );
              WidgetsBinding.instance.scheduleFrame();
            }
          });
        });
      }
    }

    final showDrawer =
        widget.embeddedPages == null &&
        widget.publicEntry &&
        (widget.onClose == null || private);
    final appBar = (grant == null && !current) || panelOpen || _searchOpen
        ? null
        : avatarSwipeToolbar(
            settledId: avatar.id,
            selection: _visibleSwipe,
            toolbar: (id, stillVisible) {
              final settled = id == avatar.id;
              final row = settled ? avatar : _visibleSwipeRow(id);
              final viewPhotos = settled
                  ? photos
                  : row != null && _showsPhotos(row);
              final switchable = settled
                  ? canSwitchMedia
                  : row != null &&
                        row.isPublic == true &&
                        !liveVoiceChat &&
                        row.setupPhotoUrl != null &&
                        row.hasFeedVideo &&
                        _heroPlayable(row) != false &&
                        _knownHeroPhotos(id) != null;
              final ready =
                  (settled && grant != null) || _knownHeroPhotos(id) != null;
              final version = _accountVersion;
              void act(String action) {
                if (!mounted ||
                    version != _accountVersion ||
                    !stillVisible() ||
                    (grant == null && _currentAvatarId != avatar.id) ||
                    ModalRoute.isCurrentOf(context) != true ||
                    (!settled && _privateOpen) ||
                    _searchOpen ||
                    _activePanel != null) {
                  return;
                }
                if (action != 'photos' && action != 'video') {
                  toolbarAction(action);
                  return;
                }
                if (!ready || !switchable) return;
                final target = action == 'photos';
                if (settled && grant != null) {
                  if (target != grant.photos) grant.switchMode?.call();
                } else if (row != null && target != _showsPhotos(row)) {
                  _toggleFeedHero(row, targetPhotos: target);
                }
              }

              return avatarFeedToolbar(
                context: context,
                avatarId: id,
                showDrawer: showDrawer,
                photos: viewPhotos,
                mediaReady: ready,
                browserKey: widget.inHomeNavigation && current
                    ? _homeToolbarKey
                    : widget.publicEntry
                    ? ValueKey(id)
                    : null,
                onBrowserAction:
                    kIsWeb && !private && widget.embeddedPages == null
                    ? act
                    : null,
                switchMedia: switchable
                    ? HeroMediaToggle(
                        photos: viewPhotos,
                        onPressed: ready
                            ? () => act(viewPhotos ? 'video' : 'photos')
                            : null,
                      )
                    : null,
                onSearch: widget.embeddedPages == null ? _showSearch : null,
              );
            },
          );
    final body = Stack(
      fit: StackFit.expand,
      children: [
        // Hero-Widget für nahtlosen Übergang zum Chat!
        Hero(
          tag: 'avatar-${avatar.id}',
          child:
              grant?.hero(toolbarAction) ??
              ListenableBuilder(
                listenable: _imageTick,
                builder: (context, _) {
                  final imageUrl = _feedImageUrl(avatar);
                  void noteFallback(bool ready) {
                    if (guestWheel && mediaAccount == _accountVersion) {
                      _guestFallbackFrame[avatar] = ready
                          ? (mediaAccount, imageUrl)
                          : null;
                    }
                  }

                  Widget placeholder() {
                    final portrait = avatar.setupPhotoUrl;
                    if (avatar.isPublic != true ||
                        portrait == null ||
                        portrait.isEmpty) {
                      noteFallback(true);
                      return _openingPortrait();
                    }
                    final source =
                        discovery?.portrait(avatar, portrait) ?? portrait;
                    return Image.network(
                      source,
                      key: ValueKey((
                        avatar.id,
                        avatar.publicationEpoch,
                        source,
                      )),
                      fit: BoxFit.cover,
                      frameBuilder: guestWheel
                          ? (_, child, frame, sync) {
                              noteFallback(sync || frame != null);
                              return child;
                            }
                          : null,
                      errorBuilder: (_, _, _) {
                        noteFallback(true);
                        return _openingPortrait();
                      },
                    );
                  }

                  final ownerPhoto =
                      widget.ownerPreview &&
                      avatar.isPublic != true &&
                      current &&
                      visible &&
                      !private &&
                      _heroModeReady;
                  if (ownerPhoto && (!photos || imageUrl == null)) {
                    web.ownerPhotoFrame(avatar.id, null, toolbarAction);
                  }
                  if (current &&
                      visible &&
                      _guestVisit != null &&
                      _heroModeReady) {
                    final prefersPhotos = _prefersHeroPhotos(avatar);
                    web.rememberGuestMedia(
                      avatar.id,
                      imageUrl,
                      prefersPhotos ? null : _heroUrl(avatar),
                      prefersPhotos,
                      scope: _guestVisit?.browserScope,
                    );
                  }
                  if (private && visible && _heroModeReady) {
                    web.rememberPrivateHero(
                      avatar.id,
                      imageUrl,
                      _prefersHeroPhotos(avatar)
                          ? null
                          : ownerClip ?? _feedClips[avatar]?.source,
                    );
                    if (imageUrl == null) web.privateHeroFrame(avatar.id);
                  }
                  if (photoStart && imageUrl == null) {
                    finishPhotoStart(imageUrl);
                  }
                  if (current && visible && photos && imageUrl == null) {
                    _homeContentReady(avatar.id);
                  }
                  final image = imageUrl == null
                      ? placeholder()
                      : Image(
                          image:
                              discovery?.fullPhoto(imageUrl) ??
                              NetworkImage(imageUrl),
                          key: discovery == null
                              ? null
                              : ValueKey((
                                  avatar.id,
                                  _accountVersion,
                                  avatar.publicationEpoch,
                                  avatar.avatarImageUrl,
                                  Object.hashAll(avatar.imageUrls),
                                )),
                          gaplessPlayback: discovery != null,
                          width: double.infinity,
                          height: double.infinity,
                          fit: BoxFit.cover,
                          frameBuilder: (context, child, frame, synchronous) {
                            if (frame == null && !synchronous) {
                              if (discovery != null && photos && !guestFeed) {
                                // The next card can be on screen before its
                                // original has a frame. Keep the same Image
                                // mounted and use its matching rail preview.
                                if (desktopHome &&
                                    !photoStart &&
                                    discovery.matchesHomePhoto(
                                      avatar,
                                      imageUrl,
                                    )) {
                                  return placeholder();
                                }
                                return child;
                              }
                              return placeholder();
                            }
                            noteFallback(true);
                            if (private && visible)
                              web.privateHeroFrame(avatar.id);
                            if (ownerPhoto && photos) {
                              web.ownerPhotoFrame(
                                avatar.id,
                                imageUrl,
                                toolbarAction,
                              );
                            }
                            if (current && visible && photos)
                              _presentHeroPhoto(avatar);
                            if (photoStart) {
                              finishPhotoStart(imageUrl);
                            }
                            return child;
                          },
                          errorBuilder: (_, _, _) {
                            if (ownerPhoto && photos) {
                              web.ownerPhotoFrame(avatar.id, null);
                            }
                            if (current && visible && photos)
                              _presentHeroPhoto(avatar);
                            if (private && visible)
                              web.privateHeroFrame(avatar.id);
                            if (photoStart) {
                              finishPhotoStart(imageUrl);
                            }
                            return placeholder();
                          },
                        );
                  // The gradient belongs to the photo surface. Hiding that
                  // surface must also hide its shade, including during handoff.
                  final photo = Stack(
                    // A sign-in overlay can replace the web player around this
                    // photo. Keep its painted frame in this card's own subtree.
                    // The Image key above still invalidates changed content.
                    key: kIsWeb && discovery != null
                        ? GlobalObjectKey(context)
                        : null,
                    fit: StackFit.expand,
                    children: [
                      image,
                      if (!showVideo && !private && _socialOverlayUrl == null)
                        avatarPhotoShade,
                    ],
                  );
                  // Keep just the selected original decoded in this card's
                  // existing Image. A video neighbor still needs no gallery.
                  final prepareSwitch =
                      desktopHome &&
                      current &&
                      visible &&
                      mediaReady &&
                      canSwitchMedia &&
                      playable == true &&
                      !photos &&
                      !private &&
                      !panelOpen &&
                      !_searchOpen;
                  // A previous photo may bridge an explicit switch, but must
                  // not reappear when a playing card changes slots on swipe.
                  final showPhoto =
                      photos ||
                      (identical(_photoBeforeVideo, avatar) &&
                          (!desktopHome || (current && playable != true)));
                  final preparePhoto =
                      ((swipeFeed && avatar.isPublic == true) ||
                          (visible && (current || homeSwipe))) &&
                      (discovery == null ||
                          discovery.needsGalleryPhoto(avatar, photos: photos));
                  final heroFallback =
                      !guestFeed &&
                          (widget.inHomeNavigation ||
                              widget.publicEntry ||
                              (kIsWeb && _guestVisit != null)) &&
                          widget.ownerCard == null &&
                          !widget.startPrivate &&
                          !private
                      ? Offstage(
                          offstage: !showPhoto,
                          child: showPhoto || preparePhoto || prepareSwitch
                              ? photo
                              : const SizedBox.expand(),
                        )
                      : photo;
                  final paused =
                      (!current && !homeSwipe) ||
                      waitingForPhoto ||
                      pauseForPanel ||
                      _fanclubAvatarId == avatar.id;
                  bool keepSwipePlayer(String url) =>
                      swipeFeed && _keepSwipePlayer(avatar.id, url);
                  Widget video(String url) => TickerMode(
                    enabled:
                        visible &&
                        (widget.embeddedPages == null
                            ? current || showVideo
                            : current && mediaReady && showVideo),
                    child:
                        (keepSwipePlayer(url) ||
                                (_guestVisit == null &&
                                    !widget.startPrivate &&
                                    !private &&
                                    !widget.ownerPreview)
                            ? null
                            : web.reloadHeroVideo(
                                avatar.id,
                                url,
                                privateChat: widget.startPrivate,
                                privateOwner:
                                    widget.ownerPreview &&
                                    avatar.isPublic != true &&
                                    !private,
                                scope: _guestVisit?.browserScope,
                                active: showVideo,
                                paused: paused,
                                modeReady: mediaReady,
                                prepareNeighbor: swipeFeed && !current,
                                playbackRow: avatar,
                                fallback: heroFallback,
                                onPlayableChanged: (playable) =>
                                    _heroPlaybackChanged(avatar, url, playable),
                              )) ??
                        ChatHeroVideo(
                          key: ValueKey((avatar.id, url)),
                          homeWheelRow:
                              discovery?.memberHome == true &&
                                  !current &&
                                  avatar.isPublic == true &&
                                  web.checksHomeWheelFrame
                              ? avatar
                              : null,
                          url: url,
                          onPlayableChanged: (playable) =>
                              _heroPlaybackChanged(avatar, url, playable),
                          active: showVideo,
                          paused: paused,
                          modeReady: mediaReady,
                          videos: _feedVideos,
                          avatarId: avatar.id,
                          fallback: heroFallback,
                          resume:
                              widget.ownerCard?.mediaPosition ??
                              (_guestVisit?.avatarId == avatar.id
                                  ? _guestVisit?.position
                                  : null),
                        ),
                  );
                  return FutureBuilder<String?>(
                    // A worker-confirmed URL can arrive after this same card
                    // already mounted its player from the directory response.
                    key: ValueKey((
                      avatar.id,
                      avatar.publicationEpoch,
                      mediaAccount,
                    )),
                    future: clip,
                    builder: (context, data) {
                      final url = ownerClip ?? _feedClips[avatar]?.source;
                      if (url != null && url.isNotEmpty) return video(url);
                      if (data.hasError && (current || guestWheel) && !photos) {
                        if (current && visible) _homeContentReady(avatar.id);
                        return Center(
                          child: IconButton(
                            icon: const Icon(Icons.refresh),
                            tooltip: MaterialLocalizations.of(
                              context,
                            ).refreshIndicatorSemanticLabel,
                            onPressed: () => _retryFeedClip(avatar),
                          ),
                        );
                      }
                      return data.connectionState == ConnectionState.done
                          ? photo
                          : heroFallback;
                    },
                  );
                },
              ),
        ),
        Stack(
          children: [
            if (private || _socialOverlayUrl != null) const AvatarHeaderShade(),
            if (_socialOverlayUrl case final url?)
              Positioned.fill(
                child: SocialFeedOverlay(
                  url: url,
                  onClose: _closeSocialOverlay,
                ),
              ),
            if (_socialOverlayUrl != null && !panelOpen)
              PositionedDirectional(
                end: 8,
                bottom: private ? 12 : CommunityActions.captionHeight,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    _timelineButton(avatar),
                    if (_signedIn) _favoriteButton(avatar.id),
                    _buildSocialDropupButton(avatar.id, height: 40),
                    _fanclubButton(avatar),
                  ],
                ),
              ),
          ],
        ),
        // A granted direct or favorite entry can be active outside the public directory.
        if ((current || grant != null) && !private)
          AvatarTimelinePlayer(
            prepareSongPreview: widget.embeddedPages == null,
            key: ValueKey((
              avatar.id,
              avatar.publicationEpoch,
              _accountVersion,
              grant?.accessScope ?? avatar.updatedAt,
            )),
            view: _timelineFor(avatar, accessScope: grant?.accessScope),
            active:
                visible &&
                _fanclubAvatarId != avatar.id &&
                !panelOpen &&
                !_searchOpen &&
                _socialOverlayUrl == null,
            onOffer: (offer) => showTimelineOfferPopup(
              context,
              offer,
              heroImageUrl: avatar.setupPhotoUrl,
              heroThumbnail: _feedPortrait(avatar),
            ),
          ),
        if (visit != null && visit.login == currentOwnerLogin())
          Visibility(
            key: ObjectKey(visit),
            visible: private && !panelOpen && !_searchOpen,
            maintainState: true,
            child: privateChatForeground(context, avatar.id, visit),
          ),
      ],
    );
    return (
      body: HeroSoundScope(
        avatarId:
            visible &&
                (current || grant != null) &&
                !photos &&
                !private &&
                !widget.startPrivate &&
                !liveVoiceChat &&
                !panelOpen &&
                !_searchOpen &&
                _socialOverlayUrl == null &&
                _fanclubAvatarId != avatar.id
            ? avatar.id
            : null,
        child: body,
      ),
      appBar: appBar,
      showDrawer: showDrawer,
      privateChat: private,
      showVideo: showVideo,
    );
  }
}
