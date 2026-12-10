import 'dart:async';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:provider/provider.dart';
import '../services/localization_service.dart';
import '../services/circle_service.dart';

class CircleComments extends StatefulWidget {
  const CircleComments({super.key, required this.scope});
  final Map<String, dynamic> scope;
  @override
  State<CircleComments> createState() => _CircleCommentsState();
}

class _CircleCommentsState extends State<CircleComments> {
  final text = TextEditingController();
  final rows = <Map>[];
  String? next, requestId;
  bool busy = false;
  final subscriptions = <StreamSubscription>[];
  bool revoked = false;
  Object? error;
  late final login = FirebaseAuth.instance.currentUser?.uid;
  bool get current =>
      mounted &&
      !revoked &&
      login != null &&
      FirebaseAuth.instance.currentUser?.uid == login;
  void closeAccess() {
    if (!mounted || revoked) return;
    text.clear();
    setState(() {
      revoked = true;
      rows.clear();
      next = null;
    });
  }

  Future<void> run(Future<void> Function() work) async {
    if (busy || !current) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await work();
    } catch (e) {
      if (current) setState(() => error = e);
    } finally {
      if (current) setState(() => busy = false);
    }
  }

  Future<void> load({bool more = false}) async {
    final reply = await FirebaseFunctions.instance
        .httpsCallable('avatarCommunity')
        .call({...widget.scope, 'action': 'list', if (more) 'after': next});
    if (!current) return;
    setState(() {
      if (!more) rows.clear();
      rows.addAll((reply.data['items'] as List).cast<Map>());
      next = reply.data['next'];
    });
  }

  Future<void> post() async {
    if (text.text.trim().isEmpty) return;
    requestId ??= FirebaseFirestore.instance.collection('avatars').doc().id;
    await FirebaseFunctions.instance.httpsCallable('avatarCommunity').call({
      ...widget.scope,
      'action': 'comment',
      'requestId': requestId,
      'text': text.text.trim(),
    });
    if (!current) return;
    requestId = null;
    text.clear();
    await load();
  }

  @override
  void initState() {
    super.initState();
    if (login == null) {
      revoked = true;
      return;
    }
    subscriptions.add(
      FirebaseAuth.instance.authStateChanges().listen((u) {
        if (u?.uid != login) closeAccess();
      }),
    );
    final service = CircleService(widget.scope['avatarId']);
    subscriptions.add(
      service.memberRevisions(widget.scope['circleId'], login!).listen((
        revision,
      ) {
        if (revision != widget.scope['revision']) closeAccess();
      }, onError: (_) => closeAccess()),
    );
    run(load);
  }

  @override
  void dispose() {
    for (final s in subscriptions) {
      s.cancel();
    }
    text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loc = context.watch<LocalizationService>();
    if (revoked)
      return Scaffold(
        appBar: AppBar(),
        body: Center(child: Text(loc.t('access.unavailable'))),
      );
    return Scaffold(
      appBar: AppBar(title: Text(loc.t('feed.comments'))),
      body: SafeArea(
        child: Column(
          children: [
            if (busy) const LinearProgressIndicator(),
            if (error != null)
              TextButton(
                onPressed: busy ? null : () => run(load),
                child: Text(loc.t('creatorLanding.retry')),
              ),
            Expanded(
              child: ListView(
                children: [
                  for (final r in rows)
                    ListTile(
                      title: Text(r['name'] ?? ''),
                      subtitle: Text(r['text'] ?? ''),
                      trailing: IconButton(
                        icon: const Icon(Icons.flag_outlined),
                        tooltip: loc.t('access.report'),
                        onPressed: busy
                            ? null
                            : () => run(() async {
                                await FirebaseFunctions.instance
                                    .httpsCallable('moderateAvatar')
                                    .call({
                                      ...widget.scope,
                                      'kind': 'text',
                                      'id': r['id'],
                                      'action': 'report',
                                    });
                                if (current)
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text(loc.t('access.reportSent')),
                                    ),
                                  );
                              }),
                      ),
                    ),
                  if (next != null)
                    TextButton(
                      onPressed: busy
                          ? null
                          : () => run(() => load(more: true)),
                      child: Text(
                        MaterialLocalizations.of(context).nextPageTooltip,
                      ),
                    ),
                ],
              ),
            ),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: text,
                    enabled: !busy,
                    maxLength: 1200,
                    onChanged: (_) => requestId = null,
                    decoration: InputDecoration(labelText: loc.t('feed.write')),
                  ),
                ),
                IconButton(
                  onPressed: busy ? null : () => run(post),
                  icon: const Icon(Icons.send),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
