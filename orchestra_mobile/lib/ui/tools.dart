/// The writing tools (a row below the score, or a rail beside it), their options, and the card of a called bar.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/bars.dart';
import '../core/desk.dart';
import 'theme.dart';
import 'welcome_page.dart';

class _Tool extends StatelessWidget {
  const _Tool(this.name, this.icon);
  final String name;
  final Widget icon;
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final on = desk.tool == name;
    final color = on ? onViolet : textColor;
    return Semantics(
      button: true,
      selected: on,
      child: Material(
        color: on ? violet : Colors.transparent,
        borderRadius: BorderRadius.circular(9),
        child: InkWell(
          borderRadius: BorderRadius.circular(9),
          onTap: () => name == 'read' ? desk.setTool('read') : desk.toggleTool(name),
          child: SizedBox(
            width: 66,
            height: 50,
            child: IconTheme(
              data: IconThemeData(color: color, size: 23),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  SizedBox(height: 24, child: name == 'read' ? icon : LockBadge(icon)),
                  const SizedBox(height: 2),
                  FittedBox(child: Text(desk.t(name), style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w500))),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

const _tools = [
  _Tool('read', Icon(Icons.menu_book_outlined)),
  _Tool('pen', Icon(Icons.edit_outlined)),
  _Tool('highlight', Icon(Icons.border_color_outlined)),
  _Tool('erase', Icon(Icons.auto_fix_normal_outlined)),
  _Tool('select', Icon(Icons.near_me_outlined)),
  _Tool('bowing', SignIcon('glyph', 'downbow')),
  _Tool('dynamics', SignIcon('dynamic', 'mf')),
  _Tool('articulation', SignIcon('glyph', 'accent')),
  _Tool('fingers', SignIcon('glyph', 'sharp')),
  _Tool('words', Icon(Icons.title)),
];

class _Undo extends StatelessWidget {
  const _Undo();
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    return Row(
      mainAxisSize: MainAxisSize.min,
      textDirection: TextDirection.ltr,
      children: [
        IconButton(tooltip: desk.t('undo'), onPressed: desk.canUndo ? desk.undo : null, icon: const Icon(Icons.undo, textDirection: TextDirection.ltr)),
        IconButton(tooltip: desk.t('redo'), onPressed: desk.canRedo ? desk.redo : null, icon: const Icon(Icons.redo, textDirection: TextDirection.ltr)),
      ],
    );
  }
}

/// Below the score, where the screen is higher than wide.
class ToolBar extends StatelessWidget {
  const ToolBar({super.key});
  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      const ToolTray(),
      Material(
        color: cardColor,
        child: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 5),
            child: Row(
              children: [
                Expanded(
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    child: Row(spacing: 2, children: _tools),
                  ),
                ),
                const _Undo(),
              ],
            ),
          ),
        ),
      ),
    ],
  );
}

/// Beside the score, where the screen is wider than high.
class ToolRail extends StatelessWidget {
  const ToolRail({required this.compact, super.key});
  final bool compact;
  @override
  Widget build(BuildContext context) => Material(
    color: cardColor,
    child: SafeArea(
      top: false,
      left: false,
      right: false,
      child: SizedBox(
        width: compact ? 74 : 84,
        child: Column(
          children: [
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Column(spacing: compact ? 0 : 4, children: _tools),
              ),
            ),
            const FittedBox(child: _Undo()),
          ],
        ),
      ),
    ),
  );
}

