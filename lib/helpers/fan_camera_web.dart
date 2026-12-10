import 'dart:async';
import 'dart:html' as html;
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';

Future<XFile?> captureFanVideo(BuildContext context, Duration limit) =>
    showDialog<XFile>(context: context, builder: (_) => _Camera(limit));

class _Camera extends StatefulWidget {
  const _Camera(this.limit);
  final Duration limit;
  @override
  State<_Camera> createState() => _CameraState();
}

class _CameraState extends State<_Camera> with WidgetsBindingObserver {
  html.MediaStream? stream;
  html.MediaRecorder? recorder;
  Timer? deadline;
  bool recording = false, finishing = false;
  Object? error;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  Future<void> preview(Object element) async {
    final video = element as html.VideoElement;
    video
      ..muted = true
      ..autoplay = true
      ..setAttribute('playsinline', '')
      ..style.objectFit = 'contain';
    try {
      final acquired = await html.window.navigator.mediaDevices!.getUserMedia({
        'audio': true,
        'video': {'facingMode': 'user', 'aspectRatio': 9 / 16},
      });
      if (!mounted) {
        for (final track in acquired.getTracks()) {
          track.stop();
        }
        return;
      }
      stream = acquired;
      video.srcObject = acquired;
      await video.play();
      if (mounted) setState(() {});
    } catch (e) {
      if (mounted) setState(() => error = e);
    }
  }

  void start() {
    if (stream == null || recording || finishing) return;
    try {
      final rec = recorder = html.MediaRecorder(stream!);
      final chunks = <html.Blob>[];
      rec.addEventListener('dataavailable', (e) {
        final data = (e as html.BlobEvent).data;
        if (data != null) chunks.add(data);
      });
      rec.addEventListener('stop', (_) async {
        if (!mounted) return;
        try {
          final reader = html.FileReader(), loaded = reader.onLoadEnd.first;
          reader.readAsArrayBuffer(html.Blob(chunks, rec.mimeType));
          await loaded;
          if (!mounted) return;
          final bytes = reader.result as Uint8List;
          Navigator.pop(
            context,
            XFile.fromData(
              bytes,
              name: (rec.mimeType ?? '').contains('mp4')
                  ? 'fan.mp4'
                  : 'fan.webm',
              mimeType: rec.mimeType,
            ),
          );
        } catch (e) {
          if (mounted) setState(() => error = e);
        }
      });
      rec.start();
      setState(() => recording = true);
      deadline = Timer(widget.limit, stop);
    } catch (e) {
      if (mounted) setState(() => error = e);
    }
  }

  void stop() {
    if (!recording || finishing) return;
    deadline?.cancel();
    setState(() => finishing = true);
    recorder?.stop();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.hidden ||
        state == AppLifecycleState.paused) {
      Navigator.maybePop(context);
    }
  }

  @override
  void dispose() {
    deadline?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    if (recorder?.state == 'recording') recorder?.stop();
    for (final t in stream?.getTracks() ?? <html.MediaStreamTrack>[]) {
      t.stop();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    return AlertDialog(
      title: Text(loc.t('gallery.source.camera')),
      content: AspectRatio(
        aspectRatio: 9 / 16,
        child: error != null
            ? Text('$error')
            : HtmlElementView.fromTagName(
                tagName: 'video',
                onElementCreated: preview,
              ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(loc.t('buttons.cancel')),
        ),
        IconButton(
          tooltip: loc.t('gallery.menu.video'),
          onPressed: stream == null || error != null || finishing
              ? null
              : recording
              ? stop
              : start,
          icon: Icon(recording ? Icons.stop : Icons.fiber_manual_record),
        ),
      ],
    );
  }
}
