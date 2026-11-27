import 'owner_storage.dart';
import 'dart:io';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:path/path.dart' as path;
import 'gallery_media_upload.dart';

class FirebaseStorageService {
  static final FirebaseStorage _storage = FirebaseStorage.instance;
  static final FirebaseAuth _auth = FirebaseAuth.instance;

  static Future<TaskSnapshot> finishUpload(
    UploadTask task,
    void Function(double)? onProgress, {
    int? expectedBytes,
  }) async {
    if (onProgress == null) return await task;
    final subscription = task.snapshotEvents.listen((snapshot) {
      final total = snapshot.totalBytes > 0
          ? snapshot.totalBytes
          : expectedBytes ?? 0;
      if (total > 0) {
        onProgress((snapshot.bytesTransferred / total).clamp(0.0, 1.0));
      }
    }, onError: (Object _) {}); // The awaited task reports the upload error.
    try {
      return await task;
    } finally {
      await subscription.cancel();
    }
  }

  static String videoContentType(String filePath) =>
      switch (path.extension(filePath).toLowerCase()) {
        '.mov' => 'video/quicktime',
        '.m4v' => 'video/x-m4v',
        '.webm' => 'video/webm',
        '.mkv' => 'video/x-matroska',
        '.avi' => 'video/x-msvideo',
        '.mpg' || '.mpeg' => 'video/mpeg',
        '.3gp' => 'video/3gpp',
        _ => 'video/mp4',
      };

  /// Upload ein Bild zu Firebase Storage
  static Future<String?> uploadImage(
    File imageFile, {
    String? customPath,
  }) async {
    try {
      debugPrint('📤 uploadImage START: ${imageFile.path}');

      final user = _auth.currentUser;
      if (user == null) {
        debugPrint('❌ uploadImage FEHLER: Benutzer nicht angemeldet');
        throw Exception('Benutzer nicht angemeldet');
      }
      debugPrint('✅ User authenticated: ${user.uid}');

      // Prüfe ob Datei existiert
      if (!await imageFile.exists()) {
        debugPrint(
          '❌ uploadImage FEHLER: Datei existiert nicht: ${imageFile.path}',
        );
        throw Exception('Bild-Datei nicht gefunden');
      }
      final fileSize = await imageFile.length();
      debugPrint('✅ Bild-Datei gefunden: ${fileSize / 1024} KB');

      final fileName = path.basename(imageFile.path);
      final timestamp = DateTime.now().millisecondsSinceEpoch;
      // WARNUNG: Fallback-Pfad ohne avatarId - nur für Legacy-Zwecke
      final filePath =
          customPath ??
          'users/${user.uid}/uploads/images/${timestamp}_$fileName';
      debugPrint('📁 Upload-Pfad: $filePath');

      final ref = _storage.ref().child(filePath);
      debugPrint('⏳ Starte Firebase Upload...');
      final uploadTask = ref.putFile(
        imageFile,
        await ref.reserveStorage(
          fileSize,
          SettableMetadata(contentType: GalleryMediaUpload.imageMime(filePath)),
        ),
      );

      final snapshot = await uploadTask;
      debugPrint('✅ Upload abgeschlossen, hole Download-URL...');

      final downloadUrl = await snapshot.ref.getDownloadURL();
      return downloadUrl;
    } catch (e, stack) {
      debugPrint('❌ FEHLER beim Upload des Bildes: $e');
      debugPrint('Stack: $stack');
      return null;
    }
  }

