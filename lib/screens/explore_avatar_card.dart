part of 'explore_screen.dart';

/// Builds the media card and its viewport. The pager moves the cards beneath
/// the shared shading, title and actions.
extension _ExploreAvatarCard on ExploreScreenState {
  Widget _buildFullscreenAvatarPage(
    AvatarData avatar, {
    required Widget Function(Widget) withCommunity,
    Widget Function(Widget)? pages,
    PrivateAvatarFeed? grant,
  }) {
    final page = _buildAvatarPage(avatar, grant: grant);
    return Scaffold(
      key: (grant != null || widget.ownerPreview) && widget.publicEntry
          ? _homeScaffold
          : null,
      backgroundColor: Colors.black,
      extendBodyBehindAppBar: true,
      drawer: page.showDrawer ? const AppDrawer() : null,
      appBar: page.appBar,
      body: withCommunity(
        Stack(
          fit: StackFit.expand,
          children: [
            widget.fromFavorites
                ? _favoritePages(avatar.id, page.body)
                : pages?.call(page.body) ?? page.body,
            if (!page.privateChat && _socialOverlayUrl == null) ...[
              const AvatarHeaderShade(),
              const Positioned.fill(
                child: IgnorePointer(
                  child: FractionallySizedBox(
                    alignment: Alignment.bottomCenter,
                    heightFactor: .66,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.bottomCenter,
                          end: Alignment.topCenter,
                          stops: [0, .52, 1],
                          colors: [
                            Color(0xF0000000),
                            Color(0x66000000),
                            Colors.transparent,
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  ({Widget body, AppBar? appBar, bool showDrawer, bool privateChat})
  _buildAvatarPage(AvatarData avatar, {PrivateAvatarFeed? grant}) {
    final panelOpen = _panelAvatarId == avatar.id;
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
    final ownerClip = heroVideoSourceUrl(avatar.training?['heroVideoUrl']);
    final discovery = grant == null ? _guestVisit : null;
    final guestFeed = discovery != null && discovery.browserScope == null;
    final waitingForPhoto =
        photos && _videoAwaitingPhoto == (avatar.id, _heroUrl(avatar));
    final showVideo = !photos || waitingForPhoto;
    final direct =
        grant != null ||
        _directVisit?.directAvatar == avatar.id ||
        (current && visible && _directVisit?.memberHome == true);
    final playable = (avatar.id, _heroUrl(avatar), true);
    final canSwitchMedia = grant != null
        ? grant.switchMode != null
        : !liveVoiceChat &&
              avatar.setupPhotoUrl != null &&
              (_currentHeroPlayback == playable ||
                  (guestFeed &&
                      avatar.hasFeedVideo &&
                      _currentHeroPlayback !=
                          (avatar.id, _heroUrl(avatar), false)) ||
                  ((direct || widget.ownerPreview) &&
                      avatar.hasFeedVideo &&
                      (ownerClip != null ||
                          _ownerStorageSource(
                            avatar,
                            avatar.training?['heroVideoUrl'],
                          )) &&
                      _currentHeroPlayback != (avatar.id, ownerClip, false)));
    void toolbarAction(String action) {
      if (!mounted ||
          (grant == null && _currentAvatarId != avatar.id) ||
          ModalRoute.isCurrentOf(context) != true ||
          _privateOpen ||
          _searchOpen ||
          _panelAvatarId != null)
        return;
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
          if (grant != null) {
            if ((action == 'photos') != photos) grant.switchMode?.call();
            return;
          }
          if (canSwitchMedia &&
              _heroModeReady &&
              (action == 'photos') != _showsPhotos(avatar)) {
            _toggleFeedHero(avatar);
          }
      }
    }

    var switchingToVideo = false;
    if ((direct || widget.ownerPreview || guestFeed) &&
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
    final mediaReady =
        _heroModeReady ||
        (_canRestoreMode(avatar.id) && discovery?.restoredPhotos != null);
    final homeSwipe =
        discovery?.memberHome == true &&
        avatar.isPublic == true &&
        _incomingHomeAvatar == avatar.id;
    if ((current || homeSwipe) &&
        visible &&
        !panelOpen &&
        !liveVoiceChat &&
        grant == null &&
        avatar.hasFeedVideo &&
        ownerClip == null &&
        !_ownerStorageSource(avatar, avatar.training?['heroVideoUrl'])) {
      _feedClip(avatar);
    }
    final clip = _feedClips[avatar];
    final guestStart =
        current && visible && _guestVisit != null && web.hasHomeStart;
    final photoStart =
        current &&
        visible &&
        !switchingToVideo &&
        web.hasHomeStart &&
        (!guestStart || (mediaReady && photos));
    if (guestStart && mediaReady && !photos) {
      final url = _heroUrl(avatar);
      if (url != null && _currentHeroPlayback == (avatar.id, url, true)) {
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
              _finishGuestStart();
              WidgetsBinding.instance.scheduleFrame();
            }
          });
        });
      }
    }

    final showDrawer =
        widget.publicEntry && (widget.onClose == null || private);
    final appBar = (grant == null && !current) || panelOpen || _searchOpen
        ? null
        : avatarFeedToolbar(
            context: context,
            avatarId: avatar.id,
            showDrawer: showDrawer,
            photos: photos,
            mediaReady: grant != null || _heroModeReady,
            browserKey: widget.inHomeNavigation && current
                ? _homeToolbarKey
                : widget.publicEntry
                ? ValueKey(avatar.id)
                : null,
            onBrowserAction: kIsWeb && direct && !private
                ? toolbarAction
                : null,
            switchMedia: canSwitchMedia
                ? HeroMediaToggle(
                    photos: photos,
                    onPressed:
                        grant?.switchMode ??
                        (_heroModeReady ? () => _toggleFeedHero(avatar) : null),
                  )
                : null,
            onSearch: _showSearch,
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
                  final imageUrl =
                      _currentImage[avatar.id] ?? avatar.avatarImageUrl;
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
                          : ownerClip ?? _resolvedClips[avatar],
                    );
                    if (imageUrl == null) web.privateHeroFrame(avatar.id);
                  }
                  if (photoStart && imageUrl == null) {
                    _finishGuestStart();
                  }
                  final photo = imageUrl == null
                      ? ColoredBox(color: Colors.grey.shade800)
                      : Image(
                          image:
                              discovery?.fullPhoto(imageUrl) ??
                              NetworkImage(imageUrl),
                          key: discovery == null
                              ? null
                              : ValueKey((
                                  avatar.id,
                                  _accountVersion,
                                  avatar.avatarImageUrl,
                                  Object.hashAll(avatar.imageUrls),
                                )),
                          gaplessPlayback: discovery != null,
                          width: double.infinity,
                          height: double.infinity,
                          fit: BoxFit.cover,
                          frameBuilder: (context, child, frame, synchronous) {
                            if (frame == null && !synchronous) {
                              if (discovery != null && photos) {
                                final preview = web.guestFeedPoster(
                                  imageUrl,
                                  portraitOnly: true,
                                  scope: discovery.browserScope,
                                );
                                if (preview.startsWith('data:image/')) {
                                  return Image.network(
                                    preview,
                                    fit: BoxFit.cover,
                                  );
                                }
                              }
                              return _openingPortrait();
                            }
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
                              _finishGuestStart();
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
                              _finishGuestStart();
                            }
                            return _openingPortrait();
                          },
                        );
                  // Decode the current gallery original behind the playing video.
                  // Keeping this Image mounted also retains large decoded frames across taps.
                  final heroFallback =
                      (widget.publicEntry || (kIsWeb && _guestVisit != null)) &&
                          widget.ownerCard == null &&
                          !widget.startPrivate &&
                          !private
                      ? Offstage(
                          offstage: !photos,
                          child:
                              photos ||
                                  (current &&
                                      visible &&
                                      _currentHeroPlayback == playable)
                              ? photo
                              : const SizedBox.expand(),
                        )
                      : photo;
                  final paused =
                      (!current && !homeSwipe) ||
                      waitingForPhoto ||
                      panelOpen ||
                      _fanclubAvatarId == avatar.id;
                  bool keepSwipePlayer(String url) =>
                      discovery?.memberHome == true &&
                      _incomingHomeAvatar != null &&
                      _feedVideos?.isDisplayed(avatar.id, url) == true;
                  Widget video(String url) => TickerMode(
                    enabled: visible && (current || showVideo),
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
                                fallback: heroFallback,
                                onPlayableChanged: (playable) =>
                                    _heroPlaybackChanged(avatar, url, playable),
                              )) ??
                        ChatHeroVideo(
                          key: ValueKey((avatar.id, url)),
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
                  if (ownerClip != null) return video(ownerClip);
                  if (clip == null) return heroFallback;
                  return FutureBuilder<String?>(
                    key: ObjectKey(clip),
                    initialData: _resolvedClips[avatar],
                    future: clip,
                    builder: (context, data) {
                      final url = data.data;
                      if (url == null || url.isEmpty) {
                        return data.connectionState == ConnectionState.done
                            ? photo
                            : heroFallback;
                      }
                      return video(url);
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
            prepareSongPreview: true,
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
      body: body,
      appBar: appBar,
      showDrawer: showDrawer,
      privateChat: private,
    );
  }
}
