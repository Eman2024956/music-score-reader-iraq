import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:orchestra_mobile/core/bars.dart';
import 'package:orchestra_mobile/core/model.dart';
import 'package:orchestra_mobile/core/texts.dart';

Who who(String id, String chair, [String section = 'violin1']) =>
    Who.of(id: id * 6, name: id, chair: chair, section: section);
final conductor = who('c', 'conductor');

/// Numbers may differ in the last digits.
void expectSame(dynamic actual, dynamic expected, String where) {
  if (expected is List) {
    expect((actual as List).length, expected.length, reason: where);
    for (final (i, e) in expected.indexed) {
      expectSame(actual[i], e, '$where[$i]');
    }
  } else if (expected is Map) {
    for (final key in expected.keys) {
      expectSame(actual[key], expected[key], '$where.$key');
    }
  } else if (expected is num) {
    expect(actual, closeTo(expected, 0.001), reason: where);
  } else {
    expect(actual, expected, reason: where);
  }
}

void main() {
  // test/data/web_bars.json: page images, and what demo/orchestra/bars.js finds on them
  final web = jsonDecode(File('test/data/web_bars.json').readAsStringSync());
  for (final page in web['pages']) {
    test('finds the same bars as the web version: ${page['name']}', () {
      final bits = gzip.decode(base64Decode(page['ink']));
      final int w = page['width'], h = page['height'];
      final ink = Uint8List.fromList([for (var i = 0; i < w * h; i++) bits[i >> 3] >> (i & 7) & 1]);
      final systems = [
        for (final s in detectSystems(ink, w, h)) <String, dynamic>{'page': 0, ...s},
      ];
      applyPrintedNumbers(systems, [
        for (final word in page['words'])
          (
            page: 0,
            x: (word['x'] as num).toDouble(),
            y: (word['y'] as num).toDouble(),
            text: word['str'] as String,
          ),
      ]);
      expectSame(systems, page['systems'], 'systems');
      expectSame([for (final b in listBars({'systems': systems})) [b.n, b.check, b.x0, b.x1]], page['bars'], 'bars');
    });
  }

  test('carries a mark to the same bar of another part, like the web version', () {
    List<Bar> bars(int i) => listBars({'systems': web['pages'][i]['systems']});
    expectSame(carryMark(Mark(web['mark']), bars(1), bars(2))!.json, web['carried'], 'mark');
    expect(carryMark(Mark(web['mark']), bars(1), const []), isNull);
  });

  test('a passage and a call find a multi-bar rest', () {
    final list = listBars({
      'systems': [
        {
          'page': 0,
          'staves': [{'top': 100, 'bot': 140}],
          'xs': [0, 100, 200, 300],
          'nums': <String, dynamic>{},
          'rests': [1],
        },
        {
          'page': 0,
          'staves': [{'top': 300, 'bot': 340}],
          'xs': [0, 100],
          'nums': {'0': 11},
          'rests': [],
        },
      ],
    });
    expect(list.map((b) => b.n), [1, 2, 10, 11]);
    expect(findBar(list, 7)!.inside, isTrue);
    expect(findBar(list, 7)!.bar.n, 2);
    expect(findBar(list, 99), isNull);
    expect(passageBars(list, 5, 10).map((b) => b.n), [2, 10]);
  });

  test('who may write for whom', () {
    expect(who('m', 'leader').audiences, ['me', 'violin1', 'strings']);
    expect(who('a', 'leader', 'viola').audiences, ['me', 'viola']);
    expect(who('p', 'player').audiences, ['me']);
    expect(who('e', 'player', 'cello').isAddressed('strings'), isTrue);
    expect(who('f', 'player', 'flute').isAddressed('strings'), isFalse);
    expect(conductor.canShare('me'), isFalse);
  });

  test('applies the changes of a room', () {
    final state = RoomState.empty();
    for (final id in ['one111', 'two222', 'three3']) {
      state.apply({
        'type': 'piece.add',
        'piece': {'id': id, 'kind': 'piece', 'title': id, 'minutes': 5, 'parts': []},
      });
    }
    state.apply({'type': 'order', 'ids': ['three3', 'one111', 'two222']});
    expect(state.pieces.map((p) => p.id), ['three3', 'one111', 'two222']);
    state.apply({'type': 'piece.update', 'pieceId': 'two222', 'patch': {'removed': true}});
    expect(state.pieces.length, 2);
    state.apply({
      'type': 'part.add',
      'pieceId': 'one111',
      'part': {'id': 'part11', 'kind': 'viola', 'fileId': 'ffffff', 'bars': null},
    });
    final bars = {'type': 'bars', 'pieceId': 'one111', 'partId': 'part11'};
    state.apply({...bars, 'bars': {'systems': [1]}});
    state.apply({...bars, 'auto': true, 'bars': {'systems': []}});
    expect(state.pieces[1].parts[0].bars!['systems'], [1], reason: "a detection doesn't replace corrected bars");

    void call(String id, String kind, {int? bar, int? toBar, String audience = 'all'}) => state.apply({
      'type': 'call',
      'call': {
        'id': id, 'kind': kind, 'pieceId': 'one111', 'bar': bar, 'toBar': toBar, //
        'message': '', 'audience': audience, 'by': conductor.json, 'at': 1,
      },
    });
    call('call01', 'passage', bar: 5, toBar: 9);
    call('call02', 'stop');
    expect(state.call!.kind, 'stop');
    expect(state.passage!.toBar, 9, reason: 'the passage stays marked after a stop');
    expect(state.currentPieceId, 'one111');
    for (var i = 0; i < 2; i++) {
      state.apply({'type': 'ack', 'callId': 'call02', 'id': 'player'});
    }
    expect(state.call!.acks, ['player']);
    expect(state.log.map((c) => c.id), ['call02', 'call01']);
    state.apply({'type': 'passage.clear'});
    expect(state.passage, isNull);
  });

  test('file names and texts', () {
    expect(guessKind('Beethoven 5 - Violin II.pdf'), 'violin2');
    expect(guessKind('Mahler_Viola.pdf'), 'viola');
    expect(guessKind('Symphony full score.pdf'), 'score');
    expect(guessKind('scan 001.pdf'), isNull);
    expect(t('ar', 'conductor'), 'المايسترو');
    expect(t('en', 'readyCount', {'n': 1, 'total': 3}), '1 of 3 ready');
  });
}
