// What the maestro does with the writing tools, on the screens of the members: two whole apps (without their windows), and the
// real rules in the Firebase emulators. Runs like cloud_test.dart:
//   firebase emulators:exec --project demo-maestro --only auth,database "flutter test test/live_edit_test.dart --dart-define=EMULATOR=true"
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:orchestra_mobile/core/desk.dart';
import 'package:orchestra_mobile/core/model.dart';
import 'package:orchestra_mobile/core/store.dart';

import 'cloud_test.dart' show MemoryPrefs, address, emulator, newEmail, until;

/// Two lines of four bars, 200 high from [top]; the full score and the part have them in other places.
Json barsFrom(double top) => {
  'systems': [
    for (final (i, page) in [0, 1].indexed)
      {
        'page': page, 'staves': [{'top': top, 'bot': top + 40}], 'xs': [100, 300, 500, 700, 900], //
        'nums': {'0': 1 + 4 * i}, 'rests': [],
      },
  ],
};

void main() {
  group('in the emulator', skip: emulator ? false : 'needs the Firebase emulators', () {
    late Desk maestro, player;
    final toasts = <Toast>[];

    Desk desk() => Desk(Store(MemoryPrefs(), Directory.systemTemp.createTempSync('live')), address: address)..language = 'en';

    setUp(() async {
      toasts.clear();
      maestro = desk();
      player = desk();
      await maestro.account.signUp(newEmail(), 'correct horse', maestro.device);
      await maestro.openOrchestra(await maestro.account.create('Baghdad Strings', 'Maestro'));
      await until(() => maestro.online && maestro.who.isConductor);
      maestro.room!.send({
        'type': 'piece.add',
        'piece': {
          'id': 'p1', 'kind': 'piece', 'title': 'Suite', 'composer': '', 'minutes': 5, //
          'parts': [
            {'id': 'full', 'kind': 'score', 'fileId': newId(), 'fileName': 'a.pdf', 'bars': barsFrom(100)},
            {'id': 'cello', 'kind': 'cello', 'fileId': newId(), 'fileName': 'b.pdf', 'bars': barsFrom(500)},
          ],
        },
      });
      await player.openOrchestra(await player.joinOrchestra(maestro.cloudRoom!.code, 'Sara', 'cello'));
      await until(() => player.online && player.partId == 'cello' && maestro.partId == 'full', 'the piece did not open');
      player.toasts.listen(toasts.add);
    });
    tearDown(() {
      maestro.dispose();
      player.dispose();
    });

    /// As ScoreView does it when the finger is lifted. Bar 2 of the full score.
    Mark write(Desk desk, {String text = 'arco', double x = 400, int page = 0}) {
      final mark = desk.newMark(page, 'text', [Point(x, 90)], 9, text);
      desk.commit([(before: null, after: mark)]);
      return mark;
    }

    Mark? seen(String id) => player.marks.shown.where((m) => m.id == id).firstOrNull;

    test('what the maestro writes, moves, colours, erases and undoes is on the stand of the members at once', () async {
      final mark = write(maestro);
      await until(() => seen(mark.id) != null, 'the edit did not reach the member');
      expect(seen(mark.id)!.points.single, const Point(400.0, 490.0), reason: 'the same bar of the own part');

      maestro.commit([(before: mark, after: mark.copyWith({'pts': [[600.0, 90.0]]}))]);
      await until(() => seen(mark.id)?.points.single.x == 600, 'the move did not arrive');
      maestro.pick(mark.id);
      maestro.pickColor('#1f4fd1');
      await until(() => seen(mark.id)?.color == '#1f4fd1', 'the colour did not arrive');
      maestro.pick(mark.id);
      maestro.removePicked();
      await until(() => seen(mark.id) == null, 'the mark was not erased');
      maestro.undo();
      await until(() => seen(mark.id) != null, 'undo did not arrive');
    });

    test('the member is told where something new is, and can go there', () async {
      final here = write(maestro, x: 400, page: 1);
      await until(() => player.fresh.contains(here.id), 'the new mark is not lit up');
      await until(() => toasts.any((t) => t.text == 'New marks: Bar 6'), 'the member was not told');
      expect(toasts.last.action, isNotNull);
      expect(maestro.fresh, isEmpty, reason: 'the own mark is no news');

      await Future<void>.delayed(const Duration(seconds: 3)); // the member is not told more often than every 6 seconds
      // on a bar the own part doesn't have: it is shown on the part it was written on
      maestro.barTool = 'number';
      await maestro.editBars(1, const Point(150, 110), const Point(150, 110), (_) async => 50);
      await until(() => player.barsOf(player.piece!.parts.first).last.n == 53);
      final elsewhere = write(maestro, text: 'pizz.', page: 1);
      await until(() => player.marks.unplaced.any((m) => m.id == elsewhere.id));
      await until(() => toasts.any((t) => t.text == 'New marks: ${player.t('score')}'), 'the member was not told of the other part');
      toasts.last.run!();
      await until(() => player.partId == 'full' && seen(elsewhere.id) != null, 'the other part did not open');
    });

    test('private marks stay private, and a player writes only for themself', () async {
      expect(maestro.audience, 'all');
      expect(player.audience, 'me');
      maestro.audience = 'me';
      final secret = write(maestro);
      final note = write(player);
      maestro.audience = 'cello';
      final open = write(maestro, x: 600);
      await until(() => seen(open.id) != null);
      expect(player.state.marks.map((m) => m.id), [open.id]);
      expect(maestro.state.marks.map((m) => m.id), [open.id]);
      expect((maestro.mine.single.id, player.mine.single.id), (secret.id, note.id));
      await maestro.setMember(player.who.id, chair: 'leader');
      await until(() => player.who.chair == 'leader');
      expect((player.audience, player.callAudience), ('me', 'cello'));
    });

    test('a piece of My scores comes to the orchestra with its marks', () async {
      final orchestra = maestro.orchestras.single;
      await maestro.openMyScores();
      final pdf = Uint8List.fromList('%PDF-1'.codeUnits);
      await maestro.savePiece(
        open: false, isBreak: false, title: 'Serenade', composer: '', minutes: 3, //
        parts: [PartDraft(kind: 'score', name: 's.pdf', pdf: pdf, bars: barsFrom(100)), PartDraft(kind: 'cello', name: 'c.pdf', pdf: pdf, bars: barsFrom(500))],
      );
      final piece = maestro.pieces.single;
      maestro
        ..pieceId = piece.id
        ..partId = piece.parts.first.id;
      write(maestro, text: 'solo');
      final marks = maestro.marksOn(piece);
      expect(marks, hasLength(1));
      await maestro.sharePiece(piece, orchestra, marks: marks);
      await until(() => player.pieces.length == 2 && player.state.marks.length == 1, 'the marks did not come along');
      await player.openPiece(player.pieces.last.id);
      expect(player.marks.shown.single.value, 'solo');
      expect(player.marks.shown.single.points.single, const Point(400.0, 490.0));
    });

    test('an instruction sounds once on both devices, only where the sound is on, and not for old ones', () async {
      var atMaestro = 0, atPlayer = 0, atLate = 0;
      maestro.chimes.listen((_) => atMaestro++);
      player.chimes.listen((_) => atPlayer++);
      maestro.instruct('note', message: 'Softer');
      await until(() => player.call?.message == 'Softer' && atPlayer > 0, 'no sound at the member');
      player.ready(player.call!); // the ready sign changes the instruction, but is no new one
      await until(() => maestro.call!.acks.isNotEmpty);
      expect((atMaestro, atPlayer), (1, 1));

      final late = desk();
      addTearDown(late.dispose);
      late.chimes.listen((_) => atLate++);
      await late.openOrchestra(await late.joinOrchestra(maestro.cloudRoom!.code, 'Late', 'viola'));
      await until(() => late.online && late.call?.message == 'Softer');

      player.setSound(false);
      maestro.instruct('stop');
      await until(() => player.call?.kind == 'stop' && late.call?.kind == 'stop' && atLate > 0);
      expect((atMaestro, atPlayer, atLate), (2, 1, 1), reason: 'the old instruction was silent for the late one');

      maestro.instruct('note', message: 'Only violins', audience: 'violin1');
      await until(() => player.state.log.length == 3);
      await Future<void>.delayed(const Duration(milliseconds: 200));
      expect((atMaestro, atPlayer, atLate), (3, 1, 1), reason: 'not for the others');
    });

    test('a mark of the maestro sounds at the member', () async {
      var sounds = 0;
      player.chimes.listen((_) => sounds++);
      write(maestro);
      await until(() => sounds == 1, 'no sound');
      write(player..audience = 'me');
      await Future<void>.delayed(const Duration(seconds: 1));
      expect(sounds, 1, reason: 'not for the own ones');
    });

    test('the maestro clears the history for everyone; a member cannot', () async {
      maestro.instruct('stop');
      maestro.instruct('note', message: 'Softer');
      await until(() => player.instructions.length == 2);
      player.clearLog(); // is not offered; the database refuses it
      await until(() => toasts.any((t) => t.text == player.t('cloudDenied')), 'it was not refused');
      expect((player.instructions.length, maestro.instructions.length), (2, 2));
      maestro.clearLog();
      await until(() => player.instructions.isEmpty && maestro.instructions.isEmpty, 'the history is still there');
      maestro.instruct('stop');
      await until(() => player.instructions.length == 1, 'nothing arrives after clearing');
    });

    test('clearing the notes: a member the own ones, the maestro everyone’s, and undo', () async {
      final shared = write(maestro), other = write(maestro, x: 600);
      await until(() => seen(shared.id) != null && seen(other.id) != null);
      final own = write(player..audience = 'me');
      expect(player.clearable.own.single.id, own.id);
      expect(player.clearable.shared, isEmpty);
      player.clearMarks(player.clearable.own);
      expect(player.mine, isEmpty);
      expect(seen(shared.id), isNotNull);
      player.undo();
      expect(player.mine.single.id, own.id);

      maestro.clearMarks(maestro.clearable.shared);
      await until(() => seen(shared.id) == null && seen(other.id) == null, 'the notes are still there');
      expect(player.mine, hasLength(1), reason: 'private marks of others are never touched');
      maestro.undo();
      await until(() => seen(shared.id) != null && seen(other.id) != null, 'undo did not bring them back');
    });

    test('corrected bars reach the members', () async {
      maestro.barTool = 'number';
      await maestro.editBars(0, const Point(150, 110), const Point(150, 110), (_) async => 21);
      await until(() => player.barsOf(player.piece!.parts.first).first.n == 21, 'the bar number did not arrive');
    });

    test('the maestro calls a bar without choosing for whom', () async {
      maestro.callBar(3);
      await until(() => player.call?.bar == 3, 'the call did not arrive');
    });
  });
}
