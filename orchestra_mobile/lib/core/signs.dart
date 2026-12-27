/// Draws the marks (pen, bowings, dynamics, slurs, words) and finds the one under a finger. Like demo/orchestra/marks.js.
/// size: line width for pen and highlighter, height of a staff space for signs, letter height for words (page units).
library;

import 'dart:math';
import 'dart:ui';

import 'package:flutter/painting.dart' show TextPainter, TextSpan, TextStyle;
import 'package:path_parsing/path_parsing.dart';

import 'glyphs.g.dart';
import 'model.dart';

// distance to the next letter in a dynamic like "mf"
const _advance = {'p': 486.0, 'm': 590.0, 'f': 417.0, 's': 347.0, 'z': 417.0, 'r': 417.0};

class _PathProxy extends PathProxy {
  final path = Path();
  @override
  void close() => path.close();
  @override
  void cubicTo(double x1, double y1, double x2, double y2, double x3, double y3) => path.cubicTo(x1, y1, x2, y2, x3, y3);
  @override
  void lineTo(double x, double y) => path.lineTo(x, y);
  @override
  void moveTo(double x, double y) => path.moveTo(x, y);
}

typedef Sign = ({List<(Path path, double line)> shapes, Rect box});
final _paths = <String, Path>{};
final _signs = <String, Sign?>{};

Path _glyphPath(String name) => _paths[name] ??= () {
  final proxy = _PathProxy();
  writeSvgPathDataToPath(glyphs[name]!.d, proxy);
  return proxy.path;
}();

Rect _box(String name) {
  final [l, t, r, b] = glyphs[name]!.box;
  return Rect.fromLTRB(l, t, r, b);
}

/// A sign in font units, with its box. Null if it is unknown.
Sign? signFor(String type, String value) => _signs['$type $value'] ??= () {
  if (type == 'glyph') {
    final glyph = glyphs[value];
    return glyph == null ? null : (shapes: [(_glyphPath(value), glyph.line)], box: _box(value));
  }
  final shapes = <(Path, double)>[];
  Rect? box;
  var x = 0.0;
  for (final letter in value.split('')) {
    if (!glyphs.containsKey(letter) || !_advance.containsKey(letter)) return null;
    shapes.add((_glyphPath(letter).shift(Offset(x, 0)), 0));
    final b = _box(letter).shift(Offset(x, 0));
    box = box?.expandToInclude(b) ?? b;
    x += _advance[letter]!;
  }
  return box == null ? null : (shapes: shapes, box: box);
}();

void _drawSign(Canvas canvas, Sign sign, Color color) {
  for (final (path, line) in sign.shapes) {
    canvas.drawPath(path, line > 0 ? _line(color, line) : (Paint()..color = color));
  }
}

/// A small picture of a sign, for buttons and lists.
void drawSignIcon(Canvas canvas, Size size, String type, String value, Color color) {
  final sign = signFor(type, value);
  if (sign == null) return;
  final side = max(max(sign.box.width, sign.box.height), 420) * 1.12;
  canvas
    ..translate(size.width / 2, size.height / 2)
    ..scale(size.shortestSide / side)
    ..translate(-sign.box.center.dx, -sign.box.center.dy);
  _drawSign(canvas, sign, color);
}

Color parseColor(String hex) => Color(0xff000000 | int.parse(hex.substring(1), radix: 16));

Paint _line(Color color, double width) => Paint()
  ..color = color
  ..style = PaintingStyle.stroke
  ..strokeWidth = width
  ..strokeCap = StrokeCap.round
  ..strokeJoin = StrokeJoin.round;

