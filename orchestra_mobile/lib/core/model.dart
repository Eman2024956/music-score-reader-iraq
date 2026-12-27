/// The rules and state of a rehearsal room: the Dart side of demo/orchestra/model.js.
///
/// The state is JSON, so nothing a later version adds gets lost.
/// Changes are only applied here; what is allowed is checked by the database.
library;

import 'dart:convert';
import 'dart:math';

typedef Json = Map<String, dynamic>;

const strings = ['violin1', 'violin2', 'viola', 'cello', 'bass'];
const sections = [
  ...strings, 'flute', 'oboe', 'clarinet', 'bassoon', 'horn', 'trumpet', 'trombone', 'tuba', //
  'timpani', 'percussion', 'harp', 'piano', 'oud', 'qanun', 'nay', 'choir', 'soloist',
];

/// What a PDF can be for: a section's part, or the full score.
const partKinds = ['score', ...sections];
const _logLength = 40;

final _random = Random.secure();
String newId() => List.generate(12, (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();

extension type Who(Json json) {
  Who.of({required String id, required String name, required String chair, required String section})
    : json = {'id': id, 'name': name, 'chair': chair, 'section': chair == 'conductor' ? 'conductor' : section};

  String get id => json['id'];
  String get name => json['name'];
  String get chair => json['chair'];
  String get section => json['section'];
  bool get isConductor => chair == 'conductor';

  /// The audiences this person can write for. "me" marks never leave the device.
  List<String> get audiences => switch (chair) {
    'conductor' => ['me', 'all', 'strings', ...sections],
    // the first violins' leader (concertmaster) sets the bowings of the whole string group
    'leader' => section == 'violin1' ? ['me', 'violin1', 'strings'] : ['me', section],
    _ => ['me'],
  };

  bool canShare(String audience) => audience != 'me' && audiences.contains(audience);
  bool isAddressed(String audience) =>
      audience == 'all' || audience == section || (audience == 'strings' && strings.contains(section));
  bool canSee(Mark mark) => mark.by.id == id || isConductor || isAddressed(mark.audience);
  bool canEdit(Mark mark) => mark.by.id == id || canShare(mark.audience);
}

extension type Part(Json json) {
  String get id => json['id'];
  String get kind => json['kind'];
  String get fileId => json['fileId'];
  String get fileName => json['fileName'] ?? '';
  bool get removed => json['removed'] == true;
  Json? get bars => json['bars'];
}

extension type Piece(Json json) {
  String get id => json['id'];
  bool get isBreak => json['kind'] == 'break';
  String get title => json['title'] ?? '';
  String get composer => json['composer'] ?? '';
  num get minutes => json['minutes'] ?? 0;
  bool get removed => json['removed'] == true;
  List<Part> get allParts => [for (final p in json['parts'] as List? ?? const []) Part(p)];
  List<Part> get parts => allParts.where((p) => !p.removed).toList();
}

/// Something written on a page. Points are page units: the page is 1000 wide, y uses the same unit.
extension type Mark(Json json) {
  String get id => json['id'];
  String get pieceId => json['pieceId'];
  String get partId => json['partId'];
  int get page => (json['page'] as num).toInt();
  String get type => json['type'];
  List<Point<double>> get points => [
    for (final p in json['pts'] as List) Point((p[0] as num).toDouble(), (p[1] as num).toDouble()),
  ];
  double get size => (json['size'] as num).toDouble();
  String get value => json['value'] ?? '';
  String get color => json['color'];
  String get audience => json['audience'];
  num get at => json['at'];
  Who get by => Who(json['by']);

  /// Shown here from another part (see carryMark).
  bool get carried => json['carried'] == true;
  Mark copyWith(Json changes) => Mark({...json, ...changes});
}

List<List<double>> jsonPoints(Iterable<Point<double>> points) => [
  for (final p in points) [_round(p.x), _round(p.y)],
];
double _round(double v) => (v * 10).round() / 10;

/// An instruction: "bar" points at a bar; start, stop, resume, passage, note and piece come from the maestro.
extension type Call(Json json) {
  String get id => json['id'];
  String get kind => json['kind'] ?? 'bar';
  String get pieceId => json['pieceId'];
  int? get bar => (json['bar'] as num?)?.toInt();
  int? get toBar => (json['toBar'] as num?)?.toInt();
  String get message => json['message'] ?? '';
  String get audience => json['audience'];
  Who get by => Who(json['by']);
  int get at => (json['at'] as num).toInt();
  List get acks => json['acks'] ?? const [];
}

extension type RoomState(Json json) {
  RoomState.empty() : json = {'rev': 0, 'pieces': <dynamic>[], 'marks': <String, dynamic>{}, 'call': null};

  List<Piece> get allPieces => [for (final p in json['pieces'] as List) Piece(p)];
  List<Piece> get pieces => allPieces.where((p) => !p.removed).toList();
  Iterable<Mark> get marks => (json['marks'] as Map).values.map((m) => Mark(m));
  Call? get call => json['call'] == null ? null : Call(json['call']);
  Call? get passage => json['passage'] == null ? null : Call(json['passage']);
  List<Call> get log => [for (final c in json['log'] as List? ?? const []) Call(c)];
  String? get currentPieceId => json['currentPieceId'];

  /// Applies a change (in place). Unknown targets are ignored, so repeating a change is harmless.
  void apply(Json op) {
    final pieces = json['pieces'] as List;
    Json? withId(List list, Object? id) => list.cast<Json?>().firstWhere((e) => e!['id'] == id, orElse: () => null);
    final piece = op['pieceId'] == null ? null : withId(pieces, op['pieceId']);
    final part = piece == null || op['partId'] == null ? null : withId(piece['parts'], op['partId']);
    switch (op['type']) {
      case 'piece.add':
        if (withId(pieces, op['piece']['id']) == null) pieces.add(_clone(op['piece']));
      case 'piece.update':
        piece?.addAll((op['patch'] as Map).cast());
      case 'order':
        final place = {for (final (i, id) in (op['ids'] as List).indexed) id: i};
        final before = {for (final (i, p) in pieces.indexed) p['id']: i}; // List.sort may swap equal ones
        pieces.sort((a, b) {
          final order = (place[a['id']] ?? 1000000).compareTo(place[b['id']] ?? 1000000);
          return order != 0 ? order : before[a['id']]!.compareTo(before[b['id']]!);
        });
      case 'part.add':
        if (piece != null && withId(piece['parts'], op['part']['id']) == null) {
          (piece['parts'] as List).add(_clone(op['part']));
        }
      case 'part.update':
        part?.addAll((op['patch'] as Map).cast());
      case 'bars':
        if (part != null && !(op['auto'] == true && part['bars'] != null)) {
          part['bars'] = op['bars']; // a detection never replaces what is there
        }
      case 'marks.put':
        for (final mark in op['marks']) {
          json['marks'][mark['id']] = mark;
        }
      case 'marks.remove':
        (op['ids'] as List).forEach((json['marks'] as Map).remove);
      case 'call':
        final call = op['call'] as Json;
        json['call'] = <String, dynamic>{...call, 'acks': <dynamic>[]};
        final older = (json['log'] as List? ?? const []).where((c) => c['id'] != call['id']);
        json['log'] = [call, ...older].take(_logLength).toList();
        if (call['kind'] == 'passage') json['passage'] = call; // stays marked while other instructions follow
        if (call['audience'] == 'all' &&
            !const ['note', 'stop'].contains(call['kind']) &&
            call['by']['chair'] == 'conductor') {
          json['currentPieceId'] = call['pieceId']; // where latecomers start
        }
      case 'log.clear':
        final ids = op['ids'] as List;
        json['log'] = (json['log'] as List? ?? const []).where((c) => !ids.contains(c['id'])).toList();
      case 'passage.clear':
        json['passage'] = null;
      case 'call.clear':
        json['call'] = null;
      case 'ack':
        final call = json['call'];
        if (call != null && call['id'] == op['callId'] && !(call['acks'] as List).contains(op['id'])) {
          call['acks'].add(op['id']);
        }
    }
  }
}

/// A growable copy with the types jsonDecode gives.
dynamic _clone(Object? value) => jsonDecode(jsonEncode(value));

/// Guesses from a file name like "Beethoven 5 - Violin II.pdf" which section it is for.
String? guessKind(String fileName) {
  final name = fileName.toLowerCase().replaceAll(RegExp(r'[_\-.]+'), ' ');
  final second = RegExp(r'\b(2|ii|2nd|second)\b|ثان').hasMatch(name);
  const arabic = {'oud': 'عود', 'qanun': 'قانون', 'nay': 'ناي', 'choir': 'كورال', 'piano': 'بيانو', 'flute': 'فلوت'};
  final patterns = [
    ('viola', r'\bviolas?\b|\bvla\b|فيولا'),
    ('cello', r'cello|\bvcl?\b|تشيلو|شيلو'),
    ('bass', r'double ?bass|contrabass|kontrabass|\bcb\b|كونترباص|كونترباس'),
    (second ? 'violin2' : 'violin1', r'violin|\bvl?n\b|كمان'),
    ('bassoon', r'bassoon|fagott|فاغوت'),
    ('trombone', r'trombone|ترومبون'),
    ('score', r'full score|\bscore\b|conductor|partitura|سكور'),
    for (final s in sections.where((s) => !strings.contains(s))) (s, '\\b$s|${arabic[s] ?? s}'),
  ];
  for (final (kind, pattern) in patterns) {
    if (RegExp(pattern).hasMatch(name)) return kind;
  }
  return null;
}
