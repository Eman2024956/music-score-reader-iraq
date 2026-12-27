/// The panel next to the score: maestro control center, programme, notes, players.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/bars.dart';
import '../core/desk.dart';
import '../core/model.dart';
import 'orchestra_page.dart';
import 'piece_editor.dart';
import 'theme.dart';
import 'welcome_page.dart';

class SidePanel extends StatelessWidget {
  const SidePanel({required this.covers, super.key});

  /// It lies over the score, and closes when something in it opens the score.
  final bool covers;

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final tabs = desk.isLocal ? ['control', 'programme', 'notes'] : ['control', 'programme', 'notes', 'players'];
    final tab = tabs.contains(desk.tab) ? desk.tab : tabs.first;
    void close() => covers ? desk.update(() => desk.panelOpen = false) : null;
    return Material(
      color: panelColor,
      child: Column(
        children: [
          DecoratedBox(
            decoration: BoxDecoration(border: Border(bottom: BorderSide(color: hairline))),
            child: Row(
              children: [
                for (final name in tabs)
                  Expanded(
                    child: Semantics(
                      selected: name == tab,
                      button: true,
                      child: InkWell(
                        onTap: () => desk.update(() => desk.tab = name),
                        child: Container(
                          height: 48,
                          alignment: Alignment.center,
                          padding: const EdgeInsets.symmetric(horizontal: 2),
                          decoration: BoxDecoration(border: Border(bottom: BorderSide(color: name == tab ? violet : Colors.transparent, width: 3))),
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              desk.t(desk.isLocal && name == 'programme' ? 'myScores' : name == 'players' ? 'members' : name),
                              style: TextStyle(color: name == tab ? violet : muted, fontWeight: name == tab ? FontWeight.w600 : FontWeight.w500),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: switch (tab) {
              'control' => desk.who.isConductor ? _Control(close: close, covers: covers) : const _Received(),
              'notes' => _Notes(close: close),
              'players' => const MembersPanel(),
              _ => _Programme(close: close),
            },
          ),
        ],
      ),
    );
  }
}

/// The maestro's history, with its button to empty it.
class _History extends StatelessWidget {
  const _History();
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    return Row(
      children: [
        Expanded(child: _heading(desk.t('instructions'))),
        if (desk.state.log.isNotEmpty)
          TextButton.icon(
            icon: const Icon(Icons.delete_sweep_outlined, size: 20),
            onPressed: () async {
              if (await askYes(context, desk.t('clearLogConfirm'), desk.t('clearLog'))) desk.clearLog();
            },
            label: Text(desk.t('clearLog')),
          ),
      ],
    );
  }
}

/// The maestro and each member choose it for their own device.
class _SoundSwitch extends StatelessWidget {
  const _SoundSwitch();
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    return SwitchListTile(
      contentPadding: EdgeInsets.zero,
      value: desk.soundOn,
      onChanged: desk.setSound,
      secondary: Icon(desk.soundOn ? Icons.volume_up_outlined : Icons.volume_off_outlined, color: muted),
      title: Text(desk.t('soundOn')),
      subtitle: Text(desk.t('soundHint')),
    );
  }
}

Widget _heading(String text) => Padding(
  padding: const EdgeInsets.only(top: 14, bottom: 8),
  child: Text(text, style: TextStyle(color: muted, fontWeight: FontWeight.w600)),
);

class _Log extends StatelessWidget {
  const _Log();
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final calls = desk.instructions;
    if (calls.isEmpty) return Text(desk.t('noInstructions'), style: TextStyle(color: muted));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final call in calls)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 8),
            decoration: BoxDecoration(border: Border(bottom: BorderSide(color: hairline))),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(desk.callText(call).headline, style: const TextStyle(fontWeight: FontWeight.w600)),
                Text(
                  [
                    TimeOfDay.fromDateTime(DateTime.fromMillisecondsSinceEpoch(call.at)).format(context),
                    desk.t(call.audience),
                    if (call.kind == 'bar' && call.message.isNotEmpty) call.message,
                  ].join(' · '),
                  style: TextStyle(color: muted, fontSize: 13),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

/// What a player sees in place of the maestro's controls.
class _Received extends StatelessWidget {
  const _Received();
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Text(desk.t('instructions'), style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700)),
        const _SoundSwitch(),
        const SizedBox(height: 8),
        const _Log(),
        const SizedBox(height: 20),
        Text(desk.t('cloudLocked'), style: TextStyle(color: muted, fontSize: 13)),
      ],
    );
  }
}

