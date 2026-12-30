import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../widgets/seller_disclosure.dart';
import 'package:provider/provider.dart';
import 'package:image_picker/image_picker.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:crop_your_image/crop_your_image.dart' as cyi;
import 'package:path_provider/path_provider.dart';
import 'package:image/image.dart' as img;
import '../services/user_service.dart';
import '../services/auth_service.dart';
import '../services/account_profile_documents.dart';
import '../services/owner_start_session.dart'
    show OwnerLogin, OwnerStartSession, ownerLoginFor;
import '../web/web_helpers.dart' as web;
import '../models/user_profile.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart';
import '../widgets/account_deletion_dialog.dart';
import '../widgets/custom_text_field.dart';
import '../widgets/custom_date_field.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:file_picker/file_picker.dart';
import 'dart:async';

class UserProfileScreen extends StatefulWidget {
  const UserProfileScreen({super.key, this.onBack, this.auth, this.documents});

  final FirebaseAuth? auth;
  final AccountProfileDocuments? documents;

  final VoidCallback? onBack;

  @override
  State<UserProfileScreen> createState() => _UserProfileScreenState();
}

class _UserProfileScreenState extends State<UserProfileScreen>
    with WidgetsBindingObserver {
  final TextEditingController _displayNameController = TextEditingController();
  final TextEditingController _firstNameController = TextEditingController();
  final TextEditingController _lastNameController = TextEditingController();

  late final _auth = widget.auth ?? FirebaseAuth.instance;
  late final _documents = widget.documents ?? AccountProfileDocuments.instance;
  late final UserService _userService = UserService();

  UserProfile? _profile;
  Map<String, dynamic>? _sellerProfile;
  Map<String, dynamic> _connectionLabels = {};
  bool _loadFailed = false;
  bool _creatingProfile = false;
  final _changes = <String, Object?>{};
  Map<String, Object?> _confirmedFields = {};
  Map<String, Object?>? _savingFields;
  bool get _saving => _savingFields != null;
  bool get _hasChanges => _changes.isNotEmpty;
  bool _editingPersonal = false;
  DateTime? _selectedDob;
  Object? _photoOperation;
  ImageProvider? _localPhoto;
  String? _uploadedPhotoUrl;
  ModalRoute<dynamic>? _photoDialog;

  void _dismissPhotoDialog() {
    final route = _photoDialog;
    _photoDialog = null;
    if (route != null) {
      scheduleMicrotask(() {
        if (route.isActive) route.navigator?.removeRoute(route);
      });
    }
  }

  String? _profileImageUrl;
  ImageProvider? _portrait;
  VoidCallback? _portraitReady;

  void _finishPortraitFrame() {
    final ready = _portraitReady;
    if (ready == null) return;
    _portraitReady = null;
    WidgetsBinding.instance.addPostFrameCallback((_) => ready());
  }

  void _showProfilePhoto(String? url) {
    if (_profileImageUrl == url) return;
    _portraitReady?.call();
    _portraitReady = null;
    _profileImageUrl = url;
    if (url != null && url == _uploadedPhotoUrl && _localPhoto != null) {
      _portrait = _localPhoto;
      return;
    }
    _portrait = null;
    if (url == null || url.isEmpty) return;
    final user = _auth.currentUser;
    final session = kIsWeb && user != null
        ? OwnerStartSession.forOwner(user.uid)
        : null;
    if (session == null) {
      _portrait = NetworkImage(url);
      return;
    }
    final cached = session.personalPhoto(url);
    if (cached != null) {
      // Only a thumbnail already visible in the HTML preview holds the handoff.
      // A network request must never block the profile.
      _portraitReady = web.holdProfileStart('photo');
      _portrait = MemoryImage(cached);
      return;
    }
    unawaited(
      web.readProfileThumbnail(url).then((bytes) {
        if (!mounted || !session.isCurrent || url != _profileImageUrl) return;
        if (bytes != null) session.rememberPersonalPhoto(url, bytes);
        setState(
          () => _portrait = bytes == null
              ? NetworkImage(url)
              : MemoryImage(bytes),
        );
      }),
    );
  }

  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _userDocSub;
  bool _pendingStripeRefresh = false;
  bool _handledExpiredLink = false;
  bool _openingConnect = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _subscribeProfileUpdates();
  }

  late final _textFields = <String, TextEditingController>{
    'displayName': _displayNameController,
    'firstName': _firstNameController,
    'lastName': _lastNameController,
  };

  void _profileUnavailable({bool keepEdits = false}) {
    if (!mounted) return;
    _dismissPhotoDialog();
    if (!keepEdits) {
      _changes.clear();
      _editingPersonal = false;
    }
    for (final field in _textFields.entries) {
      if (!_changes.containsKey(field.key)) field.value.clear();
    }
    setState(() {
      _profile = null;
      _sellerProfile = null;
      _connectionLabels = {};
      _showProfilePhoto(null);
      if (!_changes.containsKey('dob')) _selectedDob = null;
      _loadFailed = true;
      _photoOperation = null;
      _localPhoto = null;
      _uploadedPhotoUrl = null;
      _confirmedFields = {};
      _savingFields = null;
    });
  }

  void _subscribeProfileUpdates() {
    final user = _auth.currentUser;
    if (user == null) {
      _profileUnavailable();
      return;
    }
    final owner = ownerLoginFor(user, _auth);
    bool current() =>
        mounted && ownerLoginFor(_auth.currentUser, _auth) == owner;
    _userDocSub?.cancel();
    DocumentSnapshot<Map<String, dynamic>>? last;
    Future<void> apply(DocumentSnapshot<Map<String, dynamic>> snapshot) async {
      if (!current() || identical(snapshot, last)) {
        return;
      }
      if (snapshot.metadata.isFromCache || snapshot.metadata.hasPendingWrites) {
        return;
      }
      last = snapshot;
      final data = snapshot.data();
      if (data == null) {
        if (_profile != null || _loadFailed) {
          _profileUnavailable();
          return;
        }
        if (_confirmedFields.isNotEmpty) {
          setState(() {
            _confirmedFields = {};
            _connectionLabels = {};
            _syncFields();
            _showProfilePhoto(null);
          });
        }
        if (_creatingProfile) return;
        _creatingProfile = true;
        try {
          await _userService.upsertCurrentUserProfile(user: user);
        } catch (_) {
          if (current()) _profileUnavailable();
        } finally {
          _creatingProfile = false;
        }
        return;
      }
      final initial = _profile == null;
      final updated = UserProfile.fromMap({...data, 'uid': user.uid});
      setState(() {
        _profile = updated;
        _sellerProfile = Map<String, dynamic>.from(data);
        _connectionLabels = sellerConnectionLabels(data);
        _confirmedFields = {
          for (final key in _textFields.keys) key: data[key],
          'dob': UserService.localBirthdayMillis(data),
        };
        _syncFields();
        _showProfilePhoto(updated.profileImageUrl);
        _loadFailed = false;
      });
      final expiredKey = Uri.base.queryParameters['seller_link'];
      if (initial &&
          !_handledExpiredLink &&
          Uri.base.queryParameters['seller_return'] == 'refresh' &&
          expiredKey != null &&
          expiredKey.isNotEmpty &&
          updated.stripeConnectAccountId != null &&
          _connectionLabels['sellerAction'] == 'seller.continue') {
        _handledExpiredLink = true;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (current() &&
              _profile?.stripeConnectAccountId ==
                  updated.stripeConnectAccountId) {
            unawaited(_manageStripeConnect(refreshKey: expiredKey));
          }
        });
      } else if (initial &&
          updated.stripeConnectAccountId != null &&
          (Uri.base.queryParameters.containsKey('seller_return') ||
              data['sellerDisconnecting'] == true ||
              (data['stripeDirectChargeAccountId'] !=
                      updated.stripeConnectAccountId &&
                  updated.stripeConnectStatus != 'reconnect_required'))) {
        unawaited(_refreshStripeStatus());
      }
    }

    final confirmed = _documents.confirmed(user.uid);
    if (confirmed != null) {
      unawaited(apply(confirmed));
    } else if (_documents.personal(user.uid) case final preview?) {
      _confirmedFields = preview;
      _connectionLabels = preview;
      _syncFields();
      _showProfilePhoto(preview['profileImageUrl'] as String?);
    }
    _userDocSub = _documents
        .watch(user.uid)
        .listen(
          apply,
          onError: (Object error) {
            if (current()) {
              if (AccountProfileDocuments.isTransientError(error) &&
                  _documents.personal(user.uid) != null) {
                setState(() {
                  _profile = null;
                  _sellerProfile = null;
                });
                return;
              }
              _profileUnavailable(
                keepEdits: AccountProfileDocuments.isTransientError(error),
              );
            }
          },
        );
  }

  Future<void> _refreshStripeStatus() async {
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    final account = _profile?.stripeConnectAccountId;
    if (owner == null || account == null || _profile?.uid != owner.uid) return;
    try {
      final fns = FirebaseFunctions.instanceFor(region: 'us-central1');
      await fns.httpsCallable('refreshSellerStatus').call({
        'expectedUserId': owner.uid,
        'expectedAccountId': account,
      });
    } catch (e) {
      if (!mounted ||
          ownerLoginFor(_auth.currentUser, _auth) != owner ||
          _profile?.stripeConnectAccountId != account) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(_label('seller.statusFailed')),
          action: SnackBarAction(
            label: _label('avatars.refreshTooltip'),
            onPressed: _refreshStripeStatus,
          ),
        ),
      );
    }
  }

  void _edit(String key, Object? input) {
    final value = input is String ? input.trim() : input;
    final normalized = value == '' ? null : value;
    setState(() {
      if (_confirmedFields[key] == normalized &&
          (_savingFields?.containsKey(key) != true ||
              _savingFields![key] == normalized)) {
        _changes.remove(key);
      } else {
        _changes[key] = normalized;
      }
    });
  }

  void _syncFields() {
    _changes.removeWhere(
      (key, value) =>
          _savingFields?.containsKey(key) != true &&
          _confirmedFields[key] == value,
    );
    for (final entry in _textFields.entries) {
      if (_changes.containsKey(entry.key)) continue;
      final text = _confirmedFields[entry.key] as String? ?? '';
      if (entry.value.text != text) entry.value.text = text;
    }
    if (!_changes.containsKey('dob')) {
      final millis = _confirmedFields['dob'] as int?;
      try {
        _selectedDob = millis == null
            ? null
            : DateTime.fromMillisecondsSinceEpoch(millis);
      } on ArgumentError {
        _selectedDob = null;
      }
    }
  }

  Future<File?> _cropToPortrait916(
    File input,
    bool Function() isCurrent,
  ) async {
    try {
      final bytes = await input.readAsBytes();
      if (!mounted || !isCurrent()) return null;

      final cropController = cyi.CropController();
      var cropping = false;
      Uint8List? result;

      await showDialog(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => Dialog(
          insetPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 16,
          ),
          backgroundColor: Colors.black,
          clipBehavior: Clip.hardEdge,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          child: StatefulBuilder(
            builder: (dCtx, updateDialog) {
              _photoDialog = ModalRoute.of(dCtx);
              final sz = MediaQuery.of(dCtx).size;
              final double dlgW = (sz.width * 0.9).clamp(320.0, 900.0);
              final double dlgH = (sz.height * 0.9).clamp(480.0, 1200.0);
              return SizedBox(
                width: dlgW,
                height: dlgH,
                child: Column(
                  children: [
                    Expanded(
                      child: cyi.Crop(
                        controller: cropController,
                        image: bytes,
                        aspectRatio: 9 / 16,
                        withCircleUi: false,
                        baseColor: Colors.black,
                        maskColor: Colors.black38,
                        onCropped: (cropped) {
                          if (!dCtx.mounted ||
                              ModalRoute.of(dCtx)?.isCurrent != true) {
                            return;
                          }
                          try {
                            final dynamic any = cropped; // API-kompatibel
                            if (any is Uint8List) {
                              result = any;
                            } else if (any is cyi.CropSuccess) {
                              result = any.croppedImage as Uint8List?;
                            } else if (any?.bytes is Uint8List) {
                              result = any.bytes as Uint8List?;
                            }
                          } catch (_) {}
                          if (result == null) {
                            updateDialog(() => cropping = false);
                            return;
                          }
                          Navigator.pop(ctx);
                        },
                      ),
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      width: double.infinity,
                      child: Row(
                        children: [
                          Expanded(
                            child: ElevatedButton(
                              onPressed: () {
                                result = null;
                                Navigator.pop(ctx);
                              },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.transparent,
                                shadowColor: Colors.transparent,
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Ink(
                                decoration: BoxDecoration(
                                  color: Colors.grey.shade800,
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 14,
                                  ),
                                  child: Center(
                                    child: Text(
                                      _label('buttons.cancel'),
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: ElevatedButton(
                              onPressed: cropping
                                  ? null
                                  : () {
                                      if (cropping) return;
                                      updateDialog(() => cropping = true);
                                      try {
                                        cropController.crop();
                                      } catch (_) {
                                        updateDialog(() => cropping = false);
                                      }
                                    },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.transparent,
                                shadowColor: Colors.transparent,
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Ink(
                                decoration: BoxDecoration(
                                  gradient: const LinearGradient(
                                    colors: [
                                      Color(0xFFE91E63),
                                      AppColors.lightBlue,
                                    ],
                                  ),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 14,
                                  ),
                                  child: Center(
                                    child: Text(
                                      _label('avatars.details.cropImage'),
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
        ),
      );

      if (result == null) return null;
      final dir = await getTemporaryDirectory();
      final tmp = await File(
        '${dir.path}/crop_${DateTime.now().millisecondsSinceEpoch}.png',
      ).create(recursive: true);
      await tmp.writeAsBytes(result!, flush: true);
      return tmp;
    } catch (_) {
      return null;
    }
  }

  /// Web‑Variante: interaktives 9:16‑Cropping auf Basis von Bytes
  Future<Uint8List?> _cropBytesToPortraitWeb(Uint8List input) async {
    try {
      // Versuche, das Bild vorab in ein kompatibles Format (JPEG) zu bringen.
      // WICHTIG: HEIC u.ä. werden vom image-Package nicht unterstützt → dann abbrechen.
      Uint8List effectiveBytes;
      img.Image? decoded;
      try {
        decoded = img.decodeImage(input);
      } catch (_) {
        decoded = null;
      }
      if (decoded == null) {
        if (mounted) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(_label('gallery.cropFormat'))));
        }
        return null;
      }

      const int maxSize = 2048;
      img.Image resized = decoded;
      if (decoded.width > maxSize || decoded.height > maxSize) {
        resized = img.copyResize(
          decoded,
          width: decoded.width > decoded.height ? maxSize : null,
          height: decoded.height >= decoded.width ? maxSize : null,
        );
      }
      effectiveBytes = Uint8List.fromList(img.encodeJpg(resized, quality: 95));

      final cropController = cyi.CropController();
      var cropping = false;
      Uint8List? result;

      if (!mounted) return null;
      await showDialog(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => Dialog(
          insetPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 16,
          ),
          backgroundColor: Colors.black,
          clipBehavior: Clip.hardEdge,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          child: StatefulBuilder(
            builder: (dCtx, updateDialog) {
              _photoDialog = ModalRoute.of(dCtx);
              final sz = MediaQuery.of(dCtx).size;
              final double dlgW = (sz.width * 0.9).clamp(320.0, 900.0);
              final double dlgH = (sz.height * 0.9).clamp(480.0, 1200.0);
              return SizedBox(
                width: dlgW,
                height: dlgH,
                child: Column(
                  children: [
                    Expanded(
                      child: cyi.Crop(
                        controller: cropController,
                        image: effectiveBytes,
                        aspectRatio: 9 / 16,
                        withCircleUi: false,
                        baseColor: Colors.black,
                        maskColor: Colors.black38,
                        onCropped: (cropped) {
                          if (!dCtx.mounted ||
                              ModalRoute.of(dCtx)?.isCurrent != true) {
                            return;
                          }
                          try {
                            final dynamic any = cropped;
                            if (any is Uint8List) {
                              result = any;
                            } else if (any is cyi.CropSuccess) {
                              result = any.croppedImage as Uint8List?;
                            } else if (any?.bytes is Uint8List) {
                              result = any.bytes as Uint8List?;
                            }
                          } catch (_) {}
                          if (result == null) {
                            updateDialog(() => cropping = false);
                            return;
                          }
                          Navigator.pop(ctx);
                        },
                      ),
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      width: double.infinity,
                      child: Row(
                        children: [
                          Expanded(
                            child: ElevatedButton(
                              onPressed: () {
                                result = null;
                                Navigator.pop(ctx);
                              },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.transparent,
                                shadowColor: Colors.transparent,
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Ink(
                                decoration: BoxDecoration(
                                  color: Colors.grey.shade800,
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 14,
                                  ),
                                  child: Center(
                                    child: Text(
                                      _label('buttons.cancel'),
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: ElevatedButton(
                              onPressed: cropping
                                  ? null
                                  : () {
                                      if (cropping) return;
                                      updateDialog(() => cropping = true);
                                      try {
                                        cropController.crop();
                                      } catch (_) {
                                        updateDialog(() => cropping = false);
                                      }
                                    },
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.transparent,
                                shadowColor: Colors.transparent,
                                padding: EdgeInsets.zero,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Ink(
                                decoration: BoxDecoration(
                                  gradient: const LinearGradient(
                                    colors: [
                                      Color(0xFFE91E63),
                                      AppColors.lightBlue,
                                    ],
                                  ),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 14,
                                  ),
                                  child: Center(
                                    child: Text(
                                      _label('avatars.details.cropImage'),
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
        ),
      );

      return result;
    } catch (_) {
      return null;
    }
  }

  Future<ImageSource?> _chooseImageSource() async {
    return await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (ctx) {
        _photoDialog = ModalRoute.of(ctx);
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ListTile(
                leading: const Icon(Icons.photo_library, color: Colors.white),
                title: Text(
                  _label('gallery.source.gallery'),
                  style: const TextStyle(color: Colors.white),
                ),
                onTap: () => Navigator.pop(ctx, ImageSource.gallery),
              ),
              ListTile(
                leading: const Icon(Icons.photo_camera, color: Colors.white),
                title: Text(
                  _label('gallery.source.camera'),
                  style: const TextStyle(color: Colors.white),
                ),
                onTap: () => Navigator.pop(ctx, ImageSource.camera),
              ),
            ],
          ),
        );
      },
      backgroundColor: const Color(0xFF1A1A1A),
    );
  }

  Future<void> _uploadPhoto() async {
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    if (_photoOperation != null ||
        owner == null ||
        _profile?.uid != owner.uid) {
      return;
    }
    final operation = Object();
    final previousUrl = _profileImageUrl;
    setState(() => _photoOperation = operation);
    bool current() =>
        mounted &&
        identical(_photoOperation, operation) &&
        ownerLoginFor(_auth.currentUser, _auth) == owner &&
        _profile?.uid == owner.uid;
    try {
      final source = await _chooseImageSource();
      if (!current() || source == null) return;
      // Berechtigungen anfragen
      if (source == ImageSource.camera) {
        final st = await Permission.camera.status;
        if (st.isDenied || st.isRestricted) {
          final req = await Permission.camera.request();
          if (!req.isGranted) {
            if (mounted && current()) {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(content: Text(_label('profile.cameraDenied'))),
              );
            }
            return;
          }
        }
      } else {
        // iOS: Fotos, Android: Speicher – nur bei Bedarf anfragen
        if (!kIsWeb && Platform.isIOS) {
          final pst = await Permission.photos.status;
          if (pst.isDenied || pst.isRestricted) {
            await Permission.photos.request();
          }
        } else if (!kIsWeb && Platform.isAndroid) {
          final sst = await Permission.storage.status;
          if (sst.isDenied || sst.isRestricted) {
            await Permission.storage.request();
          }
        }
      }

      if (!current()) return;
      File? file;
      Uint8List? webBytes;

      if (kIsWeb) {
        // Web: nur Bytes, kein dart:io File
        final picker = ImagePicker();
        final pickedFile = await picker.pickImage(
          source: source,
          imageQuality: 90,
        );
        if (pickedFile != null) {
          webBytes = await pickedFile.readAsBytes();
        }
      } else if (Platform.isMacOS || Platform.isWindows || Platform.isLinux) {
        // Desktop (nicht Web): FilePicker
        final res = await FilePicker.platform.pickFiles(type: FileType.image);
        final path = res?.files.single.path;
        if (path != null) file = File(path);
      } else {
        // Mobile (iOS/Android): ImagePicker mit File-Pfad
        final picker = ImagePicker();
        final pickedFile = await picker.pickImage(
          source: source,
          imageQuality: 90,
        );
        if (pickedFile != null) file = File(pickedFile.path);
      }

      if (!current()) return;
      File? croppedFile;
      Uint8List? croppedBytes;
      if (kIsWeb) {
        if (webBytes == null) return;
        croppedBytes = await _cropBytesToPortraitWeb(webBytes);
        if (!current() || croppedBytes == null) return;
        setState(() => _localPhoto = MemoryImage(croppedBytes!));
      } else {
        if (file == null) return;
        croppedFile = await _cropToPortrait916(file, current);
        if (!current() || croppedFile == null) return;
        setState(() => _localPhoto = FileImage(croppedFile!));
      }
      await _userService.saveCroppedProfilePhoto(
        previousUrl: previousUrl,
        file: croppedFile,
        bytes: croppedBytes,
        isCurrent: current,
        onUploaded: (url) => _uploadedPhotoUrl = url,
      );
      if (!mounted || !current()) return;
      // The confirmed snapshot may arrive on either side of the write result.
      if (_uploadedPhotoUrl != null &&
          (_profileImageUrl == previousUrl ||
              _profileImageUrl == _uploadedPhotoUrl)) {
        _showProfilePhoto(_uploadedPhotoUrl);
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('profile.photoUpdated'),
          ),
        ),
      );
    } catch (_) {
      if (!mounted || !current()) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('errorUploadFailed'),
          ),
        ),
      );
    } finally {
      if (mounted && identical(_photoOperation, operation)) {
        setState(() {
          _localPhoto = null;
          _uploadedPhotoUrl = null;
          _photoOperation = null;
          _photoDialog = null;
        });
      }
    }
  }

  Future<void> _save() async {
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    if (_saving ||
        !_hasChanges ||
        owner == null ||
        _profile?.uid != owner.uid) {
      return;
    }
    final sent = Map.of(_changes);
    final before = _confirmedFields;
    setState(() => _savingFields = sent);
    bool current() =>
        mounted &&
        identical(_savingFields, sent) &&
        ownerLoginFor(_auth.currentUser, _auth) == owner;
    try {
      await _userService.updatePersonalProfileFields(owner.uid, sent);
      if (!mounted || !current()) return;
      setState(() {
        for (final entry in sent.entries) {
          if (_changes[entry.key] == entry.value) _changes.remove(entry.key);
          // The write may finish before its confirmed snapshot arrives.
          if (identical(_confirmedFields, before)) {
            _confirmedFields[entry.key] = entry.value;
          }
        }
        _savingFields = null;
        if (_changes.isEmpty) _editingPersonal = false;
        _syncFields();
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(context.read<LocalizationService>().t('profile.saved')),
        ),
      );
    } catch (_) {
      if (!mounted || !current()) return;
      setState(() => _savingFields = null);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(_label('avatars.details.saveFailed'))),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final title = context.watch<LocalizationService>().t('profile');
    final browserProfile = web.usesBrowserProfile;
    return Scaffold(
      backgroundColor: Colors.black, // Schwarz wie im Details Screen
      appBar: AppBar(
        title: browserProfile ? null : Text(title),
        flexibleSpace: browserProfile
            ? SafeArea(
                bottom: false,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 56),
                  child: web.BrowserProfilePart(
                    part: 'title',
                    data: {'title': title},
                    initialHeight: kToolbarHeight,
                  ),
                ),
              )
            : null,
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        leading: BackButton(color: Colors.white, onPressed: widget.onBack),
        actions: [
          if (_profile != null && _hasChanges)
            IconButton(
              onPressed: _saving ? null : _save,
              icon: const Icon(
                Icons.save_outlined,
                color: Colors.white,
                size: 28,
              ),
              tooltip: context.read<LocalizationService>().t(
                'avatars.details.saveTooltip',
              ),
            ),
        ],
      ),
      body: _loadFailed
          ? Center(
              child: TextButton.icon(
                icon: const Icon(Icons.refresh),
                label: Text(
                  context.watch<LocalizationService>().t(
                    'avatars.refreshTooltip',
                  ),
                ),
                onPressed: () {
                  setState(() => _loadFailed = false);
                  _subscribeProfileUpdates();
                },
              ),
            )
          : LayoutBuilder(
              builder: (context, viewport) => SingleChildScrollView(
                child: ConstrainedBox(
                  constraints: BoxConstraints(minHeight: viewport.maxHeight),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        _profileSections(browserProfile),
                        if (_editingPersonal) _accountDeletion(),
                      ],
                    ),
                  ),
                ),
              ),
            ),
    );
  }

  Widget _profileSections(bool browserProfile) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(child: _personalSection()),
          const SizedBox(width: 14),
          _buildPhotoSection(),
        ],
      ),
      const SizedBox(height: 48),
      if (browserProfile)
        _browserPaymentSummary()
      else
        _heading(_label('menu.paymentMethods')),
      if (_connectionLabels['sellerStatus'] != null)
        _buildPaymentSection(browserSummary: browserProfile),
      if (_profile == null && _confirmedFields.isEmpty)
        const LinearProgressIndicator(),
    ],
  );

  Widget _accountDeletion() {
    final user = _auth.currentUser;
    final owner = ownerLoginFor(user, _auth);
    final email = user?.email?.trim() ?? '';
    if (owner == null ||
        _profile?.uid != owner.uid ||
        email.isEmpty ||
        isPrincipalAdminEmail(email)) {
      return const SizedBox.shrink();
    }
    final label = _label('profile.deleteAccount');
    final VoidCallback? openDialog =
        _saving || _photoOperation != null || _openingConnect
        ? null
        : () => _confirmAccountDeletion(owner, email);
    return Padding(
      padding: const EdgeInsets.only(top: 96),
      child: web.usesBrowserProfile
          ? web.BrowserProfilePart(
              part: 'account',
              data: {'label': label},
              initialHeight: 44,
              onAction: openDialog,
            )
          : Center(
              child: TextButton(
                style: TextButton.styleFrom(
                  foregroundColor: Colors.white60,
                  textStyle: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w400,
                  ),
                  minimumSize: const Size(44, 44),
                ),
                onPressed: openDialog,
                child: Text(label, textAlign: TextAlign.center),
              ),
            ),
    );
  }

  Future<void> _confirmAccountDeletion(OwnerLogin owner, String email) async {
    bool current() =>
        ownerLoginFor(_auth.currentUser, _auth) == owner &&
        _auth.currentUser?.email?.trim() == email;
    if (!current() ||
        !_editingPersonal ||
        ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) =>
          AccountDeletionDialog(auth: _auth, owner: owner, email: email),
    );
  }

  String _label(String key) => context.read<LocalizationService>().t(key);

  Widget _heading(String title, {Widget? action}) => Row(
    children: [
      Expanded(
        child: Text(
          title,
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        ),
      ),
      ?action,
    ],
  );

  void _togglePersonal() {
    setState(() {
      _editingPersonal = !_editingPersonal;
      if (!_editingPersonal) {
        _changes.clear();
        _syncFields();
      }
    });
  }

  Widget _editPersonalButton(bool hasContent) {
    return IconButton(
      key: const ValueKey('editPersonal'),
      tooltip:
          '${_label('profile.personalData')} · ${_label(_editingPersonal ? 'buttons.cancel' : 'profile.edit')}',
      icon: Icon(
        _editingPersonal
            ? Icons.close
            : hasContent
            ? Icons.edit_outlined
            : Icons.add,
        size: 18,
      ),
      visualDensity: VisualDensity.compact,
      onPressed: _profile == null || _saving ? null : _togglePersonal,
    );
  }

  Widget _input(String key, String label, {TextInputType? keyboard}) => Padding(
    padding: const EdgeInsets.only(top: 16),
    child: CustomTextField(
      label: _label(label),
      controller: _textFields[key],
      onChanged: (value) => _edit(key, value),
      keyboardType: keyboard,
      contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
    ),
  );

  Widget _personalSection() {
    final display = _displayNameController.text.trim();
    final name = [
      _firstNameController.text.trim(),
      _lastNameController.text.trim(),
    ].where((v) => v.isNotEmpty).join(' ');
    final dob = _selectedDob;
    if (web.usesBrowserProfile && !_editingPersonal) {
      return web.BrowserProfilePart(
        part: 'personal',
        initialHeight: 32,
        data: {
          'title': _label('profile.personalData'),
          'name': display,
          'fullName': name,
          'dob': dob?.millisecondsSinceEpoch,
          'locale': context.read<LocalizationService>().activeCode,
          'birthLabel': _label('avatars.details.birthDateLabel'),
          'editLabel': _label('profile.edit'),
        },
        onAction: _profile == null || _saving ? null : _togglePersonal,
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _heading(
          _label('profile.personalData'),
          action: _editPersonalButton(
            display.isNotEmpty || name.isNotEmpty || dob != null,
          ),
        ),
        if (_editingPersonal && _profile != null) ...[
          _input('displayName', 'profile.displayName'),
          _input('firstName', 'avatars.details.firstNameLabel'),
          _input('lastName', 'avatars.details.lastNameLabel'),
          const SizedBox(height: 16),
          CustomDateField(
            label: _label('avatars.details.birthDateLabel'),
            selectedDate: dob,
            onDateSelected: (date) {
              _selectedDob = date;
              _edit('dob', date?.millisecondsSinceEpoch);
            },
            firstDate: DateTime(1900),
            lastDate: DateTime.now(),
          ),
        ] else ...[
          if (display.isNotEmpty)
            Text(display, style: const TextStyle(fontWeight: FontWeight.w600)),
          if (name.isNotEmpty && name != display) Text(name),
          if (dob != null)
            Text(
              '${_label('avatars.details.birthDateLabel')} · ${MaterialLocalizations.of(context).formatCompactDate(dob)}',
              style: Theme.of(context).textTheme.bodySmall,
            ),
        ],
      ],
    );
  }

  Widget _buildPhotoSection() {
    final photo = _localPhoto ?? _portrait;
    const placeholder = Center(
      child: Icon(Icons.add_photo_alternate, size: 26, color: Colors.white54),
    );
    return GestureDetector(
      onTap: _profile == null || _photoOperation != null ? null : _uploadPhoto,
      child: Container(
        width: 60,
        // Keep the following DOM row on the same pixel grid during handoff.
        height: web.usesBrowserProfile ? 107 : 106.67,
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.07),
          borderRadius: BorderRadius.circular(8),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: Stack(
            fit: StackFit.expand,
            children: [
              if (photo == null)
                placeholder
              else
                Image(
                  image: photo,
                  fit: BoxFit.cover,
                  frameBuilder: _portraitReady == null
                      ? null
                      : (_, child, frame, _) {
                          if (frame != null) _finishPortraitFrame();
                          return child;
                        },
                  errorBuilder: (_, _, _) {
                    _finishPortraitFrame();
                    return placeholder;
                  },
                ),
              if (_localPhoto != null)
                const Center(child: CircularProgressIndicator()),
            ],
          ),
        ),
      ),
    );
  }

  VoidCallback? _sellerAction(String? action) {
    if (_openingConnect || _profile == null || action == null) return null;
    return action == 'seller.confirmFees'
        ? _editSellerContact
        : _manageStripeConnect;
  }

  Widget _browserPaymentSummary() {
    final status = _connectionLabels['sellerStatus'] as String?;
    final action = _connectionLabels['sellerAction'] as String?;
    return web.BrowserProfilePart(
      part: 'payment',
      initialHeight: status == null ? 22 : 90,
      data: {
        'title': _label('menu.paymentMethods'),
        'provider': _label('payment.stripe'),
        'status': status == null ? null : _label(status),
        'connected': status != 'profile.sellerDisconnected',
        'action': action == null ? null : _label(action),
      },
      onAction: _sellerAction(action),
    );
  }

  Widget _buildPaymentSection({required bool browserSummary}) {
    final status = _connectionLabels['sellerStatus'] as String;
    final action = _connectionLabels['sellerAction'] as String?;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (!browserSummary) ...[
          const SizedBox(height: 4),
          Text(
            _label(status),
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              fontSize: 12,
              color: status == 'profile.sellerDisconnected'
                  ? Colors.red.shade200
                  : Colors.green.shade200,
            ),
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              Text(
                _label('payment.stripe'),
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 17,
                ),
              ),
              const SizedBox(width: 14),
              if (action != null)
                Flexible(
                  child: FilledButton(
                    onPressed: _sellerAction(action),
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.white,
                      disabledBackgroundColor: _openingConnect
                          ? null
                          : Colors.white,
                      textStyle: const TextStyle(fontWeight: FontWeight.normal),
                      foregroundBuilder: (context, states, child) {
                        if (_openingConnect &&
                            states.contains(WidgetState.disabled)) {
                          return child ?? const SizedBox.shrink();
                        }
                        return ShaderMask(
                          blendMode: BlendMode.srcIn,
                          shaderCallback:
                              AppColors.brandAccentGradient.createShader,
                          child: child,
                        );
                      },
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 8,
                      ),
                    ),
                    child: Text(_label(action), textAlign: TextAlign.center),
                  ),
                ),
            ],
          ),
        ],
        if (_connectionLabels['showSales'] == true)
          TextButton.icon(
            onPressed: () => Navigator.of(context).pushNamed('/seller-sales'),
            icon: const Icon(Icons.receipt_long_outlined, size: 17),
            label: Text(_label('wallet.mySales')),
          ),
        if (_connectionLabels['sellerDeclaredAt'] case int millis)
          ListTile(
            leading: const Icon(Icons.verified_outlined),
            title: Text(
              context.watch<LocalizationService>().t(
                'seller.professionalDeclaration',
              ),
            ),
            subtitle: Text(
              context.watch<LocalizationService>().t(
                'seller.declarationDate',
                params: {
                  'date': MaterialLocalizations.of(context).formatMediumDate(
                    DateTime.fromMillisecondsSinceEpoch(millis),
                  ),
                },
              ),
            ),
            trailing: IconButton(
              tooltip: context.watch<LocalizationService>().t(
                'seller.businessContact',
              ),
              icon: const Icon(Icons.edit_outlined, size: 18),
              onPressed: _openingConnect || _profile == null
                  ? null
                  : _editSellerContact,
            ),
          ),
        if (_connectionLabels['sellerLinked'] == true) ...[
          const SizedBox(height: 8),
          // Verbunden: Option zum Trennen (mit Bestätigung)
          OutlinedButton(
            onPressed:
                _openingConnect ||
                    _profile?.stripeConnectAccountId?.isNotEmpty != true
                ? null
                : () async {
                    final owner = ownerLoginFor(_auth.currentUser, _auth);
                    final account = _profile?.stripeConnectAccountId;
                    if (_openingConnect ||
                        owner == null ||
                        _profile?.uid != owner.uid ||
                        account == null) {
                      return;
                    }
                    bool current() =>
                        mounted &&
                        ownerLoginFor(_auth.currentUser, _auth) == owner &&
                        _profile?.uid == owner.uid &&
                        _profile?.stripeConnectAccountId == account;
                    final loc = context.read<LocalizationService>();
                    setState(() => _openingConnect = true);
                    try {
                      final fn = FirebaseFunctions.instanceFor(
                        region: 'us-central1',
                      ).httpsCallable('disconnectSellerAccount');
                      final preview = await fn.call({
                        'previewAccountId': account,
                        'expectedUserId': owner.uid,
                      });
                      if (!mounted || !current()) return;
                      final action = preview.data['action'];
                      if (action != 'unlink' && action != 'delete') return;
                      final delete = action == 'delete';
                      final ok = await showDialog<bool>(
                        context: context,
                        builder: (ctx) => AlertDialog(
                          title: Text(
                            loc.t(
                              delete
                                  ? 'seller.deleteAccountPrompt'
                                  : 'seller.unlinkPrompt',
                            ),
                          ),
                          actions: [
                            TextButton(
                              onPressed: () => Navigator.pop(ctx, false),
                              child: Text(loc.t('buttons.cancel')),
                            ),
                            TextButton(
                              onPressed: () => Navigator.pop(ctx, true),
                              child: Text(
                                loc.t(
                                  delete
                                      ? 'avatars.details.delete'
                                      : 'seller.unlink',
                                ),
                              ),
                            ),
                          ],
                        ),
                      );
                      if (ok == true && current()) {
                        await fn.call({
                          'accountId': account,
                          'expectedUserId': owner.uid,
                          'confirmation': action,
                        });
                      }
                    } on FirebaseFunctionsException catch (error) {
                      if (!mounted || !current()) return;
                      final details = error.details;
                      final message =
                          details is Map && details['reason'] == 'open_sales'
                          ? loc.t('seller.openSales')
                          : error.code == 'failed-precondition' &&
                                error.message != null
                          ? error.message!
                          : loc.t('seller.statusFailed');
                      ScaffoldMessenger.of(
                        context,
                      ).showSnackBar(SnackBar(content: Text(message)));
                    } catch (_) {
                      if (!mounted || !current()) return;
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(content: Text(loc.t('training.failed'))),
                      );
                    } finally {
                      if (mounted) setState(() => _openingConnect = false);
                    }
                  },
            style: OutlinedButton.styleFrom(
              side: const BorderSide(color: Colors.white24),
              foregroundColor: Colors.white70,
              padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 16),
            ),
            child: Text(_label('seller.unlink')),
          ),
          const SizedBox(height: 8),
          TextButton.icon(
            onPressed:
                _profile == null ||
                    _openingConnect ||
                    _sellerProfile?['sellerDisconnecting'] == true
                ? null
                : _openStripeDashboard,
            icon: const Icon(Icons.open_in_new, color: Colors.white70),
            label: Text(
              _label('payment.dashboard'),
              style: const TextStyle(color: Colors.white70),
            ),
          ),
        ],
      ],
    );
  }

  Future<void> _editSellerContact() async {
    final uid = _auth.currentUser?.uid;
    final profile = _sellerProfile;
    if (_openingConnect ||
        uid == null ||
        profile == null ||
        _profile?.uid != uid) {
      return;
    }
    setState(() => _openingConnect = true);
    try {
      await editSellerInformation(context, uid, profile);
    } finally {
      if (mounted) setState(() => _openingConnect = false);
    }
  }

  Future<void> _manageStripeConnect({String? refreshKey}) async {
    if (_openingConnect) return;
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    if (owner == null || _profile?.uid != owner.uid) return;
    bool current() =>
        mounted &&
        ownerLoginFor(_auth.currentUser, _auth) == owner &&
        _profile?.uid == owner.uid;
    setState(() => _openingConnect = true);
    try {
      final user = _auth.currentUser;
      if (user == null) return;

      // 1) Seller-Infos via Bottom‑Sheet bestätigen/erfassen
      final profile = _sellerProfile;
      if (profile == null || _profile?.uid != user.uid) return;
      final alreadyDeclared =
          profile['sellerDeclaration']?['version'] == 'seller-professional-v1';
      if (!alreadyDeclared || !hasStandardSellerFeeConsent(profile)) {
        final saved = await editSellerInformation(
          context,
          user.uid,
          profile,
          onboarding: true,
        );
        if (saved != true || !mounted || !current()) {
          return;
        }
      }
      final linked = _profile?.stripeConnectAccountId?.isNotEmpty == true;
      final previous = _profile?.stripeConnectStatus == 'reconnect_required'
          ? _profile?.stripeConnectAccountId
          : null;
      final needsAccount = !linked || previous != null;
      if (refreshKey != null && needsAccount) return;
      final account = _auth.currentUser;
      if (account == null || account.uid != user.uid) return;
      final accountEmail = account.email ?? '';
      if (needsAccount && (!account.emailVerified || accountEmail.isEmpty)) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(_label('seller.verifyAccountEmail'))),
        );
        return;
      }
      if (needsAccount &&
          await _showStripeOnboardingSheet(
                accountEmail,
                showSellerNotice: alreadyDeclared,
                reconnect: previous != null,
              ) !=
              true) {
        return;
      }
      if (!mounted || !current()) {
        return;
      }

      // 2) Cloud Function aufrufen
      final fns = FirebaseFunctions.instanceFor(region: 'us-central1');
      final fn = fns.httpsCallable('createConnectedAccount');
      final res = await fn.call({
        'expectedUserId': user.uid,
        if (linked && previous == null)
          'resumeAccount': _profile?.stripeConnectAccountId,
        'refreshKey': ?refreshKey,
        if (needsAccount) ...{
          'email': accountEmail,
          'consent': 'stripe-email-v1',
        },
        'replaceAccount': ?previous,
        if (kIsWeb) 'origin': Uri.base.origin,
      });

      final data = Map<String, dynamic>.from(res.data as Map);
      if (!mounted || !current()) {
        return;
      }
      if (data['status'] == 'active' ||
          data['status'] == 'reconnect_required') {
        await _refreshStripeStatus();
        return;
      }
      final url = data['url'] as String?;
      if (url == null || url.isEmpty) {
        if (mounted) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(_label('seller.linkFailed'))));
        }
        return;
      }

      // 3) Onboarding im externen Browser öffnen
      final uri = Uri.parse(url);
      final canOpen =
          uri.scheme == 'https' &&
          uri.host.isNotEmpty &&
          await canLaunchUrl(uri);
      if (!mounted || !current()) return;
      if (canOpen) {
        _pendingStripeRefresh = true;
        final opened = await launchUrl(
          uri,
          mode: LaunchMode.externalApplication,
          webOnlyWindowName: refreshKey == null ? '_blank' : '_self',
        );
        if (!opened && current()) {
          _pendingStripeRefresh = false;
          if (!mounted) return;
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(_label('seller.linkFailed'))));
        }
      } else {
        if (mounted) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(_label('seller.linkFailed'))));
        }
      }
    } on FirebaseFunctionsException catch (e) {
      if (!mounted || !current()) return;
      final emailChanged =
          e.details is Map && e.details['reason'] == 'email_changed';
      if (emailChanged) {
        await _auth.currentUser?.reload();
        if (!mounted || !current()) return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            _label(
              emailChanged ? 'seller.verifyAccountEmail' : 'seller.linkFailed',
            ),
          ),
        ),
      );
    } catch (_) {
      if (!mounted || !current()) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(_label('auth.errorDefault'))));
    } finally {
      if (mounted) setState(() => _openingConnect = false);
    }
  }

  Future<bool?> _showStripeOnboardingSheet(
    String accountEmail, {
    required bool showSellerNotice,
    required bool reconnect,
  }) {
    final strings = context.read<LocalizationService>();

    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: const Color(0xFF1A1A1A),
      builder: (ctx) {
        return Padding(
          padding: EdgeInsets.only(
            left: 16,
            right: 16,
            top: 16,
            bottom: MediaQuery.of(ctx).viewInsets.bottom + 16,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  strings.t('seller.setupTitle'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 12),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  title: Text(strings.t('auth.email')),
                  subtitle: Text(accountEmail),
                  trailing: const Icon(Icons.verified_outlined, size: 20),
                ),
                Text(strings.t('seller.emailConsent')),
                if (reconnect) Text(strings.t('seller.reconnectNotice')),
                if (showSellerNotice) ...[
                  const SizedBox(height: 8),
                  Text(strings.t('seller.publicIdentityConsent')),
                ],
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: () => Navigator.pop(ctx),
                        child: Text(strings.t('buttons.cancel')),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: ElevatedButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        child: Text(strings.t('seller.toStripe')),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  bool _openingDashboard = false;
  Future<void> _openStripeDashboard() async {
    final owner = ownerLoginFor(_auth.currentUser, _auth);
    final connected = _profile?.stripeConnectAccountId;
    if (_openingDashboard ||
        owner == null ||
        _profile?.uid != owner.uid ||
        connected == null ||
        connected.isEmpty) {
      return;
    }
    bool current() =>
        mounted &&
        _profile?.uid == owner.uid &&
        _profile?.stripeConnectAccountId == connected &&
        ownerLoginFor(_auth.currentUser, _auth) == owner;
    _openingDashboard = true;
    try {
      final fns = FirebaseFunctions.instanceFor(region: 'us-central1');
      final fn = fns.httpsCallable('createSellerDashboardLink');
      final res = await fn.call({
        'expectedUserId': owner.uid,
        'expectedAccountId': connected,
      });
      if (!current()) return;
      final data = Map<String, dynamic>.from(res.data as Map);
      final url = data['url'] as String?;
      if (url == null || url.isEmpty) return;
      final uri = Uri.parse(url);
      if (await canLaunchUrl(uri) && current()) {
        await launchUrl(
          uri,
          mode: LaunchMode.externalApplication,
          webOnlyWindowName: '_blank',
        );
      }
    } catch (e) {
      if (!mounted || !current()) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('auth.errorDefault'),
          ),
        ),
      );
    } finally {
      _openingDashboard = false;
    }
  }

  @override
  void dispose() {
    _portraitReady?.call();
    _dismissPhotoDialog();
    _displayNameController.dispose();
    _firstNameController.dispose();
    _lastNameController.dispose();
    _userDocSub?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _pendingStripeRefresh) {
      _pendingStripeRefresh = false;
      _refreshStripeStatus();
    }
  }
}
