/// The open part as a PDF with its marks.
library;

import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import 'bars.dart';
import 'desk.dart';
import 'signs.dart';

Future<Uint8List?> exportPdf(Desk desk) async {
  final score = desk.score;
  final generation = score.generation;
  final marks = [...desk.marks.shown];
  final document = pw.Document(title: desk.piece?.title);
  for (var page = 0; page < score.pageCount; page++) {
    final picture = await score.render(page, 1800);
    if (generation != score.generation) return null; // another part was opened
    if (picture == null) continue;
    final recorder = ui.PictureRecorder();
    final canvas = ui.Canvas(recorder)..drawImage(picture, ui.Offset.zero, ui.Paint());
    canvas.scale(picture.width / pageWidth);
    for (final mark in marks.where((m) => m.page == page)) {
      drawMark(canvas, mark);
    }
    final marked = await recorder.endRecording().toImage(picture.width, picture.height);
    final pixels = (await marked.toByteData())!.buffer.asUint8List();
    final (width, height) = (picture.width, picture.height);
    picture.dispose();
    marked.dispose();
    final format = PdfPageFormat(210 * PdfPageFormat.mm, 210 * PdfPageFormat.mm * height / width);
    document.addPage(
      pw.Page(
        pageFormat: format,
        build: (_) => pw.Image(pw.RawImage(bytes: pixels, width: width, height: height), fit: pw.BoxFit.fill, width: format.width, height: format.height),
      ),
    );
  }
  return document.save();
}
