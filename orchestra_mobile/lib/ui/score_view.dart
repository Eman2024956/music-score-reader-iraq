/// The pages of the score with the marks on them: scrolling, turning, pinching, writing.
library;

import 'dart:math';

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import '../core/bars.dart';
import '../core/desk.dart';
import '../core/model.dart';
import '../core/score.dart';
import '../core/signs.dart';
import 'theme.dart';

class ScoreView extends StatefulWidget {
  const ScoreView({super.key});
  @override
  State<ScoreView> createState() => _ScoreViewState();
}

/// What a finger, pen or mouse is doing on a page.
class _Gesture {
  _Gesture(this.pointer, this.kind, this.page, this.start) : points = [start];
  final int pointer;
  final PointerDeviceKind kind;
  final int page;
  final Point<double> start;
  final List<Point<double>> points;
  String type = 'none';
  Mark? mark; // new or being moved
  Mark? moved;
  final erased = <String, Mark>{};
  final refused = <String>{};
  Rect? box; // a staff being drawn
}

class _ScoreViewState extends State<ScoreView> {
  late Desk desk;
  Score get score => desk.score;
  final _preview = ValueNotifier<int>(0); // repaints what is being drawn
  final _pinch = ValueNotifier<(double scale, Offset focus, Offset shift)?>(null);
  final _down = <int, Offset>{};
  _Gesture? _gesture;
  (Offset at, Duration time)? _tap;
  Offset? _scrollFrom;
  Offset _scrollStart = Offset.zero;
  (Offset focus, double span)? _pinchStart;
  bool _penSeen = false; // once a stylus is used, fingers scroll and don't write

