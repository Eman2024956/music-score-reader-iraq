/// "My orchestra": a room in the Firebase Realtime Database, so that members share scores from anywhere.
///
/// It uses the database's web interface (requests and one stream of changes), so the app needs no Firebase library.
/// `orchestras/<id>/`  info, members, seen, pieces, marks, call, passage, log, current
/// `files/<id>/<file>/`  a PDF in pieces of text;  `codes/<invite code>`  the orchestra it opens
/// `users/<uid>/`  the orchestras of a maestro's account, to find them again on another device
/// Who may change what is checked by firebase/database.rules.json; here it only decides what is offered.
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'cloud_config.dart';
import 'model.dart';
import 'room.dart';
import 'store.dart';

const maxCloudPdf = 25 * 1024 * 1024;
const _chunk = 768 * 1024; // of the PDF; a third more as text
const _awake = Duration(minutes: 5); // seen more recently than this: here now

/// An orchestra this device belongs to.
typedef Orchestra = ({String id, String name});

/// Someone in the orchestra, here now or not.
typedef Member = ({Who who, bool online, bool founder});

class CloudAddress {
  const CloudAddress({this.database = cloudDatabase, this.signUp = cloudSignUp, this.refresh = cloudRefresh, this.key = cloudKey, this.query = const {}});
  final String database, signUp, refresh, key;
  final Map<String, String> query; // the emulator needs the name of the database here
}

/// A sign-in to the database, and requests with it. There are two on a device, each with its orchestras:
/// a member's, made silently when an invite code is used, and the maestro's [account] with email and password.
class Cloud {
  Cloud(this.store, {this.account = false, this.address = const CloudAddress(), http.Client? client}) : _client = client ?? http.Client();
  final Store store;
  final bool account;
  final CloudAddress address;
  final http.Client _client;

  String? _token;
  DateTime _expires = DateTime(0);
  Future<String>? _asking;

  String get _slot => account ? 'account' : 'cloud';
  String get _list => account ? 'accountOrchestras' : 'orchestras';
  Map? get _saved => store.get(_slot) as Map?;
  String? get uid => _saved?['uid'];
  String? get email => _saved?['email'];
  bool get signedIn => uid != null;

  List<Orchestra> get orchestras => [
    for (final o in store.get(_list) as List? ?? const []) (id: o['id'] as String, name: o['name'] as String),
  ];
  void _keep(List<Orchestra> list) => store.set(_list, [for (final o in list) {'id': o.id, 'name': o.name}]);
  void remember(Orchestra orchestra) {
    final list = orchestras;
    final at = list.indexWhere((o) => o.id == orchestra.id);
    _keep(at < 0 ? [...list, orchestra] : ([...list]..[at] = orchestra));
  }

  void forget(String id) {
    _keep(orchestras.where((o) => o.id != id).toList());
    if (account && signedIn) put('users/$uid/$id', null).ignore();
  }

  void dropToken() => _token = null;

  Future<String> token() async {
    if (_token != null && DateTime.now().isBefore(_expires)) return _token!;
    return _asking ??= _signIn().whenComplete(() => _asking = null);
  }

  /// A member gets an anonymous sign-in, once. Losing it would lose the seat, so it is only made if there is none.
  Future<String> _signIn() async {
    final refresh = _saved?['refresh'] as String?;
    if (refresh == null) {
      if (account) throw Refused('needSignIn');
      return _signedIn(await _identity('signUp', {}));
    }
    final response = await _client
        .post(Uri.parse('${address.refresh}?key=${address.key}'), body: {'grant_type': 'refresh_token', 'refresh_token': refresh})
        .timeout(const Duration(seconds: 20));
    if (response.statusCode == 400 && account) throw Refused('needSignIn'); // the password was changed, or the account deleted
    if (response.statusCode != 200) throw HttpException('Firebase sign-in: ${response.statusCode}');
    return _signedIn(jsonDecode(response.body), email: email);
  }

