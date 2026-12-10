import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:font_awesome_flutter/font_awesome_flutter.dart';
import 'package:http/http.dart' as http;

class TikTokPostGrid extends StatefulWidget {
  final List<String> urls;
  final void Function(int index) onSelect;
  const TikTokPostGrid({super.key, required this.urls, required this.onSelect});
  @override
  State<TikTokPostGrid> createState() => _TikTokPostGridState();
}

class _TikTokPostGridState extends State<TikTokPostGrid> {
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

  Future<void> _loadThumb(String url) async {
    if (_thumbByUrl.containsKey(url)) return;
    try {
      final o = await http.get(
        Uri.parse(
          'https://www.tiktok.com/oembed?url=${Uri.encodeComponent(url)}',
        ),
        headers: {'User-Agent': _ua, 'Accept': 'application/json'},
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
                        FontAwesomeIcons.tiktok,
                        color: Colors.white54,
                        size: 28,
                      ),
                    )
                  : Image.network(
                      thumb,
                      fit: BoxFit.cover,
                      headers: const {
                        'User-Agent': _ua,
                        'Referer': 'https://www.tiktok.com/',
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