  /// Upload ein Bild aus Bytes (z.B. Flutter Web / FilePicker)
  static Future<String?> uploadImageBytes(
    Uint8List bytes, {
    String fileName = 'image.jpg',
    String? customPath,
    String? revisionId,
    void Function(double progress)? onProgress,
  }) async {
    try {
      debugPrint(
        '📤 uploadImageBytes START (size=${bytes.lengthInBytes} bytes)',
      );

      final user = _auth.currentUser;
      if (user == null) {
        debugPrint('❌ uploadImageBytes FEHLER: Benutzer nicht angemeldet');
        throw Exception('Benutzer nicht angemeldet');
      }
      debugPrint('✅ User authenticated: ${user.uid}');

      final timestamp = DateTime.now().millisecondsSinceEpoch;
      final sanitizedName = fileName.isEmpty ? 'image.jpg' : fileName;
      final filePath =
          customPath ??
          'users/${user.uid}/uploads/images/${timestamp}_$sanitizedName';
      debugPrint('📁 Upload-Pfad (Bytes): $filePath');

      final ref = _storage.ref().child(filePath);

      final uploadTask = ref.putData(
        bytes,
        await ref.reserveStorage(
          bytes.length,
          SettableMetadata(
            contentType: GalleryMediaUpload.imageMime(filePath),
            customMetadata: revisionId == null
                ? null
                : {'mediaRevision': revisionId},
          ),
        ),
      );

      final snapshot = await finishUpload(uploadTask, onProgress);
      debugPrint(
        '✅ uploadImageBytes Upload abgeschlossen, hole Download-URL...',
      );

      final downloadUrl = await snapshot.ref.getDownloadURL();
      return downloadUrl;
    } catch (e, stack) {
      debugPrint('❌ FEHLER beim Upload (Bytes): $e');
      debugPrint('Stack (Bytes): $stack');
      return null;
    }
  }

  static String pathFromUrl(String url) {
    final uri = Uri.tryParse(url);
    if (uri == null) return '';
    final bucket = _storage.ref().bucket;
    final parts = uri.pathSegments;
    if (uri.scheme == 'gs' && uri.host == bucket) return parts.join('/');
    if (uri.scheme == 'https' &&
        uri.host == 'storage.googleapis.com' &&
        parts.length > 1 &&
        parts.first == bucket) {
      return parts.skip(1).join('/');
    }
    final emulator =
        uri.scheme == 'http' &&
        {'localhost', '127.0.0.1', '10.0.2.2', '::1'}.contains(uri.host);
    if ((emulator ||
            (uri.scheme == 'https' &&
                uri.host == 'firebasestorage.googleapis.com')) &&
        parts.length >= 5 &&
        parts[0] == 'v0' &&
        parts[1] == 'b' &&
        parts[2] == bucket &&
        parts[3] == 'o') {
      return parts.skip(4).join('/');
    }
    try {
      final ref = _storage.refFromURL(url);
      return ref.bucket == bucket ? ref.fullPath : '';
    } catch (_) {
      return '';
    }
  }

  static bool sameObject(String? first, String second) {
    if (first == null || first.isEmpty) return false;
    if (first == second) return true;
    final path = pathFromUrl(first);
    return path.isNotEmpty && path == pathFromUrl(second);
  }

  /// Upload ein Video zu Firebase Storage (File-basiert – für Mobile/Desktop)
  static Future<String?> uploadVideo(
    File videoFile, {
    String? customPath,
    void Function(double progress)? onProgress,
  }) async {
    try {
      debugPrint('📤 uploadVideo START: ${videoFile.path}');

      final user = _auth.currentUser;
      if (user == null) {
        debugPrint('❌ uploadVideo FEHLER: Benutzer nicht angemeldet');
        throw Exception('Benutzer nicht angemeldet');
      }
      debugPrint('✅ User authenticated: ${user.uid}');

      // Prüfe ob Datei existiert
      if (!await videoFile.exists()) {
        debugPrint(
          '❌ uploadVideo FEHLER: Datei existiert nicht: ${videoFile.path}',
        );
        throw Exception('Video-Datei nicht gefunden');
      }
      final fileSize = await videoFile.length();
      debugPrint('✅ Video-Datei gefunden: ${fileSize / 1024 / 1024} MB');

      final fileName = path.basename(videoFile.path);
      final timestamp = DateTime.now().millisecondsSinceEpoch;
      // WARNUNG: Fallback-Pfad ohne avatarId - nur für Legacy-Zwecke
      final filePath =
          customPath ??
          'users/${user.uid}/uploads/videos/${timestamp}_$fileName';
      debugPrint('📁 Upload-Pfad: $filePath');

      final ref = _storage.ref().child(filePath);
      // Content-Type setzen, wichtig für mp4-Abspielbarkeit
      final contentType = videoContentType(filePath);

      debugPrint('⏳ Starte Firebase Upload...');
      final uploadTask = ref.putFile(
        videoFile,
        await ref.reserveStorage(
          await videoFile.length(),
          SettableMetadata(contentType: contentType),
        ),
      );

      final snapshot = await finishUpload(uploadTask, onProgress);
      debugPrint('✅ Upload abgeschlossen, hole Download-URL...');

      final downloadUrl = await snapshot.ref.getDownloadURL();
      return downloadUrl;
    } catch (e, stack) {
      debugPrint('❌ FEHLER beim Upload des Videos: $e');
      debugPrint('Stack: $stack');
      return null;
    }
  }

