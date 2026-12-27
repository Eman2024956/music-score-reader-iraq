/// The colours of the web version, and small shared widgets.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/desk.dart';
import '../core/signs.dart';

const ink = Color(0xff15123a), ink2 = Color(0xff241d5c);
const gold = Color(0xfff6b93b);

/// On paper and on white cards, which stay white in the dark look; and behind white text.
const paperViolet = Color(0xff5a3fe0), paperMuted = Color(0xff625f7d);
const danger = Color(0xffb3261e), go = Color(0xff14733d);

/// The dark look is on. The app sets it before it builds; the colours below follow.
bool darkLook = false;
Color _either(int light, int dark) => Color(darkLook ? dark : light);
Color get violet => _either(0xff5a3fe0, 0xffb9acff);
Color get onViolet => _either(0xffffffff, 0xff15123a);
Color get violetSoft => _either(0xffece8ff, 0xff38316b);
Color get textColor => _either(0xff1d1b2f, 0xffeceaf6);
Color get muted => _either(0xff625f7d, 0xffaeaac6);
Color get hairline => _either(0xffdcd8ea, 0xff3d3958);
Color get deskColor => _either(0xffcfccd9, 0xff0d0c15);
Color get panelColor => _either(0xfff8f7fc, 0xff191727);
Color get cardColor => _either(0xffffffff, 0xff242136);
Color get dangerText => _either(0xffb3261e, 0xffffb4ab);
Color get goText => _either(0xff14733d, 0xff7ddba0);
Color get goSoft => _either(0xffe3f4ea, 0xff1c3a2a);

ThemeData deskTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: paperViolet, brightness: darkLook ? Brightness.dark : Brightness.light).copyWith(
    primary: violet, onPrimary: onViolet, surface: cardColor, onSurface: textColor, //
    error: dangerText, outlineVariant: hairline, onSurfaceVariant: muted,
  );
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(9));
  const minimum = Size(44, 44);
  const label = TextStyle(fontSize: 15, fontWeight: FontWeight.w500);
  return ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: deskColor,
    dividerColor: hairline,
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(shape: shape, minimumSize: minimum, textStyle: label, padding: const EdgeInsets.symmetric(horizontal: 14)),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        shape: shape, minimumSize: minimum, textStyle: label, foregroundColor: scheme.onSurface, //
        side: BorderSide(color: hairline), padding: const EdgeInsets.symmetric(horizontal: 14),
        backgroundColor: cardColor,
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: cardColor,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 13),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(9), borderSide: BorderSide(color: hairline)),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(9)),
    ),
    chipTheme: ChipThemeData(
      showCheckmark: false,
      selectedColor: violetSoft,
      backgroundColor: cardColor,
      side: BorderSide(color: hairline),
      shape: shape,
      labelStyle: label.copyWith(color: scheme.onSurface),
    ),
  );
}

class DeskScope extends InheritedWidget {
  const DeskScope({required this.desk, required super.child, super.key});
  final Desk desk;
  static Desk of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<DeskScope>()!.desk;
  @override
  bool updateShouldNotify(DeskScope old) => true; // the app rebuilds it whenever the desk changed
}

/// A music sign as an icon.
class SignIcon extends StatelessWidget {
  const SignIcon(this.type, this.value, {this.size = 24, this.color, super.key});
  final String type, value;
  final double size;
  final Color? color;
  @override
  Widget build(BuildContext context) => CustomPaint(
    size: Size.square(size),
    painter: _SignPainter(type, value, color ?? IconTheme.of(context).color ?? Colors.black),
  );
}

class _SignPainter extends CustomPainter {
  _SignPainter(this.type, this.value, this.color);
  final String type, value;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) => drawSignIcon(canvas, size, type, value, color);
  @override
  bool shouldRepaint(_SignPainter old) => old.type != type || old.value != value || old.color != color;
}

/// A slur or hairpin as an icon.
class SpanIcon extends StatelessWidget {
  const SpanIcon(this.type, this.value, {super.key});
  final String type, value;
  @override
  Widget build(BuildContext context) =>
      CustomPaint(size: const Size(28, 24), painter: _SpanPainter(type, value, IconTheme.of(context).color ?? Colors.black));
}

class _SpanPainter extends CustomPainter {
  _SpanPainter(this.type, this.value, this.color);
  final String type, value;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final (w, h) = (size.width, size.height);
    final path = Path();
    if (type == 'slur') {
      final (from, to) = value == 'below' ? (h * 0.3, h * 0.95) : (h * 0.7, h * 0.05);
      path
        ..moveTo(1, from)
        ..cubicTo(w * 0.25, to, w * 0.75, to, w - 1, from);
    } else {
      final (tip, open) = type == 'cresc' ? (1.0, w - 1) : (w - 1, 1.0);
      path
        ..moveTo(open, h * 0.2)
        ..lineTo(tip, h / 2)
        ..lineTo(open, h * 0.8);
    }
    canvas.drawPath(
      path,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(_SpanPainter old) => old.type != type || old.value != value || old.color != color;
}

/// Short messages, at most three, over the lower part of the screen.
class Toasts extends StatefulWidget {
  const Toasts({super.key});
  @override
  State<Toasts> createState() => _ToastsState();
}

class _ToastsState extends State<Toasts> {
  StreamSubscription<Toast>? _subscription;
  final _shown = <Toast>[];

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _subscription ??= DeskScope.of(context).toasts.listen((toast) {
      setState(() {
        _shown.removeWhere((t) => t.text == toast.text);
        _shown.add(toast);
        if (_shown.length > 3) _shown.removeAt(0);
      });
      Timer(Duration(milliseconds: toast.action == null ? 4500 : 9000), () => _remove(toast));
    });
  }

