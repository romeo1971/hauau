import 'dart:async';
import 'package:flutter/material.dart';

/// Dismiss only this operation's dialog, including when another route is above it.
Future<T> withMediaDialog<T>(
  BuildContext context,
  WidgetBuilder builder,
  Future<T> Function() operation,
) async {
  final navigator = Navigator.of(context, rootNavigator: true);
  final route = DialogRoute<void>(
    context: context,
    themes: InheritedTheme.capture(from: context, to: navigator.context),
    barrierDismissible: false,
    builder: (context) => PopScope(canPop: false, child: builder(context)),
  );
  unawaited(navigator.push(route));
  try {
    return await operation();
  } finally {
    if (route.isActive) navigator.removeRoute(route);
  }
}