  /// Upload Video aus Bytes (z.B. Flutter Web / FilePicker)
  static Future<String?> uploadVideoBytes(
    Uint8List bytes, {
    String fileName = 'video.mp4',
    String? customPath,
    String? revisionId,
    void Function(double progress)? onProgress,
  }) async {
    try {
      debugPrint(
        '📤 uploadVideoBytes START (size=${bytes.lengthInBytes} bytes, name=$fileName)',
      );

      final user = _auth.currentUser;
      if (user == null) {
        debugPrint('❌ uploadVideoBytes FEHLER: Benutzer nicht angemeldet');
        throw Exception('Benutzer nicht angemeldet');
      }
      debugPrint('✅ User authenticated: ${user.uid}');

      final timestamp = DateTime.now().millisecondsSinceEpoch;
      final sanitizedName = fileName.isEmpty ? 'video.mp4' : fileName;
      final filePath =
          customPath ??
          'users/${user.uid}/uploads/videos/${timestamp}_$sanitizedName';
      debugPrint('📁 Upload-Pfad (Bytes): $filePath');

      final ref = _storage.ref().child(filePath);

      // Content-Type anhand Dateiendung setzen
      final contentType = videoContentType(filePath);

      final uploadTask = ref.putData(
        bytes,
        await ref.reserveStorage(
          bytes.length,
          SettableMetadata(
            contentType: contentType,
            customMetadata: revisionId == null
                ? null
                : {'mediaRevision': revisionId},
          ),
        ),
      );

      final snapshot = await finishUpload(uploadTask, onProgress);
      debugPrint(
        '✅ uploadVideoBytes Upload abgeschlossen, hole Download-URL...',
      );

      final downloadUrl = await snapshot.ref.getDownloadURL();
      return downloadUrl;
    } catch (e, stack) {
      debugPrint('❌ FEHLER beim Upload des Videos (Bytes): $e');
      debugPrint('Stack (Bytes): $stack');
      return null;
    }
  }

  static const voiceSampleExtensions = [
    'mp3',
    'm4a',
    'wav',
    'aac',
    'ogg',
    'flac',
    'webm',
  ];

  static String audioContentType(String fileName) =>
      switch (path.extension(fileName).toLowerCase()) {
        '.m4a' => 'audio/mp4',
        '.wav' => 'audio/wav',
        '.aac' => 'audio/aac',
        '.ogg' => 'audio/ogg',
        '.flac' => 'audio/flac',
        '.webm' => 'audio/webm',
        _ => 'audio/mpeg',
      };

