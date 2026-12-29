import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import '../theme/app_theme.dart';
import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';
import 'dart:io';
import 'dart:typed_data';
import '../services/firebase_storage_service.dart';
import 'package:provider/provider.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../services/avatar_service.dart';
import '../services/localization_service.dart';
import '../services/owner_start_session.dart';
import '../widgets/custom_text_field.dart';
import '../widgets/account_session_view.dart';

class _LocalImage {
  final File? file;
  final Uint8List? bytes;
  final String? name;

  _LocalImage.file(this.file) : bytes = null, name = null;

  _LocalImage.bytes(this.bytes, {this.name}) : file = null;
}

class AvatarUploadMemoriesScreen extends StatelessWidget {
  const AvatarUploadMemoriesScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      const AccountSessionView(child: _MemoriesForm());
}

class _MemoriesForm extends StatefulWidget {
  const _MemoriesForm();

  @override
  State<_MemoriesForm> createState() => _AvatarUploadMemoriesScreenState();
}

class _AvatarUploadMemoriesScreenState extends State<_MemoriesForm> {
  final ImagePicker _imagePicker = ImagePicker();
  final TextEditingController _textController = TextEditingController();
  final _firstName = TextEditingController();
  final _owner = currentOwnerLogin();

  final List<_LocalImage> _uploadedImages = [];
  final List<XFile> _uploadedVideos = [];
  final List<XFile> _uploadedTextFiles = [];
  final List<String> _writtenTexts = [];

  int? _selectedAvatarImageIndex;

  final _paths = <Object, String>{};
  final _confirmed = <Object, String>{};

  bool _isUploading = false;
  double _uploadProgress = 0.0;

