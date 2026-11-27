import 'package:flutter/material.dart';
import '../../theme/app_theme.dart';

/// Playback for the same audio session in the gallery card and its tag dialog.
class GalleryAudioControls extends StatelessWidget {
  const GalleryAudioControls({
    super.key,
    required this.playing,
    required this.progress,
    required this.onToggle,
    required this.onRestart,
    this.inDialog = false,
  });

  final bool playing;
  final double progress;
  final VoidCallback onToggle;
  final VoidCallback onRestart;
  final bool inDialog;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        GestureDetector(
          onTap: onToggle,
          child: Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              gradient: LinearGradient(
                begin: inDialog ? Alignment.topLeft : Alignment.centerLeft,
                end: inDialog ? Alignment.bottomRight : Alignment.centerRight,
                colors: const [
                  Color(0xFFE91E63),
                  AppColors.lightBlue,
                  Color(0xFF00E5FF),
                ],
                stops: inDialog ? const [0, .6, 1] : null,
              ),
            ),
            child: Icon(
              playing ? Icons.pause : Icons.play_arrow,
              size: inDialog ? 20 : 24,
              color: Colors.white,
            ),
          ),
        ),
        if (playing || progress > 0)
          Padding(
            padding: EdgeInsets.only(left: inDialog ? 12 : 4),
            child: GestureDetector(
              onTap: onRestart,
              child: Container(
                padding: const EdgeInsets.all(6),
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: inDialog
                      ? const Color(0x50000000)
                      : const Color(0x40FFFFFF),
                ),
                child: Icon(
                  Icons.replay,
                  size: 16,
                  color: inDialog ? Colors.white : Colors.white70,
                ),
              ),
            ),
          ),
        if (inDialog) const SizedBox(width: 36),
      ],
    );
  }
}

class GalleryAudioTime extends StatelessWidget {
  const GalleryAudioTime({
    super.key,
    required this.elapsed,
    required this.total,
  });
  final Duration elapsed;
  final Duration total;

  String _time(Duration d) =>
      "${d.inMinutes.toString().padLeft(2, '0')}:${(d.inSeconds % 60).toString().padLeft(2, '0')}";

  @override
  Widget build(BuildContext context) => Text(
    '${_time(elapsed)} / ${_time(total)}',
    textAlign: TextAlign.center,
    style: const TextStyle(
      color: Colors.white70,
      fontSize: 12,
      fontWeight: FontWeight.w500,
    ),
  );
}