/// The options of the chosen tool. Nothing while reading.
class ToolTray extends StatelessWidget {
  const ToolTray({super.key});

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    if (desk.tool == 'read') return const SizedBox();
    final writes = trays.containsKey(desk.tool) || const ['pen', 'highlight'].contains(desk.tool);
    final rows = <Widget>[
      if (trays.containsKey(desk.tool)) _line([for (final (i, c) in trays[desk.tool]!.indexed) _choice(desk, i, c)]),
      if (writes) _line([..._audience(desk), ..._colors(desk), const SizedBox(width: 8), ..._sizes(desk), ..._shareMine(context, desk)]),
      if (desk.tool == 'erase') _hint(desk.t('erase')),
      if (desk.tool == 'select') _selected(context, desk),
      if (desk.tool == 'call') const _CallTray(),
      if (desk.tool == 'pick')
        _line([_hint(desk.t('pickHint')), FilledButton(onPressed: () => desk.setTool('read'), child: Text(desk.t('done')))]),
      if (desk.tool == 'bars') ..._barTools(context, desk),
    ];
    return Material(
      color: panelColor,
      shape: Border(top: BorderSide(color: hairline)),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 4, children: rows),
      ),
    );
  }

  static Widget _line(List<Widget> children) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    padding: const EdgeInsets.symmetric(horizontal: 10),
    child: Row(spacing: 6, children: children),
  );

  static Widget _hint(String text) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
    child: Text(text, style: TextStyle(color: muted)),
  );

  Widget _choice(Desk desk, int i, Choice c) {
    final on = desk.choice[desk.tool] == i;
    final free = c.type == 'text' && c.value.isEmpty;
    final child = switch (c.type) {
      'text' => Text(free ? desk.t('freeText') : c.value, textDirection: free ? null : TextDirection.ltr, style: free ? null : const TextStyle(fontFamily: 'Georgia', fontStyle: FontStyle.italic, fontWeight: FontWeight.w600)),
      'slur' || 'cresc' || 'dim' => SpanIcon(c.type, c.value),
      _ => SignIcon(c.type, c.value, size: 28),
    };
    return Semantics(
      button: true,
      selected: on,
      label: c.label == null ? c.value : desk.t(c.label!),
      onTap: () => desk.update(() => desk.choice[desk.tool] = i),
      excludeSemantics: true,
      child: Material(
        color: on ? violetSoft : cardColor,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(9), side: BorderSide(color: on ? violet : hairline, width: on ? 1.6 : 1)),
        child: InkWell(
          borderRadius: BorderRadius.circular(9),
          onTap: () => desk.update(() => desk.choice[desk.tool] = i),
          child: Container(constraints: const BoxConstraints(minWidth: 46), height: 46, padding: const EdgeInsets.symmetric(horizontal: 9), alignment: Alignment.center, child: child),
        ),
      ),
    );
  }

  List<Widget> _colors(Desk desk) => [
    for (final (i, color) in markColors.indexed)
      Semantics(
        button: true,
        selected: desk.color == color,
        label: '${desk.t('color')} ${i + 1}',
        child: InkResponse(
          radius: 22,
          onTap: () => desk.pickColor(color),
          child: Container(
            width: 40,
            height: 44,
            alignment: Alignment.center,
            child: Container(
              width: 30,
              height: 30,
              padding: const EdgeInsets.all(3),
              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(width: 2, color: desk.color == color ? textColor : Colors.transparent)),
              child: DecoratedBox(decoration: BoxDecoration(shape: BoxShape.circle, border: darkLook ? Border.all(color: muted) : null, color: Color(0xff000000 | int.parse(color.substring(1), radix: 16)))),
            ),
          ),
        ),
      ),
  ];

  List<Widget> _sizes(Desk desk) => [
    for (final size in markSizes.keys)
      ChoiceChip(label: Text(desk.t(size)), selected: desk.size == size, onSelected: (_) => desk.update(() => desk.size = size)),
  ];

  /// Who gets what is written: first in the row, so that it is always in sight.
  List<Widget> _audience(Desk desk) {
    if (!desk.writesForOthers) return const [];
    final live = !desk.isLocal && desk.audience != 'me';
    return [
      if (!desk.isLocal)
        Tooltip(
          message: desk.t(live ? 'writeLive' : 'writePrivate'),
          child: Icon(live ? Icons.sensors : Icons.lock_outline, size: 22, color: live ? goText : muted),
        ),
      Semantics(
        label: desk.t('writeFor'),
        child: Choose(value: desk.audience, options: desk.who.audiences, label: desk.t, onChanged: (a) => desk.update(() => desk.audience = a)),
      ),
      const SizedBox(width: 4),
    ];
  }

  /// Sends the private marks of this part, if there are any.
  List<Widget> _shareMine(BuildContext context, Desk desk) {
    final (:marks, :audience) = desk.sharing;
    if (!desk.writesForOthers || marks.isEmpty) return const [];
    return [
      const SizedBox(width: 4),
      OutlinedButton(
        onPressed: () async {
          final question = desk.t('shareMineConfirm', {'n': marks.length, 'audience': desk.t(audience)});
          if (await askYes(context, question, desk.t('shareMine'))) desk.shareMine();
        },
        child: Text('${desk.t('shareMine')} (${marks.length})'),
      ),
    ];
  }

  Widget _selected(BuildContext context, Desk desk) {
    final mark = desk.allMarks.where((m) => m.id == desk.picked).firstOrNull;
    if (mark == null) return _hint(desk.t('selectHint'));
    final audiences = {...desk.who.audiences, mark.audience}.toList();
    return _line([
      OutlinedButton.icon(onPressed: desk.removePicked, icon: const Icon(Icons.delete_outline), label: Text(desk.t('delete'))),
      ..._colors(desk),
      if (desk.writesForOthers) ...[
        Text(desk.t('writeFor'), style: TextStyle(color: muted)),
        Choose(value: mark.audience, options: audiences, label: desk.t, onChanged: desk.sharePicked),
      ],
    ]);
  }

  List<Widget> _barTools(BuildContext context, Desk desk) {
    const modes = {'number': 'barSetNumber', 'add': 'barAddLine', 'removeLine': 'barRemoveLine', 'staff': 'barAddStaff', 'removeStaff': 'barRemoveStaff'};
    return [
      _line([
        FilledButton(onPressed: () => desk.setTool('read'), child: Text(desk.t('done'))),
        for (final MapEntry(key: mode, value: label) in modes.entries)
          ChoiceChip(label: Text(desk.t(label)), selected: desk.barTool == mode, onSelected: (_) => desk.update(() => desk.barTool = mode)),
        OutlinedButton(
          onPressed: () async {
            if (await askYes(context, desk.t('barDetectConfirm'), desk.t('barDetect'))) await desk.findBars();
          },
          child: Text(desk.t('barDetect')),
        ),
      ]),
      _hint(desk.t('barHint_${desk.barTool}')),
    ];
  }
}