  String _signedIn(Json answer, {String? email}) {
    store.set(_slot, {'uid': answer['localId'] ?? answer['user_id'], 'refresh': answer['refreshToken'] ?? answer['refresh_token'], 'email': ?email});
    final seconds = int.parse('${answer['expiresIn'] ?? answer['expires_in']}');
    _expires = DateTime.now().add(Duration(seconds: max(60, seconds - 300)));
    return _token = answer['idToken'] ?? answer['id_token'];
  }

  Future<Json> _identity(String action, Json body, {String? language}) async {
    final response = await _client
        .post(
          Uri.parse('${address.signUp.replaceFirst(':signUp', ':$action')}?key=${address.key}'),
          headers: {'Content-Type': 'application/json', 'X-Firebase-Locale': ?language},
          body: jsonEncode({...body, 'returnSecureToken': true}),
        )
        .timeout(const Duration(seconds: 20));
    if (response.statusCode == 200) return jsonDecode(response.body);
    final code = '${_map(_map(jsonDecode(response.body))['error'])['message']}'.split(' ').first;
    throw switch (code) {
      'EMAIL_EXISTS' => Refused('emailUsed'),
      'INVALID_EMAIL' || 'MISSING_EMAIL' => Refused('badEmail'),
      'WEAK_PASSWORD' || 'PASSWORD_DOES_NOT_MEET_REQUIREMENTS' => Refused('weakPassword'),
      'INVALID_LOGIN_CREDENTIALS' || 'EMAIL_NOT_FOUND' || 'INVALID_PASSWORD' || 'MISSING_PASSWORD' || 'USER_DISABLED' => Refused('badSignIn'),
      'TOO_MANY_ATTEMPTS_TRY_LATER' => Refused('tooManyTries'),
      'OPERATION_NOT_ALLOWED' || 'ADMIN_ONLY_OPERATION' => Refused('accountsOff'),
      _ => HttpException('Firebase sign-in: ${response.statusCode} $code'),
    };
  }

  // ---- the maestro's account ----

