/// Bars on a PDF page: finds staves and barlines in the page image, numbers the bars, and carries a mark from one part to
/// the same bar of another part. The Dart side of demo/orchestra/bars.js; both give the same result.
library;

import 'dart:math';
import 'dart:typed_data';

import 'model.dart';

const pageWidth = 1000.0;

int _round(double v) => (v + 0.5).floor(); // like Math.round
double _median(Iterable<num> values) => (values.toList()..sort())[values.length ~/ 2].toDouble();

/// BGRA pixels -> 1 for ink, 0 for paper.
Uint8List inkOf(Uint8List bgra, int width, int height) {
  final ink = Uint8List(width * height);
  for (var i = 0, o = 0; i < ink.length; i++, o += 4) {
    final alpha = bgra[o + 3] / 255;
    final light = (0.3 * bgra[o + 2] + 0.59 * bgra[o + 1] + 0.11 * bgra[o]) * alpha + 255 * (1 - alpha);
    ink[i] = light < 150 ? 1 : 0;
  }
  return ink;
}

/// How much a scanned page is tilted: the tilt that makes the row sums the most uneven.
double _findTilt(Uint8List ink, int w, int h) {
  var best = 0.0;
  var bestScore = -1.0;
  for (var step = -16; step <= 16; step++) {
    final tilt = step * 0.0016;
    final rows = Uint32List(h);
    for (var x = 0; x < w; x += 5) {
      final shift = _round(tilt * (x - w / 2));
      final end = min(h, h - shift);
      for (var y = max(0, -shift); y < end; y++) {
        rows[y] += ink[(y + shift) * w + x];
      }
    }
    var score = 0.0;
    for (final r in rows) {
      score += r * r;
    }
    if (score > bestScore * (step == 0 ? 0.999 : 1.001)) {
      bestScore = score;
      best = tilt;
    }
  }
  return best;
}

class _Line {
  _Line(this.y0, this.y1, this.left, this.right);
  int y0, y1, left, right;
  double get centre => (y0 + y1) / 2;
}

typedef _Staff = ({double top, double bot, double space, double left, double right});
typedef _At = int Function(int x, int y);