  bool get _writing => desk.tool != 'read';

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    desk = DeskScope.of(context);
  }

  @override
  void dispose() {
    _preview.dispose();
    _pinch.dispose();
    super.dispose();
  }

  (int, Point<double>)? _pageAt(Offset local, {int? page}) {
    final layout = score.layout;
    if (layout == null) return null;
    final point = local + score.offset;
    final index = page ?? layout.pageAt(point);
    if (index == null || index >= layout.pages.length) return null;
    final box = layout.pages[index];
    final unit = pageWidth / box.width;
    return (index, Point((point.dx - box.left) * unit, (point.dy - box.top) * unit));
  }

  // ---- fingers, pen, mouse ----

  void _pointerDown(PointerDownEvent event) {
    if (event.buttons > 1 && event.kind == PointerDeviceKind.mouse) return;
    if (event.kind == PointerDeviceKind.stylus) _penSeen = true;
    _down[event.pointer] = event.localPosition;
    if (_down.length == 2 && _gesture?.kind != PointerDeviceKind.stylus) {
      _cancel();
      _tap = null;
      _scrollFrom = null;
      final [a, b] = _down.values.toList();
      setState(() => _pinchStart = ((a + b) / 2, max(20, (a - b).distance)));
      return;
    }
    if (_down.length > 1) return; // a palm next to the pen
    if (!_writing) {
      _tap = (event.localPosition, event.timeStamp);
      return;
    }
    if (_penSeen && event.kind == PointerDeviceKind.touch) {
      _startScroll(event);
      return;
    }
    final at = _pageAt(event.localPosition);
    if (at == null) {
      _startScroll(event);
      return;
    }
    desk.drawing = true;
    _begin(_gesture = _Gesture(event.pointer, event.kind, at.$1, at.$2));
    _preview.value++;
  }

  void _startScroll(PointerDownEvent event) {
    _scrollFrom = event.localPosition;
    _scrollStart = score.offset;
  }

  void _begin(_Gesture g) {
    final Point(:x, :y) = g.start;
    final factor = markSizes[desk.size]!;
    final space = desk.spaceAt(g.page, x, y) * factor;
    switch (desk.tool) {
      case 'pen' || 'highlight':
        g.type = 'stroke';
        g.mark = desk.newMark(g.page, desk.tool, g.points, (desk.tool == 'pen' ? 2.4 : 17) * factor);
      case 'erase':
        g.type = 'erase';
        _erase(g, g.start);
      case 'select':
        final id = _markUnder(g.page, g.start)?.id;
        g.mark = id == null ? null : desk.editable(id);
        g.type = g.mark == null ? 'none' : 'move';
        desk.pick(g.mark?.id);
      case 'call' || 'pick':
        final bar = barAt(desk.bars, g.page, x, y, 60);
        if (bar != null) desk.tool == 'call' ? desk.callBar(bar.n) : desk.pickBar(bar.n);
      case 'bars':
        g.type = 'bars';
      default:
        final chosen = desk.chosen!;
        if (chosen.type == 'text' && chosen.value.isEmpty) {
          g.type = 'write';
          return;
        }
        final span = const ['slur', 'cresc', 'dim'].contains(chosen.type);
        g.type = span ? 'span' : 'place';
        final size = space * (const {'text': 1.9, 'dynamic': 1.25, 'glyph': 1.4}[chosen.type] ?? 1);
        g.mark = desk.newMark(g.page, chosen.type, [g.start, if (span) g.start], size, chosen.value);
    }
  }

  Mark? _markUnder(int page, Point<double> p) {
    final width = score.layout!.pages[page].width;
    final reach = 9 * pageWidth / width; // about a fingertip, whatever the zoom
    return desk.marks.shown.reversed
        .where((m) => m.page == page && !(_gesture?.erased.containsKey(m.id) ?? false))
        .where((m) => touches(m, Offset(p.x, p.y), reach))
        .firstOrNull;
  }

  void _erase(_Gesture g, Point<double> p) {
    final id = _markUnder(g.page, p)?.id;
    if (id == null || g.refused.contains(id)) return;
    final mark = desk.editable(id);
    if (mark == null) {
      g.refused.add(id);
    } else {
      g.erased[id] = mark;
      desk.marksChanged.fire();
    }
  }

  void _pointerMove(PointerMoveEvent event) {
    if (!_down.containsKey(event.pointer)) return;
    _down[event.pointer] = event.localPosition;
    final pinch = _pinchStart;
    if (pinch != null) {
      if (_down.length < 2) return;
      final [a, b, ...] = _down.values.toList();
      final focus = (a + b) / 2;
      _pinch.value = ((a - b).distance / pinch.$2, pinch.$1, focus - pinch.$1);
      return;
    }
    if (_tap != null && (event.localPosition - _tap!.$1).distance > 12) _tap = null;
    if (_scrollFrom != null) {
      score.scrollBy(_scrollFrom! - event.localPosition);
      _scrollFrom = event.localPosition;
      return;
    }
    final g = _gesture;
    if (g == null || g.pointer != event.pointer) return;
    final p = _pageAt(event.localPosition, page: g.page)?.$2;
    if (p == null) return;
    switch (g.type) {
      case 'stroke':
        if (p.distanceTo(g.points.last) > 0.9 && g.points.length < 5900) g.points.add(p);
      case 'erase':
        _erase(g, p);
      case 'move':
        final (dx, dy) = (p.x - g.start.x, p.y - g.start.y);
        g.moved = g.mark!.copyWith({
          'pts': jsonPoints(g.mark!.points.map((q) => Point(q.x + dx, q.y + dy))),
        });
        desk.marksChanged.fire();
      case 'span':
        g.mark = g.mark!.copyWith({'pts': jsonPoints([g.start, p])});
      case 'place':
        g.mark = g.mark!.copyWith({'pts': jsonPoints([p])});
      case 'bars':
        g.points.add(p);
        if (desk.barTool == 'staff') g.box = Rect.fromPoints(Offset(g.start.x, g.start.y), Offset(p.x, p.y));
    }
    _preview.value++;
  }

  void _pointerUp(PointerUpEvent event) {
    final pinching = _pinchStart != null;
    _down.remove(event.pointer);
    if (pinching) {
      final result = _pinch.value;
      if (result != null) {
        final (scale, focus, shift) = result;
        // two fingers that only moved scroll
        if ((scale - 1).abs() < 0.04) {
          final from = score.offset;
          score
            ..scrollBy(-shift)
            ..settle(from);
        } else {
          score.zoom(scale, focus, shift);
        }
      }
      _pinch.value = null;
      setState(() => _pinchStart = null);
      _down.clear();
      return;
    }
    if (_scrollFrom != null) {
      _scrollFrom = null;
      score.settle(_scrollStart);
      return;
    }
    final tap = _tap;
    _tap = null;
    if (tap != null) {
      if (event.timeStamp - tap.$2 < const Duration(milliseconds: 400)) _tapped(event.localPosition);
      return;
    }
    final g = _gesture;
    if (g == null || g.pointer != event.pointer) return;
    _gesture = null;
    switch (g.type) {
      case 'stroke':
        desk.commit([(before: null, after: g.mark!.copyWith({'pts': jsonPoints(g.points)}))]);
      case 'place':
        desk.commit([(before: null, after: g.mark)]);
      case 'span':
        final [a, b] = g.mark!.points;
        if (a.distanceTo(b) > 6) {
          desk.commit([(before: null, after: g.mark!.copyWith({'pts': jsonPoints(a.x <= b.x ? [a, b] : [b, a])}))]);
        }
      case 'erase':
        desk.commit([for (final m in g.erased.values) (before: m, after: null)]);
      case 'move' when g.moved != null:
        desk.commit([(before: g.mark, after: g.moved)]);
      case 'write':
        _write(g);
      case 'bars':
        desk.editBars(g.page, g.start, g.points.last, (n) async {
          final text = await askText(context, title: desk.t('barPrompt'), value: '$n', number: true);
          return text == null ? null : Desk.barValue(text);
        });
    }
    desk.endDrawing();
    _preview.value++;
  }

  Future<void> _write(_Gesture g) async {
    final (piece, part) = (desk.pieceId, desk.partId);
    final text = await askText(context, title: desk.t('writeText'));
    if (text == null || text.isEmpty || desk.pieceId != piece || desk.partId != part) return;
    final size = desk.spaceAt(g.page, g.start.x, g.start.y) * 1.9 * markSizes[desk.size]!;
    desk.commit([(before: null, after: desk.newMark(g.page, 'text', [g.start], size, text))]);
  }

  void _cancel() {
    if (_gesture == null) return;
    _gesture = null;
    desk.endDrawing();
    desk.marksChanged.fire();
    _preview.value++;
  }

  void _pointerCancel(PointerCancelEvent event) {
    _down.remove(event.pointer);
    _tap = null;
    _scrollFrom = null;
    if (_pinchStart != null) {
      _pinch.value = null;
      setState(() => _pinchStart = null);
      _down.clear();
    }
    if (_gesture?.pointer == event.pointer) _cancel();
  }

  /// The edges turn the page, the middle hides or shows the tools.
  void _tapped(Offset at) {
    final part = at.dx / score.layout!.view.width;
    if (part > 0.75) {
      desk.turnPage(1);
    } else if (part < 0.25) {
      desk.turnPage(-1);
    } else {
      if (!desk.visiting) desk.update(() => desk.stage = !desk.stage);
    }
  }

  @override
  Widget build(BuildContext context) => Directionality(
    textDirection: TextDirection.ltr, // music reads from left to right in every language
    child: LayoutBuilder(
      builder: (context, constraints) => ListenableBuilder(
        listenable: score,
        builder: (context, _) {
          if (score.isEmpty) return const SizedBox.expand();
          final layout = score.layoutFor(constraints.biggest, MediaQuery.devicePixelRatioOf(context));
          final still = _writing || _pinchStart != null;
          final physics = still
              ? const NeverScrollableScrollPhysics()
              : layout.sideways
              ? const PageScrollPhysics()
              : const ClampingScrollPhysics();
          final pages = SizedBox.fromSize(
            size: layout.size,
            child: Stack(
              children: [
                for (final (i, box) in layout.pages.indexed)
                  Positioned.fromRect(
                    rect: box,
                    child: RepaintBoundary(
                      child: CustomPaint(
                        painter: _PagePainter(desk, i, () => _gesture, Listenable.merge([score.pictures, desk.marksChanged])),
                        foregroundPainter: _PreviewPainter(i, () => _gesture, _preview),
                        child: Semantics(label: '${desk.t('score')} ${i + 1}'),
                      ),
                    ),
                  ),
              ],
            ),
          );
          return Listener(
            behavior: HitTestBehavior.opaque,
            onPointerDown: _pointerDown,
            onPointerMove: _pointerMove,
            onPointerUp: _pointerUp,
            onPointerCancel: _pointerCancel,
            child: ClipRect(
              child: ValueListenableBuilder(
                valueListenable: _pinch,
                builder: (context, pinch, child) {
                  if (pinch == null) return child!;
                  final (scale, focus, shift) = pinch;
                  return Transform.translate(
                    offset: shift,
                    child: Transform.scale(scale: scale, alignment: Alignment.topLeft, origin: focus, child: child),
                  );
                },
                child: ScrollConfiguration(
                  behavior: ScrollConfiguration.of(context).copyWith(
                    dragDevices: {...PointerDeviceKind.values}..remove(PointerDeviceKind.trackpad),
                    scrollbars: false,
                  ),
                  child: SingleChildScrollView(
                    key: ValueKey(score.epoch),
                    scrollDirection: Axis.horizontal,
                    controller: score.horizontal,
                    physics: physics,
                    child: SingleChildScrollView(controller: score.vertical, physics: physics is PageScrollPhysics ? const NeverScrollableScrollPhysics() : physics, child: pages),
                  ),
                ),
              ),
            ),
          );
        },
      ),
    ),
  );
}

