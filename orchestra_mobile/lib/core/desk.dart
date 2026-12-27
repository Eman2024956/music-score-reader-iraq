/// The orchestra desk: who sits here, the open piece, the tools and the called bars. The Dart side of demo/orchestra/index.js.
library;

import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:pdfrx/pdfrx.dart' show PdfException;

import 'bars.dart';
import 'cloud.dart';
import 'model.dart';
import 'room.dart';
import 'score.dart';
import 'store.dart';
import 'texts.dart' as texts;

const markColors = ['#d11f3a', '#1f4fd1', '#13803c', '#2b2b2b', '#d97700'];
const markSizes = {'small': 0.75, 'medium': 1.0, 'large': 1.4};
const _defaultSpace = 9.0;

typedef Choice = ({String type, String value, String? label});
Choice _sign(String value) => (type: 'glyph', value: value, label: null);
Choice _word(String value) => (type: 'text', value: value, label: null);
Choice _dynamic(String value) => (type: 'dynamic', value: value, label: null);
Choice _drawn(String type, String value, String label) => (type: type, value: value, label: label);

/// What each kind of tool offers.
final trays = <String, List<Choice>>{
  'bowing': [
    ...['downbow', 'upbow'].map(_sign), _drawn('slur', 'above', 'slurAbove'), _drawn('slur', 'below', 'slurBelow'), //
    ...['breath', 'lhpizz', 'snappizz', 'harmonic'].map(_sign),
    ...['pizz.', 'arco', 'legato', 'détaché', 'spicc.'].map(_word),
  ],
  'dynamics': [
    ...'ppp pp p mp mf f ff fff fp sf sfz rfz'.split(' ').map(_dynamic), //
    _drawn('cresc', '', 'cresc'), _drawn('dim', '', 'dim'),
  ],
  'articulation': [
    ...['staccato', 'tenuto', 'accent', 'marcato', 'staccatissimo', 'fermata', 'breath', 'caesura', 'trill', 'mordent'], //
    'turn', 'watch',
  ].map(_sign).toList(),
  'fingers': [...'01234'.split('').map(_word), ...['sharp', 'flat', 'natural', 'halfflat', 'halfsharp'].map(_sign)],
  'words': [
    _drawn('text', '', 'freeText'),
    ...['div.', 'unis.', 'solo', 'tutti', 'con sord.', 'senza sord.', 'sul pont.', 'sul tasto', 'rit.', 'a tempo', 'V.S.'] //
        .map(_word),
  ],
};

typedef Change = ({Mark? before, Mark? after});
typedef Toast = ({String text, String? action, void Function()? run});

class PartDraft {
  PartDraft({this.id, required this.kind, required this.name, this.pdf, this.bars}) : was = kind;
  final String? id;
  final String was, name;
  String kind;

  /// A new PDF, not yet in the room.
  final Uint8List? pdf;

  /// Its bars, if they are known already.
  final Json? bars;
  bool removed = false;
}

class Desk extends ChangeNotifier {
  /// [address]: the tests use the local emulators.
  Desk(this.store, {this.address = const CloudAddress()}) {
    language = store.get('language') ?? (Platform.localeName.startsWith('ar') ? 'ar' : 'en');
    dark = store.get('dark') == true;
    soundOn = store.get('sound') != false;
  }
  final Store store;
  final CloudAddress address;

  /// This device as a member that joined with an invite code, and the maestro's account.
  late final device = Cloud(store, address: address), account = Cloud(store, account: true, address: address);
  final score = Score();

  /// The marks on the pages changed.
  final marksChanged = _Signal();
  final _toasts = StreamController<Toast>.broadcast();
  Stream<Toast> get toasts => _toasts.stream;

  late String language;
  bool get isArabic => language == 'ar';
  Room? room;

  /// The dark look, for a dim stage.
  late bool dark;
  void setDark(bool value) {
    store.set('dark', value);
    update(() => dark = value);
  }

  // ---- the sound of an instruction ----

  /// Chosen on each device, by the maestro and by every member for themself.
  late bool soundOn;
  final _chimes = StreamController<void>.broadcast();

  /// Something from the maestro arrived (or was sent, on the maestro's device): main.dart plays the sound.
  Stream<void> get chimes => _chimes.stream;
  void _chime() => soundOn ? _chimes.add(null) : null;

  void setSound(bool value) {
    store.set('sound', value);
    update(() => soundOn = value);
    _chime(); // so one hears what was switched on
  }

  String? _heardCall;

  /// Once for each new instruction. What was there when the orchestra opened is not news.
  void _hearCall() {
    final call = this.call;
    if (isLocal || call == null || call.id == _heardCall) return;
    _heardCall = call.id;
    if (_wasOnline) _chime();
  }

  // ---- who may use the app ----

  /// Everything is open to a maestro with an account and to a member an invite code let in. Others are visitors.
  /// What an orchestra allows is checked again by the database (firebase/database.rules.json).
  bool get unlocked => account.signedIn || orchestras.isNotEmpty;

  /// The sample score is open, to look at only.
  bool get visiting => room is VisitorRoom;
  final _asks = StreamController<String>.broadcast();

  /// What a visitor wanted to use: the page then shows the ways in.
  Stream<String> get lockedAsks => _asks.stream;

  /// True for a visitor, who is then shown how to get in. Every feature asks this first.
  bool locked(String feature) {
    if (!visiting) return false;
    _asks.add(feature);
    return true;
  }

  /// The first page: shown while nobody is signed in.
  bool welcoming = false;

