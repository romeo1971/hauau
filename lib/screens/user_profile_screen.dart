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
import '../services/account_profile_documents.dart';
import '../services/owner_start_session.dart' show ownerLoginFor;
import '../models/user_profile.dart';
import '../services/localization_service.dart';
import '../theme/app_theme.dart';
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
  final TextEditingController _streetController = TextEditingController();
  final TextEditingController _cityController = TextEditingController();
  final TextEditingController _postalCodeController = TextEditingController();
  final TextEditingController _countryController = TextEditingController();
  final TextEditingController _phoneController = TextEditingController();

  late final _auth = widget.auth ?? FirebaseAuth.instance;
  late final _documents = widget.documents ?? AccountProfileDocuments.instance;
  late final UserService _userService = UserService();

  UserProfile? _profile;
  bool _loadFailed = false;
  bool _creatingProfile = false;
  final _changes = <String, Object?>{};
  Map<String, Object?> _confirmedFields = {};
  Map<String, Object?>? _savingFields;
  bool get _saving => _savingFields != null;
  bool get _hasChanges => _changes.isNotEmpty;
  DateTime? _selectedDob;
  Object? _photoOperation;
  ImageProvider? _localPhoto;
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
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _userDocSub;
  bool _pendingStripeRefresh = false;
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
    'street': _streetController,
    'city': _cityController,
    'postalCode': _postalCodeController,
    'country': _countryController,
    'phoneNumber': _phoneController,
  };

  void _profileUnavailable({bool keepEdits = false}) {
    if (!mounted) return;
    _dismissPhotoDialog();
    if (!keepEdits) _changes.clear();
    for (final field in _textFields.entries) {
      if (!_changes.containsKey(field.key)) field.value.clear();
    }
    setState(() {
      _profile = null;
      _profileImageUrl = null;
      if (!_changes.containsKey('dob')) _selectedDob = null;
      _loadFailed = true;
      _photoOperation = null;
      _localPhoto = null;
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
        _confirmedFields = {
          for (final key in [..._textFields.keys, 'dob']) key: data[key],
        };
        _syncFields();
        _profileImageUrl = updated.profileImageUrl;
        _loadFailed = false;
      });
      if (initial &&
          updated.stripeConnectAccountId != null &&
          Uri.base.queryParameters.containsKey('seller_return')) {
        unawaited(_refreshStripeStatus());
      }
    }

    final confirmed = _documents.confirmed(user.uid);
    if (confirmed != null) unawaited(apply(confirmed));
    _userDocSub = _documents
        .watch(user.uid)
        .listen(
          apply,
          onError: (Object error) {
            if (current()) {
              _profileUnavailable(
                keepEdits: AccountProfileDocuments.isTransientError(error),
              );
            }
          },
        );
  }

  Future<void> _refreshStripeStatus() async {
    try {
      final fns = FirebaseFunctions.instanceFor(region: 'us-central1');
      await fns.httpsCallable('refreshSellerStatus').call();
    } catch (e) {
      // still silently ignore; UI aktualisiert sich über Live-Listener
      debugPrint('refreshStripeStatus error: $e');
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
          child: LayoutBuilder(
            builder: (dCtx, _) {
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
                                child: const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 14),
                                  child: Center(
                                    child: Text(
                                      'Abbrechen',
                                      style: TextStyle(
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
                              onPressed: () => cropController.crop(),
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
                                child: const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 14),
                                  child: Center(
                                    child: Text(
                                      'Zuschneiden',
                                      style: TextStyle(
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
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                'Dieses Bildformat wird im Web-Profil nicht unterstützt (z.B. HEIC). '
                'Bitte JPEG/PNG verwenden oder mobil zuschneiden.',
              ),
            ),
          );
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
          child: LayoutBuilder(
            builder: (dCtx, _) {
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
                                child: const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 14),
                                  child: Center(
                                    child: Text(
                                      'Abbrechen',
                                      style: TextStyle(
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
                              onPressed: () => cropController.crop(),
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
                                child: const Padding(
                                  padding: EdgeInsets.symmetric(vertical: 14),
                                  child: Center(
                                    child: Text(
                                      'Zuschneiden',
                                      style: TextStyle(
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
                title: const Text(
                  'Aus Galerie wählen',
                  style: TextStyle(color: Colors.white),
                ),
                onTap: () => Navigator.pop(ctx, ImageSource.gallery),
              ),
              ListTile(
                leading: const Icon(Icons.photo_camera, color: Colors.white),
                title: const Text(
                  'Mit Kamera aufnehmen',
                  style: TextStyle(color: Colors.white),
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
                const SnackBar(content: Text('Kamera-Zugriff verweigert')),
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
        file: croppedFile,
        bytes: croppedBytes,
        isCurrent: current,
      );
      if (!mounted || !current()) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.read<LocalizationService>().t('profile.photoUpdated'),
          ),
        ),
      );
    } catch (error) {
      if (!mounted || !current()) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Fehler beim Upload: $error')));
    } finally {
      if (mounted && identical(_photoOperation, operation)) {
        setState(() {
          _localPhoto = null;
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
        _syncFields();
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(context.read<LocalizationService>().t('profile.saved')),
        ),
      );
    } catch (e) {
      if (!mounted || !current()) return;
      setState(() => _savingFields = null);
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Fehler beim Speichern: $e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black, // Schwarz wie im Details Screen
      appBar: AppBar(
        title: Text(context.watch<LocalizationService>().t('profile')),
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
          : SingleChildScrollView(
              padding: const EdgeInsets.all(16),
              child: Column(
                children: [
                  // Profilbild-Sektion
                  _buildPhotoSection(),
                  const SizedBox(height: 6),

                  // Persönliche Daten - ExpansionTile wie im Details Screen
                  _buildExpandableSection(
                    context.read<LocalizationService>().t(
                      'profile.personalData',
                    ),
                    [
                      CustomTextField(
                        label: context.read<LocalizationService>().t(
                          'profile.displayName',
                        ),
                        controller: _displayNameController,
                        onChanged: (value) => _edit('displayName', value),
                      ),
                      const SizedBox(height: 16),
                      CustomTextField(
                        label: context.read<LocalizationService>().t(
                          'avatars.details.firstNameLabel',
                        ),
                        controller: _firstNameController,
                        onChanged: (value) => _edit('firstName', value),
                      ),
                      const SizedBox(height: 16),
                      CustomTextField(
                        label: context.read<LocalizationService>().t(
                          'avatars.details.lastNameLabel',
                        ),
                        controller: _lastNameController,
                        onChanged: (value) => _edit('lastName', value),
                      ),
                      const SizedBox(height: 16),
                      CustomDateField(
                        label: context.read<LocalizationService>().t(
                          'avatars.details.birthDateLabel',
                        ),
                        selectedDate: _selectedDob,
                        onDateSelected: (date) {
                          _selectedDob = date;
                          _edit('dob', date?.millisecondsSinceEpoch);
                        },
                        firstDate: DateTime(1900),
                        lastDate: DateTime.now(),
                      ),
                    ],
                  ),

                  const SizedBox(height: 6),

                  // Adressdaten - ExpansionTile wie im Details Screen
                  _buildExpandableSection(
                    context.read<LocalizationService>().t('profile.address'),
                    [
                      CustomTextField(
                        label: context.read<LocalizationService>().t(
                          'profile.streetAndNumber',
                        ),
                        controller: _streetController,
                        onChanged: (value) => _edit('street', value),
                      ),
                      const SizedBox(height: 16),
                      Row(
                        children: [
                          Expanded(
                            flex: 1,
                            child: CustomTextField(
                              label: context.read<LocalizationService>().t(
                                'profile.postalCode',
                              ),
                              controller: _postalCodeController,
                              keyboardType: TextInputType.number,
                              onChanged: (value) => _edit('postalCode', value),
                            ),
                          ),
                          const SizedBox(width: 16),
                          Expanded(
                            flex: 2,
                            child: CustomTextField(
                              label: context.read<LocalizationService>().t(
                                'profile.city',
                              ),
                              controller: _cityController,
                              onChanged: (value) => _edit('city', value),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      CustomTextField(
                        label: context.read<LocalizationService>().t(
                          'profile.country',
                        ),
                        controller: _countryController,
                        onChanged: (value) => _edit('country', value),
                      ),
                    ],
                  ),

                  const SizedBox(height: 6),

                  // Telefonnummer - ExpansionTile wie im Details Screen
                  _buildExpandableSection('Telefonnummer', [
                    CustomTextField(
                      label: 'Telefonnummer',
                      controller: _phoneController,
                      keyboardType: TextInputType.phone,
                      onChanged: (value) => _edit('phoneNumber', value),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        const Icon(
                          Icons.warning,
                          color: Colors.orange,
                          size: 20,
                        ),
                        const SizedBox(width: 8),
                        const Expanded(
                          child: Text(
                            'Telefonnummer nicht verifiziert',
                            style: TextStyle(
                              color: Colors.orange,
                              fontSize: 14,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    ElevatedButton(
                      onPressed: () {},
                      style:
                          ElevatedButton.styleFrom(
                            backgroundColor: Colors.transparent,
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(vertical: 14),
                          ).copyWith(
                            backgroundColor: WidgetStateProperty.all(
                              Colors.transparent,
                            ),
                            overlayColor: WidgetStateProperty.all(
                              Colors.white.withValues(alpha: 0.1),
                            ),
                          ),
                      child: Container(
                        decoration: BoxDecoration(
                          gradient: const LinearGradient(
                            colors: [Color(0xFFEC4899), Color(0xFF8B5CF6)],
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                          ),
                          borderRadius: BorderRadius.circular(4),
                        ),
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        child: const Center(
                          child: Text(
                            'Verifizieren',
                            style: TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ]),

                  const SizedBox(height: 6),

                  // Zahlungsmethoden - ExpansionTile wie im Details Screen
                  _buildExpandableSection('Zahlungsmethoden', [
                    _buildPaymentSection(),
                  ]),

                  const SizedBox(height: 32),
                ],
              ),
            ),
    );
  }

  Widget _buildPhotoSection() {
    final photo =
        _localPhoto ??
        (_profileImageUrl == null ? null : NetworkImage(_profileImageUrl!));
    const placeholder = Center(
      child: Icon(Icons.add_photo_alternate, size: 40, color: Colors.white54),
    );
    return GestureDetector(
      onTap: _profile == null || _photoOperation != null ? null : _uploadPhoto,
      child: Container(
        width: 120,
        height: 213, // 9:16 aspect ratio
        decoration: BoxDecoration(
          color: Colors.white.withValues(
            alpha: 0.04,
          ), // Konsistent mit ExpansionTile
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: Colors.white.withValues(
              alpha: 0.2,
            ), // Subtiler weißer Border
            width: 1,
          ),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(11),
          child: Stack(
            fit: StackFit.expand,
            children: [
              if (photo == null)
                placeholder
              else
                Image(
                  image: photo,
                  fit: BoxFit.cover,
                  errorBuilder: (_, _, _) => placeholder,
                ),
              if (_localPhoto != null)
                const Center(child: CircularProgressIndicator()),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildExpandableSection(String title, List<Widget> children) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: ExpansionTile(
        initiallyExpanded: false,
        collapsedBackgroundColor: Colors.white.withValues(alpha: 0.04),
        backgroundColor: Colors.white.withValues(alpha: 0.06),
        collapsedIconColor: AppColors.magenta, // GMBC Arrow collapsed
        iconColor: AppColors.lightBlue, // GMBC Arrow expanded
        title: Text(
          title,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 16,
            fontWeight: FontWeight.w600,
          ),
        ),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8.0, vertical: 6.0),
            child: _profile == null
                ? const LinearProgressIndicator()
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: children,
                  ),
          ),
        ],
      ),
    );
  }

  Widget _buildPaymentSection() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Icon(Icons.credit_card, color: Colors.white),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                (() {
                  final accId = _profile?.stripeConnectAccountId;
                  final status = (_profile?.stripeConnectStatus ?? '')
                      .toLowerCase();
                  final payouts = _profile?.payoutsEnabled ?? false;
                  if (accId == null || accId.isEmpty) {
                    return 'Noch kein Verkäufer-Konto verbunden.';
                  }
                  if (payouts && status == 'active') {
                    return 'Du bist erfolgreich als Verkäufer bei hauau integriert.';
                  }
                  return context.watch<LocalizationService>().t(
                    'seller.continue',
                  );
                })(),
                style: const TextStyle(color: Colors.white),
              ),
            ),
            // Status wird im Hintergrund aktualisiert; kein Button nötig
          ],
        ),
        const SizedBox(height: 12),
        const SellerDisclosureButton(),
        if ((_profile?.stripeConnectAccountId ?? '').isNotEmpty) ...[
          if (_profile?.payoutsEnabled != true ||
              _profile?.stripeConnectStatus != 'active')
            OutlinedButton(
              onPressed: _openingConnect ? null : _manageStripeConnect,
              child: Text(
                context.watch<LocalizationService>().t('seller.continue'),
              ),
            ),
          // Verbunden: Option zum Trennen (mit Bestätigung)
          OutlinedButton(
            onPressed: () async {
              final ok = await showDialog<bool>(
                context: context,
                builder: (ctx) => AlertDialog(
                  title: const Text('Verbindung trennen'),
                  content: const Text(
                    'Willst du das Verkäufer‑Konto wirklich trennen?',
                  ),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Abbrechen'),
                    ),
                    TextButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Trennen'),
                    ),
                  ],
                ),
              );
              if (ok == true) {
                try {
                  final fns = FirebaseFunctions.instanceFor(
                    region: 'us-central1',
                  );
                  await fns.httpsCallable('disconnectSellerAccount').call();
                } catch (e) {
                  if (!mounted) return;
                  ScaffoldMessenger.of(
                    context,
                  ).showSnackBar(SnackBar(content: Text('Fehler: $e')));
                }
              }
            },
            style: OutlinedButton.styleFrom(
              side: const BorderSide(color: Colors.white24),
              foregroundColor: Colors.white70,
              padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 16),
            ),
            child: const Text('Verkäufer‑Konto trennen'),
          ),
          const SizedBox(height: 8),
          TextButton.icon(
            onPressed: _openStripeDashboard,
            icon: const Icon(Icons.open_in_new, color: Colors.white70),
            label: const Text(
              'Stripe Dashboard öffnen',
              style: TextStyle(color: Colors.white70),
            ),
          ),
        ] else ...[
          // Noch nicht verbunden: auffälliger CTA zum Starten des Onboardings
          ElevatedButton(
            onPressed: _openingConnect ? null : _manageStripeConnect,
            style:
                ElevatedButton.styleFrom(
                  backgroundColor: Colors.transparent,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ).copyWith(
                  backgroundColor: WidgetStateProperty.all(Colors.transparent),
                  overlayColor: WidgetStateProperty.all(
                    Colors.white.withValues(alpha: 0.1),
                  ),
                ),
            child: Container(
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: [Color(0xFFEC4899), Color(0xFF8B5CF6)],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                borderRadius: BorderRadius.circular(4),
              ),
              padding: const EdgeInsets.symmetric(vertical: 14),
              child: const Center(
                child: Text(
                  'Als Verkäufer verbinden',
                  style: TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
          ),
        ],
      ],
    );
  }

  Future<void> _manageStripeConnect() async {
    if (_openingConnect) return;
    setState(() => _openingConnect = true);
    try {
      final user = _auth.currentUser;
      if (user == null) return;

      // 1) Seller-Infos via Bottom‑Sheet bestätigen/erfassen
      final linked = _profile?.stripeConnectAccountId?.isNotEmpty == true;
      final info = linked
          ? <String, String>{}
          : await _showStripeOnboardingSheet(
              initialCountry:
                  (_countryController.text.trim().isNotEmpty
                          ? _countryController.text.trim()
                          : (_profile?.country ?? 'DE'))
                      .toUpperCase(),
              initialEmail: (user.email ?? _profile?.email ?? ''),
            );
      if (info == null || !mounted || _auth.currentUser?.uid != user.uid) {
        return;
      }

      // 2) Cloud Function aufrufen
      final fns = FirebaseFunctions.instanceFor(region: 'us-central1');
      final fn = fns.httpsCallable('createConnectedAccount');
      final res = await fn.call({
        ...info,
        if (!linked) 'consent': 'stripe-profile-v1',
        if (kIsWeb) 'origin': Uri.base.origin,
      });

      final data = Map<String, dynamic>.from(res.data as Map);
      if (!mounted || _auth.currentUser?.uid != user.uid) {
        return;
      }
      if (data['status'] == 'active') {
        await _refreshStripeStatus();
        return;
      }
      final url = data['url'] as String?;
      if (url == null || url.isEmpty) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Kein Onboarding‑Link von Stripe erhalten'),
            ),
          );
        }
        return;
      }

      // 3) Onboarding im externen Browser öffnen
      final uri = Uri.parse(url);
      if (await canLaunchUrl(uri)) {
        _pendingStripeRefresh = true;
        await launchUrl(
          uri,
          mode: LaunchMode.externalApplication,
          webOnlyWindowName: '_blank',
        );
      } else {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Link kann nicht geöffnet werden: $url')),
          );
        }
      }
    } on FirebaseFunctionsException catch (e) {
      if (!mounted) return;
      String msg = e.message ?? 'Unbekannter Fehler';
      if (e.code == 'failed-precondition' &&
          (msg.contains('Stripe Secret Key') || msg.contains('Webhook'))) {
        msg =
            'Stripe‑Konfiguration fehlt am Server. Bitte STRIPE_SECRET_KEY/WEBHOOK_SECRET setzen.';
      } else if (e.code == 'unauthenticated') {
        msg = 'Bitte erst anmelden, um Stripe Connect zu starten.';
      } else if (e.code == 'invalid-argument') {
        msg = 'Bitte Land (ISO‑Code) und E‑Mail korrekt eingeben.';
      }
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Fehler: $msg')));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('Fehler: $e')));
    } finally {
      if (mounted) setState(() => _openingConnect = false);
    }
  }

  Future<Map<String, String>?> _showStripeOnboardingSheet({
    required String initialCountry,
    required String initialEmail,
  }) async {
    final TextEditingController countryCtrl = TextEditingController(
      text: initialCountry,
    );
    final TextEditingController emailCtrl = TextEditingController(
      text: initialEmail,
    );
    String? errorText;
    String businessType = _profile?.businessType == 'company'
        ? 'company'
        : 'individual';
    bool consent = false;
    String companyName = _profile?.businessName ?? '';
    final strings = context.read<LocalizationService>();

    return await showModalBottomSheet<Map<String, String>>(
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
          child: StatefulBuilder(
            builder: (ctx, setState) => SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Stripe Connect einrichten',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Container(
                    decoration: BoxDecoration(
                      color: Colors.white10,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    padding: const EdgeInsets.all(12),
                    child: const Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'So funktioniert es:',
                          style: TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        SizedBox(height: 6),
                        Text(
                          '1) Wähle dein Land (ISO‑Code, z. B. DE).',
                          style: TextStyle(color: Colors.white70),
                        ),
                        Text(
                          '2) Gib deine E‑Mail an (für Stripe).',
                          style: TextStyle(color: Colors.white70),
                        ),
                        Text(
                          '3) Wir öffnen den Stripe‑Onboarding‑Link.',
                          style: TextStyle(color: Colors.white70),
                        ),
                        Text(
                          '4) Nach Abschluss setzt Stripe deinen Auszahlungsstatus.',
                          style: TextStyle(color: Colors.white70),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: countryCtrl,
                    textCapitalization: TextCapitalization.characters,
                    decoration: const InputDecoration(
                      labelText: 'Land (ISO, z. B. DE)',
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: emailCtrl,
                    keyboardType: TextInputType.emailAddress,
                    decoration: const InputDecoration(labelText: 'E‑Mail'),
                  ),
                  DropdownButtonFormField<String>(
                    initialValue: businessType,
                    items: [
                      for (final type in ['individual', 'company'])
                        DropdownMenuItem(
                          value: type,
                          child: Text(strings.t('seller.$type')),
                        ),
                    ],
                    onChanged: (type) {
                      if (type != null) setState(() => businessType = type);
                    },
                  ),
                  if (businessType == 'company')
                    TextFormField(
                      initialValue: companyName,
                      decoration: InputDecoration(
                        labelText: strings.t('seller.company'),
                      ),
                      onChanged: (value) => companyName = value.trim(),
                    ),
                  CheckboxListTile(
                    value: consent,
                    onChanged: (value) =>
                        setState(() => consent = value == true),
                    title: Text(strings.t('seller.prefillConsent')),
                    contentPadding: EdgeInsets.zero,
                  ),
                  if (errorText != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      errorText!,
                      style: const TextStyle(color: Colors.orange),
                    ),
                  ],
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () => Navigator.pop(ctx),
                          child: const Text('Abbrechen'),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: ElevatedButton(
                          onPressed: !consent
                              ? null
                              : () {
                                  final c = countryCtrl.text
                                      .trim()
                                      .toUpperCase();
                                  final e = emailCtrl.text.trim();
                                  final bool okCountry = RegExp(
                                    r'^[A-Z]{2}$',
                                  ).hasMatch(c);
                                  final bool okEmail =
                                      e.contains('@') && e.contains('.');
                                  if (!okCountry || !okEmail) {
                                    setState(
                                      () => errorText =
                                          'Bitte gültiges Land (ISO) und E‑Mail angeben.',
                                    );
                                    return;
                                  }
                                  Navigator.pop(ctx, {
                                    'country': c,
                                    'email': e,
                                    'businessType': businessType,
                                    if (businessType == 'company')
                                      'companyName': companyName,
                                  });
                                },
                          child: const Text('Weiter zu Stripe'),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Future<void> _openStripeDashboard() async {
    try {
      final fns = FirebaseFunctions.instanceFor(region: 'us-central1');
      final fn = fns.httpsCallable('createSellerDashboardLink');
      final res = await fn.call();
      final data = Map<String, dynamic>.from(res.data as Map);
      final url = data['url'] as String?;
      if (url == null || url.isEmpty) return;
      final uri = Uri.parse(url);
      if (await canLaunchUrl(uri)) {
        await launchUrl(
          uri,
          mode: LaunchMode.externalApplication,
          webOnlyWindowName: '_blank',
        );
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Dashboard-Link fehlgeschlagen: $e')),
      );
    }
  }

  @override
  void dispose() {
    _dismissPhotoDialog();
    _displayNameController.dispose();
    _firstNameController.dispose();
    _lastNameController.dispose();
    _streetController.dispose();
    _cityController.dispose();
    _postalCodeController.dispose();
    _countryController.dispose();
    _phoneController.dispose();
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
