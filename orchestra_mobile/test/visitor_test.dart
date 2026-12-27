// Without an account or an invite code the app can only be looked at.
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orchestra_mobile/core/desk.dart';
import 'package:orchestra_mobile/core/store.dart';
import 'package:orchestra_mobile/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _NoNetwork extends HttpOverrides {
  int asked = 0;
  @override
  HttpClient createHttpClient(SecurityContext? context) => _NoClient(this);
}

/// Making one is harmless; asking anything of the network is counted, and fails.
class _NoClient implements HttpClient {
  _NoClient(this.network);
  final _NoNetwork network;
  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) {
    network.asked++;
    throw const SocketException('no network in this test');
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory folder;
  late _NoNetwork network;

  setUp(() {
    folder = Directory.systemTemp.createTempSync('visitor');
    HttpOverrides.global = network = _NoNetwork();
  });
  tearDown(() {
    HttpOverrides.global = null;
    folder.deleteSync(recursive: true);
  });

  Future<Desk> start([Map<String, Object> kept = const {}]) async {
    SharedPreferences.setMockInitialValues({'language': '"ar"', ...kept});
    final desk = Desk(Store(await SharedPreferences.getInstance(), folder));
    await desk.start();
    return desk;
  }

  test('a visitor sees the sample, and every feature is locked', () async {
    final desk = await start();
    expect((desk.unlocked, desk.welcoming, desk.room), (false, true, null));
    await desk.visit();
    expect((desk.visiting, desk.welcoming), (true, false));
    final piece = desk.pieces.first;
    desk
      ..pieceId = piece.id
      ..partId = piece.parts.first.id;
    expect(desk.bars.length, 32);
    expect(desk.marks.shown, isNotEmpty);
    expect(await (await desk.room!.pdf(piece.parts.first.fileId)).readAsString(encoding: latin1), startsWith('%PDF'));

    final before = jsonEncode(desk.state.json);
    var asks = 0;
    desk.lockedAsks.listen((_) => asks++);
    Future<void> isLocked(String what, Object? Function() use) async {
      final had = asks;
      final result = use();
      if (result is Future) await result;
      await Future<void>.delayed(Duration.zero);
      expect(asks, had + 1, reason: '$what asks for a sign-in, once');
    }

    for (final tool in ['pen', 'highlight', 'erase', 'select', ...trays.keys, 'bars', 'call', 'pick']) {
      await isLocked(tool, () => desk.setTool(tool));
      expect(desk.tool, 'read');
    }
    final mark = desk.newMark(0, 'text', const [Point(100, 100)], 9, 'arco');
    await isLocked('writing', () => desk.commit([(before: null, after: mark)]));
    await isLocked('erasing', () => desk.commit([(before: desk.marks.shown.first, after: null)]));
    await isLocked('adding', () => desk.savePiece(isBreak: false, title: 'Mine', composer: '', minutes: 1));
    await isLocked('removing', () => desk.removePiece(piece));
    await isLocked('order', () => desk.movePiece(0, 1));
    await isLocked('finding bars', desk.findBars);
    await isLocked('correcting bars', () => desk.editBars(0, const Point(0, 0), const Point(9, 9), (_) async => 1));
    await isLocked('clearing the notes', () => desk.clearMarks(desk.clearable.shared));
    await isLocked('clearing the history', desk.clearLog);
    await isLocked('stop', () => desk.instruct('stop'));
    await isLocked('start', () => desk.instructAtBar('start'));
    await isLocked('picking', () => desk.startPicking(panelCovers: true));
    await isLocked('anything else sent to the room', () => desk.room!.send({'type': 'passage.clear'}));
    expect(jsonEncode(desk.state.json), before);
    expect(desk.mine, isEmpty);
    expect(network.asked, 0);

    await desk.openMyScores(); // the way out of the sample is the first page, not "My scores"
    expect((desk.room, desk.welcoming), (null, true));
  });

  test('an account or an invite code opens the app; earlier scores are kept', () async {
    File('${folder.path}/rooms/my-scores/state.json')
      ..createSync(recursive: true)
      ..writeAsStringSync(jsonEncode({'rev': 0, 'pieces': [{'id': 'a', 'kind': 'piece', 'title': 'Suite', 'parts': []}], 'marks': {}, 'call': null}));
    var desk = await start();
    expect((desk.welcoming, desk.keptScores), (true, true));
    for (final kept in [
      {'account': '{"uid":"maestro","email":"m@example.com"}'},
      {'cloud': '{"uid":"member"}', 'orchestras': '[{"id":"o","name":"Test"}]'},
    ]) {
      desk = await start(kept);
      expect((desk.unlocked, desk.visiting, desk.welcoming), (true, false, false));
      expect(desk.pieces.single.title, 'Suite');
    }
    desk = await start({'cloud': '{"uid":"member"}', 'orchestras': '[]'}); // left, or removed by the maestro
    expect((desk.unlocked, desk.welcoming), (false, true));
  });

  testWidgets('signing out locks the app again', (tester) async {
    tester.view
      ..physicalSize = const Size(400, 900)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final desk = (await tester.runAsync(() => start({'account': '{"uid":"maestro","email":"m@example.com"}'})))!;
    desk.openOrchestras();
    await tester.pumpWidget(OrchestraApp(desk));
    expect(find.text('m@example.com'), findsOneWidget);
    await tester.ensureVisible(find.text(desk.t('signOut')));
    await tester.tap(find.text(desk.t('signOut')));
    await tester.pumpAndSettle();
    await tester.tap(find.text(desk.t('signOut')).last); // yes
    await tester.pumpAndSettle();
    expect(desk.unlocked, isFalse);
    await tester.ensureVisible(find.byTooltip(desk.t('back')));
    await tester.tap(find.byTooltip(desk.t('back')));
    await tester.pumpAndSettle();
    expect(find.text(desk.t('visit')), findsOneWidget);
  });

  for (final (name, size) in [('phone', const Size(360, 640)), ('phone on its side', const Size(740, 360)), ('tablet', const Size(1180, 820))]) {
    for (final language in ['ar', 'en']) {
      testWidgets('first page and locks fit: $name, $language', (tester) async {
        tester.view
          ..physicalSize = size
          ..devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        final desk = (await tester.runAsync(() => start({'language': '"$language"'})))!;
        await tester.pumpWidget(OrchestraApp(desk));
        await tester.pump();
        await tester.ensureVisible(find.text(desk.t('visit')));
        await tester.pump();
        await tester.tap(find.text(desk.t('iAmMember')));
        await tester.pump();
        expect(find.text(desk.t('inviteCode')), findsOneWidget);
        await tester.runAsync(desk.openMyScores);
        await tester.pump();
        await tester.ensureVisible(find.text(desk.t('iAmMaestro')));
        await tester.tap(find.text(desk.t('iAmMaestro')));
        await tester.pump();
        expect(find.text(desk.t('signUp')), findsOneWidget);
      });
    }
  }
}