  /// There are scores of an earlier version on this device; they open again after signing in.
  bool keptScores = false;

  /// Which way in was chosen on the first page.
  bool? entryAsMaestro;
  bool entrySignIn = false;

  Future<void> openWelcome() async {
    leave();
    choosingOrchestra = false;
    welcoming = true;
    notifyListeners();
    final saved = await store.readJson('rooms/my-scores/state.json');
    keptScores = saved is Json && saved['pieces'] is List && RoomState(saved).pieces.isNotEmpty;
    notifyListeners();
  }

  Future<void> visit() => _enter(
    (hooks) => VisitorRoom(
      Who.of(id: 'visitor', name: '', chair: 'conductor', section: ''), store, hooks,
      onLocked: () => locked('visitorLocked'),
    ),
  );

  /// The page of the orchestras this device belongs to is open.
  bool choosingOrchestra = false;
  bool online = false;
  List<Who> people = [];
  String? pieceId, partId, _openedFile;
  bool opening = false;
  String? openError;

  String tool = 'read';
  final choice = {for (final category in trays.keys) category: 0};
  String color = markColors[0], size = 'medium', audience = 'me';
  String? picked;
  String barTool = 'number';
  bool showShared = true, stage = false, panelOpen = false;
  String tab = 'programme';
  List<Mark> mine = []; // private marks, only on this device
  final _past = <List<Change>>[], _future = <List<Change>>[];

  String? _seenCall;
  int? _jumpTo;
  bool callOpen = false, drawing = false, _redrawLater = false;
  String callMessage = '', callAudience = 'all';

  // what the maestro is preparing
  String controlAudience = 'all', controlFrom = '', controlTo = '';
  bool _pickedFirst = false, _panelReturns = false;

  String t(String key, [Map<String, Object?> values = const {}]) => texts.t(language, key, values);
  void toast(String text, [String? action, void Function()? run]) => _toasts.add((text: text, action: action, run: run));

  Who get who => room!.who;
  RoomState get state => room!.state;
  bool get isLocal => room?.isLocal ?? true;
  CloudRoom? get cloudRoom => room is CloudRoom ? room as CloudRoom : null;

  /// In a cloud orchestra the maestro and the section leaders keep the programme; elsewhere everyone may.
  bool get canEditProgramme => cloudRoom == null || who.chair != 'player';
  List<Piece> get pieces => room?.state.pieces ?? const [];
  List<Piece> get playable => pieces.where((p) => p.parts.isNotEmpty).toList();
  Piece? get piece => pieces.where((p) => p.id == pieceId).firstOrNull;
  Part? get part => piece?.parts.where((p) => p.id == partId).firstOrNull;
  bool get canUndo => _past.isNotEmpty;
  bool get canRedo => _future.isNotEmpty;
  /// There are other parts or people a mark can be for.
  bool get writesForOthers => who.audiences.length > 1 && (!isLocal || (piece?.parts.length ?? 0) > 1);
  bool get canCall => room != null && !isLocal && who.audiences.length > 1;
  String roleText(Who who) => switch (who.chair) {
    'conductor' => t('conductor'),
    'leader' => '${t('leader')} · ${t(who.section)}',
    _ => t(who.section),
  };

  void setLanguage(String code) {
    language = code;
    store.set('language', code);
    notifyListeners();
  }

  void update(void Function() change) {
    change();
    notifyListeners();
  }

  // ---- entering ----

  /// Where the app starts: the orchestra that was open last, or the scores of this device.
  Future<void> start() {
    final last = store.get('openOrchestra');
    final orchestra = orchestras.where((o) => o.id == last).firstOrNull;
    return orchestra == null ? openMyScores() : openOrchestra(orchestra);
  }

  // ---- the orchestra in the cloud ----

  /// Those of the maestro's account, then those joined with a code.
  List<Orchestra> get orchestras {
    final own = account.signedIn ? account.orchestras : const <Orchestra>[];
    return [...own, if (device.signedIn) ...device.orchestras.where((o) => !own.any((mine) => mine.id == o.id))];
  }
  Cloud _cloudOf(String id) => account.signedIn && account.orchestras.any((o) => o.id == id) ? account : device;

  /// A member needs no account: the invite code opens the orchestra.
  Future<Orchestra> joinOrchestra(String code, String name, String section) async {
    final id = await device.find(code);
    final own = account.signedIn ? account.orchestras.where((o) => o.id == id).firstOrNull : null;
    return own ?? await device.join(code, name, section); // the maestro is in it already
  }

  /// [signIn]: the form for an account there is already, not for a new one.
  void openOrchestras({bool? asMaestro, bool signIn = false}) {
    leave();
    entrySignIn = signIn;
    entryAsMaestro = asMaestro;
    choosingOrchestra = true;
    notifyListeners();
  }

  Future<void> openOrchestra(Orchestra orchestra) {
    choosingOrchestra = false;
    store.set('openOrchestra', orchestra.id);
    final cloud = _cloudOf(orchestra.id);
    if (cloud.account) cloud.put('users/${cloud.uid}/${orchestra.id}', orchestra.name).ignore(); // so that another device finds it
    late final CloudRoom entered;
    return _enter(
      (hooks) => entered = CloudRoom(
        cloud, orchestra, store, hooks,
        onGone: () {
          if (room != entered) return;
          openOrchestras();
          toast(t('cloudGone', {'name': orchestra.name}));
        },
      ),
    );
  }