  static ({String email, String password}) _checked(String email, String password, {bool isNew = false}) {
    final clean = email.trim();
    if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(clean)) throw Refused('badEmail');
    if (isNew && password.length < 8) throw Refused('weakPassword');
    return (email: clean, password: password);
  }

  /// If [device] founded orchestras before there were accounts, its sign-in becomes this account, and they stay the maestro's.
  Future<void> signUp(String email, String password, Cloud device) async {
    final who = _checked(email, password, isNew: true);
    var founded = false;
    if (device.signedIn) {
      for (final o in device.orchestras) {
        try {
          founded = founded || await device.get('orchestras/${o.id}/info/owner') == device.uid;
        } on Refused {
          // no longer a member
        }
      }
    }
    final answer = await _identity('signUp', {
      'email': who.email, 'password': who.password, //
      if (founded) 'idToken': await device.token(),
    });
    _keep(founded ? device.orchestras : const []);
    _signedIn(answer, email: who.email);
    if (!founded) return;
    device._drop();
    dropToken(); // the next one says that this is an account
    for (final o in orchestras) {
      await put('users/$uid/${o.id}', o.name);
    }
  }

  Future<void> signIn(String email, String password) async {
    final who = _checked(email, password);
    _signedIn(await _identity('signInWithPassword', {'email': who.email, 'password': who.password}), email: who.email);
    try {
      _keep([for (final MapEntry(:key, :value) in _map(await get('users/$uid')).entries) (id: key, name: '$value')]);
    } on Object {
      _drop(); // signed in without its orchestras would look as if they were lost
      rethrow;
    }
  }

  Future<void> resetPassword(String email, String language) async {
    final who = _checked(email, '');
    try {
      await _identity('sendOobCode', {'requestType': 'PASSWORD_RESET', 'email': who.email}, language: language);
    } on Refused catch (e) {
      if (e.message != 'badSignIn') rethrow; // whether there is an account is not told
    }
  }

  void _drop() {
    dropToken();
    store.set(_slot, null);
    store.set(_list, null);
  }

  void signOut() => _drop();

  /// Deletes the account, with the orchestras it founded. The password is asked again.
  Future<void> deleteAccount(String password) async {
    await signIn(email!, password);
    for (final o in orchestras) {
      Json info;
      try {
        info = _map(await get('orchestras/${o.id}/info'));
      } on Refused {
        continue; // no longer a member
      }
      info['owner'] == uid ? await delete(o.id, info['code']) : await leave(o.id);
    }
    await put('users/$uid', null);
    await _identity('delete', {'idToken': await token()});
    _drop();
  }

  Future<Uri> _uri(String path, {bool silent = false}) async => Uri.parse('${address.database}/$path.json').replace(
    queryParameters: {...address.query, 'auth': await token(), if (silent) 'print': 'silent'},
  );

  /// [silent]: the database doesn't send back what was written.
  Future<dynamic> _ask(String method, String path, {Object? body, Duration limit = const Duration(seconds: 20), bool silent = false}) async {
    for (var attempt = 0; ; attempt++) {
      final request = http.Request(method, await _uri(path, silent: silent));
      if (method != 'GET') request.body = jsonEncode(body);
      final response = await http.Response.fromStream(await _client.send(request).timeout(limit)).timeout(limit);
      if (response.statusCode == 204) return null;
      if (response.statusCode == 200) return jsonDecode(utf8.decode(response.bodyBytes));
      if (response.statusCode == 401 && attempt == 0 && !response.body.contains('Permission denied')) {
        _token = null; // expired
        continue;
      }
      if (response.statusCode >= 400 && response.statusCode < 500 && response.statusCode != 429) throw Refused('cloudDenied');
      throw HttpException('Firebase: ${response.statusCode}');
    }
  }

  Future<dynamic> get(String path, [Duration limit = const Duration(seconds: 20)]) => _ask('GET', path, limit: limit);
  Future<void> put(String path, Object? value, [Duration limit = const Duration(seconds: 20)]) => _ask('PUT', path, body: value, limit: limit, silent: true);

  /// Writes the time of the database, and returns it.
  Future<num> stamp(String path) async => await _ask('PUT', path, body: _now);

  /// Changes several places at once: all of them, or none.
  Future<void> patch(String path, Map<String, Object?> changes) => _ask('PATCH', path, body: changes, silent: true);

  Future<http.StreamedResponse> stream(String path) async {
    final request = http.Request('GET', await _uri(path))..headers['Accept'] = 'text/event-stream';
    return _client.send(request).timeout(const Duration(seconds: 20));
  }

  // ---- orchestras ----

  static const _letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // without those that look alike
  static String newCode() {
    final random = Random.secure();
    return List.generate(8, (_) => _letters[random.nextInt(_letters.length)]).join();
  }

  /// The code alone, or the whole message it came in.
  static String cleanCode(String text) {
    final upper = text.toUpperCase();
    final inMessage = RegExp('(?<![A-Z0-9])([A-Z0-9]{4})-([A-Z0-9]{4})(?![A-Z0-9])').allMatches(upper).lastOrNull;
    return inMessage != null ? '${inMessage[1]}${inMessage[2]}' : upper.replaceAll(RegExp('[^A-Z0-9]'), '');
  }

  /// The orchestra an invite code opens.
  Future<String> find(String code) async {
    final clean = cleanCode(code);
    final id = clean.length == 8 ? await get('codes/$clean') as String? : null;
    return id ?? (throw Refused('cloudBadCode'));
  }

  static const _now = {'.sv': 'timestamp'};

  /// Only with the maestro's account.
  Future<Orchestra> create(String name, String myName) async {
    await token();
    final id = newId(), code = newCode();
    await patch('', {
      'orchestras/$id/info': {'name': name, 'owner': uid, 'code': code, 'at': _now},
      'orchestras/$id/members/$uid': {'name': myName, 'chair': 'conductor', 'section': sections.first, 'at': _now},
      'codes/$code': id,
      'users/$uid/$id': name,
    });
    final orchestra = (id: id, name: name);
    remember(orchestra);
    return orchestra;
  }

  Future<Orchestra> join(String code, String myName, String section) async {
    await token();
    final id = await find(code);
    if (await get('orchestras/$id/members/$uid') == null) {
      await put('orchestras/$id/members/$uid', {'name': myName, 'chair': 'player', 'section': section, 'code': cleanCode(code), 'at': _now});
    }
    final orchestra = (id: id, name: await get('orchestras/$id/info/name') as String);
    remember(orchestra);
    return orchestra;
  }

  Future<void> leave(String id) async {
    await patch('orchestras/$id', {'seen/$uid': null});
    await put('orchestras/$id/members/$uid', null);
    forget(id);
  }

  /// Deletes the scores, marks and members for everyone.
  Future<void> delete(String id, String code) async {
    await patch('', {'files/$id': null, 'codes/$code': null, 'orchestras/$id': null});
    forget(id);
  }

  void close() => _client.close();
}

