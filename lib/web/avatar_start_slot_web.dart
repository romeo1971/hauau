import 'dart:js_interop';
import 'package:web/web.dart' as web;

/// Move a startup control only when both the destination is laid out and
/// Flutter is uncovering it. Moving an iframe earlier leaves a hole in the cover.
void Function() onAvatarSlotReady(
  web.HTMLElement slot,
  web.Element element,
  void Function() attach,
) {
  final cover = element.closest('#home-start,#private-gallery-start');
  late final web.ResizeObserver layout;
  late final JSFunction handoff;
  var finished = false;
  void stop() {
    finished = true;
    layout.disconnect();
    cover?.removeEventListener('hauau-avatar-handoff', handoff);
  }

  void check() {
    if (finished || !slot.isConnected || slot.clientHeight == 0) return;
    if (cover?.isConnected == true && !cover!.hasAttribute('data-handoff')) {
      return;
    }
    stop();
    attach();
  }

  handoff = ((web.Event _) => check()).toJS;
  layout = web.ResizeObserver(check.toJS)..observe(slot);
  cover?.addEventListener('hauau-avatar-handoff', handoff);
  check();
  return stop;
}

void handoffAvatarStart(web.Element cover) {
  if (cover.hasAttribute('data-handoff')) return;
  cover.setAttribute('data-handoff', '');
  cover.dispatchEvent(web.Event('hauau-avatar-handoff'));
}