  Future<void> leaveOrchestra() async {
    final room = cloudRoom!;
    await _asked(() async {
      room.isFounder ? await room.cloud.delete(room.id, room.code) : await room.cloud.leave(room.id);
      if (this.room == room) openOrchestras();
    });
  }

  /// Runs a request to the cloud; says what went wrong.
  Future<bool> _asked(Future<void> Function() request) async {
    try {
      await request();
      return true;
    } on Refused catch (e) {
      toast(t(e.message));
    } on Object {
      toast(t('cloudOffline'));
    }
    return false;
  }

  Future<bool> setMember(String uid, {String? name, String? chair, String? section}) =>
      _asked(() => cloudRoom!.setMember(uid, name: name, chair: chair, section: section));
  Future<bool> removeMember(String uid) => _asked(() => cloudRoom!.removeMember(uid));
  Future<bool> renewCode() => _asked(() => cloudRoom!.renewCode());

  /// What is written on a piece of "My scores".
  List<Mark> marksOn(Piece piece) {
    final parts = {for (final p in piece.parts) p.id};
    return [...state.marks, ...mine].where((m) => m.pieceId == piece.id && parts.contains(m.partId)).toList();
  }

  /// Copies a piece of "My scores" with its PDFs and bar numbers into an orchestra, and opens it there.
  /// [marks]: what is written on it, to be copied for the others too.
  Future<void> sharePiece(Piece piece, Orchestra orchestra, {List<Mark> marks = const []}) async {
    final from = room!;
    final parts = <PartDraft>[];
    try {
      for (final p in piece.parts) {
        parts.add(PartDraft(kind: p.kind, name: p.fileName, pdf: await (await from.pdf(p.fileId)).readAsBytes(), bars: p.bars));
      }
    } on Object catch (e) {
      return toast(t('pdfFailed', {'message': e}));
    }
    await openOrchestra(orchestra);
    final to = room;
    for (var i = 0; i < 60 && !online && room == to; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 250));
    }
    if (room != to || to is! CloudRoom) return;
    if (!online) return toast(t('cloudOffline'));
    if (!canEditProgramme) return toast(t('cloudDenied'));
    toast(t('cloudSharing', {'name': piece.title}));
    final done = await _asked(
      () async {
        final id = await savePiece(isBreak: false, title: piece.title, composer: piece.composer, minutes: piece.minutes.toDouble(), parts: parts);
        if (id != null) _copyMarks(marks, from: piece, to: id);
      },
    );
    if (done) toast(t('cloudShared', {'name': piece.title}));
  }

  void _copyMarks(List<Mark> marks, {required Piece from, required String to}) {
    final copy = pieces.where((p) => p.id == to).firstOrNull;
    if (copy == null) return;
    final partOf = {for (final (i, p) in from.parts.indexed) p.id: copy.parts[i].id}; // they are in the same order
    final copies = [
      for (final m in marks)
        m.copyWith({
          'id': newId(), 'pieceId': to, 'partId': partOf[m.partId], 'by': who.json, //
          'audience': who.canShare(m.audience) ? m.audience : who.isConductor ? 'all' : who.audiences.last,
        }).json,
    ];
    for (var i = 0; i < copies.length; i += 50) {
      room!.send({'type': 'marks.put', 'marks': copies.sublist(i, min(copies.length, i + 50))});
    }
  }

  /// The PDFs this member plays from, for when there is no connection at the rehearsal.
  void _fetchAhead() {
    final room = cloudRoom;
    if (room == null || !online) return;
    unawaited(room.fetchAhead([for (final p in playable) ?_partForMe(p)?.fileId]));
  }

  Future<void> openMyScores() {
    choosingOrchestra = false;
    store.set('openOrchestra', null);
    if (!unlocked) return openWelcome();
    var id = store.get('device') as String?;
    if (id == null) store.set('device', id = newId());
    final who = Who.of(id: id, name: store.get('seat')?['name'] ?? '', chair: 'conductor', section: '');
    return _enter((hooks) => LocalRoom(who, store, hooks));
  }

  Future<void> _enter(Room Function(RoomHooks hooks) make) async {
    leave();
    late final Room entered;
    bool here() => room == entered;
    entered = make(
      RoomHooks(
        onChange: (op) => here() ? _roomChanged(op) : null,
        onPeople: (list) {
          if (!here()) return;
          people = list;
          _takeSeat();
          if (tool == 'call' && !canCall) tool = 'read';
          notifyListeners();
        },
        onStatus: (value) {
          if (!here()) return;
          final was = online;
          online = value;
          if (!value) {
            toast(t('offlineApp'));
          } else if (!was && _wasOnline) {
            toast(t('backOnline'));
          }
          if (value) Timer(const Duration(seconds: 2), _fetchAhead);
          _wasOnline = _wasOnline || value;
          notifyListeners();
        },
        onRefused: (message) => here() ? toast(t(message)) : null,
        onSaveFailed: () => toast(t('storageFull')),
      ),
    );
    room = entered;
    _wasOnline = false;
    final saved = await store.readJson(_marksFile);
    if (!here()) return;
    mine = [for (final m in saved is List ? saved : const []) Mark(m)];
    _takeSeat();
    tab = who.isConductor && !isLocal ? 'control' : 'programme';
    notifyListeners();
    await entered.open();
  }

  String? _seat;

  /// For whom one writes and calls, once the chair is known and each time it changes. (An orchestra tells it only after it
  /// is open.) What the maestro writes in an orchestra is for everyone, until another choice is made.
  void _takeSeat() {
    final seat = '${who.chair}/${who.section}';
    if (seat == _seat) return;
    _seat = seat;
    audience = who.isConductor && !isLocal ? 'all' : 'me';
    callAudience = who.isConductor ? 'all' : who.audiences.last;
  }

  bool _wasOnline = false;
  String get _marksFile => '${room!.folder}/marks-${who.id}.json';

  void leave() {
    _aheadLater?.cancel();
    _tellLater?.cancel();
    _tellLater = _seenMarks = _seat = null;
    _edited.clear();
    _ownEdits.clear();
    fresh.clear();
    room?.close();
    room = null;
    welcoming = false;
    online = false;
    people = [];
    pieceId = partId = _openedFile = openError = _seenCall = _heardCall = picked = null;
    _jumpTo = null;
    _past.clear();
    _future.clear();
    mine = [];
    tool = 'read';
    stage = callOpen = opening = false;
    controlAudience = 'all';
    controlFrom = controlTo = callMessage = '';
    _dropCaches();
    score.clear();
    notifyListeners();
  }

  void _roomChanged(Json? op) {
    _dropCaches();
    _noticeEdits();
    if (pieceId == null || piece == null) {
      final last = store.get('last:${room!.folder}');
      final start =
          playable.where((p) => p.id == state.currentPieceId).firstOrNull ??
          playable.where((p) => p.id == last).firstOrNull ??
          playable.firstOrNull;
      if (start != null) {
        unawaited(openPiece(start.id));
      } else if (pieceId != null) {
        pieceId = partId = _openedFile = null;
        score.clear();
      }
    } else if (part?.fileId != _openedFile) {
      unawaited(openPiece(pieceId!));
    }
    redraw();
    notifyListeners();
    _hearCall();
    checkCall();
    _aheadLater?.cancel();
    if (cloudRoom != null) _aheadLater = Timer(const Duration(seconds: 3), _fetchAhead);
  }

  Timer? _aheadLater;

  // ---- what others wrote just now ----

  /// Marks that arrived a moment ago: they are lit up on the page.
  final fresh = <String>{};
  Map<String, String>? _seenMarks;
  final _edited = <String>{}; // to be told
  final _ownEdits = <String, DateTime>{};
  Timer? _tellLater;
  DateTime _told = DateTime(0);

  void _noticeEdits() {
    final now = cloudRoom?.markTexts;
    final before = _seenMarks;
    _seenMarks = now;
    if (now == null || before == null || !online) return; // the state at the start is not news
    final recently = DateTime.now().subtract(const Duration(seconds: 10));
    _ownEdits.removeWhere((_, at) => at.isBefore(recently));
    final edited = {
      for (final m in state.marks)
        if (before[m.id] != now[m.id] && !_ownEdits.containsKey(m.id) && who.canSee(m)) m.id,
    };
    if (edited.isEmpty || !showShared) return;
    fresh.addAll(edited);
    _edited.addAll(edited);
    final entered = room;
    Timer(const Duration(seconds: 4), () {
      if (room != entered) return;
      fresh.removeAll(edited);
      marksChanged.fire();
    });
    _tellSoon();
  }

  /// Not for every stroke: several are told together.
  void _tellSoon() {
    final pause = const Duration(seconds: 6) - DateTime.now().difference(_told);
    _tellLater ??= Timer(pause > const Duration(milliseconds: 900) ? pause : const Duration(milliseconds: 900), () {
      _tellLater = null;
      drawing ? _tellSoon() : _tellEdits();
    });
  }

  /// Says where something was written that is not on the screen, and offers to go there. The page never moves by itself.
  void _tellEdits() {
    final marks = [
      for (final m in state.marks)
        if (_edited.contains(m.id) && pieces.any((p) => p.id == m.pieceId && p.parts.isNotEmpty)) m,
    ]..sort((a, b) => a.at.compareTo(b.at));
    _edited.clear();
    if (marks.any((m) => m.by.isConductor)) _chime();
    final shown = {for (final m in this.marks.shown) m.id: m};
    marks.removeWhere((m) => shown[m.id] != null && score.shows(shown[m.id]!.page, shown[m.id]!.points.first.y));
    final mark = marks.lastOrNull;
    if (mark == null) return;
    _told = DateTime.now();
    toast(t('newMarks', {'where': _whereIs(mark, shown[mark.id])}), t('showMark'), () => unawaited(goToMark(mark.id)));
  }

  String _whereIs(Mark mark, Mark? here) {
    if (mark.pieceId != pieceId) return '«${pieces.firstWhere((p) => p.id == mark.pieceId).title}»';
    if (here == null) return t(piece!.allParts.where((p) => p.id == mark.partId).firstOrNull?.kind ?? 'part');
    final bar = barAt(bars, here.page, here.points.first.x, here.points.first.y)?.n;
    return bar == null ? '${t('page')} ${here.page + 1}' : '${t('bar')} $bar';
  }

  /// Opens the page a mark is on: of the own part, or if it has no place there, of the part it was written on.
  Future<void> goToMark(String id) async {
    final entered = room;
    Mark? mark() => room != entered ? null : state.marks.where((m) => m.id == id).firstOrNull;
    Mark? here() => marks.shown.where((m) => m.id == id).firstOrNull;
    final target = mark();
    if (target == null) return;
    if (target.pieceId != pieceId) await openPiece(target.pieceId);
    if (mark() != null && pieceId == target.pieceId && here() == null) await openPiece(target.pieceId, partId: target.partId);
    if (mark() == null || pieceId != target.pieceId) return;
    final found = here();
    if (found == null || score.isEmpty) return;
    score.show(found.page, found.points.first.y);
    fresh.add(id);
    marksChanged.fire();
    Timer(const Duration(seconds: 4), () {
      if (room == entered && fresh.remove(id)) marksChanged.fire();
    });
  }

  // ---- bars and marks ----

  final _bars = <String, (Json, List<Bar>)>{};
  List<Bar> barsOf(Part? part) {
    final bars = part?.bars;
    if (bars == null) return const [];
    final known = _bars[part!.id];
    if (known != null && identical(known.$1, bars)) return known.$2;
    final list = listBars(bars);
    _bars[part.id] = (bars, list);
    return list;
  }

  List<Bar> get bars => barsOf(part);

  ({List<Mark> shown, List<Mark> unplaced})? _marks;
  void _dropCaches() => _marks = null;

  Iterable<Mark> get allMarks => [...state.marks, ...mine].where((m) => m.pieceId == pieceId);

  bool _isFor(Part part, String audience) =>
      audience == 'all' ||
      part.kind == 'score' ||
      audience == part.kind ||
      (audience == 'strings' && strings.contains(part.kind));

  /// The marks to show on the open part: those written on it, and shared ones written on other parts, carried to the same bars.
  ({List<Mark> shown, List<Mark> unplaced}) get marks => _marks ??= () {
    final shown = <Mark>[], unplaced = <Mark>[];
    final part = this.part;
    if (part == null) return (shown: shown, unplaced: unplaced);
    final to = barsOf(part);
    for (final mark in allMarks) {
      final shared = mark.audience != 'me';
      if (shared && (!who.canSee(mark) || (!showShared && mark.by.id != who.id))) continue;
      if (mark.partId == part.id) {
        shown.add(mark);
      } else if (shared && _isFor(part, mark.audience)) {
        final from = barsOf(piece!.allParts.where((p) => p.id == mark.partId).firstOrNull);
        // on a full score it is unknown which staff belongs to the other part
        final wrongStaff = part.kind == 'score' && from.firstOrNull?.staves.length != to.firstOrNull?.staves.length;
        final carried = wrongStaff ? null : carryMark(mark, from, to);
        carried == null ? unplaced.add(mark) : shown.add(carried);
      }
    }
    shown.sort((a, b) => a.at.compareTo(b.at));
    return (shown: shown, unplaced: unplaced);
  }();

  void redraw() {
    _dropCaches();
    marksChanged.fire();
  }

  void _change(List<Change> changes) {
    final put = <Mark>[], removed = <String>[];
    var mineChanged = false;
    for (final (:before, :after) in changes) {
      if (before?.audience == 'me') {
        mine.removeWhere((m) => m.id == before!.id);
        mineChanged = true;
      } else if (before != null && (after == null || after.audience == 'me')) {
        removed.add(before.id);
      }
      if (after?.audience == 'me') {
        mine.add(after!);
        mineChanged = true;
      } else if (after != null) {
        put.add(after);
      }
    }
    if (mineChanged) {
      store.writeJson(_marksFile, [for (final m in mine) m.json]).catchError((_) => toast(t('storageFull')));
    }
    final now = DateTime.now();
    for (final id in [...removed, ...put.map((m) => m.id)]) {
      _ownEdits[id] = now;
    }
    if (removed.isNotEmpty) room!.send({'type': 'marks.remove', 'ids': removed});
    if (put.isNotEmpty) room!.send({'type': 'marks.put', 'marks': [for (final m in put) m.json]});
    redraw();
    notifyListeners();
  }

  void commit(List<Change> changes) {
    if (changes.isEmpty || locked('visitorLocked')) return;
    _past.add(changes);
    _future.clear();
    _change(changes);
  }

  void undo() {
    if (_past.isEmpty) return;
    final changes = _past.removeLast();
    _future.add(changes);
    picked = null;
    _change([for (final (:before, :after) in changes) (before: after, after: before)]);
  }

  void redo() {
    if (_future.isEmpty) return;
    final changes = _future.removeLast();
    _past.add(changes);
    _change(changes);
  }

  Mark newMark(int page, String type, List<Point<double>> points, double size, [String value = '']) => Mark({
    'id': newId(), 'pieceId': pieceId, 'partId': partId, 'page': page, 'type': type, 'pts': jsonPoints(points), //
    'size': size, 'value': value, 'color': color, 'audience': audience,
    'at': DateTime.now().millisecondsSinceEpoch, 'by': who.json,
  });

  double spaceAt(int page, double x, double y) =>
      barAt(bars, page, x, y)?.space ?? bars.firstOrNull?.space ?? _defaultSpace;

  Choice? get chosen => trays[tool]?[choice[tool]!];

  /// The mark if this person may change it here; says why not otherwise.
  Mark? editable(String? id) {
    final mark = allMarks.where((m) => m.id == id).firstOrNull;
    if (mark == null) return null;
    if (mark.audience != 'me' && !who.canEdit(mark)) {
      toast(t('notYours', {'name': mark.by.name}));
      return null;
    }
    if (mark.partId != partId) {
      final kind = piece!.allParts.where((p) => p.id == mark.partId).firstOrNull?.kind;
      toast(t('otherPart', {'part': t(kind ?? 'part')}));
      return null;
    }
    return mark;
  }

  void pick(String? id) {
    picked = id;
    marksChanged.fire();
    notifyListeners();
  }

  void removePicked() {
    final mark = editable(picked);
    picked = null;
    if (mark != null) commit([(before: mark, after: null)]);
  }

  void pickColor(String value) {
    color = value;
    final mark = picked == null ? null : editable(picked);
    if (mark != null) commit([(before: mark, after: mark.copyWith({'color': value}))]);
    notifyListeners();
  }

  void sharePicked(String audience) {
    final mark = editable(picked);
    if (mark != null) commit([(before: mark, after: mark.copyWith({'audience': audience}))]);
  }

  /// What "Share my marks" would do: the marks and who gets them.
  ({List<Mark> marks, String audience}) get sharing => (
    marks: mine.where((m) => m.partId == partId).toList(),
    audience: audience != 'me'
        ? audience
        : who.isConductor
        ? 'all'
        : who.section == 'violin1'
        ? 'strings'
        : who.section,
  );

  void shareMine() {
    final (:marks, :audience) = sharing;
    if (marks.isEmpty || !who.canShare(audience)) return;
    commit([
      for (final m in marks) (before: m, after: m.copyWith({'audience': audience})),
    ]);
    toast(t('shared', {'n': marks.length, 'audience': t(audience)}));
  }

  /// The marks "Clear" in the notes can remove: those listed there that this person may change.
  /// [own]: only on this device; the others are gone for everyone.
  ({List<Mark> own, List<Mark> shared}) get clearable {
    final listed = {for (final m in [...marks.shown, ...marks.unplaced]) m.id};
    final all = allMarks.where((m) => listed.contains(m.id));
    return (
      own: all.where((m) => m.audience == 'me').toList(),
      shared: all.where((m) => m.audience != 'me' && who.canEdit(m)).toList(),
    );
  }

  void clearMarks(List<Mark> marks) {
    if (marks.isEmpty || locked('clearNotes')) return;
    final changes = <Change>[for (final m in marks) (before: m, after: null)];
    picked = null;
    commit(changes);
    toast(t('notesCleared', {'n': marks.length}), t('undo'), () {
      if (_past.lastOrNull == changes) undo(); // not something written since
    });
  }

  // ---- tools ----

  void setTool(String value) {
    if (value != 'read' && locked(value == 'pick' ? 'pickOnScore' : value == 'bars' ? 'barNumbers' : value)) return;
    tool = value;
    picked = null;
    if (value != 'read') stage = false;
    if (_panelReturns && value != 'pick') {
      _panelReturns = false;
      panelOpen = true;
    }
    marksChanged.fire();
    notifyListeners();
  }

  void toggleTool(String value) => setTool(tool == value ? 'read' : value);

  void endDrawing() {
    drawing = false;
    if (_redrawLater) {
      _redrawLater = false;
      redraw();
    }
    checkCall(); // one that came while drawing
  }

  // ---- programme ----

  Part? _partForMe(Piece piece) =>
      piece.parts.where((p) => p.kind == who.section).firstOrNull ??
      piece.parts.where((p) => p.kind == 'score').firstOrNull ??
      piece.parts.firstOrNull;

  Future<void> openPiece(String id, {String? partId, bool atEnd = false}) async {
    final entered = room;
    final piece = pieces.where((p) => p.id == id).firstOrNull;
    if (entered == null || piece == null) return;
    final part = piece.parts.where((p) => p.id == partId).firstOrNull ?? _partForMe(piece);
    pieceId = id;
    this.partId = part?.id;
    picked = null;
    store.set('last:${entered.folder}', id);
    redraw();
    final file = part?.fileId;
    if (file != null && _openedFile == file && openError == null) {
      notifyListeners();
      return _jumpToCalled();
    }
    _openedFile = file;
    openError = null;
    score.clear();
    if (file == null) return notifyListeners();
    opening = true;
    notifyListeners();
    if (!isLocal && partId == null && part!.kind != who.section && !who.isConductor) {
      toast(t('noPart', {'section': t(who.section), 'shown': t(part.kind)}));
    }
    bool stale() => room != entered || _openedFile != file;
    try {
      final pdf = await entered.pdf(file);
      if (stale() || !await score.open(pdf.path)) return;
    } on Object catch (e) {
      if (stale()) return;
      opening = false;
      openError = e is PdfException ? t('badPdf') : e is Refused ? t(e.message) : '$e';
      return notifyListeners();
    }
    if (stale()) return;
    opening = false;
    notifyListeners();
    if (atEnd) score.show(score.pageCount - 1, 1e5, smooth: false);
    _jumpToCalled();
    if (this.part?.bars == null) await findBars(auto: true);
    if (!stale()) _jumpToCalled();
  }

  void _jumpToCalled() {
    if (_jumpTo == null || score.isEmpty) return;
    if (goToBar(_jumpTo!, smooth: false) == null && part?.bars == null) return; // the bars are still being found
    _jumpTo = null;
  }

  void stepPiece(int direction, {bool atEnd = false}) {
    final list = playable;
    final next = list.indexWhere((p) => p.id == pieceId) + direction;
    if (next >= 0 && next < list.length) unawaited(openPiece(list[next].id, atEnd: atEnd));
  }

  void turnPage(int direction) {
    if (!score.turn(direction)) stepPiece(direction, atEnd: direction < 0); // on to the next piece of the programme
  }

  void movePiece(int from, int to) {
    if (locked('edit')) return;
    final ids = [for (final p in pieces) p.id];
    if (to < 0 || to >= ids.length || to == from) return;
    ids.insert(to, ids.removeAt(from));
    room!.send({'type': 'order', 'ids': ids});
  }

  void removePiece(Piece piece) {
    if (locked('remove')) return;
    void set(bool removed) =>
        room?.send({'type': 'piece.update', 'pieceId': piece.id, 'patch': {'removed': removed}});
    final title = piece.title;
    set(true);
    toast(t('removed', {'name': title}), t('undo'), () => set(false));
  }

  /// Adds or changes a piece, and opens a new one. Returns its id. Throws what went wrong with an upload.
  Future<String?> savePiece({
    bool open = true,
    Piece? piece,
    required bool isBreak,
    required String title,
    required String composer,
    required double minutes,
    List<PartDraft> parts = const [],
  }) async {
    if (locked('addPiece')) return null;
    final entered = room!;
    final values = {'title': title, 'composer': composer, 'minutes': minutes};
    final added = <Json>[];
    for (final part in parts.where((p) => p.pdf != null && !p.removed)) {
      final fileId = await entered.upload(part.pdf!);
      added.add({'id': newId(), 'kind': part.kind, 'fileId': fileId, 'fileName': part.name, 'bars': part.bars});
    }
    if (room != entered) return null;
    final id = piece?.id ?? newId();
    if (piece == null) {
      entered.send({
        'type': 'piece.add',
        'piece': {'id': id, 'kind': isBreak ? 'break' : 'piece', ...values, 'parts': added},
      });
    } else {
      entered.send({'type': 'piece.update', 'pieceId': id, 'patch': values});
      for (final part in parts.where((p) => p.id != null && (p.removed || p.kind != p.was))) {
        entered.send({
          'type': 'part.update', 'pieceId': id, 'partId': part.id, //
          'patch': {'kind': part.kind, 'removed': part.removed},
        });
      }
      for (final part in added) {
        entered.send({'type': 'part.add', 'pieceId': id, 'part': part});
      }
    }
    if (open && !isBreak && (piece == null || id == pieceId)) {
      unawaited(openPiece(id, partId: piece != null && part != null ? partId : null));
    }
    return id;
  }

  // ---- bar numbers ----

  Future<void> findBars({bool auto = false}) async {
    if (locked('barNumbers')) return;
    final entered = room;
    final (piece, part) = (pieceId, partId);
    toast(t('findingBars'));
    final Json? found;
    try {
      found = await score.detectBars();
    } on Object catch (e) {
      return toast(t('pdfFailed', {'message': e}));
    }
    if (found == null || room != entered || entered == null) return;
    entered.send({'type': 'bars', 'pieceId': piece, 'partId': part, 'auto': auto, 'bars': found});
    final count = listBars(found).length;
    toast(count > 0 ? t('barsFound', {'n': count}) : t('barsNone'));
  }

  /// Corrects the bars where the page was touched. [number]: asks for the number of a bar.
  Future<void> editBars(int page, Point<double> a, Point<double> b, Future<int?> Function(int n) number) async {
    if (locked('barNumbers')) return;
    final part = this.part;
    if (part == null) return;
    final at = barAt(barsOf(part), page, a.x, a.y, 50);
    final tool = barTool;
    int? n;
    if (tool == 'number') {
      if (at == null || (n = await number(at.n)) == null) return;
    }
    final systems = [
      for (final s in part.bars?['systems'] as List? ?? const [])
        <String, dynamic>{
          ...s as Json,
          'xs': [for (final x in s['xs'] as List) (x as num).toDouble()],
          'nums': {...(s['nums'] as Map? ?? const {})}.cast<String, dynamic>(),
          'rests': [...(s['rests'] as List? ?? const [])],
        },
    ];
    final system = at == null ? null : systems[at.system];
    void moveNumbers(int from, int by) {
      system!['nums'] = <String, dynamic>{
        for (final MapEntry(:key, :value) in (system['nums'] as Json).entries)
          '${int.parse(key) >= from ? int.parse(key) + by : key}': value,
      };
      system['rests'] = [for (final num i in system['rests']) i >= from ? i + by : i];
    }

    if (tool == 'staff') {
      final box = (left: min(a.x, b.x), right: max(a.x, b.x), top: min(a.y, b.y), bot: max(a.y, b.y));
      if (box.right - box.left < 40 || box.bot - box.top < 10) return;
      systems
        ..add({
          'page': page, 'staves': [{'top': box.top, 'bot': box.bot}], 'xs': [box.left, box.right], //
          'nums': <String, dynamic>{}, 'rests': <dynamic>[],
        })
        ..sort((s, o) {
          final byPage = (s['page'] as num).compareTo(o['page']);
          return byPage != 0 ? byPage : (s['staves'][0]['top'] as num).compareTo(o['staves'][0]['top']);
        });
    } else if (system == null) {
      return;
    } else {
      final xs = system['xs'] as List<double>;
      switch (tool) {
        case 'number':
          (system['nums'] as Map)['${at!.index}'] = n;
        case 'add':
          if (a.x <= xs.first || a.x >= xs.last) return;
          xs.insert(at!.index + 1, a.x);
          moveNumbers(at.index + 1, 1);
        case 'removeLine':
          if (xs.length < 3) return;
          var nearest = 1;
          for (var i = 2; i < xs.length - 1; i++) {
            if ((xs[i] - a.x).abs() < (xs[nearest] - a.x).abs()) nearest = i;
          }
          if ((xs[nearest] - a.x).abs() > 18) return;
          xs.removeAt(nearest);
          (system['nums'] as Map).remove('$nearest');
          (system['rests'] as List).remove(nearest); // the joined bar is an ordinary one
          moveNumbers(nearest + 1, -1);
        case 'removeStaff':
          systems.removeAt(at!.system);
      }
    }
    room!.send({'type': 'bars', 'pieceId': pieceId, 'partId': part.id, 'bars': {'systems': systems}});
  }

  ({Bar bar, bool inside})? goToBar(int n, {bool smooth = true}) {
    final found = findBar(bars, n);
    if (found != null) score.show(found.bar.page, found.bar.top, smooth: smooth);
    return found;
  }

  // ---- called bars and the maestro control center ----

  void instruct(String kind, {String? pieceId, int? bar, int? toBar, String message = '', String? audience}) {
    if (locked('instructions')) return;
    final piece = pieceId ?? this.pieceId;
    if (piece == null) return toast(t('needPiece'));
    if (tool == 'pick') setTool('read');
    room!.send({
      'type': 'call',
      'call': {
        'id': newId(), 'kind': kind, 'pieceId': piece, 'bar': bar, 'toBar': toBar, //
        'message': message, 'audience': audience ?? controlAudience,
      },
    });
  }

  void callBar(int bar) => instruct('bar', bar: bar, message: callMessage.trim(), audience: callAudience);

  static int? barValue(String text) => RegExp(r'^\d{1,4}$').hasMatch(text.trim()) ? int.parse(text.trim()) : null;

  void instructAtBar(String kind) {
    if (locked('instructions')) return;
    final bar = barValue(controlFrom), toBar = barValue(controlTo);
    if (bar == null || (kind == 'passage' && toBar == null)) return toast(t('needBar'));
    if (kind == 'passage' && toBar! < bar) return toast(t('needTo'));
    goToBar(bar);
    instruct(kind, bar: bar, toBar: kind == 'passage' ? toBar : null);
  }

  void setBars(String from, String to) => update(() {
    controlFrom = from;
    controlTo = to;
  });

  void startPicking({required bool panelCovers}) {
    if (locked('pickOnScore')) return;
    _pickedFirst = false;
    final start = tool != 'pick';
    setTool(start ? 'pick' : 'read');
    if (start && panelCovers) {
      _panelReturns = true;
      panelOpen = false;
      notifyListeners();
    }
  }

  /// The first tap is the start, the second the end.
  void pickBar(int n) {
    final from = barValue(controlFrom);
    if (_pickedFirst && from != null && n >= from) {
      _pickedFirst = false;
      setBars('$from', '$n');
      setTool('read');
    } else {
      _pickedFirst = true;
      setBars('$n', '');
    }
  }

  /// What a call says: its large headline and the line under it.
  ({String headline, String line}) callText(Call call) {
    final title = state.allPieces.where((p) => p.id == call.pieceId).firstOrNull?.title ?? '';
    String or(String key) => call.message.isEmpty ? t(key) : call.message;
    return switch (call.kind) {
      'start' => (headline: '▶ ${t('startFrom', {'n': call.bar})}', line: or('playFromHere')),
      'stop' => (headline: '■ ${t('stop')}', line: call.message),
      'resume' => (
        headline: '▶ ${call.bar == null ? t('resume') : t('resumeFrom', {'n': call.bar})}',
        line: call.message,
      ),
      'passage' => (headline: t('passageBars', {'from': call.bar, 'to': call.toBar}), line: or('rehearseThis')),
      'note' => (headline: call.message, line: ''),
      'piece' => (headline: title, line: t('openThis')),
      _ => (headline: '${t('bar')} ${call.bar}', line: call.message),
    };
  }

  bool isMine(Call call) => call.by.id == who.id;
  bool concernsMe(Call call) => who.isAddressed(call.audience) || isMine(call) || who.isConductor;

  /// The call to show, if there is one for this person.
  Call? get call {
    final call = room?.state.call;
    if (call == null || !(isMine(call) || who.isAddressed(call.audience))) return null;
    final age = DateTime.now().millisecondsSinceEpoch - call.at;
    return age > const Duration(hours: 6).inMilliseconds ? null : call;
  }

  /// The instructions of the maestro that concern this person.
  List<Call> get instructions => state.log.where((c) => who.isConductor || who.isAddressed(c.audience)).take(12).toList();

  /// Empties the history for everyone. Only those there now: an instruction sent meanwhile stays.
  void clearLog() {
    if (locked('instructions') || state.log.isEmpty) return;
    room!.send({'type': 'log.clear', 'ids': [for (final c in state.log) c.id]});
  }

  /// Opens the piece and bar of a new call.
  void checkCall() {
    final call = this.call;
    if (call == null || call.id == _seenCall) return;
    if (drawing) {
      _redrawLater = true; // don't pull the page away under the pencil
      return;
    }
    _seenCall = call.id;
    callOpen = true;
    if (call.kind != 'note' && call.kind != 'stop') {
      if (call.pieceId != pieceId && playable.any((p) => p.id == call.pieceId)) {
        _jumpTo = call.bar;
        unawaited(openPiece(call.pieceId));
      } else if (score.isEmpty || part?.bars == null) {
        _jumpTo = call.bar;
      } else if (!isMine(call) && call.bar != null) {
        goToBar(call.bar!);
      }
    }
    marksChanged.fire();
    notifyListeners();
  }

  void ready(Call call) {
    room!.send({'type': 'ack', 'callId': call.id, 'id': who.id});
    update(() => callOpen = false);
  }

  @override
  void dispose() {
    leave();
    score.dispose();
    unawaited(_toasts.close());
    unawaited(_asks.close());
    unawaited(_chimes.close());
    super.dispose();
  }
}

class _Signal extends ChangeNotifier {
  void fire() => notifyListeners();
}
