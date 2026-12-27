/// The PDF on the stand: its pages, how they lie on the screen, and their pictures.
library;

import 'dart:async';
import 'dart:math';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:pdfrx/pdfrx.dart';

import 'bars.dart';
import 'model.dart';

enum PageFit { auto, width, page, two, custom }

/// Where the pages are. Fit width and custom zoom: one column to scroll. Whole pages and two pages: screens to turn sideways.
class ScoreLayout {
  ScoreLayout._(this.view, this.fit, this.pages, this.size, this.perScreen);
  final Size view;

  /// Never auto: what it was decided to be.
  final PageFit fit;
  final List<Rect> pages;
  final Size size;
  final int perScreen;
  bool get sideways => fit == PageFit.page || fit == PageFit.two;
  double get pageWidthOnScreen => pages.isEmpty ? 0 : pages.first.width;

  /// The best way to read a score here: two pages side by side on a tablet lying down, a whole page on one standing up, and
  /// as large as possible on a phone.
  static PageFit decide(Size view, List<double> heights) {
    final tablet = view.shortestSide >= 520;
    if (heights.isEmpty || !tablet) return PageFit.width;
    final tallest = heights.reduce(max);
    if (heights.length > 1 && view.width > view.height * 1.1 && _width(view, tallest, 2) >= 400) return PageFit.two;
    // a whole page, unless that wastes much of the width
    return _width(view, tallest, 1) >= view.width * 0.68 ? PageFit.page : PageFit.width;
  }

  static const _margin = 10.0;

  /// The largest page width with [count] whole pages next to each other.
  static double _width(Size view, double height, int count) =>
      min((view.width - _margin * (count + 1)) / count, (view.height - 2 * _margin) * pageWidth / height);

  /// [heights]: of each page, for a width of 1000.
  factory ScoreLayout(Size view, List<double> heights, PageFit wanted, [double? customWidth]) {
    var fit = wanted == PageFit.auto ? decide(view, heights) : wanted;
    if (fit == PageFit.custom && customWidth == null) fit = PageFit.width;
    final pages = <Rect>[];
    if (fit == PageFit.page || fit == PageFit.two) {
      final count = fit == PageFit.two ? 2 : 1;
      for (var first = 0; first < heights.length; first += count) {
        final group = heights.sublist(first, min(heights.length, first + count));
        final width = max(40.0, _width(view, group.reduce(max), count));
        final whole = width * group.length + _margin * (group.length - 1);
        var x = view.width * (first ~/ count) + (view.width - whole) / 2;
        for (final height in group) {
          final h = width * height / pageWidth;
          pages.add(Rect.fromLTWH(x, (view.height - h) / 2, width, h));
          x += width + _margin;
        }
      }
      final screens = (heights.length / count).ceil();
      return ScoreLayout._(view, fit, pages, Size(view.width * max(1, screens), view.height), count);
    }
    final gap = view.shortestSide < 520 ? 6.0 : _margin;
    final width = max(40.0, fit == PageFit.custom ? customWidth! : view.width - 2 * gap);
    final whole = max(view.width, width + 2 * gap);
    var y = gap;
    for (final height in heights) {
      final h = width * height / pageWidth;
      pages.add(Rect.fromLTWH((whole - width) / 2, y, width, h));
      y += h + gap;
    }
    return ScoreLayout._(view, fit, pages, Size(whole, max(view.height, y)), 1);
  }

  Offset clamp(Offset offset) => Offset(
    offset.dx.clamp(0.0, max(0.0, size.width - view.width)),
    offset.dy.clamp(0.0, max(0.0, size.height - view.height)),
  );

  /// The scroll offset that shows y (page units) of a page.
  Offset offsetOf(int page, double y, [Offset from = Offset.zero]) {
    if (page < 0 || page >= pages.length) return from;
    if (sideways) return Offset(view.width * (page ~/ perScreen), 0);
    final box = pages[page];
    return clamp(Offset(from.dx, box.top + y / pageWidth * box.width - view.height * 0.25));
  }

  int? pageAt(Offset point) {
    final index = pages.indexWhere((r) => r.contains(point));
    return index < 0 ? null : index;
  }

  /// The page being read.
  int pageShown(Offset offset) {
    if (pages.isEmpty) return 0;
    if (sideways) return min(pages.length - 1, (offset.dx / view.width).round() * perScreen);
    final line = offset.dy + view.height * 0.3;
    final index = pages.indexWhere((r) => r.bottom >= line);
    return index < 0 ? pages.length - 1 : index;
  }
}

