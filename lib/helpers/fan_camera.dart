import 'package:flutter/widgets.dart';
import 'package:image_picker/image_picker.dart';

Future<XFile?> captureFanVideo(BuildContext context, Duration limit) =>
    ImagePicker().pickVideo(source: ImageSource.camera, maxDuration: limit);
