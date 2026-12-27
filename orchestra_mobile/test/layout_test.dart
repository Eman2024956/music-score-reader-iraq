import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orchestra_mobile/core/score.dart';

const a4 = 1414.0, landscape = 707.0;

void main() {
  final four = List.filled(4, a4);

  // space for the score: the screen without the bars, the panel and the tools
  const spaces = {
    'iPhone 17 standing': (Size(402, 640), PageFit.width),
    'iPhone 17 lying': (Size(690, 340), PageFit.width),
    'iPad mini standing': (Size(744, 980), PageFit.page),
    'iPad 11 lying, panel closed': (Size(1126, 750), PageFit.two),
    'iPad 13 lying, panel open': (Size(972, 960), PageFit.page),
    'iPad 13 standing': (Size(1032, 1220), PageFit.page),
  };
  for (final MapEntry(key: name, value: (size, fit)) in spaces.entries) {
    test('$name: ${fit.name}, and every page is inside its screen', () {
      final layout = ScoreLayout(size, four, PageFit.auto);
      expect(layout.fit, fit);
      for (final box in layout.pages) {
        expect(box.width, greaterThan(size.width * 0.3));
        if (layout.sideways) {
          expect(box.top, greaterThanOrEqualTo(0));
          expect(box.bottom, lessThanOrEqualTo(size.height));
          expect((box.left / size.width).floor(), ((box.right - 0.01) / size.width).floor(), reason: 'not cut by the edge');
        }
      }
    });
  }

  test('a one-page or landscape PDF is not shown as two pages', () {
    expect(ScoreLayout(const Size(1126, 750), const [a4], PageFit.auto).fit, isNot(PageFit.two));
    expect(ScoreLayout(const Size(744, 980), const [landscape, landscape], PageFit.auto).fit, PageFit.page);
  });

  test('two pages: the last page alone, bars and page numbers lead to the right screen', () {
    final layout = ScoreLayout(const Size(1200, 800), List.filled(5, a4), PageFit.two);
    expect(layout.size.width, 3600);
    expect(layout.offsetOf(3, 700), const Offset(1200, 0));
    expect(layout.pageShown(const Offset(2400, 0)), 4);
    expect(layout.pages[4].center.dx, 3000);
  });

  test('scrolling: a bar comes into the upper part and never past the end', () {
    final layout = ScoreLayout(const Size(400, 640), four, PageFit.width);
    final at = layout.offsetOf(1, 700);
    final bar = layout.pages[1].top + 0.7 * layout.pages[1].width;
    expect(bar - at.dy, closeTo(160, 1));
    expect(layout.offsetOf(3, 1400).dy, layout.size.height - 640);
    expect(layout.pageShown(at), 1);
  });
}