class Score extends ChangeNotifier {
  PdfDocument? _document;
  List<PdfPage> _pages = const [];
  List<double> heights = const [];
  int _generation = 0;

  PageFit fit = PageFit.auto;
  double? customWidth;
  ScoreLayout? layout;

  /// Counts up when the scroll views must start again at [start].
  int epoch = 0;
  Offset start = Offset.zero;
  ScrollController horizontal = ScrollController(), vertical = ScrollController();

  final _images = <int, ui.Image>{};
  final _wantedWidth = <int, int>{};
  Set<int> _near = {};
  bool _painting = false;
  double pixelRatio = 1;

  /// Page pictures arrived.
  final pictures = _Signal();

  /// Scrolled, or another page.
  final moved = _Signal();

  int get generation => _generation;
  bool get isEmpty => heights.isEmpty;
  int get pageCount => heights.length;
  ui.Image? picture(int page) => _images[page];

  Offset get offset => Offset(
    horizontal.hasClients ? horizontal.offset : start.dx,
    vertical.hasClients ? vertical.offset : start.dy,
  );
  int get page => layout?.pageShown(offset) ?? 0;

  /// Where a smooth movement will end. A card that opens meanwhile changes the layout, and must not stop it halfway.
  Offset? _target;
  Offset get _heading => _target ?? offset;

  /// Opens a PDF. False if another one was opened in the meantime.
  Future<bool> open(String path) async {
    clear();
    final generation = _generation;
    final document = await PdfDocument.openFile(path);
    if (generation != _generation) {
      unawaited(document.dispose());
      return false;
    }
    _document = document;
    _pages = document.pages;
    heights = [for (final p in _pages) pageWidth * p.height / p.width];
    layout = null;
    notifyListeners();
    return true;
  }

  void clear() {
    _generation++;
    final document = _document;
    _document = null;
    _pages = const [];
    heights = const [];
    for (final image in _images.values) {
      image.dispose();
    }
    _images.clear();
    _wantedWidth.clear();
    _near = {};
    layout = null;
    _target = null;
    start = Offset.zero;
    if (fit == PageFit.custom) fit = PageFit.auto;
    document?.dispose().ignore();
    notifyListeners();
  }

  // ---- layout and scrolling ----

  /// Called while building, when the space or the zoom may be new. Keeps the place in the music.
  ScoreLayout layoutFor(Size view, double ratio) {
    pixelRatio = ratio;
    final old = layout;
    if (old != null && old.view == view) return old;
    final at = _heading;
    layout = ScoreLayout(view, heights, fit, customWidth);
    _restartAt(old == null ? start : _place(old.pageShown(at), old, at));
    return layout!;
  }

  /// The same place in the new layout.
  Offset _place(int page, ScoreLayout old, Offset offset) {
    final now = layout!;
    if (page >= now.pages.length) return Offset.zero;
    if (now.sideways) return now.offsetOf(page, 0);
    if (!old.sideways && now.pageWidthOnScreen == old.pageWidthOnScreen) return now.clamp(offset); // only a card or tools opened
    if (old.sideways) return now.clamp(Offset((now.size.width - now.view.width) / 2, now.pages[page].top - 6));
    final box = old.pages[page];
    final part = (offset.dy + old.view.height * 0.3 - box.top) / box.height;
    return now.clamp(
      Offset(
        (now.size.width - now.view.width) / 2,
        now.pages[page].top + part * now.pages[page].height - now.view.height * 0.3,
      ),
    );
  }