/// Finds the systems of a page: [{staves: [{top, bot}], xs: [left edge, barlines, right edge], nums: {}, rests: []}]
List<Json> detectSystems(Uint8List ink, int w, int h) {
  final tilt = _findTilt(ink, w, h);
  final shifts = Int32List.fromList([for (var x = 0; x < w; x++) _round(tilt * (x - w / 2))]);
  int at(int x, int y) {
    if (x < 0 || x >= w) return 0;
    final yy = y + shifts[x];
    return yy >= 0 && yy < h ? ink[yy * w + x] : 0;
  }

  // long horizontal lines
  final maxGap = max(3, _round(w * 0.006));
  final lines = <_Line>[];
  for (var y = 0; y < h; y++) {
    int? bestLeft, bestRight;
    var start = -1, last = -1, count = 0;
    void close() {
      if (start >= 0 &&
          last - start > w * 0.18 &&
          count > (last - start) * 0.8 &&
          (bestLeft == null || last - start > bestRight! - bestLeft!)) {
        bestLeft = start;
        bestRight = last;
      }
    }

    for (var x = 0; x < w; x++) {
      if (at(x, y) == 1) {
        if (start < 0 || x - last > maxGap) {
          close();
          start = x;
          count = 0;
        }
        last = x;
        count++;
      }
    }
    close();
    if (bestLeft == null) continue;
    if (lines.isNotEmpty && y - lines.last.y1 <= 1) {
      final line = lines.last;
      line.y1 = y;
      line.left = min(line.left, bestLeft!);
      line.right = max(line.right, bestRight!);
    } else {
      lines.add(_Line(y, y, bestLeft!, bestRight!));
    }
  }

  // five evenly spaced lines make a staff
  final staves = <_Staff>[];
  for (var i = 0; i < lines.length; i++) {
    for (var j = i + 1; j < min(lines.length, i + 4); j++) {
      final gap = lines[j].centre - lines[i].centre;
      if (gap < w * 0.003 || gap > w * 0.03) continue;
      final five = [i, j];
      for (var n = 2; n < 5; n++) {
        final expected = lines[i].centre + n * gap;
        final found = lines.indexWhere(
          (l) => (l.centre - expected).abs() <= max(1.6, gap * 0.2),
          five.last + 1,
        );
        if (found < 0) break;
        five.add(found);
      }
      if (five.length == 5) {
        final members = [for (final k in five) lines[k]];
        staves.add((
          top: members[0].centre,
          bot: members[4].centre,
          space: (members[4].centre - members[0].centre) / 4,
          left: _median(members.map((l) => l.left)),
          right: _median(members.map((l) => l.right)),
        ));
        i = five[4];
        break;
      }
    }
  }

  // staves joined by a line at the left edge play together
  final systems = <List<_Staff>>[];
  for (final staff in staves) {
    final above = systems.lastOrNull?.last;
    var joined = false;
    if (above != null && (above.left - staff.left).abs() < 3 * staff.space) {
      for (var x = _round(staff.left - 1.2 * staff.space); x <= staff.left + staff.space && !joined; x++) {
        var dark = 0, total = 0;
        for (var y = _round(above.bot); y <= staff.top; y++, total++) {
          dark += at(x, y) | at(x - 1, y) | at(x + 1, y);
        }
        joined = dark >= total * 0.95;
      }
    }
    joined ? systems.last.add(staff) : systems.add([staff]);
  }

  final unit = pageWidth / w;
  return systems.map((members) {
    final space = members[0].space;
    final left = _median(members.map((s) => s.left));
    final right = _median(members.map((s) => s.right));
    final perStaff = [
      for (final (i, staff) in members.indexed) _barlines(at, staff, i == 0, i == members.length - 1),
    ];
    // a barline crosses every staff of the system; a note stem doesn't
    final crossing = perStaff[0]
        .where((line) => perStaff.every((other) => other.any((o) => (o.x - line.x).abs() < 0.7 * space)))
        .toList();
    final xs = [
      left,
      for (final (i, line) in crossing.indexed)
        if (line.x - left > 1.5 * space &&
            right - line.x > 3 * space &&
            !(i <= 1 && line.wide && line.x - left < 11 * space)) // a 4/4 right after the clef starts no new bar
          line.x,
      right,
    ];
    final edges = [
      for (final (i, x) in xs.indexed)
        if (i == 0 || x - xs[i - 1] > 2 * space || i == xs.length - 1) x,
    ];
    return <String, dynamic>{
      'staves': [
        for (final s in members) {'top': s.top * unit, 'bot': s.bot * unit},
      ],
      'xs': [for (final x in edges) x * unit],
      'nums': <String, dynamic>{},
      'rests': [
        for (var i = 0; i + 1 < edges.length; i++)
          if (_hasLongRest(at, members[0], edges[i] + (i == 0 ? 6 * space : 0), edges[i + 1])) i,
      ],
    };
  }).toList();
}

/// The thick horizontal bar of a multi-bar rest, on the middle line of the staff.
bool _hasLongRest(_At at, _Staff staff, double from, double to) {
  final middle = (staff.top + staff.bot) / 2;
  final reach = max(1, _round(staff.space * 0.22));
  var run = 0, longest = 0;
  for (var x = _round(from); x <= to; x++) {
    var dark = true;
    for (var dy = -reach; dy <= reach && dark; dy++) {
      dark = at(x, _round(middle + dy)) == 1;
    }
    run = dark ? run + 1 : 0;
    longest = max(longest, run);
  }
  return longest > (to - from) * 0.45 && longest > 3 * staff.space;
}

