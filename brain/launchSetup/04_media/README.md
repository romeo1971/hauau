# 04) Media Upload + CRUD (Storage + Firestore) – Web vs. Native

Dieses Kapitel beschreibt den kompletten Upload/CRUD-Flow in hauau (für Übernahme in ein neues Projekt).

## Bausteine

### 1) Upload (generisch für Training)

- Service: `lib/services/media_upload_service.dart`
- Widget: `lib/widgets/media_upload_widget.dart`

Use-Case: “Veo 3 Training” Uploads (Images/Videos/Multiple Files), inkl. Thumbnail/Metadata.

### 2) Avatar Memories Upload (Avatar-Erstellung)

- Screen: `lib/screens/avatar_upload_memories_screen.dart`

Use-Case: User lädt Bilder/Videos/Textdateien hoch oder schreibt Text; wird in Storage gespeichert und dann für Avatar-Erstellung genutzt.

### 3) Media Gallery (Avatar Media CRUD)

- Screen: `lib/screens/media_gallery_screen.dart`

## Datenmodell & Collections (Firestore)

Quelle: `lib/services/media_service.dart`

- Root: `avatars/<avatarId>/`
- Pro Typ eine Subcollection:
  - `images/<mediaId>`
  - `videos/<mediaId>`
  - `audios/<mediaId>`
  - `documents/<mediaId>`

CRUD über `MediaService`:

```dart
await _mediaSvc.add(avatarId, media);
final all = await _mediaSvc.list(avatarId);
await _mediaSvc.update(avatarId, id, type, aspectRatio: 1.0, tags: ['tag']);
await _mediaSvc.delete(avatarId, id, type);
```

## Storage-Pfade (Firebase Storage)

Typisch (MediaGalleryScreen):

- Bilder: `avatars/<avatarId>/images/<timestamp>.<ext>`
- Videos: `avatars/<avatarId>/videos/<timestamp>.<ext>` (analog)

Upload-Helfer:

- `lib/services/firebase_storage_service.dart` (File + Bytes Varianten)

## Web vs Native: Upload-Strategie (wichtig fürs Porting)

Quelle: `lib/screens/media_gallery_screen.dart`

### Web (kein `dart:io`)

- Bytes-Upload direkt:

```dart
final url = await FirebaseStorageService.uploadImageBytes(
  bytes,
  fileName: originalFileName,
  customPath: storagePath,
);
await _mediaSvc.add(avatarId, AvatarMedia(... url: url ...));
```

### Mobile/Desktop (File + optional Vision/Processing)

- Temporäre Datei schreiben, dann `putFile`:

```dart
final task = await FirebaseStorage.instance.ref().child(storagePath).putFile(file);
final url = await task.ref.getDownloadURL();
```

## Batch-Upload (Queue)

Quelle: `lib/screens/media_gallery_screen.dart`

- `_processUploadQueue()` iteriert über `_uploadQueue` und lädt mehrere Bilder hoch, inkl. optionaler KI-Tags, und schreibt anschließend Firestore-Einträge.

## AvatarUploadMemoriesScreen (Avatar-Erstellung)

Quelle: `lib/screens/avatar_upload_memories_screen.dart`

- 4 Eingangskanäle:
  - Bild (Picker)
  - Video (Picker)
  - Textdatei (Picker)
  - Text schreiben (lokal)
- Speichert Upload-URLs in Listen:
  - `_uploadedImageUrls`, `_uploadedVideoUrls`, `_uploadedTextFileUrls`

## Porting-Checkliste (Media)

1. Services übernehmen: `FirebaseStorageService`, `MediaService`, optional `MediaUploadService`
2. Screens/Widgets übernehmen:
   - `MediaGalleryScreen` (voller CRUD)
   - `AvatarUploadMemoriesScreen` (Avatar-Erstellung Upload)
   - `MediaUploadWidget` (Training Upload UI)
3. Firestore-Regeln/Collections anpassen: `avatars/<avatarId>/*`
4. Web-Branch sicherstellen: `upload*Bytes` (kein File-I/O)

