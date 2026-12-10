import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:font_awesome_flutter/font_awesome_flutter.dart';
import 'package:http/http.dart' as http;

class InstagramPostGrid extends StatefulWidget {
  final List<String> urls;
  final void Function(int index) onSelect;
  const InstagramPostGrid({
    super.key,
    required this.urls,
    required this.onSelect,
  });
  @override
  State<InstagramPostGrid> createState() => _InstagramPostGridState();
}

class _InstagramPostGridState extends State<InstagramPostGrid> {
  static const String _ua =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  final Map<String, String> _thumbByUrl = <String, String>{};

  @override
  void initState() {
    super.initState();
    for (final url in widget.urls) {
      _loadThumb(url);
    }
  }

  String _normalizePermalink(String rawUrl) {
    try {
      final uri = Uri.parse(rawUrl.trim());
      final host = uri.host.toLowerCase();
      if (!host.contains('instagram.com')) return rawUrl.split('?').first;
      final parts = uri.pathSegments;
      final idx = parts.indexWhere((s) => s == 'reel' || s == 'p' || s == 'tv');
      if (idx >= 0 && idx + 1 < parts.length) {
        final kind = parts[idx];
        final id = parts[idx + 1];
        return 'https://www.instagram.com/$kind/$id/';
      }
      final base = rawUrl.split('?').first.split('#').first;
      return base.endsWith('/') ? base : '$base/';
    } catch (_) {
      final base = rawUrl.split('?').first.split('#').first;
      return base.endsWith('/') ? base : '$base/';
    }
  }

  Future<void> _loadThumb(String url) async {
    if (_thumbByUrl.containsKey(url)) return;
    try {
      final normalized = _normalizePermalink(url);
      final o = await http.get(
        Uri.parse(
          'https://www.instagram.com/oembed/?url=${Uri.encodeComponent(normalized)}',
        ),
        headers: {
          'User-Agent': _ua,
          'Accept': 'application/json',
          'Referer': 'https://www.instagram.com/',
        },
      );
      if (o.statusCode == 200) {
        final m = jsonDecode(o.body) as Map<String, dynamic>;
        final thumb = (m['thumbnail_url'] as String?) ?? '';
        if (thumb.isNotEmpty) {
          if (mounted) {
            setState(() {
              _thumbByUrl[url] = thumb;
            });
          }
          return;
        }
      }
    } catch (_) {}
    // Fallback 1: normale Seite scrapen
    try {
      final r = await http.get(
        Uri.parse(url),
        headers: {
          'User-Agent': _ua,
          'Accept': 'text/html',
          'Referer': 'https://www.instagram.com/',
        },
      );
      if (r.statusCode == 200) {
        final html = r.body;
        final regOg = RegExp(
          r'''<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']''',
          caseSensitive: false,
        );
        final regTw = RegExp(
          r'''<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']''',
          caseSensitive: false,
        );
        String img = regOg.firstMatch(html)?.group(1) ?? '';
        if (img.isEmpty) {
          img = regTw.firstMatch(html)?.group(1) ?? '';
        }
        if (img.isNotEmpty && mounted) {
          setState(() {
            _thumbByUrl[url] = img;
          });
          return;
        }
      }
    } catch (_) {}
    // Fallback 2: Embed-Seite scrapen
    try {
      final embedUrl = '${_normalizePermalink(url)}embed';
      final r = await http.get(
        Uri.parse(embedUrl),
        headers: {
          'User-Agent': _ua,
          'Accept': 'text/html',
          'Referer': 'https://www.instagram.com/',
        },
      );
      if (r.statusCode == 200) {
        final html = r.body;
        final regOg = RegExp(
          r'''<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']''',
          caseSensitive: false,
        );
        final regTw = RegExp(
          r'''<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']''',
          caseSensitive: false,
        );
        String img = regOg.firstMatch(html)?.group(1) ?? '';
        if (img.isEmpty) {
          img = regTw.firstMatch(html)?.group(1) ?? '';
        }
        if (img.isNotEmpty && mounted) {
          setState(() {
            _thumbByUrl[url] = img;
          });
          return;
        }
      }
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    return GridView.builder(
      padding: const EdgeInsets.all(12),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 3,
        mainAxisSpacing: 12,
        crossAxisSpacing: 12,
        childAspectRatio: 9 / 16,
      ),
      itemCount: widget.urls.length,
      itemBuilder: (context, index) {
        final url = widget.urls[index];
        final thumb = _thumbByUrl[url];
        return GestureDetector(
          onTap: () => widget.onSelect(index),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: Container(
              color: Colors.white10,
              child: thumb == null
                  ? const Center(
                      child: FaIcon(
                        FontAwesomeIcons.instagram,
                        color: Colors.white54,
                        size: 28,
                      ),
                    )
                  : Image.network(
                      thumb,
                      fit: BoxFit.cover,
                      headers: const {
                        'User-Agent': _ua,
                        'Referer': 'https://www.instagram.com/',
                        'Accept':
                            'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                      },
                    ),
            ),
          ),
        );
      },
    );
  }
}