  String _t(String key) => context.read<LocalizationService>().t(key);
  String get _selectPhoto =>
      '${_t('avatars.setup.photo')} · ${_t('campaignAdmin.files.select')}';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(
          context.watch<LocalizationService>().t('avatars.createTooltip'),
        ),
        backgroundColor: AppColors.accentGreenDark,
        foregroundColor: Colors.white,
      ),
      body: AbsorbPointer(
        absorbing: _isUploading,
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Frage oben
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(20.0),
                decoration: BoxDecoration(
                  color: const Color(0x1400DFA8),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(
                    color: AppColors.accentGreenDark.withValues(alpha: 0.3),
                  ),
                ),
                child: Text(
                  _t('avatars.setup.intro'),
                  style: const TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w500,
                    color: AppColors.accentGreenDark,
                  ),
                  textAlign: TextAlign.center,
                ),
              ),

              const SizedBox(height: 24),

              // Vier Upload-Optionen
              CustomTextField(
                label: _t('avatars.details.firstNameLabel'),
                controller: _firstName,
                maxLength: 100,
              ),
              const SizedBox(height: 16),
              _buildUploadOptions(),

              const SizedBox(height: 24),

              // Avatar-Bild-Auswahl
              if (_uploadedImages.isNotEmpty) _buildAvatarImageSelection(),

              const SizedBox(height: 24),

              // Hochgeladene Inhalte anzeigen
              _buildUploadedContent(),

              const SizedBox(height: 32),

              // Upload-Status
              if (_isUploading) _buildUploadProgress(),

              // Weiter-Button
              _buildContinueButton(),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildUploadOptions() {
    return Column(
      children: [
        Row(
          children: [
            Expanded(
              child: _buildUploadCard(
                _t('gallery.menu.photo'),
                Icons.image,
                Colors.blue,
                _pickImage,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _buildUploadCard(
                _t('gallery.menu.video'),
                Icons.videocam,
                Colors.red,
                _pickVideo,
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: _buildUploadCard(
                _t('avatars.details.textFilesTitle'),
                Icons.description,
                Colors.green,
                _pickTextFile,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _buildUploadCard(
                _t('campaignLook.text'),
                Icons.edit,
                Colors.orange,
                _showTextInput,
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildUploadCard(
    String title,
    IconData icon,
    Color color,
    VoidCallback onTap,
  ) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        constraints: const BoxConstraints(minHeight: 120),
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.3)),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 40, color: color),
            const SizedBox(height: 8),
            Text(
              title,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w600,
                color: color,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildAvatarImageSelection() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          _selectPhoto,
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 12),
        SizedBox(
          height: 100,
          child: ListView.builder(
            scrollDirection: Axis.horizontal,
            itemCount: _uploadedImages.length,
            itemBuilder: (context, index) {
              final isSelected = _selectedAvatarImageIndex == index;
              final img = _uploadedImages[index];
              Widget imageWidget;
              if (img.file != null) {
                imageWidget = Image.file(
                  img.file!,
                  width: 100,
                  height: 100,
                  fit: BoxFit.cover,
                );
              } else if (img.bytes != null) {
                imageWidget = Image.memory(
                  img.bytes!,
                  width: 100,
                  height: 100,
                  fit: BoxFit.cover,
                );
              } else {
                imageWidget = const SizedBox.shrink();
              }

              return GestureDetector(
                onTap: () {
                  setState(() {
                    _selectedAvatarImageIndex = index;
                  });
                },
                child: Container(
                  width: 100,
                  margin: const EdgeInsets.only(right: 12),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(
                      color: isSelected
                          ? AppColors.accentGreenDark
                          : Colors.grey.shade300,
                      width: isSelected ? 3 : 1,
                    ),
                  ),
                  child: Stack(
                    children: [
                      ClipRRect(
                        borderRadius: BorderRadius.circular(8),
                        child: imageWidget,
                      ),
                      if (isSelected)
                        const Positioned(
                          top: 4,
                          right: 4,
                          child: Icon(
                            Icons.workspace_premium,
                            color: Colors.amber,
                            size: 24,
                          ),
                        ),
                    ],
                  ),
                ),
              );
            },
          ),
        ),
      ],
    );
  }

  Widget _buildUploadedContent() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_uploadedImages.isNotEmpty) ...[
          Text(
            _t('gallery.images'),
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 8),
          SizedBox(
            height: 80,
            child: ListView.builder(
              scrollDirection: Axis.horizontal,
              itemCount: _uploadedImages.length,
              itemBuilder: (context, index) {
                final img = _uploadedImages[index];
                Widget imageWidget;
                if (img.file != null) {
                  imageWidget = Image.file(img.file!, fit: BoxFit.cover);
                } else if (img.bytes != null) {
                  imageWidget = Image.memory(img.bytes!, fit: BoxFit.cover);
                } else {
                  imageWidget = const SizedBox.shrink();
                }

                return Container(
                  width: 80,
                  margin: const EdgeInsets.only(right: 8),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: Colors.grey.shade300),
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: imageWidget,
                  ),
                );
              },
            ),
          ),
          const SizedBox(height: 16),
        ],

        if (_uploadedVideos.isNotEmpty) ...[
          Text(
            _t('gallery.videos'),
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 8),
          SizedBox(
            height: 80,
            child: ListView.builder(
              scrollDirection: Axis.horizontal,
              itemCount: _uploadedVideos.length,
              itemBuilder: (context, index) {
                return Container(
                  width: 80,
                  margin: const EdgeInsets.only(right: 8),
                  decoration: BoxDecoration(
                    color: Colors.red.shade100,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: Colors.red.shade300),
                  ),
                  child: const Icon(
                    Icons.play_circle_outline,
                    size: 40,
                    color: Colors.red,
                  ),
                );
              },
            ),
          ),
          const SizedBox(height: 16),
        ],

        if (_uploadedTextFiles.isNotEmpty) ...[
          Text(
            _t('avatars.details.textFilesTitle'),
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 8),
          ..._uploadedTextFiles.map(
            (file) => Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Row(
                children: [
                  const Icon(Icons.description, size: 20, color: Colors.green),
                  const SizedBox(width: 8),
                  Expanded(child: Text(file.name)),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
        ],

        if (_writtenTexts.isNotEmpty) ...[
          Text(
            _t('texts'),
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 8),
          ..._writtenTexts.map(
            (text) => Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              margin: const EdgeInsets.only(bottom: 8),
              decoration: BoxDecoration(
                color: Colors.orange.shade50,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: Colors.orange.shade200),
              ),
              child: Text(text),
            ),
          ),
        ],
      ],
    );
  }

  Widget _buildUploadProgress() {
    return Container(
      padding: const EdgeInsets.all(16),
      margin: const EdgeInsets.only(bottom: 16),
      decoration: BoxDecoration(
        color: Colors.blue.shade50,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.blue.shade200),
      ),
      child: Column(
        children: [
          Row(
            children: [
              SizedBox(
                width: 20,
                height: 20,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  value: _uploadProgress,
                  valueColor: AlwaysStoppedAnimation<Color>(Colors.blue),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  '${_t('avatars.details.savingTitle')} ${(_uploadProgress * 100).toInt()}%',
                  style: TextStyle(
                    fontSize: 16,
                    color: Colors.blue.shade700,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          LinearProgressIndicator(
            value: _uploadProgress,
            backgroundColor: Colors.blue.shade100,
            valueColor: AlwaysStoppedAnimation<Color>(Colors.blue),
          ),
        ],
      ),
    );
  }

  Widget _buildContinueButton() {
    final hasContent =
        _uploadedImages.isNotEmpty ||
        _uploadedVideos.isNotEmpty ||
        _uploadedTextFiles.isNotEmpty ||
        _writtenTexts.isNotEmpty;
    final hasAvatarSelected =
        _uploadedImages.isNotEmpty && _selectedAvatarImageIndex != null;

    return SizedBox(
      width: double.infinity,
      child: ElevatedButton(
        onPressed: (hasContent && hasAvatarSelected && !_isUploading)
            ? _uploadAndContinue
            : () {
                if (!hasAvatarSelected) {
                  _showErrorSnackBar(
                    _uploadedImages.isEmpty
                        ? _t('avatars.details.keepPhoto')
                        : _selectPhoto,
                  );
                }
              },
        style: ElevatedButton.styleFrom(
          backgroundColor: Colors.white,
          foregroundColor: Colors.white,
          shadowColor: Colors.transparent,
          padding: const EdgeInsets.symmetric(vertical: 16),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
        ),
        child: ShaderMask(
          shaderCallback: (bounds) => Theme.of(
            context,
          ).extension<AppGradients>()!.magentaBlue.createShader(bounds),
          child: Text(
            _isUploading
                ? _t('avatars.details.savingTitle')
                : (hasAvatarSelected
                      ? _t('avatars.createTooltip')
                      : _selectPhoto),
            textAlign: TextAlign.center,
            style: const TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w600,
              color: Colors.white,
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _pickImage() async {
    try {
      final XFile? image = await _imagePicker.pickImage(
        source: ImageSource.gallery,
      );
      if (image != null && mounted && !_isUploading) {
        if (kIsWeb) {
          // Web: arbeite mit Bytes, kein dart:io File
          final bytes = await image.readAsBytes();
          if (!mounted || _isUploading) return;
          setState(() {
            _uploadedImages.add(_LocalImage.bytes(bytes, name: image.name));
          });
        } else {
          // Mobile/Desktop: wie bisher mit File arbeiten
          setState(() {
            _uploadedImages.add(_LocalImage.file(File(image.path)));
          });
        }
      }
    } catch (_) {
      if (mounted) _showErrorSnackBar(_t('campaignLook.imageError'));
    }
  }

  Future<void> _pickVideo() async {
    try {
      final XFile? video = await _imagePicker.pickVideo(
        source: ImageSource.gallery,
      );
      if (video != null && mounted && !_isUploading) {
        setState(() {
          _uploadedVideos.add(video);
        });
      }
    } catch (_) {
      if (mounted) {
        _showErrorSnackBar(_t('avatars.details.localVideoLoadFailed'));
      }
    }
  }

  Future<void> _pickTextFile() async {
    try {
      FilePickerResult? result = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['txt', 'docx', 'pdf'],
      );

      if (result != null && mounted && !_isUploading) {
        setState(() {
          _uploadedTextFiles.add(result.xFiles.single);
        });
      }
    } catch (_) {
      if (mounted) _showErrorSnackBar(_t('gallery.bundle.unavailable'));
    }
  }

  void _showTextInput() {
    showDialog(
      context: context,
      builder: (context) => AlertDialog(
        scrollable: true,
        title: Text(
          context.watch<LocalizationService>().t('campaignLook.text'),
        ),
        content: SizedBox(
          width: double.maxFinite,
          child: CustomTextField(
            label: '',
            controller: _textController,
            hintText: context.watch<LocalizationService>().t(
              'avatars.details.freeTextHint',
            ),
            maxLines: 5,
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            style: TextButton.styleFrom(foregroundColor: Colors.white70),
            child: Text(
              context.watch<LocalizationService>().t('buttons.cancel'),
            ),
          ),
          ElevatedButton(
            onPressed: () {
              if (!mounted || currentOwnerLogin() != _owner) {
                Navigator.pop(context);
                return;
              }
              if (_textController.text.isNotEmpty) {
                setState(() {
                  _writtenTexts.add(_textController.text);
                  _textController.clear();
                });
                Navigator.pop(context);
              }
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.white,
              foregroundColor: Colors.white,
              shadowColor: Colors.transparent,
              padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
            child: ShaderMask(
              shaderCallback: (bounds) => const LinearGradient(
                colors: [AppColors.magenta, AppColors.lightBlue],
              ).createShader(bounds),
              child: Text(
                context.watch<LocalizationService>().t(
                  'avatars.details.confirmApply',
                ),
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _uploadAndContinue() async {
    if (_isUploading) return;
    final loc = context.read<LocalizationService>();
    final owner = _owner, selected = _selectedAvatarImageIndex;
    if (owner == null ||
        owner != currentOwnerLogin() ||
        selected == null ||
        selected >= _uploadedImages.length) {
      _showErrorSnackBar(loc.t('avatars.details.saveFailed'));
      return;
    }
    final firstName = _firstName.text.trim();
    if (firstName.isEmpty) {
      _showErrorSnackBar(loc.t('avatars.details.firstNameRequired'));
      return;
    }
    setState(() {
      _isUploading = true;
      _uploadProgress = 0.0;
    });
    final total =
        _uploadedImages.length +
        _uploadedVideos.length +
        _uploadedTextFiles.length;
    bool current() => mounted && owner == currentOwnerLogin();
    Future<String> save(
      Object item,
      String folder,
      String name,
      Future<String?> Function(String) send,
    ) async {
      if (!current()) throw StateError('Owner changed');
      final path = _paths.putIfAbsent(item, () {
        final id = FirebaseFirestore.instance.collection('avatars').doc().id;
        return 'users/${owner.uid}/uploads/$folder/${id}_${name.split('/').last}';
      });
      final url = _confirmed[item] ?? await send(path);
      if (!current() || url == null || url.isEmpty) {
        throw StateError('Upload incomplete');
      }
      _confirmed[item] = url;
      setState(() => _uploadProgress = _confirmed.length / total);
      return url;
    }

    try {
      final images = <String>[], videos = <String>[], texts = <String>[];
      // Stop on any failed item. Preserve the exact selection and only retry
      // missing uploads on the next press, including after a lost response.
      for (final image in _uploadedImages) {
        images.add(
          await save(
            image,
            'images',
            image.name ?? image.file!.uri.pathSegments.last,
            (path) => image.file != null
                ? FirebaseStorageService.uploadImage(
                    image.file!,
                    customPath: path,
                  )
                : FirebaseStorageService.uploadImageBytes(
                    image.bytes!,
                    customPath: path,
                  ),
          ),
        );
      }
      for (final video in _uploadedVideos) {
        videos.add(
          await save(video, 'videos', video.name, (path) async {
            if (!kIsWeb) {
              return FirebaseStorageService.uploadVideo(
                File(video.path),
                customPath: path,
              );
            }
            final bytes = await video.readAsBytes();
            if (!current()) throw StateError('Owner changed');
            return FirebaseStorageService.uploadVideoBytes(
              bytes,
              customPath: path,
            );
          }),
        );
      }
      for (final text in _uploadedTextFiles) {
        texts.add(
          await save(text, 'texts', text.name, (path) async {
            if (!kIsWeb) {
              return FirebaseStorageService.uploadTextFile(
                File(text.path),
                customPath: path,
              );
            }
            final bytes = await text.readAsBytes();
            if (!current()) throw StateError('Owner changed');
            return FirebaseStorageService.uploadTextBytes(
              bytes,
              customPath: path,
            );
          }),
        );
      }
      if (!current()) return;
      final avatar = await AvatarService().createAvatar(
        firstName: firstName,
        writtenTexts: List.of(_writtenTexts),
        uploaded: (
          owner: owner,
          images: images,
          videos: videos,
          texts: texts,
          hero: images[selected],
        ),
      );
      if (!mounted || !current()) return;
      if (avatar == null) throw StateError('Avatar not saved');
      Navigator.pushReplacementNamed(
        context,
        '/avatar-details',
        arguments: avatar,
      );
    } on AvatarGuideInProgress {
      if (current()) _showErrorSnackBar(loc.t('avatars.setup.creationBlocked'));
    } catch (_) {
      if (current()) _showErrorSnackBar(loc.t('avatars.details.saveFailed'));
    } finally {
      if (mounted) setState(() => _isUploading = false);
    }
  }

  void _showErrorSnackBar(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  void dispose() {
    _firstName.dispose();
    _textController.dispose();
    super.dispose();
  }
}
