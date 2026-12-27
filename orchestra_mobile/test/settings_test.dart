// The dark look, the sound switch, clearing the notes and the way to the sign-in, on the screen.
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orchestra_mobile/core/desk.dart';
import 'package:orchestra_mobile/core/store.dart';
import 'package:orchestra_mobile/main.dart';
import 'package:orchestra_mobile/ui/side_panel.dart';
import 'package:orchestra_mobile/ui/theme.dart';
import 'package:orchestra_mobile/ui/tools.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  late Directory folder;
  setUp(() => folder = Directory.systemTemp.createTempSync('settings'));
  tearDown(() {
    darkLook = false;
    folder.deleteSync(recursive: true);
  });

  Future<Desk> start([Map<String, Object> kept = const {}]) async {
    SharedPreferences.setMockInitialValues({'language': '"en"', ...kept});
    return Desk(Store(await SharedPreferences.getInstance(), folder));
  }

  test('the look and the sound are kept on the device', () async {
    final desk = await start();
    expect((desk.dark, desk.soundOn), (false, true));
    var sounds = 0;
    desk.chimes.listen((_) => sounds++);
    desk
      ..setDark(true)
      ..setSound(false);
    await Future<void>.delayed(Duration.zero);
    expect(sounds, 0);
    final again = Desk(desk.store);
    expect((again.dark, again.soundOn), (true, false));
    desk.setSound(true);
    await Future<void>.delayed(Duration.zero);
    expect(sounds, 1, reason: 'one hears what was switched on');
  });

  double contrast(Color a, Color b) {
    final (l, m) = (a.computeLuminance(), b.computeLuminance());
    return (max(l, m) + 0.05) / (min(l, m) + 0.05);
  }

  for (final dark in [false, true]) {
    test('every text can be read, dark: $dark', () {
      darkLook = dark;
      for (final (name, text, behind) in [
        ('text', textColor, panelColor), ('card', textColor, cardColor), ('grey', muted, panelColor), ('grey on card', muted, cardColor), //
        ('violet', violet, panelColor), ('violet on card', violet, cardColor), ('chosen', violet, violetSoft), ('button', onViolet, violet),
        ('visitor', textColor, violetSoft), ('error', dangerText, cardColor), ('ready', goText, panelColor), ('passage', textColor, goSoft),
      ]) {
        expect(contrast(text, behind), greaterThan(4.5), reason: name);
      }
      expect(deskTheme().brightness, dark ? Brightness.dark : Brightness.light);
    });
  }

  testWidgets('the whole screen changes with the look, at once', (tester) async {
    tester.view
      ..physicalSize = const Size(400, 850)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final desk = (await tester.runAsync(() async {
      final desk = await start({'account': '{"uid":"maestro"}'});
      await desk.openMyScores();
      await desk.savePiece(
        open: false, isBreak: false, title: 'Suite', composer: '', minutes: 1, //
        parts: [PartDraft(kind: 'score', name: 'a.pdf', pdf: Uint8List.fromList('%PDF-'.codeUnits))],
      );
      return desk;
    }))!;
    desk
      ..pieceId = desk.pieces.single.id
      ..partId = desk.pieces.single.parts.single.id;
    await tester.pumpWidget(OrchestraApp(desk));
    await tester.pump();
    Color bar() => tester.widget<Material>(find.descendant(of: find.byType(ToolBar), matching: find.byType(Material)).first).color!;
    expect(bar(), Colors.white);
    desk.setDark(true);
    await tester.pump(const Duration(seconds: 1));
    expect(bar(), const Color(0xff242136));
    desk.setDark(false);
    await tester.pump(const Duration(seconds: 1));
    expect(bar(), Colors.white);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('"Sign in" opens the form for an existing account', (tester) async {
    final desk = (await tester.runAsync(start))!;
    desk.openOrchestras(asMaestro: true, signIn: true);
    await tester.pumpWidget(OrchestraApp(desk));
    expect(find.text(desk.t('password')), findsOneWidget);
    expect(find.text(desk.t('signIn')), findsOneWidget);
    expect(find.text(desk.t('newPassword')), findsNothing);
  });

  testWidgets('the notes are cleared after a question, and come back', (tester) async {
    tester.view
      ..physicalSize = const Size(360, 700)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final desk = (await tester.runAsync(() async {
      final desk = await start({'account': '{"uid":"maestro"}'});
      await desk.openMyScores();
      await desk.savePiece(
        open: false, isBreak: false, title: 'Suite', composer: '', minutes: 1, //
        parts: [PartDraft(kind: 'score', name: 'a.pdf', pdf: Uint8List.fromList('%PDF-'.codeUnits))],
      );
      return desk;
    }))!;
    desk
      ..pieceId = desk.pieces.single.id
      ..partId = desk.pieces.single.parts.single.id
      ..tab = 'notes'
      ..redraw();
    for (final x in [100.0, 200.0]) {
      desk.commit([(before: null, after: desk.newMark(0, 'text', [Point(x, 90)], 9, 'arco'))]);
    }
    desk.setDark(true);
    darkLook = true;
    await tester.pumpWidget(
      ListenableBuilder(
        listenable: desk,
        builder: (_, _) => DeskScope(desk: desk, child: MaterialApp(theme: deskTheme(), home: const Scaffold(body: SidePanel(covers: false)))),
      ),
    );
    expect(find.text('arco'), findsNWidgets(2));
    await tester.tap(find.text(desk.t('clearNotes')));
    await tester.pumpAndSettle();
    expect(find.text(desk.t('clearOwnConfirm', {'n': 2})), findsOneWidget);
    await tester.tap(find.text(desk.t('cancel')));
    await tester.pumpAndSettle();
    expect(find.text('arco'), findsNWidgets(2));
    await tester.tap(find.text(desk.t('clearNotes')));
    await tester.pumpAndSettle();
    await tester.tap(find.text(desk.t('clearNotes')).last);
    await tester.pumpAndSettle();
    expect(find.text('arco'), findsNothing);
    expect(find.text(desk.t('clearNotes')), findsNothing);
    desk.undo();
    await tester.pump();
    expect(find.text('arco'), findsNWidgets(2));
  });
}
