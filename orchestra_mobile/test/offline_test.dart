// The app on its own: no server, and nothing lost.
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:orchestra_mobile/core/desk.dart';
import 'package:orchestra_mobile/core/store.dart';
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
    folder = Directory.systemTemp.createTempSync('orchestra');
    SharedPreferences.setMockInitialValues({'account': '{"uid":"maestro"}'}); // signed in: nothing is locked
    HttpOverrides.global = network = _NoNetwork();
  });
  tearDown(() {
    HttpOverrides.global = null;
    folder.deleteSync(recursive: true);
  });

  Future<Desk> start() async {
    final desk = Desk(Store(await SharedPreferences.getInstance(), folder));
    await desk.openMyScores();
    return desk;
  }

  PartDraft part(String kind) => PartDraft(kind: kind, name: '$kind.pdf', pdf: Uint8List.fromList('%PDF-$kind'.codeUnits));
  Future<void> fill(Desk desk) async {
    await desk.savePiece(open: false, isBreak: false, title: 'Suite', composer: 'Test', minutes: 12, parts: [part('score'), part('violin1')]);
    await desk.savePiece(open: false, isBreak: true, title: 'Interval', composer: '', minutes: 20);
    await desk.savePiece(open: false, isBreak: false, title: 'Serenade', composer: '', minutes: 5, parts: [part('score')]);
  }

  Future<void> written() => Future<void>.delayed(const Duration(milliseconds: 300));

  test('programme, parts, marks and maestro tools work without a server and are there after a restart', () async {
    var desk = await start();
    expect(desk.isLocal && desk.online && desk.who.isConductor, isTrue);
    await fill(desk);
    desk.movePiece(2, 0);
    final suite = desk.pieces.firstWhere((p) => p.title == 'Suite');
    desk
      ..pieceId = suite.id
      ..partId = suite.parts.first.id;
    expect(desk.writesForOthers, isTrue);
    desk.commit([(before: null, after: desk.newMark(0, 'text', const [], 9, 'arco'))]);
    desk.audience = 'strings';
    desk.commit([(before: null, after: desk.newMark(0, 'glyph', const [], 9, 'downbow'))]);
    desk.setBars('10', '18');
    desk.instructAtBar('passage');
    await written();

    desk = await start();
    expect(desk.pieces.map((p) => p.title), ['Serenade', 'Suite', 'Interval']);
    expect(desk.state.passage?.toBar, 18);
    expect(desk.state.marks, hasLength(1));
    expect(desk.mine, hasLength(1));
    for (final p in desk.pieces.expand((p) => p.parts)) {
      expect((await desk.room!.pdf(p.fileId)).existsSync(), isTrue);
    }
    expect(network.asked, 0, reason: 'the app must not look for a server by itself');
  });

  test('a damaged file is set aside and the last good copy is used', () async {
    await fill(await start());
    await written();
    await start(); // reading it keeps a copy
    final state = File('${folder.path}/rooms/my-scores/state.json')..writeAsStringSync('{"pieces": [');
    final desk = await start();
    expect(desk.pieces, hasLength(3));
    expect(File('${state.path}.damaged').existsSync(), isTrue);
  });
}
