import 'dart:convert';
import 'dart:io';
import 'package:sunriza26/models/hauau_legal_text.dart';

const pages = {
  'terms': HauauLegalText.terms,
  'privacy': HauauLegalText.privacy,
  'imprint': HauauLegalText.imprint,
};
const escape = HtmlEscape(HtmlEscapeMode.element);

String article(String source, Map<String, dynamic> labels) {
  String line(String tag, String text) {
    if (HauauLegalText.retentionKeys.contains(text)) {
      return '<$tag data-copy="$text">${escape.convert(labels[text] as String)}</$tag>';
    }
    return '<$tag>${escape.convert(text)}</$tag>';
  }

  final sections = source.split('\n\n');
  final out = StringBuffer('<h1>${escape.convert(sections.first)}</h1>\n');
  for (final section in sections.skip(1)) {
    final lines = section.split('\n');
    if (lines.length > 1) {
      out.writeln(line('h2', lines.removeAt(0)));
    }
    for (final paragraph in lines) {
      out.writeln(line('p', paragraph));
    }
  }
  return out.toString();
}

Future<void> main(List<String> args) async {
  final privacyOnly = args.contains('--privacy-only');
  if (!privacyOnly) {
    await File(
      'functions/purchase-terms.txt',
    ).writeAsString(HauauLegalText.terms);
  }
  final labels =
      jsonDecode(await File('assets/lang/de.json').readAsString())
          as Map<String, dynamic>;
  const links = {
    '/terms.html': 'campaignShop.terms',
    '/privacy.html': 'campaignShop.privacy',
    '/imprint.html': 'campaignShop.imprint',
    '/vertrag.html?aktion=kuendigen': 'contract.cancelLink',
    '/vertrag.html?aktion=widerrufen': 'contract.withdraw',
  };
  for (final entry in pages.entries) {
    final privacy = entry.key == 'privacy';
    if (privacyOnly && !privacy) continue;
    final source = privacy
        ? HauauLegalText.withRetention(entry.value, (key) => key)
        : entry.value;
    final content = article(source, labels);
    final footer = links.entries
        .map((link) {
          final fallback = privacy
              ? escape.convert(labels[link.value] as String)
              : '';
          return '<a href="${link.key}" data-copy="${link.value}">$fallback</a>';
        })
        .join(' · ');
    await File('assets/legal/${entry.key}.html').writeAsString(content);
    final title = escape.convert(entry.value.split('\n').first);
    final html =
        '''<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>$title</title><style>
body{font:1rem/1.6 system-ui,sans-serif;color:#222;background:#f7f7f8;margin:0}
main{max-width:860px;margin:2rem auto;padding:clamp(1rem,4vw,3rem);background:#fff}
h1,h2{line-height:1.25}h2{margin-top:2rem}nav{margin-top:2rem}a{color:#403d85}
</style></head><body><main>$content<nav>$footer</nav></main><script type="module" src="/contract-links.js"></script></body></html>
''';
    await File('web/${entry.key}.html').writeAsString(html);
    if (entry.key == 'imprint') {
      await File('web/impressum.html').writeAsString(html);
    }
  }
}
