/// What this device keeps: settings, rooms, PDFs and private marks.
library;

import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

class Store {
  Store(this._prefs, this.root);
  final SharedPreferences _prefs;
  final Directory root;

  static Future<Store> open() async =>
      Store(await SharedPreferences.getInstance(), await getApplicationSupportDirectory());

  /// A setting as JSON; null if there is none.
  dynamic get(String key) {
    try {
      final text = _prefs.getString(key);
      return text == null ? null : jsonDecode(text);
    } on Object {
      return null;
    }
  }

  void set(String key, Object? value) => _prefs.setString(key, jsonEncode(value));

  File file(String path) => File('${root.path}/$path');

  /// PDFs are kept once, by the id the server gives them (made from their content).
  File pdf(String fileId) => file('files/$fileId.pdf');

  /// Null if there is nothing yet. A damaged file is set aside, not overwritten, and the copy of the last good one is used.
  Future<dynamic> readJson(String path) async {
    final kept = file(path), copy = file('$path.bak');
    if (await kept.exists()) {
      try {
        final value = jsonDecode(await kept.readAsString());
        await kept.copy(copy.path).then<void>((_) {}, onError: (_) {}); // a full device can still read
        return value;
      } on Object {
        await kept.rename('${kept.path}.damaged').then<void>((_) {}, onError: (_) {});
      }
    }
    try {
      return jsonDecode(await copy.readAsString());
    } on Object {
      return null;
    }
  }

  final _writes = <String, Future<void>>{};

  /// Writes one after the other, and never leaves a half-written file.
  Future<void> writeJson(String path, Object value) {
    final text = jsonEncode(value);
    final before = _writes[path] ?? Future<void>.value();
    return _writes[path] = before.catchError((_) {}).then((_) => writeBytes(file(path), utf8.encode(text)));
  }

  static Future<void> writeBytes(File file, List<int> bytes) async {
    await file.parent.create(recursive: true);
    final part = File('${file.path}.tmp');
    await part.writeAsBytes(bytes, flush: true);
    await part.rename(file.path);
  }
}