class _PagePainter extends CustomPainter {
  _PagePainter(this.desk, this.page, this.gesture, Listenable repaint) : super(repaint: repaint);
  final Desk desk;
  final int page;
  final _Gesture? Function() gesture;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(
      (Offset.zero & size).shift(const Offset(0, 2)),
      Paint()
        ..color = ink.withValues(alpha: 0.18)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4),
    );
    canvas.drawRect(Offset.zero & size, Paint()..color = Colors.white);
    final picture = desk.score.picture(page);
    if (picture != null) {
      paintImage(canvas: canvas, rect: Offset.zero & size, image: picture, fit: BoxFit.fill, filterQuality: FilterQuality.medium);
    }
    if (desk.room == null || desk.part == null) return;
    canvas
      ..clipRect(Offset.zero & size)
      ..scale(size.width / pageWidth);
    _guides(canvas);
    final g = gesture();
    for (final mark in desk.marks.shown.where((m) => m.page == page)) {
      if (g != null && g.erased.containsKey(mark.id)) continue;
      final shown = g?.moved != null && g!.mark!.id == mark.id ? g.moved! : mark;
      if (mark.id == desk.picked) {
        final box = RRect.fromRectAndRadius(boxOf(shown), const Radius.circular(4));
        canvas
          ..drawRRect(box, Paint()..color = gold.withValues(alpha: 0.2))
          ..drawRRect(box, Paint()..color = gold..style = PaintingStyle.stroke..strokeWidth = 1.6);
      }
      if (desk.fresh.contains(mark.id)) {
        final box = RRect.fromRectAndRadius(boxOf(shown).inflate(5), const Radius.circular(6)); // someone wrote it just now
        canvas
          ..drawRRect(box, Paint()..color = go.withValues(alpha: 0.16))
          ..drawRRect(box, Paint()..color = go..style = PaintingStyle.stroke..strokeWidth = 1.6);
      }
      drawMark(canvas, shown);
    }
  }

  void _guides(Canvas canvas) {
    Rect around(Bar bar) => Rect.fromLTRB(bar.x0, bar.top - 2 * bar.space, bar.x1, bar.bot + 2 * bar.space);
    Paint stroke(Color color, double width) => Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = width;
    final passage = desk.state.passage;
    if (passage != null && passage.pieceId == desk.pieceId && desk.concernsMe(passage)) {
      for (final bar in passageBars(desk.bars, passage.bar!, passage.toBar!).where((b) => b.page == page)) {
        canvas
          ..drawRect(around(bar), Paint()..color = go.withValues(alpha: 0.15))
          ..drawRect(around(bar), stroke(go.withValues(alpha: 0.55), 1.2));
      }
    }
    final call = desk.state.call;
    if (call?.bar != null && call!.kind != 'passage' && call.pieceId == desk.pieceId && desk.concernsMe(call)) {
      final bar = findBar(desk.bars, call.bar!)?.bar;
      if (bar?.page == page) {
        final box = RRect.fromRectAndRadius(around(bar!), const Radius.circular(5));
        canvas
          ..drawRRect(box, Paint()..color = gold.withValues(alpha: 0.3))
          ..drawRRect(box, stroke(const Color(0xffd99400), 2));
      }
    }
    if (!const ['bars', 'call', 'pick'].contains(desk.tool)) return;
    for (final bar in desk.bars.where((b) => b.page == page)) {
      final color = bar.check ? danger : paperViolet;
      final box = Rect.fromLTRB(bar.x0, bar.top, bar.x1, bar.bot);
      canvas
        ..drawRect(box, Paint()..color = color.withValues(alpha: 0.08))
        ..drawRect(box, stroke(color.withValues(alpha: 0.6), 1.2));
      final label = TextPainter(
        text: TextSpan(text: '${bar.n}${bar.check ? ' ?' : ''}', style: TextStyle(color: color, fontSize: 15, fontWeight: FontWeight.w700)),
        textDirection: TextDirection.ltr,
      )..layout();
      label.paint(canvas, Offset(bar.x0 + 3, bar.top - 1.2 * bar.space - label.height * 0.8));
      label.dispose();
    }
  }

  @override
  bool shouldRepaint(_PagePainter old) => true;
}

/// What is being drawn, apart from the page so that the pen stays quick.
class _PreviewPainter extends CustomPainter {
  _PreviewPainter(this.page, this.gesture, Listenable repaint) : super(repaint: repaint);
  final int page;
  final _Gesture? Function() gesture;

  @override
  void paint(Canvas canvas, Size size) {
    final g = gesture();
    if (g == null || g.page != page) return;
    canvas
      ..clipRect(Offset.zero & size)
      ..scale(size.width / pageWidth);
    if (g.type == 'stroke') {
      drawMark(canvas, g.mark!.copyWith({'pts': jsonPoints(g.points)}));
    } else if (g.type == 'span' || g.type == 'place') {
      drawMark(canvas, g.mark!);
    } else if (g.box != null) {
      canvas.drawRect(g.box!, Paint()..color = paperViolet..style = PaintingStyle.stroke..strokeWidth = 2);
    }
  }

  @override
  bool shouldRepaint(_PreviewPainter old) => true;
}
