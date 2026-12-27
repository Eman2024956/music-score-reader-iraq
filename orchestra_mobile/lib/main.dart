import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:pdfrx/pdfrx.dart';

import 'core/desk.dart';
import 'core/store.dart';
import 'ui/orchestra_page.dart';
import 'ui/stand_page.dart';
import 'ui/theme.dart';
import 'ui/welcome_page.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await pdfrxFlutterInitialize();
  final desk = Desk(await Store.open());
  unawaited(desk.start()); // what is on the device opens without a connection
  _playChimes(desk);
  runApp(OrchestraApp(desk));
}

/// The short sound of an instruction. It plays beside other music, and an iPhone on silent stays silent.
void _playChimes(Desk desk) {
  final player = AudioPlayer();
  final ready = () async {
    await player.setAudioContext(
      AudioContext(
        android: const AudioContextAndroid(contentType: AndroidContentType.sonification, usageType: AndroidUsageType.media, audioFocus: AndroidAudioFocus.none),
        iOS: AudioContextIOS(category: AVAudioSessionCategory.ambient),
      ),
    );
    await player.setReleaseMode(ReleaseMode.stop);
    await player.setSource(AssetSource('sounds/note.wav'));
  }();
  ready.ignore();
  desk.chimes.listen((_) async {
    try {
      await ready;
      await player.stop(); // from the start, also when two come quickly
      await player.resume();
    } on Object {
      // without its sound the instruction is still on the screen
    }
  });
}

class OrchestraApp extends StatefulWidget {
  const OrchestraApp(this.desk, {super.key});
  final Desk desk;

  @override
  State<OrchestraApp> createState() => _OrchestraAppState();
}

class _OrchestraAppState extends State<OrchestraApp> {
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    darkLook = widget.desk.dark;
    widget.desk.addListener(_repaint);
    _lifecycle = AppLifecycleListener(onResume: () => widget.desk.room?.wakeUp()); // the connection ends in the background
  }

  @override
  void dispose() {
    widget.desk.removeListener(_repaint);
    _lifecycle.dispose();
    super.dispose();
  }

  /// The colours are no part of the widgets, so after a change of the look everything is built again, const ones too.
  void _repaint() {
    if (darkLook == widget.desk.dark) return;
    darkLook = widget.desk.dark;
    void rebuild(Element element) {
      element.markNeedsBuild();
      element.visitChildren(rebuild);
    }

    (context as Element).visitChildren(rebuild);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.desk,
    builder: (context, _) {
      final desk = widget.desk;
      return DeskScope(
        desk: desk,
        child: MaterialApp(
          title: desk.t('appTitle'),
          debugShowCheckedModeBanner: false,
          theme: deskTheme(),
          builder: (context, child) => Directionality(
            textDirection: desk.isArabic ? TextDirection.rtl : TextDirection.ltr,
            child: AnnotatedRegion(
              value: SystemUiOverlayStyle.light,
              child: child!,
            ),
          ),
          home: PopScope(
            canPop: desk.welcoming || desk.room != null && desk.isLocal && !desk.visiting && !desk.stage && desk.tool == 'read' && !desk.panelOpen,
            onPopInvokedWithResult: (popped, _) {
              if (popped) return;
              if (desk.room != null && (desk.stage || desk.tool != 'read' || desk.panelOpen)) {
                desk.setTool('read');
                desk.update(() => desk.stage = desk.panelOpen = false);
              } else {
                desk.openMyScores();
              }
            },
            child: desk.room != null ? StandPage(key: ObjectKey(desk.room)) : desk.choosingOrchestra ? const OrchestraPage() : desk.welcoming ? const WelcomePage() : const Scaffold(),
          ),
        ),
      );
    },
  );
}