/// Puts [value] at a path of a tree of maps, as the database does: null removes, and empty maps disappear.
Json putInTree(Json tree, List<String> path, Object? value) {
  if (path.isEmpty) return value is Map ? value.cast<String, dynamic>() : {};
  final [first, ...rest] = path;
  final result = {...tree};
  final inner = tree[first];
  final next = rest.isEmpty ? value : putInTree(inner is Map ? inner.cast<String, dynamic>() : {}, rest, value);
  next == null || (next is Map && next.isEmpty) ? result.remove(first) : result[first] = next;
  return result;
}

List<String> pathOf(String path) => path.split('/').where((p) => p.isNotEmpty).toList();
Json _map(Object? value) => value is Map ? value.cast<String, dynamic>() : {};

class CloudRoom extends Room {
  CloudRoom(this.cloud, this.orchestra, Store store, RoomHooks hooks, {required this.onGone})
    : super(orchestra.name, Who.of(id: cloud.uid ?? '', name: '', chair: 'player', section: sections.first), store, hooks);
  final Cloud cloud;
  final Orchestra orchestra;

  /// The maestro removed this member, or the orchestra was deleted.
  final void Function() onGone;

  Json _tree = {};
  final List<({Json op, Map<String, Object?> patch})> _waiting = [];
  bool _sending = false, _closed = false;
  bool? _online;
  int _connection = 0;
  Duration _clock = Duration.zero; // the server's time minus this device's
  Timer? _retry, _silence, _save, _beat;
  StreamSubscription<String>? _events;

  String get id => orchestra.id;
  String get code => _map(_tree['info'])['code'] ?? '';
  String get title => _map(_tree['info'])['name'] ?? orchestra.name;
  bool get isFounder => _map(_tree['info'])['owner'] == cloud.uid;

  @override
  bool get isLocal => false;
  @override
  String get folder => 'rooms/cloud-$id';

  Who _who(String uid, Json m) => Who.of(id: uid, name: m['name'] ?? '', chair: m['chair'] ?? 'player', section: m['section'] ?? sections.first);

  List<Member> get members {
    final now = DateTime.now().add(_clock).millisecondsSinceEpoch;
    final seen = _map(_tree['seen']);
    final owner = _map(_tree['info'])['owner'];
    return [
      for (final MapEntry(:key, :value) in _map(_tree['members']).entries)
        (
          who: _who(key, _map(value)),
          online: key == cloud.uid ? _online == true : now - ((seen[key] as num?) ?? 0) < _awake.inMilliseconds,
          founder: key == owner,
        ),
    ];
  }

