import 'package:flutter/material.dart';

TextSpan deletedCommentAuthor(
  BuildContext context,
  String? name,
  String label,
) {
  if (name == null || name.isEmpty) return TextSpan(text: label);
  return TextSpan(
    text: name,
    children: [
      TextSpan(text: ' $label', style: Theme.of(context).textTheme.labelSmall),
    ],
  );
}