class _CallTray extends StatefulWidget {
  const _CallTray();
  @override
  State<_CallTray> createState() => _CallTrayState();
}

class _CallTrayState extends State<_CallTray> {
  final _number = TextEditingController(), _message = TextEditingController();

  @override
  void dispose() {
    _number.dispose();
    _message.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    if (_message.text != desk.callMessage) _message.text = desk.callMessage;
    void send() {
      final n = Desk.barValue(_number.text);
      if (n == null) return desk.toast(desk.t('needBar'));
      FocusScope.of(context).unfocus();
      desk.callBar(n);
    }

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom), // above the keyboard
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 4,
        children: [
          ToolTray._line([
            for (final key in ['startHere', 'writeHere', 'again'])
              ChoiceChip(
                label: Text(desk.t(key)),
                selected: desk.callMessage == desk.t(key),
                onSelected: (on) => desk.update(() => desk.callMessage = on ? desk.t(key) : ''),
              ),
            SizedBox(
              width: 220,
              child: TextField(controller: _message, maxLength: 300, onChanged: (v) => desk.callMessage = v, decoration: InputDecoration(hintText: desk.t('callMessage'), counterText: '')),
            ),
          ]),
          ToolTray._line([
            Text(desk.t('callTo'), style: TextStyle(color: muted)),
            Choose(value: desk.callAudience, options: desk.who.audiences.skip(1).toList(), label: desk.t, onChanged: (a) => desk.update(() => desk.callAudience = a)),
            SizedBox(
              width: 86,
              child: TextField(
                controller: _number, keyboardType: TextInputType.number, onSubmitted: (_) => send(), //
                inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
                decoration: InputDecoration(hintText: desk.t('bar')),
              ),
            ),
            FilledButton(onPressed: send, child: Text(desk.t('send'))),
            Text(desk.t('callHint'), style: TextStyle(color: muted)),
          ]),
        ],
      ),
    );
  }
}