class _Control extends StatefulWidget {
  const _Control({required this.close, required this.covers});
  final VoidCallback close;
  final bool covers;
  @override
  State<_Control> createState() => _ControlState();
}

class _ControlState extends State<_Control> {
  final _from = TextEditingController(), _to = TextEditingController(), _message = TextEditingController();

  @override
  void dispose() {
    _from.dispose();
    _to.dispose();
    _message.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    for (final (controller, value) in [(_from, desk.controlFrom), (_to, desk.controlTo)]) {
      if (controller.text != value) controller.text = value;
    }
    void done(void Function() action) {
      FocusScope.of(context).unfocus();
      action();
    }

    void send() {
      final text = _message.text.trim();
      if (text.isEmpty) return desk.toast(desk.t('needMessage'));
      done(() => desk.instruct('note', message: text));
      _message.clear();
    }

    Widget bars(String label, TextEditingController controller, void Function(String) changed) => Expanded(
      child: TextField(
        controller: controller, textAlign: TextAlign.center, keyboardType: TextInputType.number, //
        style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w600),
        inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
        decoration: InputDecoration(
          labelText: desk.t(label),
          labelStyle: TextStyle(fontSize: 14, color: muted),
          contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 13),
        ),
        onChanged: (text) => desk.update(() => changed(text)),
      ),
    );
    void step(int by) {
      final from = Desk.barValue(desk.controlFrom) ?? (by > 0 ? 0 : 2);
      desk.setBars('${(from + by).clamp(0, 9999)}', desk.controlTo);
    }

    final live = !desk.isLocal; // there are others to send to
    final from = Desk.barValue(desk.controlFrom);
    final passage = desk.state.passage;
    ButtonStyle big(Color color) => FilledButton.styleFrom(backgroundColor: color, foregroundColor: Colors.white, minimumSize: const Size(0, 60), padding: const EdgeInsets.symmetric(horizontal: 6));
    const bigText = TextStyle(fontSize: 17, fontWeight: FontWeight.w600);
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Text(desk.t('controlTitle'), style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700)),
        const SizedBox(height: 10),
        if (live) ...[
          const _SoundSwitch(),
          const SizedBox(height: 6),
          Row(
            children: [
              Text(desk.t('sendTo'), style: const TextStyle(fontWeight: FontWeight.w500)),
              const SizedBox(width: 10),
              Expanded(
                child: Choose(
                  value: desk.controlAudience, options: desk.who.audiences.skip(1).toList(), label: desk.t, //
                  onChanged: (a) => desk.update(() => desk.controlAudience = a),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: FilledButton(
                  style: big(danger),
                  onPressed: () => done(() => desk.instruct('stop')),
                  child: Text('■ ${desk.t('stop')}', style: bigText, textAlign: TextAlign.center),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FilledButton(
                  style: big(go),
                  onPressed: () => done(() => desk.instruct('resume', bar: from)),
                  child: Text('▶ ${from == null ? desk.t('resume') : desk.t('resumeFrom', {'n': from})}', style: bigText, textAlign: TextAlign.center),
                ),
              ),
            ],
          ),
        ],
        _heading(desk.t('barAndPassage')),
        Row(
          children: [
            IconButton.outlined(tooltip: desk.t('oneLess'), onPressed: () => step(-1), icon: const Icon(Icons.remove)),
            const SizedBox(width: 4),
            bars('fromBar', _from, (v) => desk.controlFrom = v),
            const SizedBox(width: 4),
            IconButton.outlined(tooltip: desk.t('oneMore'), onPressed: () => step(1), icon: const Icon(Icons.add)),
            const SizedBox(width: 4),
            bars('toBar', _to, (v) => desk.controlTo = v),
          ],
        ),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          icon: const Icon(Icons.touch_app_outlined),
          style: desk.tool == 'pick' ? OutlinedButton.styleFrom(backgroundColor: violetSoft, foregroundColor: violet) : null,
          onPressed: desk.part == null ? null : () => done(() => desk.startPicking(panelCovers: widget.covers)),
          label: Text(desk.t('pickOnScore')),
        ),
        const SizedBox(height: 8),
        FilledButton(onPressed: () => done(() => desk.instructAtBar('start')), child: Text('▶ ${desk.t('startPlaying')}')),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(child: OutlinedButton(onPressed: () => done(() => desk.instructAtBar('bar')), child: Text(desk.t('showBar'), textAlign: TextAlign.center))),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton(onPressed: () => done(() => desk.instructAtBar('passage')), child: Text(desk.t('rehearsePassage'), textAlign: TextAlign.center)),
            ),
          ],
        ),
        if (passage != null)
          Container(
            margin: const EdgeInsets.only(top: 8),
            padding: const EdgeInsetsDirectional.only(start: 10),
            decoration: BoxDecoration(color: goSoft, borderRadius: BorderRadius.circular(9)),
            child: Row(
              children: [
                Expanded(child: Text('${desk.t('passageBars', {'from': passage.bar, 'to': passage.toBar})}${live ? ' · ${desk.t(passage.audience)}' : ''}')),
                TextButton(onPressed: () => desk.room!.send({'type': 'passage.clear'}), child: Text(desk.t('endPassage'))),
              ],
            ),
          ),
        _heading(desk.t('currentPiece')),
        if (live) Text(desk.t('currentPieceHint'), style: TextStyle(color: muted, fontSize: 13)),
        for (final piece in desk.playable)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: OutlinedButton(
              style: OutlinedButton.styleFrom(
                alignment: AlignmentDirectional.centerStart, //
                backgroundColor: piece.id == (desk.state.currentPieceId ?? desk.pieceId) ? violetSoft : null,
              ),
              onPressed: () => desk.instruct('piece', pieceId: piece.id),
              child: Text(piece.title),
            ),
          ),
        if (live) ...[
          _heading(desk.t('message')),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              for (final key in ['quickQuieter', 'quickLouder', 'quickTogether', 'quickTuning', 'quickWatch'])
                ActionChip(label: Text(desk.t(key)), onPressed: () => done(() => desk.instruct('note', message: desk.t(key)))),
            ],
          ),
          const SizedBox(height: 8),
          TextField(controller: _message, minLines: 2, maxLines: 4, maxLength: 300, decoration: InputDecoration(hintText: desk.t('message'), counterText: '')),
          const SizedBox(height: 8),
          FilledButton(onPressed: send, child: Text(desk.t('sendMessage'))),
          const _History(),
          const _Log(),
        ],
      ],
    );
  }
}

