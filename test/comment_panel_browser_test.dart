@TestOn('browser')
library;

import 'dart:convert';
import 'dart:js_interop';
import 'package:flutter/foundation.dart' show debugPrint;
import 'package:flutter_test/flutter_test.dart';
import 'package:web/web.dart' as web;

void main() {
  test(
    'comments, replies and reports render before the bridge can acknowledge them',
    () async {
      // Flutter's browser runner reserves .html URLs for its test harness.
      // This test support link points at the actual panel asset.
      final response = await web.window
          .fetch('/support/comment_panel.txt'.toJS)
          .toDart;
      expect(response.ok, isTrue);
      final html = (await response.text().toDart).toDart;
      expect(
        html.contains('id="overlayComments"'),
        isTrue,
        reason: html.substring(0, 100),
      );
      final state = <String, dynamic>{
        'panel': 'comments',
        'open': true,
        'visible': true,
        'compose': true,
        'lang': 'de',
        'signedIn': true,
        'initial': 'Autor',
        'heading': 'Avatar',
        'likes': [],
        'rows': <Map>[
          {
            'id': 'root',
            'data': <String, Object?>{
              'displayName': 'Erika',
              'comment': 'Hallo',
              'hearts': 1,
            },
          },
        ],
        'labels': {
          'commentAnonymous': 'Mitglied',
          'commentDeletedUser': 'Benutzer gelöscht',
          'commentAdminNote': 'Hinweis von hauau',
          'commentChooseAvatar': 'Avatar wählen',
          'commentsUnavailable': 'Keine Inhalte verfügbar',
          'retry': 'Erneut laden',
          'commentTextPlaceholderFor': 'Kommentar schreiben · {name}',
          'commentSending': 'Sending',
          'tryAgain': 'Retry',
          'commentSendError': 'Failed',
          'reportSent': 'Reported',
          'reportComment': 'Report',
          'commentReplyAction': 'Reply',
        },
      };
      final messages = <Map>[];
      final frame = web.HTMLIFrameElement()
        ..style.cssText = 'width:340px;height:620px';
      final sub = web.window.onMessage.listen((event) {
        if (event.source == frame.contentWindow && event.data.isA<JSString>()) {
          messages.add(jsonDecode((event.data as JSString).toDart) as Map);
        }
      });
      addTearDown(() {
        sub.cancel();
        frame.remove();
      });
      Future<void> open() async {
        final loaded = frame.onLoad.first;
        frame.srcdoc = html
            .replaceFirst(
              '</head>',
              '<script>window.onerror=(msg,url,line)=>{document.title=msg+" at "+line;}</script>'
                  '<script type="application/json" id="hauau-start-state">${jsonEncode(state)}</script></head>',
            )
            .toJS;
        web.document.body!.appendChild(frame);
        await loaded;
        expect(
          frame.contentDocument!.querySelector('textarea'),
          isNotNull,
          reason: frame.contentDocument!.title,
        );
      }

      Future<void> emit() async {
        frame.contentWindow!.postMessage(jsonEncode(state).toJS, '*'.toJS);
        await Future<void>.delayed(const Duration(milliseconds: 40));
      }

      web.HTMLElement get(String selector) =>
          frame.contentDocument!.querySelector(selector) as web.HTMLElement;
      web.HTMLTextAreaElement input() =>
          get('textarea') as web.HTMLTextAreaElement;
      void type(String text) {
        input()
          ..value = text
          ..dispatchEvent(web.Event('input'));
      }

      bool pressReturn({
        bool shift = false,
        bool composing = false,
        bool repeat = false,
      }) {
        final event = web.KeyboardEvent(
          'keydown',
          web.KeyboardEventInit(
            key: 'Enter',
            bubbles: true,
            cancelable: true,
            shiftKey: shift,
            isComposing: composing,
            repeat: repeat,
          ),
        );
        input().dispatchEvent(event);
        return event.defaultPrevented;
      }

      String content() => get('[data-comments-list]').textContent!;
      await open();
      expect(get('.ig-comment-name').textContent, 'Erika');
      expect(get('.ig-comment-avatar').textContent, 'E');
      state['rows'][0]['data']['displayName'] = null;
      await emit();
      expect(content(), contains('Hallo'));
      expect(content(), isNot(contains('Mitglied')));
      expect(get('.ig-comment-name').textContent, isEmpty);
      expect(get('.ig-comment-avatar').querySelector('svg'), isNotNull);
      expect(content(), isNot(contains('Erneut laden')));
      get('[data-reply-target="root"]').click();
      type('Entwurf');
      expect(get('[data-reply-mention]').textContent, 'Reply');
      state['rows'][0]['data']['displayName'] = 'Mira';
      await emit();
      expect(get('[data-reply-mention]').textContent, '@Mira');
      expect(get('.ig-comment-avatar').textContent, 'M');
      expect(input().value, 'Entwurf');
      get('[data-reply-mention]').click();
      type('');
      state['readError'] = true;
      await emit();
      expect(content(), contains('Keine Inhalte verfügbar'));
      expect(content(), isNot(contains('Erneut laden')));
      expect(get('.ig-comment-name').textContent, 'Mira');
      state['readError'] = false;
      state['rows'][0]['data']['profileName'] = true;
      state['rows'][0]['data']['displayName'] = '';
      await emit();
      expect(get('.ig-comment-name').textContent, 'Mitglied');
      state['rows'][0]['data']['displayName'] = 'Erika';
      await emit();
      expect(get('.ig-comment-name').textContent, 'Erika');
      expect(get('[data-comment-emoji-all]').childElementCount, 0);
      get('[data-comment-emoji-more]').click();
      get('[data-comment-emoji="😀"]').click();
      expect(input().value, '😀');
      type('First');
      expect(pressReturn(shift: true), isFalse);
      expect(pressReturn(composing: true), isFalse);
      expect(pressReturn(repeat: true), isTrue);
      expect(input().value, 'First');
      final timer = Stopwatch()..start();
      expect(pressReturn(), isTrue);
      expect(content(), contains('First'));
      debugPrint(
        'First local DOM update in ${timer.elapsedMicroseconds} µs, no bridge response',
      );
      expect(content(), contains('Sending'));
      expect(input().value, isEmpty);
      get('[data-comments-send]').click();
      get('[data-reply-target="root"]').click();
      type('  ');
      expect(pressReturn(), isTrue);
      expect(get('[data-reply-mention]').textContent, '@Erika');
      type('Second');
      state['initial'] = 'Struppi';
      state['rows'][0]['data']['displayName'] = 'Mira';
      await emit();
      expect(get('[data-input-avatar]').textContent, 'S');
      expect(input().placeholder, 'Kommentar schreiben · Struppi');
      expect(get('[data-reply-mention]').textContent, '@Mira');
      expect(input().value, 'Second');
      state['rows'][0]['data']['displayName'] = 'Erika';
      await emit();
      expect(pressReturn(), isTrue);
      expect(input().value, isEmpty);
      expect(get('[data-replies-of="root"]').hasAttribute('hidden'), isFalse);
      expect(content(), contains('@Erika Second'));
      type('Next draft');
      get('[data-report-comment="root"]').click();
      expect(get('[data-report-comment="root"]').textContent, 'Sending');
      expect(content(), isNot(contains('Reported')));
      timer.reset();
      get('[data-like-comment-id="root"]').click();
      expect(get('.ig-comment-like-count').textContent, '2');
      debugPrint(
        'Heart and count updated in ${timer.elapsedMicroseconds} µs, no bridge response',
      );
      expect(
        get('[data-like-comment-id="root"]').getAttribute('aria-busy'),
        'true',
      );
      expect(
        get('[data-like-comment-id="root"]').getAttribute('aria-pressed'),
        'true',
      );
      get('[data-like-comment-id="root"]').click();
      await Future<void>.delayed(const Duration(milliseconds: 40));
      expect(messages.where((m) => m['action'] == 'heart'), hasLength(1));
      final sent = messages.where((m) => m['action'] == 'comment').toList();
      expect(sent, hasLength(2));
      expect(sent.first['text'], 'First');
      expect(sent.last['text'], 'Second');
      expect(sent.last['root'], 'root');
      expect(sent.last['replyTo'], 'root');
      expect(sent.first['requestId'], isNot(sent.last['requestId']));
      final first = {
        'id': sent.first['requestId'],
        'data': {'comment': 'First', 'status': 'failed'},
      };
      final reply = {
        'id': sent.last['requestId'],
        'data': {
          'parentCommentId': 'root',
          'replyToName': 'Erika',
          'comment': 'Second',
        },
      };
      state['local'] = [first, reply];
      (state['rows'] as List).add(reply);
      state['reports'] = {'root': 'sent'};
      state['commentHearts'] = {
        'root': {'liked': true, 'count': 1, 'saving': true},
      };
      await emit();
      expect(content().split('Second'), hasLength(2));
      expect(content(), contains('Reported'));
      expect(
        get('[data-like-comment-id="root"]').getAttribute('aria-pressed'),
        'true',
      );
      expect(get('.ig-comment-like-count').textContent, '2');
      expect(input().value, 'Next draft');
      final heart = messages.singleWhere((m) => m['action'] == 'heart');
      frame.contentWindow!.postMessage(
        jsonEncode({'request': heart['request']}).toJS,
        '*'.toJS,
      );
      state['likes'] = ['root'];
      state['commentHearts'] = {};
      (state['rows'] as List).first['data']['hearts'] = 2;
      await emit();
      expect(get('.ig-comment-like-count').textContent, '2');
      get('[data-like-comment-id="root"]').click();
      expect(get('.ig-comment-like-count').textContent, '1');
      expect(
        get('[data-like-comment-id="root"]').getAttribute('aria-pressed'),
        'false',
      );
      final replyHeart = '[data-like-comment-id="${reply['id']}"]';
      get(replyHeart).click();
      expect(get('$replyHeart + .ig-comment-like-count').textContent, '1');
      await Future<void>.delayed(const Duration(milliseconds: 40));
      final hearts = messages.where((m) => m['action'] == 'heart').toList();
      expect(hearts.map((m) => m['liked']), [true, false, true]);
      frame.contentWindow!.postMessage(
        jsonEncode({
          'request': hearts[1]['request'],
          'error': 'unavailable',
        }).toJS,
        '*'.toJS,
      );
      state['commentHearts'] = {
        reply['id']: {'liked': true, 'count': 0, 'saving': true},
      };
      await emit();
      expect(get('.ig-comment-like-count').textContent, '2');
      expect(
        get('[data-like-comment-id="root"]').hasAttribute('disabled'),
        isFalse,
      );
      expect(get('$replyHeart + .ig-comment-like-count').textContent, '1');
      expect(input().value, 'Next draft');
      get('[data-retry-comment]').click();
      get('#commentsSheetClose').click();
      await Future<void>.delayed(const Duration(milliseconds: 40));
      expect(
        messages.singleWhere((m) => m['action'] == 'retryComment')['requestId'],
        sent.first['requestId'],
      );
      state['view'] = messages.singleWhere(
        (m) => m['action'] == 'close',
      )['view'];
      frame.remove();
      await open();
      expect(input().value, 'Next draft');
      expect(get('[data-replies-of="root"]').hasAttribute('hidden'), isFalse);
      state['visible'] = false;
      await emit();
      expect(get('#commentsSheetBody').textContent, isEmpty);

      // Posting while the initial read is in flight must survive an older
      // empty page, the first acknowledgement and its realtime echo.
      state.addAll({
        'visible': true,
        'view': null,
        'rows': null,
        'local': [],
        'reports': {},
        'commentHearts': {},
      });
      await emit();
      type('First on a new card');
      get('[data-comments-send]').click();
      expect(content(), contains('First on a new card'));
      state['rows'] = [];
      await emit();
      expect(content(), contains('First on a new card'));
      final id = messages.lastWhere(
        (m) => m['action'] == 'comment',
      )['requestId'];
      final row = {
        'id': id,
        'data': {'comment': 'First on a new card'},
      };
      state['local'] = [row];
      await emit();
      expect(content(), isNot(contains('Sending')));
      state['rows'] = [row];
      state['local'] = [];
      await emit();
      expect(content().split('First on a new card'), hasLength(2));
      // Only intersecting server rows trigger a name lookup. A collapsed
      // reply and rows below the fold are excluded, including after a like.
      final page = <Map>[
        for (var i = 0; i < 30; i++)
          {
            'id': 'post$i',
            'data': {'comment': 'Comment $i', 'displayName': null, 'hearts': 0},
          },
        {
          'id': 'child',
          'data': {
            'comment': 'Reply',
            'parentCommentId': 'post29',
            'replyToName': null,
          },
        },
      ];
      state.addAll({'rows': page, 'nameView': 1, 'discussionVersion': 5});
      Future<void> settle() async {
        await emit();
        await Future<void>.delayed(const Duration(milliseconds: 170));
      }

      List<Map> visible() => messages
          .where((m) => m['action'] == 'visibleComments' && m['version'] == 5)
          .toList();
      await settle();
      expect(visible().last['ids'], contains('post29'));
      expect(visible().last['ids'], isNot(contains('post0')));
      expect(visible().last['ids'], isNot(contains('child')));
      final calls = visible().length;
      page[29]['data']['hearts'] = 1;
      page[29]['data']['displayName'] = 'Mira';
      await settle();
      expect(visible(), hasLength(calls));
      get('[data-toggle-replies="post29"]').click();
      await settle();
      expect(visible().last['ids'], contains('child'));
      expect(content(), isNot(contains('@…')));
      page.last['data'].addAll({'replyToName': 'Mira', 'displayName': 'Eli'});
      await settle();
      expect(get('.is-reply .ig-comment-name').textContent, 'Eli');
      expect(get('.is-reply .ig-comment-text').textContent, '@Mira Reply');
      final list = get('[data-comments-list]');
      list.scrollTop = list.scrollHeight.toDouble();
      await settle();
      expect(visible().last['ids'], contains('post0'));
      expect(visible().last['ids'], isNot(contains('post29')));
      final oldCount = visible().length;
      state['open'] = false;
      await settle();
      expect(visible(), hasLength(oldCount));
      state.addAll({'open': true, 'nameView': 2});
      await settle();
      expect(visible().last['viewId'], 2);
      expect(visible().last['ids'], contains('post0'));
      state['authorChoices'] = [
        {'id': 'first', 'name': 'A'},
        {'id': 'second', 'name': 'B'},
      ];
      state['rows'] = [
        {
          'id': 'retired',
          'data': {
            'comment': 'Original',
            'displayName': 'Previous',
            'authorDeleted': true,
            'adminNote': '<b>Explanation</b>',
          },
        },
        {
          'id': 'existing',
          'data': {
            'parentCommentId': 'retired',
            'comment': 'Earlier reply',
            'displayName': 'Mira',
            'replyToName': 'Previous',
            'replyToDeleted': true,
          },
        },
      ];
      await settle();
      expect(content(), contains('Benutzer gelöscht'));
      final retiredName = get('[data-comment-id="retired"] .ig-comment-name');
      final badge = get('[data-comment-id="retired"] .ig-deleted-user');
      expect(retiredName.textContent, 'Previous');
      expect(badge.textContent, 'Benutzer gelöscht');
      expect(
        get('[data-comment-id="retired"] .ig-comment-avatar').textContent,
        'P',
      );
      final browser = frame.contentWindow!;
      double size(web.HTMLElement element) => double.parse(
        browser.getComputedStyle(element).fontSize.replaceAll('px', ''),
      );
      expect(size(badge), lessThan(size(retiredName)));
      expect(
        get('[data-comment-id="existing"] .ig-mention').textContent,
        '@Previous',
      );
      expect(
        get('[data-comment-id="existing"] .ig-deleted-user').textContent,
        'Benutzer gelöscht',
      );
      expect(content(), contains('Hinweis von hauau'));
      expect(content(), contains('<b>Explanation</b>'));
      expect(content(), contains('Earlier reply'));
      expect(
        frame.contentDocument!.querySelector('[data-reply-target="retired"]'),
        isNull,
      );
      expect(
        frame.contentDocument!.querySelector('[data-report-comment="retired"]'),
        isNull,
      );
      final retiredData = state['rows'][0]['data'];
      retiredData['displayName'] = '';
      await settle();
      expect(
        get('[data-comment-id="retired"] .ig-comment-name').textContent,
        'Benutzer gelöscht',
      );
      expect(
        frame.contentDocument!.querySelector(
          '[data-comment-id="retired"] .ig-deleted-user',
        ),
        isNull,
      );
      retiredData['displayName'] = '<b>Long public name</b>' * 3;
      await settle();
      expect(
        get('[data-comment-id="retired"] .ig-comment-name').textContent,
        retiredData['displayName'],
      );
      for (final width in ['320px', '960px']) {
        frame.style.width = width;
        await settle();
        final row = get('[data-comment-id="retired"]');
        expect(row.scrollWidth, lessThanOrEqualTo(row.clientWidth + 1));
      }
      frame.style.width = '340px';
      retiredData['displayName'] = 'Previous';
      await settle();
      type('Selected author');
      expect(get('[data-comments-send]').hasAttribute('disabled'), isTrue);
      final author = get('[name="authorAvatarId"]') as web.HTMLSelectElement;
      author
        ..value = 'second'
        ..dispatchEvent(web.Event('change'));
      get('#commentsSheetClose').click();
      await Future<void>.delayed(const Duration(milliseconds: 40));
      state['view'] = messages.lastWhere((m) => m['action'] == 'close')['view'];
      final choices = state['authorChoices'];
      state['authorChoices'] = null;
      frame.remove();
      await open();
      expect(input().value, 'Selected author');
      expect(get('[data-comments-send]').hasAttribute('disabled'), isTrue);
      state['authorChoices'] = choices;
      await emit();
      expect(
        (get('[name="authorAvatarId"]') as web.HTMLSelectElement).value,
        'second',
      );
      get('[data-comments-send]').click();
      await emit();
      expect(
        messages.lastWhere((m) => m['action'] == 'comment')['authorAvatarId'],
        'second',
      );
      state.addAll({
        'open': false,
        'panel': null,
        'count': 0,
        'pendingCount': 1,
      });
      await emit();
      expect(get('[data-act=comments] .card-side-count').textContent, '1');
      state['count'] = 1;
      await emit();
      expect(get('[data-act=comments] .card-side-count').textContent, '1');
    },
  );
}
