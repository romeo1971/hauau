import 'dart:convert';
import 'dart:io';
import 'package:sunriza26/models/hauau_legal_text.dart';

const pages = {
  'terms': HauauLegalText.terms,
  'privacy': HauauLegalText.privacy,
  'imprint': HauauLegalText.imprint,
};
const escape = HtmlEscape(HtmlEscapeMode.element);

String article(String source) {
  final sections = source.split('\n\n');
  final out = StringBuffer('<h1>${escape.convert(sections.first)}</h1>\n');
  for (final section in sections.skip(1)) {
    final lines = section.split('\n');
    if (lines.length > 1) {
      out.writeln('<h2>${escape.convert(lines.removeAt(0))}</h2>');
    }
    for (final line in lines) {
      out.writeln('<p>${escape.convert(line)}</p>');
    }
  }
  return out.toString();
}

Future<void> main() async {
  await File(
    'functions/purchase-terms.txt',
  ).writeAsString(HauauLegalText.terms);
  const footer =
      '<nav><a href="/terms.html">AGB</a> · <a href="/privacy.html">Datenschutz</a> · <a href="/imprint.html">Impressum</a> · <a href="/vertrag.html?aktion=kuendigen">Verträge hier kündigen</a> · <a href="/vertrag.html?aktion=widerrufen">Vertrag widerrufen</a></nav>';
  for (final entry in pages.entries) {
    final content = article(entry.value);
    await File('assets/legal/${entry.key}.html').writeAsString(content);
    final title = escape.convert(entry.value.split('\n').first);
    final html =
        '''<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>$title</title><style>
body{font:1rem/1.6 system-ui,sans-serif;color:#222;background:#f7f7f8;margin:0}
main{max-width:860px;margin:2rem auto;padding:clamp(1rem,4vw,3rem);background:#fff}
h1,h2{line-height:1.25}h2{margin-top:2rem}nav{margin-top:2rem}a{color:#403d85}
</style></head><body><main>$content$footer</main></body></html>
''';
    await File('web/${entry.key}.html').writeAsString(html);
    if (entry.key == 'imprint') {
      await File('web/impressum.html').writeAsString(html);
    }
  }
}