class _Programme extends StatelessWidget {
  const _Programme({required this.close});
  final VoidCallback close;
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final pieces = desk.pieces;
    final total = pieces.fold<num>(0, (sum, p) => sum + p.minutes);
    String minutes(num n) => n == n.round() ? '${n.round()}' : '$n';
    var number = 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: ReorderableListView(
            buildDefaultDragHandles: false,
            padding: const EdgeInsets.all(12),
            onReorder: (from, to) => desk.movePiece(from, to > from ? to - 1 : to),
            children: [
              for (final (i, piece) in pieces.indexed)
                Card(
                  key: ValueKey(piece.id),
                  elevation: 0,
                  color: cardColor,
                  margin: const EdgeInsets.only(bottom: 8),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                    side: BorderSide(color: piece.id == desk.pieceId ? violet : hairline, width: piece.id == desk.pieceId ? 2 : 1),
                  ),
                  child: Row(
                    children: [
                      ReorderableDragStartListener(
                        enabled: desk.canEditProgramme,
                        index: i,
                        child: Semantics(
                          label: desk.t('dragToOrder'),
                          child: SizedBox(
                            width: 44,
                            height: 56,
                            child: Center(
                              child: piece.isBreak
                                  ? Icon(Icons.coffee_outlined, color: muted)
                                  : Text('${++number}', style: TextStyle(color: muted, fontWeight: FontWeight.w600)),
                            ),
                          ),
                        ),
                      ),
                      Expanded(
                        child: InkWell(
                          onTap: () {
                            if (piece.isBreak) {
                              if (desk.canEditProgramme) editPiece(context, piece: piece);
                            } else {
                              desk.openPiece(piece.id);
                              close();
                            }
                          },
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 10),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(piece.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                                if (piece.composer.isNotEmpty || piece.minutes > 0)
                                  Text(
                                    [
                                      if (piece.composer.isNotEmpty) piece.composer,
                                      if (piece.minutes > 0) desk.t('minutesShort', {'n': minutes(piece.minutes)}),
                                    ].join(' · '),
                                    style: TextStyle(color: muted, fontSize: 13),
                                  ),
                              ],
                            ),
                          ),
                        ),
                      ),
                      if (desk.canEditProgramme) PopupMenuButton<String>(
                        tooltip: '${desk.t('edit')}: ${piece.title}',
                        onSelected: (what) => switch (what) {
                          'edit' => editPiece(context, piece: piece),
                          'share' => shareWithOrchestra(context, piece),
                          _ => desk.removePiece(piece),
                        },
                        itemBuilder: (_) => [
                          PopupMenuItem(value: 'edit', child: Text(desk.t('edit'))),
                          if (desk.isLocal && !piece.isBreak) PopupMenuItem(value: 'share', child: Text(desk.t('shareToOrchestra'))),
                          PopupMenuItem(value: 'remove', child: Text(desk.t('remove'))),
                        ],
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        if (total > 0)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            child: Text(desk.t('totalTime', {'n': minutes(total)}), style: TextStyle(color: muted)),
          ),
        if (desk.canEditProgramme) Padding(
          padding: const EdgeInsets.all(12),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (desk.isLocal) FilledButton(onPressed: () => openPdfScores(desk), child: Text(desk.t('openPdf'))),
              if (desk.isLocal)
                OutlinedButton(onPressed: () => editPiece(context), child: Text(desk.t('addPiece')))
              else
                FilledButton(onPressed: () => editPiece(context), child: Text(desk.t('addPiece'))),
              OutlinedButton(onPressed: () => editPiece(context, isBreak: true), child: Text(desk.t('addBreak'))),
            ],
          ),
        ),
      ],
    );
  }
}

