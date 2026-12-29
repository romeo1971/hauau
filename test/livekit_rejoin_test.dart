import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:sunriza26/services/livekit_service.dart';

class _Disconnect extends Fake implements lk.RoomDisconnectedEvent {}

class _Watch extends Fake implements lk.EventsListener<lk.RoomEvent> {
  final callbacks = <Type, Function>{};
  bool closed = false;
  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.memberName == #on) {
      callbacks[invocation.typeArguments.single] =
          invocation.positionalArguments.first as Function;
      return () async {};
    }
    if (invocation.memberName == #dispose) {
      closed = true;
      return Future.value(true);
    }
    return super.noSuchMethod(invocation);
  }
}

class _Room extends Fake implements lk.Room {
  final watch = _Watch();
  final result = Completer<void>();
  List<dynamic>? connection;
  bool closed = false;
  void lose() => watch.callbacks[lk.RoomDisconnectedEvent]!(_Disconnect());
  @override
  dynamic noSuchMethod(Invocation invocation) {
    switch (invocation.memberName) {
      case #createListener:
        return watch;
      case #connect:
        connection = invocation.positionalArguments.take(2).toList();
        return result.future;
      case #localParticipant:
        return null;
      case #disconnect:
        return Future<void>.value();
      case #dispose:
        closed = true;
        return Future.value(true);
    }
    return super.noSuchMethod(invocation);
  }
}

void main() {
  late List<_Room> rooms;
  late LiveKitService service;
  var authorized = true;
  setUp(() {
    authorized = true;
    rooms = [];
    service = LiveKitService.testing(() {
      rooms.add(_Room());
      return rooms.last;
    });
  });
  tearDown(() async => service.dispose());
  Future<bool> join() => service.join(
    room: 'dialog',
    token: 'fixture',
    urlOverride: 'wss://local.invalid',
    authorized: () => authorized,
  );
  testWidgets('a failed room and failed retry never become a connected room', (
    tester,
  ) async {
    final result = join();
    await tester.pump();
    expect(rooms.single.connection, ['wss://local.invalid', 'fixture']);
    rooms.single.result.completeError(StateError('offline'));
    await tester.pump();
    await tester.pump(const Duration(seconds: 2));
    expect(rooms, hasLength(2));
    rooms.last.result.completeError(StateError('offline'));
    await tester.pump();
    expect(await result, isFalse);
    expect(service.isConnected, isFalse);
    expect(service.room, isNull);
    expect(service.roomName, isNull);
    expect(rooms.every((room) => room.closed && room.watch.closed), isTrue);
  });
  testWidgets(
    'a replacement room is supervised after a second disconnect and leave cancels retries',
    (tester) async {
      final result = join();
      await tester.pump();
      rooms.single.result.complete();
      await tester.pump();
      expect(service.isConnected, isTrue);
      expect(await result, isTrue);
      for (var count = 1; count <= 2; count++) {
        final prior = rooms.last;
        prior.lose();
        expect(service.isConnected, isFalse);
        await tester.pump(const Duration(milliseconds: 500));
        expect(rooms, hasLength(count + 1));
        expect(rooms.last.connection, ['wss://local.invalid', 'fixture']);
        expect(prior.watch.closed, isTrue);
        rooms.last.result.complete();
        await tester.pump();
        prior.lose();
        expect(service.room, same(rooms.last));
        expect(service.isConnected, isTrue);
      }
      rooms.last.lose();
      await service.leave();
      await tester.pump(const Duration(seconds: 4));
      expect(service.connectionStatus.value, 'ended');
      expect(rooms, hasLength(3));
    },
  );
  testWidgets(
    'a timed-out join cannot replace the retry or revive a revoked session',
    (tester) async {
      final result = join();
      await tester.pump();
      await tester.pump(const Duration(seconds: 8));
      await tester.pump(const Duration(seconds: 2));
      expect(rooms, hasLength(2));
      expect(rooms.last.connection, ['wss://local.invalid', 'fixture']);
      rooms.first.result.complete();
      await tester.pump();
      expect(service.room, isNull);
      authorized = false;
      rooms.last.result.complete();
      await tester.pump();
      expect(await result, isFalse);
      expect(service.room, isNull);
      expect(rooms.every((room) => room.closed), isTrue);
    },
  );
}
