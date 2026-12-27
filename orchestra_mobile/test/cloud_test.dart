// "My orchestra" with the real security rules, in the Firebase emulators:
//   firebase emulators:exec --project demo-maestro --only auth,database "flutter test test/cloud_test.dart --dart-define=EMULATOR=true"
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:orchestra_mobile/core/cloud.dart';
import 'package:orchestra_mobile/core/model.dart';
import 'package:orchestra_mobile/core/room.dart';
import 'package:orchestra_mobile/core/store.dart';
import 'package:shared_preferences/shared_preferences.dart';

const emulator = bool.fromEnvironment('EMULATOR');
const address = CloudAddress(
  database: 'http://127.0.0.1:9000',
  signUp: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp',
  refresh: 'http://127.0.0.1:9099/securetoken.googleapis.com/v1/token',
  key: 'test',
  query: {'ns': 'demo-maestro-default-rtdb'},
);

/// Preferences of one device; the plugin's are shared by the whole test.
class MemoryPrefs implements SharedPreferences {
  final _values = <String, String>{};
  @override
  String? getString(String key) => _values[key];
  @override
  Future<bool> setString(String key, String value) async {
    _values[key] = value;
    return true;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class Device {
  Device(this.name) : store = Store(MemoryPrefs(), Directory.systemTemp.createTempSync('cloud')) {
    member = Cloud(store, address: address);
    account = Cloud(store, account: true, address: address);
  }
  final String name;
  final Store store;
  late final Cloud member, account;

  /// The sign-in in use.
  Cloud get cloud => account.signedIn ? account : member;
  late CloudRoom room;
  bool online = false, gone = false;
  List<Who> people = [];
  final refused = <String>[];

  Future<void> open(Orchestra orchestra) async {
    room = CloudRoom(
      cloud, orchestra, store,
      RoomHooks(onChange: (_) {}, onPeople: (p) => people = p, onStatus: (s) => online = s, onRefused: refused.add, onSaveFailed: () {}),
      onGone: () => gone = true,
    );
    await room.open();
    await until(() => online && room.who.name.isNotEmpty);
  }

  void mark(String id, String audience, {String piece = 'p1', String text = 'arco'}) => room.send({
    'type': 'marks.put',
    'marks': [
      {'id': id, 'pieceId': piece, 'partId': 'q1', 'page': 0, 'type': 'text', 'pts': [[1.5, 2.0]], 'size': 9, 'value': text, 'color': '#d11f3a', 'audience': audience, 'at': 1, 'by': room.who.json},
    ],
  });
  Mark? find(String id) => room.state.marks.where((m) => m.id == id).firstOrNull;
}

Future<void> until(bool Function() ready, [String what = 'nothing happened']) async {
  for (var i = 0; i < 100; i++) {
    if (ready()) return;
    await Future<void>.delayed(const Duration(milliseconds: 50));
  }
  fail(what);
}

var _emails = 0;
String newEmail() => 'maestro${DateTime.now().microsecondsSinceEpoch}-${_emails++}@example.com';

Future<void> refused(String why, Future<Object?> request) =>
    expectLater(request, throwsA(isA<Refused>().having((e) => e.message, 'message', why)));

Future<void> denied(Future<Object?> request) => expectLater(request, throwsA(isA<Refused>()));

void main() {
  test('a tree changes like the database', () {
    var tree = putInTree({}, ['a', 'b'], 1);
    tree = putInTree(tree, ['a', 'c'], {'d': 2});
    expect(tree, {'a': {'b': 1, 'c': {'d': 2}}});
    expect(putInTree(tree, ['a', 'c', 'd'], null), {'a': {'b': 1}});
    expect(tree['a']['c'], {'d': 2}, reason: 'the old tree is not touched');
  });

  test('an invite code is found in what was pasted', () {
    for (final text in ['ABCD-2345', 'abcd2345', ' abcd 2345 ', 'Join “MY-BAND” in the app: My orchestra → invite code ABCD-2345', 'انضم إلى «ف»: أوركستراي ← رمز الدعوة ABCD-2345']) {
      expect(Cloud.cleanCode(text), 'ABCD2345', reason: text);
    }
  });

  group('in the emulator', skip: emulator ? false : 'needs the Firebase emulators', () {
    late Device maestro, leader, player, stranger;
    late Orchestra orchestra;

    setUp(() async {
      maestro = Device('Maestro');
      leader = Device('Leader');
      player = Device('Player');
      stranger = Device('Stranger');
      await maestro.account.signUp(newEmail(), 'correct horse', maestro.member);
      orchestra = await maestro.account.create('Baghdad Strings', 'Maestro');
      await maestro.open(orchestra);
      final code = maestro.room.code;
      await leader.open(await leader.cloud.join('${code.substring(0, 4)}-${code.substring(4).toLowerCase()}', 'Leader', 'violin1'));
      await player.open(await player.cloud.join(code, 'Player', 'cello'));
      await stranger.cloud.token();
    });
    tearDown(() {
      for (final d in [maestro, leader, player]) {
        d.room.close();
      }
    });

    Future<void> addPiece() async {
      maestro.room.send({
        'type': 'piece.add',
        'piece': {
          'id': 'p1', 'kind': 'piece', 'title': 'Suite', 'composer': 'Test', 'minutes': 12, //
          'parts': [{'id': 'q1', 'kind': 'score', 'fileId': newId(), 'fileName': 'a.pdf', 'bars': null}],
        },
      });
      await until(() => player.room.state.pieces.length == 1 && leader.room.state.pieces.length == 1, 'the piece did not arrive');
    }

    test('members come with the code, the maestro gives the chairs', () async {
      expect(player.room.who.chair, 'player');
      await until(() => maestro.room.members.length == 3 && maestro.people.length == 3, 'not everyone is seen');
      await denied(stranger.cloud.join('ABCDEFGH', 'X', 'viola'));
      await maestro.room.setMember(leader.cloud.uid!, chair: 'leader');
      await until(() => leader.room.who.chair == 'leader', 'the new chair did not arrive');
      expect(leader.room.who.audiences, contains('strings'));
      await player.room.setMember(player.cloud.uid!, name: 'Sara', section: 'viola');
      await until(() => maestro.room.members.any((m) => m.who.name == 'Sara' && m.who.section == 'viola'));

      final old = maestro.room.code;
      await maestro.room.renewCode();
      await until(() => maestro.room.code != old);
      await denied(stranger.cloud.join(old, 'X', 'viola'));
      await maestro.room.removeMember(player.cloud.uid!);
      await until(() => player.gone, 'the removed member still listens');
      await denied(player.cloud.get('orchestras/${orchestra.id}/pieces'));
      await maestro.cloud.delete(orchestra.id, maestro.room.code);
      await until(() => leader.gone, 'the orchestra is not gone');
    });

    test('a PDF and every change of the score reach all members', () async {
      final random = Random(1);
      final pdf = Uint8List.fromList(List.generate(4 * 1024 * 1024, (_) => random.nextInt(256))); // several chunks
      final fileId = await maestro.room.upload(pdf);
      expect(listEquals(await (await player.room.pdf(fileId)).readAsBytes(), pdf), isTrue);
      await denied(player.cloud.put('files/${orchestra.id}/${newId()}/c0', 'abcd'));

      await addPiece();
      final bars = {'systems': [{'page': 0, 'staves': [{'top': 1.5, 'bot': 9}], 'xs': [0, 10, 20], 'nums': {'0': 5}, 'rests': []}]};
      player.room.send({'type': 'bars', 'pieceId': 'p1', 'partId': 'q1', 'auto': true, 'bars': bars}); // the first who opens it
      await until(() => maestro.room.state.pieces.single.parts.single.bars != null, 'the bars did not arrive');
      expect(maestro.room.state.pieces.single.parts.single.bars, bars);
      final same = maestro.room.state.pieces.single.parts.single.bars;

      maestro.mark('m1', 'all');
      await until(() => player.find('m1') != null, 'the mark did not arrive');
      expect(player.find('m1')!.by.name, 'Maestro');
      expect(player.find('m1')!.points, [const Point(1.5, 2.0)]);
      maestro.mark('m1', 'all', text: 'pizz.');
      await until(() => player.find('m1')?.value == 'pizz.', 'the changed mark did not arrive');
      expect(identical(same, maestro.room.state.pieces.single.parts.single.bars), isTrue);
      maestro.room.send({'type': 'marks.remove', 'ids': ['m1']});
      await until(() => player.find('m1') == null, 'the mark is still there');

      maestro.room
        ..send({'type': 'piece.add', 'piece': {'id': 'p2', 'kind': 'break', 'title': 'Interval', 'composer': '', 'minutes': 20, 'parts': []}})
        ..send({'type': 'piece.add', 'piece': {'id': 'p3', 'kind': 'piece', 'title': 'Serenade', 'composer': '', 'minutes': 5, 'parts': []}})
        ..send({'type': 'order', 'ids': ['p3', 'p1', 'p2']})
        ..send({'type': 'piece.update', 'pieceId': 'p1', 'patch': {'title': 'Suite in D'}});
      await until(() => player.room.state.pieces.map((p) => p.title).join(',') == 'Serenade,Suite in D,Interval', 'wrong programme');
      maestro.room.send({'type': 'piece.update', 'pieceId': 'p2', 'patch': {'removed': true}});
      await until(() => player.room.state.pieces.length == 2);
    });

    test('calls, ready signs, passage and latecomers', () async {
      await addPiece();
      Json call(String id, String kind, {int? bar, int? toBar, String audience = 'all'}) => {
        'type': 'call',
        'call': {'id': id, 'kind': kind, 'pieceId': 'p1', 'bar': bar, 'toBar': toBar, 'message': '', 'audience': audience},
      };
      maestro.room.send(call('c1', 'passage', bar: 9, toBar: 14));
      await until(() => player.room.state.passage?.toBar == 14, 'the passage did not arrive');
      maestro.room.send(call('c2', 'start', bar: 9));
      await until(() => player.room.state.call?.id == 'c2');
      expect(player.room.state.call!.by.isConductor, isTrue);
      player.room.send({'type': 'ack', 'callId': 'c2', 'id': player.cloud.uid});
      await until(() => maestro.room.state.call!.acks.contains(player.cloud.uid), 'the ready sign did not arrive');
      expect(player.room.state.log.map((c) => c.id), ['c2', 'c1']);
      expect(player.room.state.currentPieceId, 'p1');

      final late = Device('Late');
      await late.open(await late.cloud.join(maestro.room.code, 'Late', 'viola'));
      expect((late.room.state.call?.id, late.room.state.passage?.bar), ('c2', 9));
      late.room.close();
      maestro.room.send({'type': 'passage.clear'});
      maestro.room.send({'type': 'call.clear'});
      await until(() => player.room.state.call == null && player.room.state.passage == null);
    });

    test('nobody can do more than the chair allows', () async {
      await addPiece();
      final o = 'orchestras/${orchestra.id}';
      final (me, boss) = (player.cloud.uid, maestro.cloud.uid);
      maestro.mark('m1', 'all');
      await until(() => player.find('m1') != null);
      // a player who writes past the app
      final p = player.cloud;
      await denied(p.patch('$o/members/$me', {'chair': 'conductor'}));
      await denied(p.patch('$o/members/$me', {'chair': 'leader'}));
      await denied(p.patch('$o/members/$boss', {'name': 'X'}));
      await denied(p.put('$o/members/$boss', null));
      await denied(p.patch('$o/pieces/p1', {'title': 'X'}));
      await denied(p.put('$o/pieces/p1', null));
      await denied(p.patch('$o/info', {'owner': me}));
      await denied(p.put('$o/info/code', 'AAAAAAAA'));
      await denied(p.put(o, null));
      await denied(p.put('files/${orchestra.id}', null));
      await denied(p.put('$o/marks/m1', null));
      await denied(p.put('$o/marks/m2', {'by': me, 'audience': 'all', 'data': '{}'}));
      await denied(p.put('$o/marks/m3', {'by': boss, 'audience': 'cello', 'data': '{}'}));
      await denied(p.put('$o/call', {'id': 'c', 'kind': 'stop', 'by': me, 'audience': 'all', 'pieceId': 'p1', 'at': 1}));
      await denied(p.put('$o/passage', {'id': 'c', 'kind': 'passage', 'by': me, 'audience': 'all', 'pieceId': 'p1', 'at': 1}));
      await denied(p.put('$o/seen/$boss', {'.sv': 'timestamp'}));
      await denied(p.put('$o/junk', 1));
      await denied(p.put('codes/${maestro.room.code}', null));
      await denied(p.get('codes'));
      await denied(p.get(''));
      // a stranger
      final s = stranger.cloud;
      await denied(s.get(o));
      await denied(s.get('files/${orchestra.id}'));
      await denied(s.put('$o/members/${s.uid}', {'name': 'X', 'chair': 'player', 'section': 'viola', 'code': 'AAAAAAAA'}));
      await denied(s.put('$o/members/${s.uid}', {'name': 'X', 'chair': 'conductor', 'section': 'viola', 'code': maestro.room.code}));
      await denied(s.put('codes/BBBBBBBB', orchestra.id));
      // through the app the change is taken back, and it says so
      player.mark('m9', 'all');
      expect(player.find('m9'), isNotNull);
      await until(() => player.refused.isNotEmpty && player.find('m9') == null, 'the refused mark is still there');

      // a section leader: own section and strings (violin 1), bars calls only, not the chairs
      await maestro.room.setMember(leader.cloud.uid!, chair: 'leader');
      await until(() => leader.room.who.chair == 'leader');
      final l = leader.cloud;
      leader.mark('b1', 'strings');
      await until(() => player.find('b1') != null, 'the bowing did not arrive');
      await denied(l.put('$o/marks/b2', {'by': l.uid, 'audience': 'flute', 'data': '{}'}));
      await denied(l.put('$o/marks/m1', null));
      await denied(l.patch('$o/members/${l.uid}', {'section': 'flute'}));
      await denied(l.patch('$o/members/$me', {'chair': 'leader'}));
      await denied(l.put('$o/call', {'id': 'c', 'kind': 'stop', 'by': l.uid, 'audience': 'strings', 'pieceId': 'p1', 'at': 1}));
      await l.put('$o/call', {'id': 'c', 'kind': 'bar', 'by': l.uid, 'audience': 'strings', 'pieceId': 'p1', 'bar': 3, 'at': 1});
      // a second maestro cannot remove the founder
      await maestro.room.setMember(leader.cloud.uid!, chair: 'conductor');
      await denied(l.put('$o/members/$boss', null));
      await denied(l.patch('$o/members/$boss', {'chair': 'player'}));
      await denied(l.put(o, null));
      await l.patch('$o/members/$me', {'chair': 'leader'});
    });

    test('without a connection: the music is there, and changes are sent later', () async {
      await addPiece();
      player.room.close();
      await Future<void>.delayed(const Duration(milliseconds: 300));
      // the same device, away from the network
      final away = Cloud(player.store, address: const CloudAddress(database: 'http://127.0.0.1:1', signUp: 'http://127.0.0.1:1', refresh: 'http://127.0.0.1:1', key: 'x'));
      await maestro.room.setMember(player.cloud.uid!, chair: 'leader');
      final hooks = RoomHooks(onChange: (_) {}, onPeople: (_) {}, onStatus: (_) {}, onRefused: (_) {}, onSaveFailed: () {});
      final offline = CloudRoom(away, orchestra, player.store, hooks, onGone: () {});
      await offline.open();
      expect(offline.state.pieces.single.title, 'Suite');
      offline.send({
        'type': 'marks.put',
        'marks': [{'id': 'off1', 'pieceId': 'p1', 'partId': 'q1', 'page': 0, 'type': 'text', 'pts': [[1, 2]], 'size': 9, 'value': 'V', 'color': '#d11f3a', 'audience': 'cello', 'at': 1, 'by': offline.who.json}],
      });
      expect(offline.state.marks.single.id, 'off1');
      offline.close();
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(maestro.find('off1'), isNull);
      await player.open(orchestra);
      await until(() => maestro.find('off1') != null, 'the late change did not arrive');
    });

    test('the maestro’s account: a new device, a wrong password, members without one', () async {
      final email = maestro.account.email!;
      await refused('emailUsed', stranger.account.signUp(email, 'another password', stranger.member));
      await refused('weakPassword', stranger.account.signUp(newEmail(), 'short', stranger.member));
      await refused('badEmail', stranger.account.signUp('nobody', 'long enough', stranger.member));
      await refused('badSignIn', stranger.account.signIn(email, 'wrong password'));
      await refused('badSignIn', stranger.account.signIn(newEmail(), 'correct horse'));
      expect(stranger.account.signedIn, isFalse);
      await refused('needSignIn', stranger.account.token());
      await denied(player.member.create('Without an account', 'X'));
      await stranger.account.resetPassword(email, 'ar');

      final phone = Device('New phone');
      await phone.account.signIn(' $email ', 'correct horse');
      expect(phone.account.orchestras, [orchestra]);
      await phone.open(orchestra);
      expect((phone.room.isFounder, phone.room.who.chair), (true, 'conductor'));
      phone.room.close();
      phone.account.signOut();
      expect((phone.account.signedIn, phone.account.orchestras.length), (false, 0));

      await denied(player.member.get('users/${maestro.account.uid}'));
      await denied(player.member.put('users/${maestro.account.uid}/${orchestra.id}', 'X'));
      await denied(player.member.put('users/${player.member.uid}/${orchestra.id}', 'X'));
    });

    test('an orchestra founded without an account keeps its maestro when the account is made', () async {
      // as version 1.1.0 left it: the founder is an anonymous sign-in
      final old = Device('Old');
      final token = await old.member.token(), id = newId();
      final made = await http.patch(
        Uri.parse('${address.database}/.json?ns=${address.query['ns']}'),
        headers: {'Authorization': 'Bearer owner'}, // past the rules, only in the emulator
        body: jsonEncode({
          'orchestras/$id/info': {'name': 'Old one', 'owner': old.member.uid, 'code': 'OLDC2345'},
          'orchestras/$id/members/${old.member.uid}': {'name': 'Old', 'chair': 'conductor', 'section': 'violin1'},
          'codes/OLDC2345': id,
        }),
      );
      expect((made.statusCode, token.isNotEmpty), (200, true));
      old.member.remember((id: id, name: 'Old one'));
      final uid = old.member.uid, email = newEmail();
      await old.account.signUp(email, 'correct horse', old.member);
      expect((old.account.uid, old.member.signedIn), (uid, false));
      await old.open((id: id, name: 'Old one'));
      expect(old.room.isFounder, isTrue);
      old.room.close();
      final phone = Device('New phone');
      await phone.account.signIn(email, 'correct horse');
      expect(phone.account.orchestras.single.id, id);
      await phone.account.create('A second one', 'Old');
      expect(phone.account.orchestras, hasLength(2));
    });

    test('anyone may ask for a deletion, once, and nobody can read or change what was asked', () async {
      final asker = Device('asker').member, other = Device('other').member;
      final id = newId(), path = 'deletionRequests/$id';
      final request = {'contact': 'someone@example.com', 'name': '', 'orchestra': 'Test', 'message': 'Please delete my marks', 'language': 'en', 'at': {'.sv': 'timestamp'}};
      await denied(asker.put(path, {...request, 'message': ''}));
      await denied(asker.put(path, {...request, 'message': 'x' * 2001}));
      await denied(asker.put(path, {...request, 'extra': 1}));
      await denied(asker.put(path, {...request, 'at': 5}));
      await denied(asker.put('deletionRequests/other', request));
      await asker.put(path, request);
      await denied(asker.put(path, {...request, 'message': 'changed'}));
      await denied(asker.put(path, null));
      for (final who in [asker, other]) {
        await denied(who.get(path));
        await denied(who.get('deletionRequests'));
      }
    });

    test('deleting the account deletes its orchestras and nobody else’s', () async {
      final other = Device('Other maestro');
      await other.account.signUp(newEmail(), 'correct horse', other.member);
      final kept = await other.account.create('Kept', 'Other');
      final email = maestro.account.email!;
      await refused('badSignIn', maestro.account.deleteAccount('wrong password'));
      expect(maestro.account.signedIn, isTrue);
      await maestro.account.deleteAccount('correct horse');
      expect(maestro.account.signedIn, isFalse);
      await until(() => player.gone, 'the orchestra is still there');
      await refused('badSignIn', stranger.account.signIn(email, 'correct horse'));
      expect(await other.account.get('orchestras/${kept.id}/info/name'), 'Kept');
    });
  });
}