/// A smooth line through the points of a pen stroke.
Path strokePath(List<Point<double>> points) {
  final path = Path()..moveTo(points[0].x, points[0].y);
  if (points.length == 1) return path..lineTo(points[0].x + 0.01, points[0].y);
  for (var i = 1; i < points.length - 1; i++) {
    final (a, b) = (points[i], points[i + 1]);
    path.quadraticBezierTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  return path..lineTo(points.last.x, points.last.y);
}

final _arabic = RegExp('[\u0600-\u06ff]');
TextPainter _words(Mark mark, Color color) => TextPainter(
  text: TextSpan(
    text: mark.value,
    style: TextStyle(
      color: color,
      fontSize: mark.size,
      height: 1.2,
      fontFamily: 'Georgia',
      fontFamilyFallback: const ['Times New Roman', 'serif'],
      fontStyle: FontStyle.italic,
      fontWeight: FontWeight.w600,
    ),
  ),
  textAlign: TextAlign.center,
  textDirection: _arabic.hasMatch(mark.value) ? TextDirection.rtl : TextDirection.ltr,
)..layout();

/// Draws a mark on a canvas in page units.
void drawMark(Canvas canvas, Mark mark) {
  final points = mark.points;
  final color = parseColor(mark.color);
  final size = mark.size;
  final Point(:x, :y) = points[0];
  switch (mark.type) {
    case 'pen':
      canvas.drawPath(strokePath(points), _line(color, size));
    case 'highlight':
      canvas.drawPath(strokePath(points), _line(color.withValues(alpha: 0.32), size));
    case 'glyph' || 'dynamic':
      final sign = signFor(mark.type, mark.value);
      if (sign == null) return;
      canvas
        ..save()
        ..translate(x, y)
        ..scale(size / unitsPerSpace)
        ..translate(-sign.box.center.dx, -sign.box.center.dy);
      _drawSign(canvas, sign, color);
      canvas.restore();
    case 'text':
      final words = _words(mark, color);
      words.paint(canvas, Offset(x - words.width / 2, y - size * 0.6));
      words.dispose();
    case 'slur' when points.length > 1:
      final end = points[1];
      final (dx, dy) = (end.x - x, end.y - y);
      final length = sqrt(dx * dx + dy * dy);
      final height = min(3 * size, max(0.9 * size, length * 0.2)) * (mark.value == 'below' ? 1 : -1) * 1.33;
      final inner = height - size * 0.28 * height.sign;
      final path = Path()
        ..moveTo(x, y)
        ..cubicTo(x + dx * 0.22, y + dy * 0.22 + height, x + dx * 0.78, y + dy * 0.78 + height, end.x, end.y)
        ..cubicTo(x + dx * 0.78, y + dy * 0.78 + inner, x + dx * 0.22, y + dy * 0.22 + inner, x, y)
        ..close();
      canvas
        ..drawPath(path, Paint()..color = color)
        ..drawPath(path, _line(color, size * 0.08));
    case 'cresc' || 'dim' when points.length > 1:
      final (tip, end) = mark.type == 'cresc' ? (points[0], points[1]) : (points[1], points[0]);
      final open = size * 0.65;
      canvas.drawPath(
        Path()
          ..moveTo(end.x, end.y - open)
          ..lineTo(tip.x, tip.y)
          ..lineTo(end.x, end.y + open),
        _line(color, size * 0.17),
      );
  }
}

/// The space a mark takes, a little larger so that thin signs are easy to touch.
Rect boxOf(Mark mark) {
  final points = mark.points;
  final center = Offset(points[0].x, points[0].y);
  switch (mark.type) {
    case 'glyph' || 'dynamic':
      final sign = signFor(mark.type, mark.value);
      final scale = mark.size / unitsPerSpace;
      final box = sign?.box ?? Rect.zero;
      return Rect.fromCenter(center: center, width: (box.width + 240) * scale, height: (box.height + 240) * scale);
    case 'text':
      final words = _words(mark, const Color(0xff000000));
      final box = Rect.fromLTWH(center.dx - words.width / 2, center.dy - mark.size * 0.6, words.width, words.height);
      words.dispose();
      return box.inflate(mark.size * 0.3);
    default:
      var box = center & Size.zero;
      for (final p in points) {
        box = box.expandToInclude(Offset(p.x, p.y) & Size.zero);
      }
      final bulge = mark.type == 'slur' ? 3 * mark.size : 0.0;
      return box.inflate(mark.size / 2 + 4 + bulge);
  }
}

double _distance(Offset p, Point<double> a, Point<double> b) {
  final (dx, dy) = (b.x - a.x, b.y - a.y);
  final squared = dx * dx + dy * dy;
  final t = squared == 0 ? 0.0 : (((p.dx - a.x) * dx + (p.dy - a.y) * dy) / squared).clamp(0.0, 1.0);
  return (p - Offset(a.x + t * dx, a.y + t * dy)).distance;
}

/// Is this point on the mark? [reach]: how far next to it still counts.
bool touches(Mark mark, Offset point, [double reach = 6]) {
  final points = mark.points;
  switch (mark.type) {
    case 'pen' || 'highlight':
      final near = mark.size / 2 + reach;
      if (points.length == 1) return (point - Offset(points[0].x, points[0].y)).distance <= near;
      for (var i = 0; i + 1 < points.length; i++) {
        if (_distance(point, points[i], points[i + 1]) <= near) return true;
      }
      return false;
    case 'cresc' || 'dim' when points.length > 1:
      return _distance(point, points[0], points[1]) <= reach + 4;
    case 'slur' when points.length > 1:
      final (a, b) = (points[0], points[1]);
      final length = sqrt(pow(b.x - a.x, 2) + pow(b.y - a.y, 2));
      final height = min(3 * mark.size, max(0.9 * mark.size, length * 0.2)) * (mark.value == 'below' ? 1 : -1);
      Point<double> at(double t) =>
          Point(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + height * 4 * t * (1 - t)); // close to the drawn curve
      for (var i = 0; i < 12; i++) {
        if (_distance(point, at(i / 12), at((i + 1) / 12)) <= reach + 3) return true;
      }
      return false;
    default:
      return boxOf(mark).inflate(reach / 3).contains(point);
  }
}