List<({double x, bool wide})> _barlines(_At at, _Staff staff, bool isFirst, bool isLast) {
  final (:top, :bot, :space, :left, :right) = staff;
  final y0 = _round(top), y1 = _round(bot);
  final clusters = <({int x0, int x1})>[];
  for (var x = _round(left - space / 2); x <= right + space / 2; x++) {
    var dark = 0;
    for (var y = y0; y <= y1; y++) {
      dark += at(x, y) | at(x - 1, y) | at(x + 1, y);
    }
    if (dark >= (y1 - y0 + 1) * 0.96) {
      if (clusters.isNotEmpty && x - clusters.last.x1 <= 0.9 * space) {
        clusters.last = (x0: clusters.last.x0, x1: x); // double and final barlines count once
      } else {
        clusters.add((x0: x, x1: x));
      }
    }
  }
  bool sticksOut(({int x0, int x1}) c, double from, double to) {
    var dark = 0, total = 0;
    for (var y = _round(from); y <= to; y++, total++) {
      for (var x = c.x0; x <= c.x1; x++) {
        if (at(x, y) == 1) {
          dark++;
          break;
        }
      }
    }
    return dark > total * 0.7;
  }

  // a notehead touches its stem; a note right next to a barline leaves a gap
  bool hasNotehead(double from, double to) {
    var run = 0;
    for (var y = _round(top - space / 2); y <= bot + space / 2; y++) {
      var dark = 0, total = 0;
      for (var x = _round(from); x <= to; x++, total++) {
        dark += at(x, y);
      }
      run = dark >= total * 0.8 ? run + 1 : 0;
      if (run > 0.45 * space) return true;
    }
    return false;
  }

  // the part of the height with ink touching the line's sides: a barline stands free, a "4" of a time signature doesn't
  double touched(({int x0, int x1}) c) {
    var rows = 0, inked = 0;
    for (var y = y0; y <= y1; y++) {
      final position = (y - top) / space;
      if ((position - _round(position)).abs() < 0.2) continue; // a staff line
      rows++;
      final reach = max(2, _round(0.2 * space));
      for (var k = 1; k <= reach; k++) {
        if (at(c.x0 - k, y) == 1 || at(c.x1 + k, y) == 1) {
          inked++;
          break;
        }
      }
    }
    return inked / rows;
  }

  return [
    for (final c in clusters)
      if (c.x1 - c.x0 < 2.2 * space &&
          !(isFirst && sticksOut(c, top - 0.95 * space, top - 0.35 * space)) &&
          !(isLast && sticksOut(c, bot + 0.35 * space, bot + 0.95 * space)) &&
          !hasNotehead(c.x0 - 0.25 * space, c.x0 - 1) &&
          !hasNotehead(c.x1 + 1, c.x1 + 0.25 * space) &&
          !(c.x0 - left < 14 * space && c.x0 - left > 1.5 * space && touched(c) > 0.12))
        (x: (c.x0 + c.x1) / 2, wide: c.x1 - c.x0 > 0.4 * space),
  ];
}

typedef Word = ({int page, double x, double y, String text});

/// Takes the bar numbers printed at the start of the systems (from the PDF's text) into the systems.
void applyPrintedNumbers(List<Json> systems, List<Word> words) {
  var previous = 0;
  final number = RegExp(r'^\d{1,4}$');
  for (final system in systems) {
    final staff = system['staves'][0];
    final top = (staff['top'] as num).toDouble();
    final space = ((staff['bot'] as num) - top) / 4;
    final left = (system['xs'][0] as num).toDouble();
    for (final word in words) {
      if (word.page != system['page'] ||
          !number.hasMatch(word.text.trim()) ||
          word.x <= left - 5 * space ||
          word.x >= left + 3 * space ||
          word.y <= top - 6 * space ||
          word.y >= top - 0.2 * space) {
        continue;
      }
      final n = int.parse(word.text.trim());
      if (n > previous && n < previous + 400) {
        system['nums']['0'] = n;
        previous = n;
        break;
      }
    }
  }
}

typedef StaffBox = ({double top, double bot});

class Bar {
  Bar({
    required this.n,
    required this.page,
    required this.system,
    required this.index,
    required this.x0,
    required this.x1,
    required this.notes,
    required this.staves,
  });
  final int n, page, system, index;
  final double x0, x1;

  /// Where the notes start: after the clef and key at the start of a line.
  final double notes;
  final List<StaffBox> staves;

  /// The printed number of the next system doesn't fit the bars found here.
  bool check = false;
  double get top => staves.first.top;
  double get bot => staves.last.bot;
  double get space => (staves.first.bot - staves.first.top) / 4;
}

List _systems(Json? bars) => bars?['systems'] as List? ?? const [];
int? _num(dynamic system, int i) => ((system['nums'] as Map?)?['$i'] as num?)?.toInt();

/// How many bars the only multi-bar rest of a line stands for, worked out from the number at the start of the next line.
int? _restLength(dynamic system, dynamic next, int first) {
  final known = (system['nums'] as Map? ?? const {}).keys.where((i) => i != '0');
  final after = next == null ? null : _num(next, 0);
  if ((system['rests'] as List?)?.length != 1 || known.isNotEmpty || after == null) return null;
  final length = after - first - ((system['xs'] as List).length - 2);
  return length > 1 ? length : null;
}

