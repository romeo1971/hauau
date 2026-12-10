import 'package:flutter/material.dart';

import '../theme/app_theme.dart';

/// Shares the library request across visits, including simultaneous deep links.
class DeferredRoute {
  DeferredRoute(this._loadLibrary, this._builder);

  final Future<void> Function() _loadLibrary;
  final WidgetBuilder _builder;
  Future<void>? _pending;
  bool _loaded = false;

  Future<void> _load() async {
    try {
      await _loadLibrary();
      _loaded = true;
    } finally {
      _pending = null;
    }
  }

  Future<void> _ensureLoaded() => _pending ??= _load();

  // The actual route handles load errors and exposes its normal retry action.
  void preload() {
    if (!_loaded) _ensureLoaded().ignore();
  }

  Widget build(
    BuildContext context, {
    WidgetBuilder? builder,
    Widget? loading,
    bool inline = false,
    VoidCallback? onLoadError,
  }) => _DeferredPage(
    key: ObjectKey(this),
    route: this,
    builder: builder ?? _builder,
    loading: loading,
    inline: inline,
    onLoadError: onLoadError,
  );
}

class _DeferredPage extends StatefulWidget {
  const _DeferredPage({
    super.key,
    required this.route,
    required this.builder,
    this.loading,
    required this.inline,
    this.onLoadError,
  });

  final DeferredRoute route;
  final WidgetBuilder builder;
  final Widget? loading;
  final bool inline;
  final VoidCallback? onLoadError;

  @override
  State<_DeferredPage> createState() => _DeferredPageState();
}

class _DeferredPageState extends State<_DeferredPage> {
  late Future<void>? _loading = widget.route._loaded
      ? null
      : widget.route._ensureLoaded();

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<void>(
      future: _loading,
      builder: (context, snapshot) {
        if (widget.route._loaded) return widget.builder(context);
        if (snapshot.hasError) widget.onLoadError?.call();
        if (!snapshot.hasError && widget.loading != null)
          return widget.loading!;
        final indicator = Center(
          child:
              snapshot.connectionState == ConnectionState.done &&
                  snapshot.hasError
              ? IconButton(
                  tooltip: MaterialLocalizations.of(
                    context,
                  ).refreshIndicatorSemanticLabel,
                  icon: const Icon(Icons.refresh, color: AppColors.lightBlue),
                  onPressed: () {
                    setState(() {
                      _loading = widget.route._ensureLoaded();
                    });
                  },
                )
              : const CircularProgressIndicator(color: AppColors.lightBlue),
        );
        return widget.inline ? indicator : Scaffold(body: indicator);
      },
    );
  }
}
