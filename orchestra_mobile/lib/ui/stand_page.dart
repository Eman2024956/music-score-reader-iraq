/// The music stand. Phone: the score with the tools under it, the panel as a drawer. Tablet standing up: the same with more
/// room. Tablet lying down: panel beside the score, tools at the side, so that two whole pages fit.
library;

import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../core/desk.dart';
import '../core/export.dart';
import '../core/model.dart';
import '../core/score.dart';
import '../core/store.dart';
import 'piece_editor.dart';
import 'score_view.dart';
import 'side_panel.dart';
import 'theme.dart';
import 'tools.dart';
import 'welcome_page.dart';

/// What fits on this screen.
class StandLayout {
  StandLayout(Size size)
    : tablet = size.shortestSide >= 600,
      rail = size.width > size.height,
      docked = size.width >= 1000 && size.shortestSide >= 600,
      roomy = size.width >= 860;
  final bool tablet;

  /// Tools at the side instead of below: the screen is wider than high.
  final bool rail;

  /// The panel stands beside the score instead of over it.
  final bool docked;

  /// Room for all buttons in the top bar.
  final bool roomy;
}

class StandPage extends StatefulWidget {
  const StandPage({super.key});
  @override
  State<StandPage> createState() => _StandPageState();
}

class _StandPageState extends State<StandPage> {
  final _keys = FocusNode();
  late final Desk _desk;
  StreamSubscription<String>? _asks;
  bool _asking = false;
  bool _entered = false, _stage = false, _exporting = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final desk = DeskScope.of(context);
    if (!_entered) {
      _entered = true;
      _desk = desk;
      _asks = desk.lockedAsks.listen(_showWaysIn);
      unawaited(WakelockPlus.enable()); // the screen of a music stand stays on
      final docked = StandLayout(MediaQuery.sizeOf(context)).docked;
      desk.panelOpen = docked || (desk.who.isConductor && !desk.isLocal); // elsewhere it would cover the music
    }
    if (_stage != desk.stage) {
      _stage = desk.stage;
      SystemChrome.setEnabledSystemUIMode(_stage ? SystemUiMode.immersive : SystemUiMode.edgeToEdge);
    }
  }

  /// A visitor touched a locked feature.
  Future<void> _showWaysIn(String feature) async {
    if (_asking || !mounted) return;
    _asking = true;
    await showWaysIn(context, feature);
    _asking = false;
  }

  @override
  void dispose() {
    unawaited(_asks?.cancel());
    unawaited(WakelockPlus.disable());
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    _keys.dispose();
    super.dispose();
  }

  /// Bluetooth page-turn pedals send these keys.
  KeyEventResult _key(FocusNode _, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    final key = event.logicalKey;
    if (key == LogicalKeyboardKey.arrowRight || key == LogicalKeyboardKey.arrowDown || key == LogicalKeyboardKey.pageDown || key == LogicalKeyboardKey.space) {
      _desk.turnPage(1);
    } else if (key == LogicalKeyboardKey.arrowLeft || key == LogicalKeyboardKey.arrowUp || key == LogicalKeyboardKey.pageUp) {
      _desk.turnPage(-1);
    } else {
      return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  Future<void> _export(BuildContext button) async {
    if (_exporting || _desk.locked('exportPdf')) return;
    _exporting = true;
    final box = button.findRenderObject() as RenderBox?;
    final origin = box == null ? null : box.localToGlobal(Offset.zero) & box.size; // where the iPad's share window points
    final title = '${_desk.piece!.title} - ${_desk.t(_desk.part!.kind)}';
    _desk.toast(_desk.t('exporting'));
    try {
      final pdf = await exportPdf(_desk);
      if (pdf == null) return;
      final folder = await getTemporaryDirectory();
      final file = File('${folder.path}/${title.replaceAll(RegExp(r'[/\\:*?"<>|]'), '_')}.pdf');
      await Store.writeBytes(file, pdf);
      await SharePlus.instance.share(ShareParams(files: [XFile(file.path, mimeType: 'application/pdf')], sharePositionOrigin: origin));
    } on Object catch (e) {
      _desk.toast(_desk.t('pdfFailed', {'message': e}));
    } finally {
      _exporting = false;
    }
  }

  Future<void> _goToBar() async {
    if (_desk.locked('goToBar')) return;
    final text = await askText(context, title: _desk.t('goToBar'), number: true);
    final n = text == null ? null : Desk.barValue(text);
    if (n == null) return;
    final found = _desk.goToBar(n);
    if (found == null) {
      _desk.toast(_desk.t('barNotHere', {'n': n}));
    } else if (found.inside) {
      _desk.toast(_desk.t('insideRest', {'n': found.bar.n}));
    }
  }

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final size = MediaQuery.sizeOf(context);
    final layout = StandLayout(size);
    final stage = desk.stage;
    final score = Stack(
      children: [
        const Positioned.fill(child: ScoreView()),
        if (desk.score.isEmpty) Positioned.fill(child: _Empty(desk)),
        const Positioned(left: 12, right: 12, bottom: 12, child: Center(child: Toasts())),
      ],
    );
    final hasTools = !stage && desk.part != null;
    final main = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const CallCard(),
        Expanded(
          child: layout.rail && hasTools
              ? Row(
                  children: [
                    Expanded(child: Column(children: [Expanded(child: score), const ToolTray()])),
                    ToolRail(compact: !layout.tablet),
                  ],
                )
              : score,
        ),
        if (hasTools && !layout.rail) const ToolBar(),
      ],
    );
    final panelWidth = layout.docked ? 320.0 : (size.width * 0.88).clamp(0.0, 360.0);
    final panelShown = desk.panelOpen && !stage;
    return Focus(
      focusNode: _keys,
      autofocus: true,
      onKeyEvent: _key,
      child: Scaffold(
        resizeToAvoidBottomInset: false,
        backgroundColor: deskColor,
        body: Column(
          children: [
            if (!stage) _TopBar(layout: layout, onBar: _goToBar, onExport: _export),
            if (desk.visiting) const VisitorBar(),
            Expanded(
              child: SafeArea(
                top: false,
                bottom: false,
                left: !stage,
                right: !stage,
                child: Stack(
                  children: [
                    Positioned.fill(
                      child: Row(
                        children: [
                          if (panelShown && layout.docked)
                            SizedBox(
                              width: panelWidth,
                              child: DecoratedBox(
                                position: DecorationPosition.foreground,
                                decoration: BoxDecoration(border: BorderDirectional(end: BorderSide(color: hairline))),
                                child: _keyboardSpace(context, const SidePanel(covers: false)),
                              ),
                            ),
                          Expanded(child: main),
                        ],
                      ),
                    ),
                    if (panelShown && !layout.docked) ...[
                      Positioned.fill(
                        child: Semantics(
                          label: desk.t('panel'),
                          child: GestureDetector(
                            onTap: () => desk.update(() => desk.panelOpen = false),
                            child: ColoredBox(color: ink.withValues(alpha: 0.35)),
                          ),
                        ),
                      ),
                      PositionedDirectional(
                        start: 0, top: 0, bottom: 0, width: panelWidth, //
                        child: _keyboardSpace(context, const SidePanel(covers: true)),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Keeps the field being typed in above the keyboard; the score stays as it is.
  Widget _keyboardSpace(BuildContext context, Widget child) => ColoredBox(
    color: panelColor,
    child: Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom + (MediaQuery.viewInsetsOf(context).bottom > 0 ? 0 : MediaQuery.paddingOf(context).bottom * 0.5)),
      child: child,
    ),
  );
}

class _Empty extends StatelessWidget {
  const _Empty(this.desk);
  final Desk desk;
  @override
  Widget build(BuildContext context) {
    if (desk.opening) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [const CircularProgressIndicator(), const SizedBox(height: 14), Text(desk.t('opening'))],
        ),
      );
    }
    final failed = desk.openError != null;
    if (!failed && (desk.playable.isNotEmpty || (desk.isLocal && !desk.online))) return const SizedBox(); // or still being read
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Column(
            children: [
              Text(desk.t(failed ? 'openFailed' : 'emptyTitle'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
              const SizedBox(height: 10),
              Text(failed ? desk.openError! : desk.t(desk.isLocal ? 'emptyMine' : desk.canEditProgramme ? 'emptyText' : 'cloudWait'), textAlign: TextAlign.center),
              const SizedBox(height: 16),
              if (failed || desk.canEditProgramme) FilledButton(
                onPressed: () => failed ? desk.openPiece(desk.pieceId!, partId: desk.partId) : desk.isLocal ? openPdfScores(desk) : editPiece(context),
                child: Text(desk.t(failed ? 'tryAgain' : desk.isLocal ? 'openPdf' : 'addPiece')),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TopBar extends StatelessWidget {
  const _TopBar({required this.layout, required this.onBar, required this.onExport});
  final StandLayout layout;
  final VoidCallback onBar;
  final void Function(BuildContext button) onExport;

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final part = desk.part;
    final parts = desk.piece?.parts ?? const <Part>[];
    final list = desk.playable;
    final index = list.indexWhere((p) => p.id == desk.pieceId);
    final fits = [PageFit.auto, PageFit.width, PageFit.page, PageFit.two];
    const fitKeys = ['layoutAuto', 'fitWidth', 'fitPage', 'twoPages'];
    void bars() => desk.toggleTool('bars');

    Widget icon(IconData data, String key, VoidCallback? onPressed, {bool on = false}) => IconButton(
      tooltip: desk.t(key),
      onPressed: onPressed,
      isSelected: on,
      style: IconButton.styleFrom(
        foregroundColor: Colors.white, disabledForegroundColor: Colors.white30, //
        backgroundColor: on ? Colors.white24 : null, minimumSize: const Size(44, 44),
      ),
      icon: Icon(data),
    );

    PopupMenuItem<VoidCallback> item(IconData data, String text, VoidCallback run, {bool on = false, bool needsEntry = false}) => PopupMenuItem(
      value: run,
      child: Row(
        children: [
          Icon(data, color: on ? violet : muted),
          const SizedBox(width: 12),
          Expanded(child: Text(text, style: TextStyle(color: on ? violet : null, fontWeight: on ? FontWeight.w600 : null))),
          if (needsEntry && desk.visiting) Icon(Icons.lock_outline, size: 17, color: muted),
        ],
      ),
    );
    final layouts = [
      for (final (i, fit) in fits.indexed)
        item(
          const [Icons.auto_awesome_outlined, Icons.width_normal_outlined, Icons.crop_portrait, Icons.menu_book][i], //
          desk.t(fitKeys[i]), () => desk.score.setFit(fit), on: desk.score.fit == fit,
        ),
    ];

    final title = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          desk.piece?.title ?? desk.cloudRoom?.title ?? desk.t(desk.isLocal ? 'myScores' : 'appTitle'),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w600),
        ),
        if (part != null)
          ListenableBuilder(
            listenable: Listenable.merge([desk.score.moved, desk.score]),
            builder: (_, _) => Text(
              [desk.t(part.kind), if (!desk.score.isEmpty) '${desk.score.page + 1}/${desk.score.pageCount}'].join(' · '),
              maxLines: 1,
              style: const TextStyle(color: Colors.white70, fontSize: 13),
            ),
          ),
      ],
    );

    return Material(
      color: ink,
      child: SafeArea(
        bottom: false,
        child: SizedBox(
          height: layout.tablet ? 58 : 52,
          child: Row(
            children: [
              const SizedBox(width: 4),
              icon(Icons.view_sidebar_outlined, 'panel', () => desk.update(() => desk.panelOpen = !desk.panelOpen), on: desk.panelOpen),
              if (list.length > 1 && layout.roomy) icon(Icons.skip_previous, 'previousPiece', index > 0 ? () => desk.stepPiece(-1) : null),
              const SizedBox(width: 6),
              Expanded(child: title),
              if (list.length > 1 && layout.roomy) icon(Icons.skip_next, 'nextPiece', index < list.length - 1 ? () => desk.stepPiece(1) : null),
              if (parts.length > 1 && layout.roomy)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 170),
                    child: Choose(
                      dark: true, value: part!.id, options: [for (final p in parts) p.id], //
                      label: (id) => desk.t(parts.firstWhere((p) => p.id == id).kind),
                      onChanged: (id) => desk.openPiece(desk.pieceId!, partId: id),
                    ),
                  ),
                ),
              if (part != null) ...[
                if (desk.canCall)
                  layout.roomy
                      ? Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 4),
                          child: OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              foregroundColor: desk.tool == 'call' ? ink : gold, backgroundColor: desk.tool == 'call' ? gold : Colors.transparent, //
                              side: const BorderSide(color: gold),
                            ),
                            icon: const Icon(Icons.campaign_outlined),
                            onPressed: () => desk.toggleTool('call'),
                            label: Text(desk.t('call')),
                          ),
                        )
                      : icon(Icons.campaign_outlined, 'call', () => desk.toggleTool('call'), on: desk.tool == 'call'),
                icon(Icons.tag, 'goToBar', onBar),
                if (layout.roomy) ...[
                  icon(Icons.zoom_out, 'zoomOut', () => desk.score.zoomBy(1 / 1.2)),
                  icon(Icons.zoom_in, 'zoomIn', () => desk.score.zoomBy(1.2)),
                  PopupMenuButton<VoidCallback>(
                    tooltip: desk.t('layout'),
                    onSelected: (run) => run(),
                    icon: const Icon(Icons.auto_stories_outlined, color: Colors.white),
                    itemBuilder: (_) => layouts,
                  ),
                ],
                icon(Icons.fullscreen, 'stage', () {
                  if (desk.locked('stage')) return;
                  desk
                    ..setTool('read')
                    ..update(() => desk.stage = true)
                    ..toast(desk.t('stageHint'));
                }),
              ],
              if (!desk.isLocal && layout.roomy)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 170),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        _Dot(desk.online),
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text('${desk.who.name} · ${desk.roleText(desk.who)}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 14)),
                        ),
                      ],
                    ),
                  ),
                )
              else if (!desk.isLocal)
                _Dot(desk.online),
              Builder(
                builder: (button) => PopupMenuButton<VoidCallback>(
                  tooltip: desk.t('more'),
                  onSelected: (run) => run(),
                  icon: const Icon(Icons.more_vert, color: Colors.white),
                  constraints: const BoxConstraints(minWidth: 230),
                  itemBuilder: (_) => [
                    if (part != null && !layout.roomy) ...[
                      if (parts.length > 1)
                        for (final p in parts)
                          item(Icons.description_outlined, desk.t(p.kind), () => desk.openPiece(desk.pieceId!, partId: p.id), on: p.id == part.id),
                      if (parts.length > 1) const PopupMenuDivider(),
                      ...layouts,
                      const PopupMenuDivider(),
                    ],
                    if (part != null) ...[
                      if (desk.canEditProgramme) item(Icons.straighten, desk.t('barNumbers'), bars, on: desk.tool == 'bars', needsEntry: true),
                      item(Icons.ios_share, desk.t('exportPdf'), () => onExport(button), needsEntry: true),
                    ],
                    item(Icons.language, desk.isArabic ? 'English' : 'العربية', () => desk.setLanguage(desk.isArabic ? 'en' : 'ar')),
                    item(desk.dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined, desk.t(desk.dark ? 'lightMode' : 'darkMode'), () => desk.setDark(!desk.dark)),
                    if (!desk.account.signedIn)
                      item(Icons.login, desk.t('signIn'), () => desk.openOrchestras(asMaestro: true, signIn: true)),
                    item(Icons.cloud_outlined, desk.t('myOrchestra'), desk.openOrchestras),
                    item(Icons.privacy_tip_outlined, desk.t('privacy'), () => openPrivacy(desk)),
                    if (!desk.isLocal) item(Icons.library_music_outlined, desk.t('myScores'), desk.openMyScores),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot(this.online);
  final bool online;
  @override
  Widget build(BuildContext context) =>
      Container(width: 9, height: 9, decoration: BoxDecoration(shape: BoxShape.circle, color: online ? const Color(0xff3ddc84) : const Color(0xffff6b5e)));
}