  @override
  Future<void> open() async {
    final saved = await store.readJson('$folder/state.json'); // so the music is there before the database answers
    if (_closed) return;
    if (saved is Json && saved['tree'] is Json) {
      _tree = saved['tree'];
      for (final op in saved['waiting'] as List? ?? const []) {
        _waiting.add((op: op as Json, patch: _patchOf(op)));
      }
      _changed();
    }
    unawaited(_connect());
  }

  // ---- the stream of changes ----

  Future<void> _connect() async {
    final connection = ++_connection;
    bool stale() => _closed || connection != _connection;
    _retry?.cancel();
    _silence?.cancel();
    unawaited(_events?.cancel());
    void lost() {
      if (stale()) return;
      _connection++;
      _silence?.cancel();
      unawaited(_events?.cancel());
      _setOnline(false);
      _retry = Timer(const Duration(seconds: 4), _connect);
    }

    try {
      final response = await cloud.stream('orchestras/$id');
      if (stale()) return unawaited(response.stream.listen((_) {}).cancel());
      if (response.statusCode != 200) {
        final body = await response.stream.bytesToString();
        if (stale()) return;
        if (response.statusCode == 401 && body.contains('Permission denied')) return _gone();
        cloud.dropToken();
        return lost();
      }
      void heard() {
        _silence?.cancel();
        _silence = Timer(const Duration(seconds: 75), lost); // the database says something every 30 seconds
      }

      heard();
      var event = '';
      _events = response.stream
          .transform(utf8.decoder)
          .transform(const LineSplitter())
          .listen(
            (line) {
              if (stale()) return;
              heard();
              if (line.startsWith('event: ')) event = line.substring(7).trim();
              if (!line.startsWith('data: ')) return;
              switch (event) {
                case 'put' || 'patch':
                  _receive(event, jsonDecode(line.substring(6)));
                case 'cancel':
                  _gone();
                case 'auth_revoked': // after an hour
                  cloud.dropToken();
                  unawaited(_connect());
              }
            },
            onDone: lost,
            onError: (_) => lost(),
            cancelOnError: true,
          );
    } on Refused catch (e) {
      if (stale()) return;
      _setOnline(false);
      hooks.onRefused(e.message); // signed out: trying again would not help
    } on Object {
      lost();
    }
  }

  void _gone() {
    if (_closed) return;
    close();
    cloud.forget(id);
    onGone();
  }

  void _receive(String event, Json message) {
    final at = pathOf(message['path']);
    final data = message['data'];
    if (event == 'put') {
      _tree = putInTree(_tree, at, data);
    } else {
      for (final MapEntry(:key, :value) in _map(data).entries) {
        _tree = putInTree(_tree, [...at, ...pathOf(key)], value);
      }
    }
    if (_map(_tree['info']).isEmpty) return _gone(); // deleted
    if (at.firstOrNull == 'seen') {
      hooks.onPeople(_here); // nothing in the music changed
    } else {
      _changed();
    }
    _setOnline(true);
    _keep();
    unawaited(_flush());
  }

  void _setOnline(bool online) {
    if (_online == online) return;
    _online = online;
    _beat?.cancel();
    if (online) {
      unawaited(_sayHere());
      _beat = Timer.periodic(const Duration(minutes: 2), (_) => unawaited(_sayHere()));
    }
    hooks.onStatus(online);
    hooks.onPeople(_here);
  }

  Future<void> _sayHere() async {
    try {
      final time = await cloud.stamp('orchestras/$id/seen/${cloud.uid}');
      _clock = DateTime.fromMillisecondsSinceEpoch(time.toInt()).difference(DateTime.now());
      if (!_closed) hooks.onPeople(_here); // also: who has not been seen for long
    } on Object {
      // the stream notices when the connection is gone
    }
  }

  List<Who> get _here => [for (final m in members) if (m.online) m.who];

  // ---- the tree as the state of a room ----

  final _marks = <String, (String, Mark)>{};