/// Marks keep the colour they have on the page, so in the dark look they get a piece of paper behind them.
class _OnPaper extends StatelessWidget {
  const _OnPaper({required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) =>
      darkLook ? DecoratedBox(decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(7)), child: child) : child;
}

class _Notes extends StatelessWidget {
  const _Notes({required this.close});
  final VoidCallback close;
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final piece = desk.piece;
    final (:shown, :unplaced) = desk.marks;
    final missing = {for (final m in unplaced) m.id};
    final here = {for (final m in shown) m.id};
    final rows = [
      for (final mark in piece == null ? const <Mark>[] : desk.allMarks)
        if (here.contains(mark.id) || missing.contains(mark.id))
          () {
            final source = piece!.allParts.where((p) => p.id == mark.partId).firstOrNull;
            final p = mark.points.first;
            return (mark: mark, source: source, bar: barAt(desk.barsOf(source), mark.page, p.x, p.y)?.n);
          }(),
    ]..sort((a, b) {
        final byBar = (a.bar ?? 1000000).compareTo(b.bar ?? 1000000);
        return byBar != 0 ? byBar : a.mark.at.compareTo(b.mark.at);
      });
    return ListView.builder(
      padding: const EdgeInsets.symmetric(vertical: 8),
      itemCount: rows.length + 1,
      itemBuilder: (context, i) {
        if (i == 0) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (!desk.isLocal)
                CheckboxListTile(
                  value: desk.showShared,
                  controlAffinity: ListTileControlAffinity.leading,
                  title: Text(desk.t('sharedMarks')),
                  onChanged: (value) {
                    desk.update(() => desk.showShared = value!);
                    desk.redraw();
                  },
                ),
              if (desk.clearable.own.isNotEmpty || desk.clearable.shared.isNotEmpty)
                Align(
                  alignment: AlignmentDirectional.centerEnd,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    child: TextButton.icon(
                      icon: const LockBadge(Icon(Icons.delete_sweep_outlined, size: 20)),
                      onPressed: () => _clear(context, desk),
                      label: Text(desk.t('clearNotes')),
                    ),
                  ),
                ),
              if (rows.isEmpty) Padding(padding: const EdgeInsets.all(14), child: Text(desk.t('noNotes'), style: TextStyle(color: muted))),
            ],
          );
        }
        final (:mark, :source, :bar) = rows[i - 1];
        final (icon, text) = _describe(desk, mark);
        final from = mark.audience == 'me' ? desk.t('me') : '${mark.by.name} → ${desk.t(mark.audience)}';
        final details = [
          if (bar != null && text.isNotEmpty) '${desk.t('bar')} $bar',
          if (!desk.isLocal) from else if (mark.audience != 'me') desk.t(mark.audience),
          if (source != null && source.id != desk.partId) desk.t(source.kind),
        ].join(' · ');
        return ListTile(
          leading: IconTheme(data: IconThemeData(color: _colorOf(mark)), child: _OnPaper(child: SizedBox(width: 32, height: 32, child: Center(child: icon)))),
          title: Text(
            text.isNotEmpty ? text : bar == null ? '' : '${desk.t('bar')} $bar',
            textDirection: mark.type == 'text' ? directionOf(text) : null,
          ),
          subtitle: details.isEmpty && !missing.contains(mark.id)
              ? null
              : Text([if (details.isNotEmpty) details, if (missing.contains(mark.id)) desk.t('notesPlaced')].join('\n')),
          onTap: () {
            if (bar == null || desk.goToBar(bar) == null) {
              if (mark.partId != desk.partId) return;
              desk.score.show(mark.page, mark.points.first.y);
            }
            close();
          },
        );
      },
    );
  }

  /// Asks first, and whether shared marks go too if there are both.
  Future<void> _clear(BuildContext context, Desk desk) async {
    if (desk.locked('clearNotes')) return;
    final (:own, :shared) = desk.clearable;
    if (own.isEmpty || shared.isEmpty) {
      final marks = own.isEmpty ? shared : own;
      final question = desk.t(own.isEmpty && !desk.isLocal ? 'clearSharedConfirm' : 'clearOwnConfirm', {'n': marks.length});
      if (await askYes(context, question, desk.t('clearNotes'))) desk.clearMarks(marks);
      return;
    }
    final all = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        content: Text(desk.t('clearBothConfirm', {'own': own.length, 'shared': shared.length})),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: Text(desk.t('cancel'))),
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(desk.t('clearOwn'))),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(desk.t('clearAll'))),
        ],
      ),
    );
    if (all != null) desk.clearMarks(all ? [...own, ...shared] : own);
  }

  Color _colorOf(Mark mark) => Color(0xff000000 | int.parse(mark.color.substring(1), radix: 16));

  (Widget, String) _describe(Desk desk, Mark mark) => switch (mark.type) {
    'pen' => (const Icon(Icons.edit_outlined), desk.t('handwriting')),
    'highlight' => (const Icon(Icons.border_color_outlined), desk.t('highlighting')),
    'text' => (const Icon(Icons.title), mark.value),
    'slur' => (SpanIcon('slur', mark.value), desk.t('slur')),
    'cresc' || 'dim' => (SpanIcon(mark.type, ''), desk.t(mark.type)),
    _ => (SignIcon(mark.type, mark.value), ''),
  };
}
