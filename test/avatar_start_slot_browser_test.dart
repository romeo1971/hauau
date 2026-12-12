@TestOn('browser')
library;

import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:sunriza26/web/avatar_start_slot_web.dart';
import 'package:web/web.dart' as web;

void main() {
  for (final removeCover in [false, true]) {
    test(
      'a laid-out slot is released once when its startup cover ${removeCover ? 'is removed' : 'hands off'}',
      () async {
        final cover = web.HTMLDivElement()..id = 'home-start';
        final control = web.HTMLButtonElement();
        cover.appendChild(control);
        final slot = web.HTMLDivElement()..style.height = '56px';
        web.document.body!
          ..appendChild(cover)
          ..appendChild(slot);
        addTearDown(() {
          slot.remove();
          cover.remove();
        });
        final attached = Completer<void>();
        var calls = 0;
        final cancel = onAvatarSlotReady(slot, control, () {
          calls++;
          slot.appendChild(control);
          attached.complete();
        });
        addTearDown(cancel);
        expect(control.parentElement, cover);
        if (removeCover) {
          cover.remove();
        } else {
          handoffAvatarStart(cover);
        }
        await attached.future.timeout(const Duration(seconds: 2));
        handoffAvatarStart(cover);
        expect(control.parentElement, slot);
        expect(calls, 1);
      },
    );
  }
}