  /// The shared marks as they were written, to see which of them changed.
  Map<String, String> get markTexts => {for (final MapEntry(:key, :value) in _marks.entries) key: value.$1};

  /// What the database has, with what is still to be sent.
  void _changed() {
    var tree = _tree;
    for (final (op: _, :patch) in _waiting) {
      tree = _applied(tree, patch);
    }
    final members = _map(tree['members']);
    final me = members[cloud.uid];
    if (me is Map) who = _who(cloud.uid!, me.cast<String, dynamic>());

    Json by(String uid, Object? written) =>
        members[uid] is Map ? _who(uid, _map(members[uid])).json : {..._readJson(written), 'id': uid}; // someone who left
    Json? call(Object? value) {
      if (value is! Map) return null;
      final c = value.cast<String, dynamic>();
      return {...c, 'by': by(c['by'], c['who']), 'acks': _map(c['acks']).keys.toList()};
    }

    final pieces = [
      for (final MapEntry(:key, :value) in _map(tree['pieces']).entries)
        {
          ..._map(value),
          'id': key,
          'parts': [
            for (final MapEntry(:key, :value) in _map(_map(value)['parts']).entries)
              {..._map(value), 'id': key, 'bars': _bars(_map(value)['bars'])},
          ]..sort((a, b) => _byNumber(a, b, 'n')),
        },
    ]..sort((a, b) => _byNumber(a, b, 'pos'));
    final marks = <String, dynamic>{};
    for (final MapEntry(:key, :value) in _map(tree['marks']).entries) {
      final String data = value['data'];
      final known = _marks[key];
      final mark = known != null && known.$1 == data ? known.$2 : Mark({..._readJson(data), 'id': key});
      _marks[key] = (data, mark);
      marks[key] = {...mark.json, 'by': by(value['by'], jsonEncode(mark.json['by'])), 'audience': value['audience']};
    }
    _marks.removeWhere((id, _) => !marks.containsKey(id));
    final log = [for (final c in _map(tree['log']).values) call(c)!]..sort((a, b) => (b['at'] as num).compareTo(a['at']));
    state = RoomState({
      'rev': 0, 'pieces': pieces, 'marks': marks, 'call': call(tree['call']), 'passage': call(tree['passage']), //
      'log': log, 'currentPieceId': tree['current'],
    });
    hooks.onPeople(_here);
    hooks.onChange(null);
  }

  static int _byNumber(Json a, Json b, String key) {
    final order = ((a[key] as num?) ?? 0).compareTo((b[key] as num?) ?? 0);
    return order != 0 ? order : (a['id'] as String).compareTo(b['id']);
  }

  static Json _readJson(Object? text) {
    try {
      return text is String ? _map(jsonDecode(text)) : {};
    } on FormatException {
      return {};
    }
  }

  // the same text gives the same object, so that the desk needn't list the bars again after every change
  final _barTexts = <String, Json>{};
  Json? _bars(Object? text) => text is String ? _barTexts.putIfAbsent(text, () => _readJson(text)) : null;

  static Json _applied(Json tree, Map<String, Object?> patch) {
    for (final MapEntry(:key, :value) in patch.entries) {
      tree = putInTree(tree, pathOf(key), value);
    }
    return tree;
  }