  /// Upload eine Audiodatei zu Firebase Storage
  static Future<String?> uploadAudio(
    File audioFile, {
    String? customPath,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null) throw Exception('Benutzer nicht angemeldet');

      final fileName = path.basename(audioFile.path);
      final timestamp = DateTime.now().millisecondsSinceEpoch;
      // WARNUNG: Fallback-Pfad ohne avatarId - nur für Legacy-Zwecke
      final filePath =
          customPath ??
          'users/${user.uid}/uploads/audio/${timestamp}_$fileName';

      // Content-Type anhand der Dateiendung setzen
      final contentType = audioContentType(audioFile.path);
      final ref = _storage.ref().child(filePath);
      final uploadTask = ref.putFile(
        audioFile,
        await ref.reserveStorage(
          await audioFile.length(),
          SettableMetadata(contentType: contentType),
        ),
      );

      final snapshot = await uploadTask;
      final downloadUrl = await snapshot.ref.getDownloadURL();

      return downloadUrl;
    } catch (e) {
      debugPrint('Fehler beim Upload der Audiodatei: $e');
      return null;
    }
  }

  /// Upload Audiodatei aus Bytes (z.B. Flutter Web / FilePicker)
  static Future<String?> uploadAudioBytes(
    Uint8List bytes, {
    String fileName = 'audio.mp3',
    String? customPath,
    void Function(double progress)? onProgress,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null) throw Exception('Benutzer nicht angemeldet');

      final timestamp = DateTime.now().millisecondsSinceEpoch;
      final sanitizedName = fileName.isEmpty ? 'audio.mp3' : fileName;
      final filePath =
          customPath ??
          'users/${user.uid}/uploads/audio/${timestamp}_$sanitizedName';

      final ref = _storage.ref().child(filePath);

      // Content-Type anhand Dateiendung setzen
      final contentType = audioContentType(filePath);
      final uploadTask = ref.putData(
        bytes,
        await ref.reserveStorage(
          bytes.length,
          SettableMetadata(contentType: contentType),
        ),
      );

      final snapshot = await finishUpload(
        uploadTask,
        onProgress,
        expectedBytes: bytes.length,
      );
      final downloadUrl = await snapshot.ref.getDownloadURL();

      return downloadUrl;
    } catch (e) {
      debugPrint('Fehler beim Upload der Audiodatei (Bytes): $e');
      return null;
    }
  }

  /// Upload eine Textdatei zu Firebase Storage
  static Future<String?> uploadTextFile(
    File textFile, {
    String? customPath,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null) throw Exception('Benutzer nicht angemeldet');

      final fileName = path.basename(textFile.path);
      final timestamp = DateTime.now().millisecondsSinceEpoch;
      // WARNUNG: Fallback-Pfad ohne avatarId - nur für Legacy-Zwecke
      final filePath =
          customPath ??
          'users/${user.uid}/uploads/texts/${timestamp}_$fileName';

      final ref = _storage.ref().child(filePath);
      final uploadTask = ref.putFile(
        textFile,
        await ref.reserveStorage(
          await textFile.length(),
          SettableMetadata(contentType: 'text/plain'),
        ),
      );

      final snapshot = await uploadTask;
      final downloadUrl = await snapshot.ref.getDownloadURL();

      return downloadUrl;
    } catch (e) {
      debugPrint('Textdatei-Upload fehlgeschlagen');
      return null;
    }
  }

  /// Upload Textinhalt aus Bytes (z.B. Flutter Web / FilePicker)
  static Future<String?> uploadTextBytes(
    Uint8List bytes, {
    String? customPath,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null) throw Exception('Benutzer nicht angemeldet');

      final timestamp = DateTime.now().millisecondsSinceEpoch;
      final filePath =
          customPath ?? 'users/${user.uid}/uploads/texts/${timestamp}_text.txt';

      final ref = _storage.ref().child(filePath);
      final uploadTask = ref.putData(
        bytes,
        await ref.reserveStorage(
          bytes.length,
          SettableMetadata(contentType: 'text/plain'),
        ),
      );

      final snapshot = await uploadTask;
      final downloadUrl = await snapshot.ref.getDownloadURL();

      return downloadUrl;
    } catch (e) {
      debugPrint('Textdatei-Upload fehlgeschlagen');
      return null;
    }
  }

  /// Upload mehrere Bilder gleichzeitig
  static Future<List<String>> uploadMultipleImages(
    List<File> imageFiles,
  ) async {
    final List<String> downloadUrls = [];

    for (final imageFile in imageFiles) {
      final url = await uploadImage(imageFile);
      if (url != null) {
        downloadUrls.add(url);
      }
    }
    debugPrint('uploadMultipleImages count=${downloadUrls.length}');
    return downloadUrls;
  }

  /// Upload mehrere Bilder aus Bytes (für Web)
  static Future<List<String>> uploadMultipleImagesBytes(
    List<Uint8List> imageBytes, {
    List<String>? fileNames,
  }) async {
    final List<String> downloadUrls = [];

    for (int i = 0; i < imageBytes.length; i++) {
      final bytes = imageBytes[i];
      final name = (fileNames != null && i < fileNames.length)
          ? fileNames[i]
          : 'image_$i.jpg';
      final url = await uploadImageBytes(bytes, fileName: name);
      if (url != null) {
        downloadUrls.add(url);
      }
    }
    debugPrint('uploadMultipleImagesBytes count=${downloadUrls.length}');
    return downloadUrls;
  }

  /// Upload mehrere Bilder unter einem Avatar-Pfad
  static Future<List<String>> uploadAvatarImages(
    List<File> imageFiles,
    String avatarId,
  ) async {
    final List<String> downloadUrls = [];
    final user = _auth.currentUser;
    if (user == null) return downloadUrls;
    for (int i = 0; i < imageFiles.length; i++) {
      final ts = DateTime.now().millisecondsSinceEpoch;
      final path = 'avatars/$avatarId/images/${ts}_$i.jpg';
      final url = await uploadImage(imageFiles[i], customPath: path);
      if (url != null) downloadUrls.add(url);
    }
    debugPrint('uploadAvatarImages count=${downloadUrls.length}');
    return downloadUrls;
  }

  /// Upload mehrere Videos gleichzeitig
  static Future<List<String>> uploadMultipleVideos(
    List<File> videoFiles,
  ) async {
    final List<String> downloadUrls = [];

    for (final videoFile in videoFiles) {
      final url = await uploadVideo(videoFile);
      if (url != null) {
        downloadUrls.add(url);
      }
    }
    debugPrint('uploadMultipleVideos count=${downloadUrls.length}');
    return downloadUrls;
  }

  /// Upload mehrere Videos unter einem Avatar-Pfad
  static Future<List<String>> uploadAvatarVideos(
    List<File> videoFiles,
    String avatarId,
  ) async {
    final List<String> downloadUrls = [];
    final user = _auth.currentUser;
    if (user == null) return downloadUrls;
    for (int i = 0; i < videoFiles.length; i++) {
      final ts = DateTime.now().millisecondsSinceEpoch;
      final path = 'avatars/$avatarId/videos/${ts}_$i.mp4';
      final url = await uploadVideo(videoFiles[i], customPath: path);
      if (url != null) downloadUrls.add(url);
    }
    debugPrint('uploadAvatarVideos count=${downloadUrls.length}');
    return downloadUrls;
  }

  /// Upload mehrere Textdateien gleichzeitig
  static Future<List<String>> uploadMultipleTextFiles(
    List<File> textFiles,
  ) async {
    final List<String> downloadUrls = [];

    for (final textFile in textFiles) {
      final url = await uploadTextFile(textFile);
      if (url != null) {
        downloadUrls.add(url);
      }
    }
    debugPrint('uploadMultipleTextFiles count=${downloadUrls.length}');
    return downloadUrls;
  }

  /// Upload mehrere Textdateien unter einem Avatar-Pfad
  static Future<List<String>> uploadAvatarTextFiles(
    List<File> textFiles,
    String avatarId,
  ) async {
    final List<String> downloadUrls = [];
    final user = _auth.currentUser;
    if (user == null) return downloadUrls;
    for (int i = 0; i < textFiles.length; i++) {
      final ts = DateTime.now().millisecondsSinceEpoch;
      final path = 'avatars/$avatarId/texts/${ts}_$i.txt';
      final url = await uploadTextFile(textFiles[i], customPath: path);
      if (url != null) downloadUrls.add(url);
    }
    debugPrint('uploadAvatarTextFiles count=${downloadUrls.length}');
    return downloadUrls;
  }

  /// Lösche eine Datei aus Firebase Storage
  static Future<bool> deleteFile(String downloadUrl) async {
    try {
      // Versuche zuerst normale URL
      try {
        final ref = _storage.refFromURL(downloadUrl);
        await ref.delete();
        return true;
      } catch (e) {
        debugPrint('refFromURL fehlgeschlagen, versuche Pfad-Extraktion: $e');
        // Fallback: Extrahiere Pfad aus signierter URL
        // Format: https://storage.googleapis.com/BUCKET/PATH?params
        final path = _extractPathFromSignedUrl(downloadUrl);
        if (path.isNotEmpty) {
          debugPrint('Extrahierter Pfad: $path');
          final ref = _storage.ref().child(path);
          await ref.delete();
          debugPrint('Datei mit Pfad gelöscht: $path');
          return true;
        }
        throw Exception('Konnte Pfad nicht extrahieren');
      }
    } catch (e) {
      debugPrint('Fehler beim Löschen der Datei: $e');
      return false;
    }
  }

  /// Extrahiere Storage-Pfad aus signierter URL
  static String _extractPathFromSignedUrl(String url) {
    try {
      // Format: https://firebasestorage.googleapis.com/v0/b/BUCKET/o/PATH?params
      // Oder: https://storage.googleapis.com/BUCKET/PATH?params
      if (url.contains('/o/')) {
        // Firebase Format: alles nach /o/ ist der Pfad
        final oIndex = url.indexOf('/o/');
        final pathPart = url.substring(oIndex + 3);
        // Entferne Query-Parameter
        final qIndex = pathPart.indexOf('?');
        final path = qIndex > 0 ? pathPart.substring(0, qIndex) : pathPart;
        // URL-decode
        return Uri.decodeComponent(path);
      } else if (url.contains('storage.googleapis.com/')) {
        // Alte Format
        final uri = Uri.parse(url);
        final segments = uri.pathSegments;
        if (segments.length > 1) {
          return segments.sublist(1).join('/');
        }
      }
      return '';
    } catch (e) {
      debugPrint('Fehler beim Extrahieren des Pfads: $e');
      return '';
    }
  }

  /// Lösche alle Dateien mit einem bestimmten Präfix (z.B. thumbs)
  static Future<void> deleteByPrefix(String prefix) async {
    try {
      final ref = _storage.ref().child(prefix);
      final listResult = await ref.listAll();

      // Lösche alle Dateien
      for (final item in listResult.items) {
        await item.delete();
      }

      // Lösche rekursiv alle Unterordner
      for (final folder in listResult.prefixes) {
        await deleteByPrefix(folder.fullPath);
      }
    } catch (e) {
      debugPrint('Fehler beim Löschen mit Präfix $prefix: $e');
    }
  }

  /// Lösche alle Dateien eines Avatars
  static Future<bool> deleteAvatarFiles(String avatarId) async {
    try {
      final ref = _storage.ref().child('avatars/$avatarId');
      final listResult = await ref.listAll();

      for (final item in listResult.items) {
        await item.delete();
      }

      // Lösche auch alle Unterordner
      for (final folder in listResult.prefixes) {
        final folderListResult = await folder.listAll();
        for (final item in folderListResult.items) {
          await item.delete();
        }
      }

      return true;
    } catch (e) {
      debugPrint('Fehler beim Löschen der Avatar-Dateien: $e');
      return false;
    }
  }

  /// Erhalte alle Dateien eines Avatars
  static Future<List<Reference>> getAvatarFiles(String avatarId) async {
    try {
      final ref = _storage.ref().child('avatars/$avatarId');
      final listResult = await ref.listAll();

      final List<Reference> allFiles = [];
      allFiles.addAll(listResult.items);

      // Füge Dateien aus Unterordnern hinzu
      for (final folder in listResult.prefixes) {
        final folderListResult = await folder.listAll();
        allFiles.addAll(folderListResult.items);
      }

      return allFiles;
    } catch (e) {
      debugPrint('Fehler beim Abrufen der Avatar-Dateien: $e');
      return [];
    }
  }

  /// Upload mit Fortschrittsanzeige
  static Future<String?> uploadWithProgress(
    File file,
    String fileType, {
    String? customPath,
    Function(double)? onProgress,
  }) async {
    try {
      final user = _auth.currentUser;
      if (user == null) throw Exception('Benutzer nicht angemeldet');

      final fileName = path.basename(file.path);
      final timestamp = DateTime.now().millisecondsSinceEpoch;
      // WARNUNG: Fallback-Pfad ohne avatarId - nur für Legacy-Zwecke
      final filePath =
          customPath ??
          'users/${user.uid}/uploads/$fileType/${timestamp}_$fileName';

      final ref = _storage.ref().child(filePath);
      final uploadTask = ref.putFile(
        file,
        await ref.reserveStorage(
          await file.length(),
          fileType == 'audio'
              ? SettableMetadata(contentType: audioContentType(filePath))
              : null,
        ),
      );

      // Fortschritt überwachen
      uploadTask.snapshotEvents.listen((snapshot) {
        final progress = snapshot.bytesTransferred / snapshot.totalBytes;
        onProgress?.call(progress);
      });

      final snapshot = await uploadTask;
      final downloadUrl = await snapshot.ref.getDownloadURL();

      return downloadUrl;
    } catch (e) {
      debugPrint('Fehler beim Upload mit Fortschritt: $e');
      return null;
    }
  }
}