  void _restartAt(Offset offset) {
    start = layout!.clamp(offset);
    _target = null;
    epoch++;
    final before = [horizontal, vertical];
    horizontal = ScrollController(initialScrollOffset: start.dx)..addListener(_scrolled);
    vertical = ScrollController(initialScrollOffset: start.dy)..addListener(_scrolled);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      for (final controller in before) {
        controller.dispose();
      }
      _scrolled();
    });
  }

  void _scrolled() {
    _paintNear();
    moved.fire();
  }

  void setFit(PageFit value) {
    final old = layout;
    fit = value;
    if (old != null) {
      final at = offset;
      final page = old.pageShown(at);
      layout = ScoreLayout(old.view, heights, fit, customWidth);
      _restartAt(_place(page, old, at));
    }
    notifyListeners();
  }

  /// After two fingers: [scale] around [focus] (on the screen), moved by [shift].
  void zoom(double scale, Offset focus, Offset shift) {
    final old = layout;
    if (old == null || old.pages.isEmpty) return;
    final at = offset;
    final width = old.pageWidthOnScreen * scale;
    final fullWidth = old.view.width - 12;
    if (scale < 0.97 && width < min(fullWidth, old.sideways ? old.pageWidthOnScreen : fullWidth) * 0.95) {
      return setFit(PageFit.auto); // smaller than useful: back to the best fit
    }
    if (old.sideways && scale < 1.03) return notifyListeners();
    final point = at + focus;
    var page = old.pageAt(point) ?? old.pageShown(at);
    page = min(page, old.pages.length - 1);
    final box = old.pages[page];
    final part = Offset((point.dx - box.left) / box.width, (point.dy - box.top) / box.height);
    customWidth = width.clamp(old.view.width * 0.4, old.view.width * 5);
    fit = PageFit.custom;
    layout = ScoreLayout(old.view, heights, fit, customWidth);
    final now = layout!.pages[page];
    _restartAt(Offset(now.left + part.dx * now.width, now.top + part.dy * now.height) - focus - shift);
    notifyListeners();
  }

  void zoomBy(double factor) {
    final view = layout?.view;
    if (view != null) zoom(factor, view.center(Offset.zero), Offset.zero);
  }

  /// Shows y (page units) of a page.
  void show(int page, double y, {bool smooth = true}) {
    final layout = this.layout;
    if (layout == null || !vertical.hasClients) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (this.layout != null && vertical.hasClients) show(page, y, smooth: false);
      });
      return;
    }
    _moveTo(layout.offsetOf(page, y, offset), smooth);
  }

  /// Whether y (page units) of a page is on the screen now.
  bool shows(int page, double y) {
    final layout = this.layout;
    if (layout == null || page < 0 || page >= layout.pages.length) return false;
    if (layout.sideways) return page ~/ layout.perScreen == this.page ~/ layout.perScreen;
    final box = layout.pages[page];
    final at = box.top + y / pageWidth * box.width - offset.dy;
    return at >= 0 && at <= layout.view.height;
  }

  void _moveTo(Offset target, bool smooth) {
    _target = null;
    for (final (controller, value) in [(horizontal, target.dx), (vertical, target.dy)]) {
      if (!controller.hasClients || (controller.offset - value).abs() < 1) continue;
      if (smooth) {
        _target = target;
        unawaited(
          controller.animateTo(value, duration: const Duration(milliseconds: 280), curve: Curves.easeOutCubic).then((_) {
            if (_target == target) _target = null;
          }),
        );
      } else {
        controller.jumpTo(value);
      }
    }
  }

  void scrollBy(Offset delta) {
    if (layout != null) _moveTo(layout!.clamp(offset + delta), false);
  }

  /// After a finger moved whole pages: on to the next screen, or back.
  void settle(Offset from) {
    final layout = this.layout;
    if (layout == null || !layout.sideways) return;
    final width = layout.view.width;
    final moved = offset.dx - from.dx;
    final screen = (from.dx / width).round() + (moved.abs() > min(90, width * 0.12) ? moved.sign.toInt() : 0);
    _moveTo(layout.clamp(Offset(screen * width, 0)), true);
  }

  /// Turns forward (1) or back (-1). False at the end or start of the part.
  bool turn(int direction) {
    final layout = this.layout;
    if (layout == null || isEmpty) return false;
    final at = _heading;
    final step = layout.sideways ? Offset(layout.view.width, 0) : Offset(0, layout.view.height * 0.85);
    final from = layout.sideways ? Offset((at.dx / layout.view.width).round() * layout.view.width, 0) : at;
    final target = layout.clamp(from + step * direction.toDouble());
    if ((target - from).distance < 4) return false;
    _moveTo(target, true);
    return true;
  }

  // ---- pictures ----

  Rect get _window {
    final view = layout!.view;
    final around = layout!.sideways ? Offset(view.width, 0) : Offset(0, view.height);
    return Rect.fromPoints(offset - around, offset + Offset(view.width, view.height) + around);
  }

  /// Draws the pages near the window; far ones give their memory back.
  void _paintNear() {
    final layout = this.layout;
    if (layout == null || _document == null) return;
    final window = _window;
    _near = {
      for (final (i, box) in layout.pages.indexed)
        if (box.overlaps(window)) i,
    };
    var dropped = false;
    for (final page in _images.keys.where((p) => !_near.contains(p)).toList()) {
      _images.remove(page)!.dispose();
      _wantedWidth.remove(page);
      dropped = true;
    }
    if (dropped) pictures.fire();
    unawaited(_paint());
  }

  /// Pixels for a page: sharp on this screen, but at most 14 million.
  int _pixels(int page) {
    final width = layout!.pages[page].width * pixelRatio;
    return min(width, sqrt(14e6 * pageWidth / heights[page])).round();
  }

  Future<void> _paint() async {
    if (_painting) return;
    _painting = true;
    try {
      while (layout != null && _document != null) {
        final shown = page;
        final todo = _near.where((p) => p < heights.length && _wantedWidth[p] != _pixels(p)).toList()
          ..sort((a, b) => (a - shown).abs().compareTo((b - shown).abs()));
        if (todo.isEmpty) break;
        final next = todo.first;
        final generation = _generation;
        final width = _pixels(next);
        _wantedWidth[next] = width;
        try {
          final image = await _render(next, width, (raw) => raw.createImage());
          if (generation != _generation || !_near.contains(next)) {
            image?.dispose();
            continue;
          }
          if (image != null) {
            _images[next]?.dispose();
            _images[next] = image;
            pictures.fire();
          }
        } on Object catch (e) {
          debugPrint('page ${next + 1}: $e');
        }
      }
    } finally {
      _painting = false;
    }
  }

  Future<T?> _render<T>(int page, int width, Future<T> Function(PdfImage raw) use) async {
    final height = (width * heights[page] / pageWidth).round();
    final raw = await _pages[page].render(
      width: width,
      height: height,
      fullWidth: width.toDouble(),
      fullHeight: height.toDouble(),
      backgroundColor: 0xffffffff,
    );
    if (raw == null) return null;
    try {
      return await use(raw);
    } finally {
      raw.dispose();
    }
  }

  Future<ui.Image?> render(int page, int width) => _render(page, width, (raw) => raw.createImage());

  /// Finds the bars of all pages. Null if another PDF was opened meanwhile.
  Future<Json?> detectBars() async {
    final generation = _generation;
    final systems = <Json>[];
    final words = <Word>[];
    for (var page = 0; page < heights.length; page++) {
      final found = await _render(
        page,
        _pages[page].width > 650 ? 2400 : 1600, // wider than A4: staff lines would be thinner than a pixel at 1600
        (raw) => compute(_findSystems, (pixels: Uint8List.fromList(raw.pixels), width: raw.width, height: raw.height)),
      );
      if (generation != _generation) return null;
      systems.addAll([
        for (final s in found ?? const <Json>[]) {'page': page, ...s},
      ]);
      final text = await _pages[page].loadText();
      if (generation != _generation) return null;
      if (text != null) words.addAll(wordsOf(text, page, _pages[page].width, _pages[page].height));
    }
    applyPrintedNumbers(systems, words);
    return {'systems': systems};
  }

  @override
  void dispose() {
    clear();
    horizontal.dispose();
    vertical.dispose();
    super.dispose();
  }
}