  /// A change of the desk as places in the database. Bars and marks are kept as text: the database would alter their lists.
  Map<String, Object?> _patchOf(Json op) {
    Json part(Json p, int n) => {
      'kind': p['kind'], 'fileId': p['fileId'], 'fileName': p['fileName'], 'n': n, //
      if (p['bars'] != null) 'bars': jsonEncode(p['bars']),
    };
    final pieces = _map(_tree['pieces']);
    num after(Iterable<Object?> list, String key) => list.map((v) => (_map(v)[key] as num?) ?? 0).fold<num>(-1, max) + 1;
    final piece = 'pieces/${op['pieceId']}';
    switch (op['type']) {
      case 'piece.add':
        final p = op['piece'] as Json;
        final waiting = _waiting.where((w) => w.op['type'] == 'piece.add').length;
        return {
          'pieces/${p['id']}': {
            'kind': p['kind'], 'title': p['title'], 'composer': p['composer'], 'minutes': p['minutes'], //
            'pos': after(pieces.values, 'pos') + waiting,
            'parts': {for (final (i, q) in (p['parts'] as List).indexed) q['id'] as String: part(q as Json, i)},
          },
        };
      case 'piece.update':
        return {for (final MapEntry(:key, :value) in (op['patch'] as Map).entries) '$piece/$key': value};
      case 'order':
        return {for (final (i, id) in (op['ids'] as List).indexed) 'pieces/$id/pos': i};
      case 'part.add':
        final p = op['part'] as Json;
        return {'$piece/parts/${p['id']}': part(p, after(_map(_map(pieces[op['pieceId']])['parts']).values, 'n').toInt())};
      case 'part.update':
        return {for (final MapEntry(:key, :value) in (op['patch'] as Map).entries) '$piece/parts/${op['partId']}/$key': value};
      case 'bars':
        final known = _map(_map(_map(pieces[op['pieceId']])['parts'])[op['partId']])['bars'];
        return op['auto'] == true && known != null ? {} : {'$piece/parts/${op['partId']}/bars': jsonEncode(op['bars'])};
      case 'marks.put':
        return {
          for (final mark in op['marks'])
            'marks/${mark['id']}': {
              'by': _map(_map(_tree['marks'])[mark['id']])['by'] ?? cloud.uid, 'audience': mark['audience'], 'data': jsonEncode(mark), //
            },
        };
      case 'marks.remove':
        return {for (final id in op['ids']) 'marks/$id': null};
      case 'call':
        final c = op['call'] as Json;
        final call = {
          for (final key in ['id', 'kind', 'pieceId', 'bar', 'toBar', 'message', 'audience', 'at'])
            if (c[key] != null) key: c[key],
          'by': cloud.uid, 'who': jsonEncode(who.json),
        };
        final old = _map(_tree['log']).entries.toList()..sort((a, b) => (b.value['at'] as num).compareTo(a.value['at']));
        return {
          'call': call,
          'log/${c['id']}': call,
          if (c['kind'] == 'passage') 'passage': call,
          if (who.isConductor) ...{
            if (c['audience'] == 'all' && !const ['note', 'stop'].contains(c['kind'])) 'current': c['pieceId'],
            for (final entry in old.skip(39)) 'log/${entry.key}': null,
          },
        };
      case 'log.clear':
        return {for (final id in op['ids']) 'log/$id': null};
      case 'passage.clear':
        return {'passage': null};
      case 'call.clear':
        return {'call': null};
      case 'ack':
        return {'call/acks/${cloud.uid}': true};
    }
    return {};
  }

  // ---- sending ----

  @override
  void send(Json op) {
    final clean = complete(op);
    final patch = _patchOf(clean);
    if (patch.isEmpty) return;
    _waiting.add((op: clean, patch: patch));
    _keep();
    _changed();
    unawaited(_flush());
  }

  Future<void> _flush() async {
    if (_sending || _closed || _online != true) return;
    _sending = true;
    while (_waiting.isNotEmpty && !_closed) {
      final next = _waiting.first;
      final ack = next.op['type'] == 'ack';
      // a ready sign for a call that was replaced in the meantime would count for the new one
      final late = ack && _map(_tree['call'])['id'] != next.op['callId'];
      try {
        if (!late) await cloud.patch('orchestras/$id', next.patch);
        _waiting.remove(next);
        if (!late) _tree = _applied(_tree, next.patch); // the stream says so too, a little later
      } on Refused catch (e) {
        _waiting.remove(next);
        if (_closed) break;
        _changed();
        // the first who opens a part finds its bars; if two do, the second is refused
        if (!ack && next.op['auto'] != true) hooks.onRefused(e.message);
      } on Object {
        if (!_closed) {
          _setOnline(false);
          _retry?.cancel();
          _retry = Timer(const Duration(seconds: 4), _connect);
        }
        break;
      }
    }
    _sending = false;
    if (_waiting.isEmpty && !_closed) _keep();
  }

