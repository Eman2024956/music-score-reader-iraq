import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orchestra_mobile/core/score.dart';

/// Only the scrolling of [Score]: grey boxes in place of the pages.
class _Pages extends StatelessWidget {
  const _Pages(this.score, this.card);
  final Score score;
  final double card;
  @override
  Widget build(BuildContext context) => Directionality(
    textDirection: TextDirection.ltr,
    child: Column(
      children: [
        SizedBox(height: card),
        Expanded(
          child: LayoutBuilder(
            builder: (_, box) {
              final layout = score.layoutFor(box.biggest, 1);
              return SingleChildScrollView(
                key: ValueKey('h${score.epoch}'),
                scrollDirection: Axis.horizontal,
                controller: score.horizontal,
                child: SingleChildScrollView(
                  key: ValueKey('v${score.epoch}'),
                  controller: score.vertical,
                  child: SizedBox.fromSize(size: layout.size),
                ),
              );
            },
          ),
        ),
      ],
    ),
  );
}

void main() {
  for (final (name, size) in [('two pages', const Size(1100, 760)), ('scrolling', const Size(400, 700))]) {
    testWidgets('$name: a card that opens during a jump does not stop it', (tester) async {
      tester.view
        ..physicalSize = size
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final score = Score()..heights = List.filled(6, 1414);
      await tester.pumpWidget(_Pages(score, 0));
      await tester.pump();
      score.show(4, 300);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 60));
      await tester.pumpWidget(_Pages(score, 70)); // the call card
      await tester.pumpAndSettle();
      expect(score.page, 4);
    });

    testWidgets('$name: two quick turns are two turns', (tester) async {
      tester.view
        ..physicalSize = size
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final score = Score()..heights = List.filled(12, 1414);
      await tester.pumpWidget(_Pages(score, 0));
      await tester.pump();
      score.turn(1);
      await tester.pumpAndSettle();
      final once = score.offset.distance;
      score
        ..turn(1)
        ..turn(1);
      await tester.pumpAndSettle();
      expect(score.offset.distance, closeTo(once * 3, 1));
    });
  }
}