/// The instruction from the maestro or a section leader, above the score.
class CallCard extends StatelessWidget {
  const CallCard({super.key});
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final call = desk.call;
    if (call == null) return const SizedBox();
    final (:headline, :line) = desk.callText(call);
    final mine = desk.isMine(call);
    final stop = call.kind == 'stop';
    final plays = call.kind == 'start' || call.kind == 'resume';
    final color = stop ? const Color(0xff8c1d18) : plays ? const Color(0xff114b29) : ink2;
    final top = desk.stage ? MediaQuery.paddingOf(context).top : 0.0;
    if (!desk.callOpen) {
      return Material(
        color: color,
        child: InkWell(
          onTap: () {
            desk.update(() => desk.callOpen = true);
            if (call.bar != null && call.pieceId == desk.pieceId) desk.goToBar(call.bar!);
          },
          child: Padding(
            padding: EdgeInsets.fromLTRB(14, top + 6, 14, 6),
            child: SizedBox(
              width: double.infinity,
              child: Text(headline, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: gold, fontWeight: FontWeight.w700)),
            ),
          ),
        ),
      );
    }
    final listeners = desk.people.where((p) => p.id != call.by.id && p.isAddressed(call.audience));
    final found = call.bar == null ? null : findBar(desk.bars, call.bar!);
    final where = mine || call.bar == null || desk.part?.bars == null
        ? null
        : found == null
        ? desk.t('barNotInPart')
        : found.inside
        ? desk.t('insideRest', {'n': found.bar.n})
        : null;
    final about = [
      if (!desk.isLocal) mine ? '${desk.t('callTo')}: ${desk.t(call.audience)}' : '${call.by.name} · ${desk.roleText(call.by)}',
      if (line.isNotEmpty) line,
      ?where,
      if (mine && !desk.isLocal) desk.t('readyCount', {'n': listeners.where((p) => call.acks.contains(p.id)).length, 'total': listeners.length}),
    ];
    const text = TextStyle(color: Colors.white);
    return Semantics(
      liveRegion: true,
      child: Material(
        color: color,
        child: Padding(
          padding: EdgeInsets.fromLTRB(14, top + 9, 14, 9),
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 18,
            runSpacing: 8,
            children: [
              Text(headline, style: TextStyle(color: stop ? Colors.white : plays ? const Color(0xffb6f5cb) : gold, fontSize: 30, height: 1.1, fontWeight: FontWeight.w800)),
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [for (final (i, l) in about.indexed) Text(l, style: i == 0 ? text.copyWith(fontSize: 13, color: Colors.white70) : text)],
              ),
              Wrap(
                spacing: 8,
                children: [
                  FilledButton(
                    style: FilledButton.styleFrom(backgroundColor: gold, foregroundColor: ink),
                    onPressed: () => mine ? desk.room!.send({'type': 'call.clear'}) : desk.ready(call),
                    child: Text(desk.t(mine ? 'clearCall' : stop || call.kind == 'note' ? 'ok' : 'gotIt')),
                  ),
                  if (!mine && const ['bar', 'note', 'passage'].contains(call.kind))
                    OutlinedButton(
                      style: OutlinedButton.styleFrom(backgroundColor: Colors.transparent, foregroundColor: Colors.white),
                      onPressed: () {
                        desk.ready(call);
                        if (!desk.who.isConductor) desk.audience = 'me'; // a player's own reminder; the maestro writes for all
                        desk.setTool('pen');
                      },
                      child: Text(desk.t('writeNote')),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