  void _keep() => _save ??= Timer(const Duration(milliseconds: 600), _saveNow);

  void _saveNow() {
    _save?.cancel();
    _save = null;
    store.writeJson('$folder/state.json', {
      'tree': _tree,
      'waiting': [
        for (final w in _waiting)
          if (!const ['call', 'call.clear', 'ack'].contains(w.op['type'])) w.op, // not sent days later
      ],
    }).catchError((_) => hooks.onSaveFailed()).ignore();
  }

  // ---- PDFs ----

  @override
  Future<String> upload(Uint8List pdf) async {
    if (pdf.length > maxCloudPdf) throw Refused('cloudTooBig');
    final file = newId();
    var chunks = 0;
    for (var at = 0; at < pdf.length; at += _chunk) {
      final text = base64Encode(Uint8List.sublistView(pdf, at, min(pdf.length, at + _chunk)));
      await cloud.put('files/$id/$file/c${chunks++}', text, const Duration(minutes: 3));
    }
    await cloud.put('files/$id/$file/meta', {'size': pdf.length, 'chunks': chunks, 'by': cloud.uid, 'at': Cloud._now}); // last: complete
    await Store.writeBytes(store.pdf(file), pdf);
    return file;
  }

  final _loading = <String, Future<File>>{};

  @override
  Future<File> pdf(String fileId) async {
    final file = store.pdf(fileId);
    if (await file.exists()) return file;
    return _loading[fileId] ??= _download(fileId, file).whenComplete(() {
      _loading.remove(fileId); // in braces: returning it would wait for itself
    });
  }

  Future<File> _download(String fileId, File file) async {
    final meta = await cloud.get('files/$id/$fileId/meta');
    if (meta is! Map) throw Refused('cloudNoFile');
    final bytes = BytesBuilder(copy: false);
    for (var i = 0; i < meta['chunks']; i++) {
      bytes.add(base64Decode(await cloud.get('files/$id/$fileId/c$i', const Duration(minutes: 3))));
    }
    if (bytes.length != meta['size']) throw Refused('cloudNoFile');
    await Store.writeBytes(file, bytes.takeBytes());
    return file;
  }

  /// Gets the PDFs this member plays from, so that they are there without a connection.
  Future<void> fetchAhead(Iterable<String> fileIds) async {
    for (final fileId in fileIds) {
      if (_closed || _online != true) return;
      try {
        await pdf(fileId);
      } on Object {
        return; // opening the piece says what is wrong
      }
    }
  }

  // ---- members ----

  Future<void> setMember(String uid, {String? name, String? chair, String? section}) async {
    final changes = {'name': ?name, 'chair': ?chair, 'section': ?section};
    if (changes.isNotEmpty) await cloud.patch('orchestras/$id/members/$uid', changes);
  }

  Future<void> removeMember(String uid) async {
    await cloud.put('orchestras/$id/members/$uid', null);
  }

  /// The old code no longer opens the orchestra.
  Future<void> renewCode() {
    final next = Cloud.newCode();
    return cloud.patch('', {'orchestras/$id/info/code': next, 'codes/$next': id, 'codes/$code': null});
  }

  @override
  void wakeUp() {
    if (!_closed) unawaited(_connect());
  }

  @override
  void close() {
    if (_closed) return;
    if (_save != null) _saveNow();
    if (_online == true) cloud.put('orchestras/$id/seen/${cloud.uid}', null).ignore();
    _closed = true;
    _retry?.cancel();
    _silence?.cancel();
    _beat?.cancel();
    _events?.cancel().ignore();
  }
}
