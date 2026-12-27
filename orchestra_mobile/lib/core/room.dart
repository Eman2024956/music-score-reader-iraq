/// The room the scores and marks are in: this device alone, or an orchestra in the cloud (cloud.dart).
library;

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/services.dart' show rootBundle;

import 'model.dart';
import 'store.dart';

class RoomHooks {
  RoomHooks({required this.onChange, required this.onPeople, required this.onStatus, required this.onRefused, required this.onSaveFailed});

  /// A change arrived or was made; null: the whole state is new.
  final void Function(Json? op) onChange;
  final void Function(List<Who> people) onPeople;
  final void Function(bool online) onStatus;
  final void Function(String message) onRefused;

  /// The device has no space left.
  final void Function() onSaveFailed;
}

abstract class Room {
  Room(this.name, this.who, this.store, this.hooks);
  final String name;
  Who who; // the maestro can give a member of a cloud orchestra another chair
  final Store store;
  final RoomHooks hooks;
  RoomState state = RoomState.empty();

  /// Where this device keeps the room.
  String get folder;
  bool get isLocal;

  Future<void> open();
  void send(Json op);

  /// Adds a PDF and returns its id.
  Future<String> upload(Uint8List pdf);

  /// The PDF as a file on this device.
  Future<File> pdf(String fileId);

  /// Asks for the state again, after the app was in the background.
  void wakeUp() {}
  void close() {}

  Json complete(Json op) => op['type'] == 'call'
      ? {
          ...op,
          'call': {...op['call'] as Json, 'by': who.json, 'at': DateTime.now().millisecondsSinceEpoch},
        }
      : op;
}

/// Scores that are only on this device. No server needed.
class LocalRoom extends Room {
  LocalRoom(Who who, Store store, RoomHooks hooks) : super('my-scores', who, store, hooks);

  @override
  String get folder => 'rooms/my-scores';
  @override
  bool get isLocal => true;

  @override
  Future<void> open() async {
    final saved = await store.readJson('$folder/state.json');
    if (saved is Json) state = RoomState(saved);
    hooks.onStatus(true);
    hooks.onChange(null);
  }

  @override
  void send(Json op) {
    state.apply(complete(op));
    store.writeJson('$folder/state.json', state.json).catchError((_) => hooks.onSaveFailed()).ignore();
    hooks.onChange(op);
  }

  @override
  Future<String> upload(Uint8List pdf) async {
    final id = newId();
    await Store.writeBytes(store.pdf(id), pdf);
    return id;
  }

  @override
  Future<File> pdf(String fileId) async => store.pdf(fileId);
}

/// The sample score a visitor looks at. Nothing in it can be changed, and nothing is sent anywhere.
class VisitorRoom extends Room {
  VisitorRoom(Who who, Store store, RoomHooks hooks, {required this.onLocked}) : super('visitor', who, store, hooks);
  final void Function() onLocked;

  @override
  String get folder => 'rooms/visitor';
  @override
  bool get isLocal => true;

  @override
  Future<void> open() async {
    state = RoomState(jsonDecode(await rootBundle.loadString('assets/demo/state.json')));
    hooks.onStatus(true);
    hooks.onChange(null);
  }

  @override
  void send(Json op) => onLocked();
  @override
  Future<String> upload(Uint8List pdf) => throw Refused('visitorLocked');

  /// The PDF reader wants a file. Copied once, also when it is asked for twice at the same time.
  final _copies = <String, Future<File>>{};
  @override
  Future<File> pdf(String fileId) => _copies[fileId] ??= _copy(fileId);
  Future<File> _copy(String fileId) async {
    final copy = store.file('$folder/$fileId.pdf');
    final asset = await rootBundle.load('assets/demo/${fileId.replaceFirst('sample-', '')}.pdf');
    await Store.writeBytes(copy, asset.buffer.asUint8List(asset.offsetInBytes, asset.lengthInBytes));
    return copy;
  }
}

class Refused implements Exception {
  Refused(this.message);
  final String message;
  @override
  String toString() => message;
}
