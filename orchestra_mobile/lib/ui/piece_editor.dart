/// Adding PDFs: the window for a piece with its parts, and opening PDFs straight as full scores.
library;

import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import '../core/desk.dart';
import '../core/model.dart';
import '../core/room.dart';
import 'theme.dart';

String _titleOf(String fileName) =>
    fileName.replaceAll(RegExp(r'\.pdf$', caseSensitive: false), '').replaceAll(RegExp('_+'), ' ');

Future<List<({String name, Uint8List bytes})>> _pickPdfs(Desk desk) async {
  final List<PlatformFile> files;
  try {
    files = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: const ['pdf']);
  } on Object catch (e) {
    desk.toast('$e');
    return const [];
  }
  final pdfs = <({String name, Uint8List bytes})>[];
  for (final file in files) {
    final bytes = await file.xFile.readAsBytes();
    final head = String.fromCharCodes(bytes.take(1024));
    if (head.contains('%PDF-')) {
      pdfs.add((name: file.name, bytes: bytes));
    } else {
      desk.toast(desk.t('onlyPdf'));
    }
  }
  return pdfs;
}

/// Every chosen PDF becomes a full score in "My scores"; the first one opens.
Future<void> openPdfScores(Desk desk) async {
  if (desk.locked('openPdf')) return;
  final pdfs = await _pickPdfs(desk);
  if (pdfs.isEmpty) return;
  for (final (i, pdf) in pdfs.indexed) {
    await desk.savePiece(
      open: i == 0, isBreak: false, title: _titleOf(pdf.name), composer: '', minutes: 0, //
      parts: [PartDraft(kind: 'score', name: pdf.name, pdf: pdf.bytes)],
    );
  }
}

Future<void> editPiece(BuildContext context, {Piece? piece, bool isBreak = false}) async {
  if (DeskScope.of(context).locked(piece != null ? 'edit' : isBreak ? 'addBreak' : 'addPiece')) return;
  await showDialog<void>(context: context, barrierDismissible: false, builder: (_) => _PieceDialog(piece, piece?.isBreak ?? isBreak));
}

class _PieceDialog extends StatefulWidget {
  const _PieceDialog(this.piece, this.isBreak);
  final Piece? piece;
  final bool isBreak;
  @override
  State<_PieceDialog> createState() => _PieceDialogState();
}

class _PieceDialogState extends State<_PieceDialog> {
  final _title = TextEditingController(), _composer = TextEditingController(), _minutes = TextEditingController();
  late final List<PartDraft> _parts;
  String? _error;
  bool _busy = false, _filled = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_filled) return;
    _filled = true;
    final desk = DeskScope.of(context);
    final piece = widget.piece;
    _title.text = piece?.title ?? (widget.isBreak ? desk.t('interval') : '');
    _composer.text = piece?.composer ?? '';
    final minutes = piece?.minutes ?? (widget.isBreak ? 20 : 0);
    _minutes.text = minutes == minutes.round() ? '${minutes.round()}' : '$minutes';
    _parts = [for (final p in piece?.parts ?? const <Part>[]) PartDraft(id: p.id, kind: p.kind, name: p.fileName)];
  }

  @override
  void dispose() {
    _title.dispose();
    _composer.dispose();
    _minutes.dispose();
    super.dispose();
  }

  Future<void> _addFiles(Desk desk) async {
    final pdfs = await _pickPdfs(desk);
    if (!mounted) return;
    setState(() {
      for (final pdf in pdfs) {
        final first = _parts.every((p) => p.removed);
        final other = desk.who.isConductor ? 'violin1' : desk.who.section;
        _parts.add(PartDraft(kind: guessKind(pdf.name) ?? (first ? 'score' : other), name: pdf.name, pdf: pdf.bytes));
        if (_title.text.isEmpty) _title.text = _titleOf(pdf.name);
      }
    });
  }

  Future<void> _save(Desk desk) async {
    if (!widget.isBreak && _parts.every((p) => p.removed)) return setState(() => _error = desk.t('needPdf'));
    setState(() {
      _busy = true;
      _error = null;
    });
    final title = _title.text.trim();
    try {
      final minutes = double.tryParse(_minutes.text.replaceAll(',', '.')) ?? 0;
      await desk.savePiece(
        piece: widget.piece, isBreak: widget.isBreak, title: title.isEmpty ? _parts.firstOrNull?.name ?? desk.t('interval') : title, //
        composer: _composer.text.trim(), minutes: minutes.clamp(0, 600), parts: _parts,
      );
    } on Object catch (e) {
      if (!mounted) return;
      return setState(() {
        _busy = false;
        _error = e is Refused ? desk.t(e.message) : '$e';
      });
    }
    if (mounted) Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    Widget field(String label, TextEditingController controller, {TextInputType? type}) => Padding(
      padding: const EdgeInsets.only(top: 12),
      child: TextField(
        controller: controller, keyboardType: type, maxLength: 200, //
        decoration: InputDecoration(labelText: desk.t(label), counterText: ''),
      ),
    );
    return AlertDialog(
      title: Text(desk.t(widget.piece != null ? 'edit' : widget.isBreak ? 'addBreak' : 'addPiece')),
      insetPadding: const EdgeInsets.all(16),
      content: SizedBox(
        width: 520,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              field('pieceTitle', _title),
              if (!widget.isBreak) field('composer', _composer),
              field('minutes', _minutes, type: const TextInputType.numberWithOptions(decimal: true)),
              if (!widget.isBreak) ...[
                const SizedBox(height: 14),
                Text(desk.t('parts'), style: const TextStyle(fontWeight: FontWeight.w600)),
                for (final part in _parts.where((p) => !p.removed))
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Row(
                      children: [
                        Expanded(child: Text(part.name, maxLines: 2, overflow: TextOverflow.ellipsis)),
                        const SizedBox(width: 8),
                        Flexible(
                          child: Choose(
                            value: part.kind, options: partKinds, label: desk.t, //
                            onChanged: (kind) => setState(() => part.kind = kind),
                          ),
                        ),
                        IconButton(
                          tooltip: '${desk.t('remove')}: ${part.name}',
                          icon: const Icon(Icons.close),
                          onPressed: () => setState(() => part.removed = true),
                        ),
                      ],
                    ),
                  ),
                const SizedBox(height: 10),
                OutlinedButton.icon(
                  icon: const Icon(Icons.attach_file), label: Text(desk.t('chooseFiles')), //
                  onPressed: _busy ? null : () => _addFiles(desk),
                ),
              ],
              if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, style: TextStyle(color: dangerText))),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(onPressed: _busy ? null : () => Navigator.pop(context), child: Text(desk.t('cancel'))),
        FilledButton(onPressed: _busy ? null : () => _save(desk), child: Text(desk.t(_busy && !desk.isLocal ? 'uploading' : 'save'))),
      ],
    );
  }
}