/// All bars in reading order, numbered.
List<Bar> listBars(Json? bars) {
  final systems = _systems(bars);
  final result = <Bar>[];
  var n = 1;
  var uncertainFrom = 0;
  for (final (systemIndex, system) in systems.indexed) {
    final xs = [for (final x in system['xs'] as List) (x as num).toDouble()];
    final staves = [
      for (final s in system['staves'] as List)
        (top: (s['top'] as num).toDouble(), bot: (s['bot'] as num).toDouble()),
    ];
    final space = (staves.first.bot - staves.first.top) / 4;
    final next = systemIndex + 1 < systems.length ? systems[systemIndex + 1] : null;
    final rest = _restLength(system, next, _num(system, 0) ?? n);
    for (var i = 0; i + 1 < xs.length; i++) {
      final set = _num(system, i);
      if (set != null) {
        if (set != n && i == 0) {
          for (final bar in result.skip(uncertainFrom)) {
            bar.check = true;
          }
        }
        n = set;
        uncertainFrom = result.length;
      }
      result.add(
        Bar(
          n: n,
          page: (system['page'] as num).toInt(),
          system: systemIndex,
          index: i,
          x0: xs[i],
          x1: xs[i + 1],
          notes: xs[i] + (i == 0 ? min(6 * space, (xs[i + 1] - xs[i]) * 0.4) : 0),
          staves: staves,
        ),
      );
      n += rest != null && i == system['rests'][0] ? rest : 1;
    }
  }
  return result;
}

/// The bar with this number; if a multi-bar rest covers it, the rest (inside: true).
({Bar bar, bool inside})? findBar(List<Bar> list, int n) {
  for (final bar in list) {
    if (bar.n == n) return (bar: bar, inside: false);
  }
  for (var i = 0; i + 1 < list.length; i++) {
    if (list[i].n < n && list[i + 1].n > n) return (bar: list[i], inside: true);
  }
  return null;
}

/// The bars of a passage, with a multi-bar rest that reaches into it.
List<Bar> passageBars(List<Bar> list, int from, int to) => [
  for (final (i, bar) in list.indexed)
    if (bar.n <= to && (i + 1 < list.length && list[i + 1].n > bar.n ? list[i + 1].n - 1 : bar.n) >= from) bar,
];

/// The bar at (or nearest to) a point on a page.
Bar? barAt(List<Bar> list, int page, double x, double y, [double maxDistance = double.infinity]) {
  Bar? best;
  var bestDistance = double.infinity;
  for (final bar in list) {
    if (bar.page != page) continue;
    final dy = max(0.0, max(bar.top - y, y - bar.bot));
    final dx = max(0.0, max(bar.x0 - x, x - bar.x1));
    final distance = dy * 4 + dx; // the right line first, then the right bar in it
    if (distance < bestDistance) {
      best = bar;
      bestDistance = distance;
    }
  }
  return best != null && max(0.0, max(best.top - y, y - best.bot)) <= maxDistance ? best : null;
}

typedef _Place = ({int n, double space, int staff, int staffCount, double u, double v});

_Place? _toBar(List<Bar> list, int page, Point<double> p) {
  final bar = barAt(list, page, p.x, p.y);
  if (bar == null) return null;
  double distance(StaffBox s) => max(0, max(s.top - p.y, p.y - s.bot));
  var staff = 0;
  for (var i = 1; i < bar.staves.length; i++) {
    if (distance(bar.staves[i]) < distance(bar.staves[staff])) staff = i;
  }
  return (
    n: bar.n, space: bar.space, staff: staff, staffCount: bar.staves.length, //
    u: (p.x - bar.notes) / (bar.x1 - bar.notes), v: (p.y - bar.staves[staff].top) / bar.space,
  );
}

({Bar bar, double x, double y})? _fromBar(List<Bar> list, _Place place) {
  final bar = list.where((b) => b.n == place.n).firstOrNull;
  if (bar == null) return null;
  final staff = bar.staves[bar.staves.length == place.staffCount ? place.staff : 0];
  return (bar: bar, x: bar.notes + place.u * (bar.x1 - bar.notes), y: staff.top + place.v * bar.space);
}

/// Carries a mark to the same bar of another part. Null if that part doesn't have the bar.
Mark? carryMark(Mark mark, List<Bar> from, List<Bar> to) {
  final points = mark.points;
  final first = _toBar(from, mark.page, points[0]);
  final target = first == null ? null : _fromBar(to, first);
  if (target == null) return null;
  final scale = target.bar.space / first!.space;
  var moved = [
    for (final p in points)
      [target.x + (p.x - points[0].x) * scale, target.y + (p.y - points[0].y) * scale],
  ];
  if (points.length == 2 && const ['slur', 'cresc', 'dim'].contains(mark.type)) {
    final second = _toBar(from, mark.page, points[1]); // both ends keep their place in the music
    final end = second == null ? null : _fromBar(to, second);
    if (end != null && end.bar.system == target.bar.system) {
      moved = [
        [target.x, target.y],
        [end.x, end.y],
      ];
    }
  }
  return mark.copyWith({'page': target.bar.page, 'pts': moved, 'size': mark.size * scale, 'carried': true});
}