  void _remove(Toast toast) {
    if (mounted && _shown.contains(toast)) setState(() => _shown.remove(toast));
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      for (final toast in _shown)
        Container(
          margin: const EdgeInsets.only(top: 8),
          constraints: const BoxConstraints(maxWidth: 460),
          decoration: BoxDecoration(color: (darkLook ? ink2 : ink).withValues(alpha: 0.94), borderRadius: BorderRadius.circular(10)),
          child: IgnorePointer(
            ignoring: toast.action == null,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    child: Semantics(liveRegion: true, child: Text(toast.text, style: const TextStyle(color: Colors.white))),
                  ),
                ),
                if (toast.action != null)
                  TextButton(
                    onPressed: () {
                      _remove(toast);
                      toast.run?.call();
                    },
                    child: Text(toast.action!, style: const TextStyle(color: gold)),
                  ),
              ],
            ),
          ),
        ),
    ],
  );
}

/// Asks for a number, a line of text, or a yes.
Future<String?> askText(BuildContext context, {required String title, String value = '', bool number = false}) {
  final desk = DeskScope.of(context);
  final controller = TextEditingController(text: value)..selection = TextSelection(baseOffset: 0, extentOffset: value.length);
  return showDialog<String>(
    context: context,
    builder: (context) {
      void done() => Navigator.pop(context, controller.text.trim());
      return AlertDialog(
        title: Text(title),
        content: TextField(
          controller: controller,
          autofocus: true,
          keyboardType: number ? TextInputType.number : TextInputType.text,
          inputFormatters: number ? [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)] : [LengthLimitingTextInputFormatter(200)],
          onSubmitted: (_) => done(),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: Text(desk.t('cancel'))),
          FilledButton(onPressed: done, child: Text(desk.t('ok'))),
        ],
      );
    },
  );
}

Future<String?> askPassword(BuildContext context, {required String title, required String text, required String yes}) {
  final desk = DeskScope.of(context);
  final controller = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      scrollable: true,
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(text),
          const SizedBox(height: 14),
          TextField(
            controller: controller, obscureText: true, autocorrect: false, enableSuggestions: false, textDirection: TextDirection.ltr, //
            autofillHints: const [AutofillHints.password], decoration: InputDecoration(labelText: desk.t('password')),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(desk.t('cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: danger, foregroundColor: Colors.white),
          onPressed: () => controller.text.isEmpty ? null : Navigator.pop(context, controller.text),
          child: Text(yes),
        ),
      ],
    ),
  );
}

Future<bool> askYes(BuildContext context, String question, String yes) async {
  final desk = DeskScope.of(context);
  return await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          content: Text(question),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: Text(desk.t('cancel'))),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(yes)),
          ],
        ),
      ) ??
      false;
}

/// "pizz." keeps its dot on the right, also in the Arabic layout.
TextDirection directionOf(String text) => RegExp('[\u0590-\u08ff]').hasMatch(text) ? TextDirection.rtl : TextDirection.ltr;

/// A choice from a list, as a button that shows the current one.
class Choose extends StatelessWidget {
  const Choose({required this.value, required this.options, required this.label, required this.onChanged, this.dark = false, super.key});
  final String value;
  final List<String> options;
  final String Function(String option) label;
  final ValueChanged<String> onChanged;
  final bool dark;
  @override
  Widget build(BuildContext context) => PopupMenuButton<String>(
    initialValue: value,
    onSelected: onChanged,
    tooltip: '',
    constraints: const BoxConstraints(minWidth: 180, maxHeight: 480),
    itemBuilder: (_) => [for (final o in options) PopupMenuItem(value: o, height: 44, child: Text(label(o)))],
    child: Container(
      constraints: const BoxConstraints(minHeight: 44),
      padding: const EdgeInsetsDirectional.only(start: 12, end: 6),
      decoration: BoxDecoration(
        color: dark ? Colors.white12 : cardColor,
        border: Border.all(color: dark ? Colors.white24 : hairline),
        borderRadius: BorderRadius.circular(9),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: Text(label(value), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: dark ? Colors.white : null, fontSize: 15)),
          ),
          Icon(Icons.arrow_drop_down, color: dark ? Colors.white : muted),
        ],
      ),
    ),
  );
}