List<Json> _findSystems(({Uint8List pixels, int width, int height}) page) =>
    detectSystems(inkOf(page.pixels, page.width, page.height), page.width, page.height);

/// The words of a page with their place (bottom left, page units).
List<Word> wordsOf(PdfPageRawText text, int page, double width, double height) {
  final unit = pageWidth / width;
  final words = <Word>[];
  final letters = StringBuffer();
  PdfRect? first, last;
  void close() {
    if (letters.isNotEmpty && first != null) {
      words.add((page: page, x: first!.left * unit, y: (height - first!.bottom) * unit, text: letters.toString()));
    }
    letters.clear();
    first = last = null;
  }

  final count = min(text.fullText.length, text.charRects.length);
  for (var i = 0; i < count; i++) {
    final letter = text.fullText[i];
    final box = text.charRects[i];
    final tall = box.top - box.bottom;
    final far = last != null && (box.left - last!.right > tall || box.left < last!.left - 1 || (box.bottom - last!.bottom).abs() > tall);
    if (letter.trim().isEmpty || far) close();
    if (letter.trim().isEmpty) continue;
    letters.write(letter);
    first ??= box;
    last = box;
  }
  close();
  return words;
}

class _Signal extends ChangeNotifier {
  void fire() => notifyListeners();
}
