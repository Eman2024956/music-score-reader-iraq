/// The first page, and what a visitor sees: the ways in, the locks and the privacy policy.
library;

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/cloud_config.dart';
import '../core/desk.dart';
import 'theme.dart';

Future<void> openPrivacy(Desk desk) async {
  var opened = false;
  try {
    opened = await launchUrl(Uri.parse('$privacyPage?lang=${desk.language}'), mode: LaunchMode.externalApplication);
  } on Object {
    // no browser
  }
  if (!opened) desk.toast(privacyPage);
}

class PrivacyLink extends StatelessWidget {
  const PrivacyLink({super.key});
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    return TextButton(
      style: TextButton.styleFrom(foregroundColor: Colors.white70, minimumSize: const Size(44, 44)),
      onPressed: () => openPrivacy(desk),
      child: Text(desk.t('privacy'), style: const TextStyle(decoration: TextDecoration.underline, decorationColor: Colors.white70)),
    );
  }
}

class WelcomePage extends StatelessWidget {
  const WelcomePage({super.key});

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    Widget feature(IconData icon, String key) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        children: [
          Icon(icon, color: gold, size: 24),
          const SizedBox(width: 14),
          Expanded(child: Text(desk.t(key), style: const TextStyle(color: Colors.white, fontSize: 16, height: 1.35))),
        ],
      ),
    );
    return Scaffold(
      backgroundColor: ink2,
      body: DecoratedBox(
        decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [ink, ink2])),
        child: SafeArea(
          child: LayoutBuilder(
            builder: (context, box) => SingleChildScrollView(
              child: ConstrainedBox(
                constraints: BoxConstraints(minHeight: box.maxHeight, minWidth: box.maxWidth),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 520),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(22, 8, 22, 12),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Align(
                            alignment: AlignmentDirectional.centerEnd,
                            child: TextButton(
                              style: TextButton.styleFrom(foregroundColor: Colors.white),
                              onPressed: () => desk.setLanguage(desk.isArabic ? 'en' : 'ar'),
                              child: Text(desk.isArabic ? 'English' : 'العربية'),
                            ),
                          ),
                          Center(
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(22),
                              child: Image.asset('assets/icon.png', width: 88, height: 88, excludeFromSemantics: true),
                            ),
                          ),
                          const SizedBox(height: 14),
                          Text(
                            desk.t('appTitle'), textAlign: TextAlign.center, //
                            style: const TextStyle(color: Colors.white, fontSize: 30, height: 1.25, fontWeight: FontWeight.w700),
                          ),
                          const SizedBox(height: 6),
                          Text(desk.t('welcomeIntro'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white70, fontSize: 16, height: 1.45)),
                          const SizedBox(height: 16),
                          feature(Icons.library_music_outlined, 'welcomeScores'),
                          feature(Icons.edit_outlined, 'welcomeMarks'),
                          feature(Icons.campaign_outlined, 'welcomeControl'),
                          if (desk.keptScores)
                            Container(
                              margin: const EdgeInsets.only(top: 12),
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(color: Colors.white12, borderRadius: BorderRadius.circular(12)),
                              child: Text(desk.t('keptScores'), style: const TextStyle(color: Colors.white, height: 1.4)),
                            ),
                          const SizedBox(height: 20),
                          const WaysIn(),
                          const SizedBox(height: 12),
                          OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              backgroundColor: Colors.transparent, foregroundColor: Colors.white, //
                              side: const BorderSide(color: Colors.white54), minimumSize: const Size(0, 52),
                            ),
                            icon: const Icon(Icons.visibility_outlined),
                            onPressed: desk.visit,
                            label: Text(desk.t('visit')),
                          ),
                          const PrivacyLink(),
                          const Center(child: Toasts()),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The maestro's account, or a member's invite code.
class WaysIn extends StatelessWidget {
  const WaysIn({this.before, super.key});
  final VoidCallback? before;

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    Widget way(IconData icon, String title, String text, {required bool maestro}) => Material(
      color: maestro ? gold : Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: maestro ? gold : hairline)),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () {
          before?.call();
          desk.openOrchestras(asMaestro: maestro);
        },
        child: Semantics(
          button: true,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
            child: Row(
              children: [
                Icon(icon, color: maestro ? ink : paperViolet, size: 28),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(desk.t(title), style: const TextStyle(color: ink, fontSize: 18, fontWeight: FontWeight.w700)),
                      Text(desk.t(text), style: TextStyle(color: maestro ? ink : paperMuted, fontSize: 14)),
                    ],
                  ),
                ),
                const Icon(Icons.arrow_forward, color: ink, size: 20),
              ],
            ),
          ),
        ),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        way(Icons.star_outline, 'iAmMaestro', 'entryMaestro', maestro: true),
        const SizedBox(height: 10),
        way(Icons.groups_outlined, 'iAmMember', 'entryMember', maestro: false),
      ],
    );
  }
}

/// Says what is locked and how to get in.
Future<void> showWaysIn(BuildContext context, String feature) {
  final desk = DeskScope.of(context);
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: panelColor,
    constraints: const BoxConstraints(maxWidth: 560),
    builder: (context) => SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 22, 20, 10),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(child: CircleAvatar(radius: 26, backgroundColor: violetSoft, child: Icon(Icons.lock_outline, color: violet, size: 28))),
            const SizedBox(height: 12),
            Text(
              desk.t('lockedTitle', {'feature': desk.t(feature)}), textAlign: TextAlign.center, //
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 6),
            Text(desk.t('lockedText'), textAlign: TextAlign.center, style: TextStyle(color: muted, height: 1.45)),
            const SizedBox(height: 18),
            WaysIn(before: () => Navigator.pop(context)),
            const SizedBox(height: 6),
            TextButton(onPressed: () => Navigator.pop(context), child: Text(desk.t('keepLooking'))),
          ],
        ),
      ),
    ),
  );
}

/// Above the sample score.
class VisitorBar extends StatelessWidget {
  const VisitorBar({super.key});
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    return Material(
      color: violetSoft,
      child: SafeArea(
        top: false,
        bottom: false,
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 4, 8, 4),
          child: Row(
            children: [
              Icon(Icons.visibility_outlined, size: 20, color: violet),
              const SizedBox(width: 10),
              Expanded(child: Text(desk.t('visitorBar'), style: TextStyle(color: textColor, fontWeight: FontWeight.w500))),
              FilledButton(onPressed: desk.openWelcome, child: Text(desk.t('start'))),
            ],
          ),
        ),
      ),
    );
  }
}

/// A small lock on the icon of a feature, for visitors.
class LockBadge extends StatelessWidget {
  const LockBadge(this.icon, {super.key});
  final Widget icon;
  @override
  Widget build(BuildContext context) => !DeskScope.of(context).visiting
      ? icon
      : Stack(
          clipBehavior: Clip.none,
          children: [
            icon,
            PositionedDirectional(end: -11, top: -3, child: Icon(Icons.lock, size: 12, color: violet)),
          ],
        );
}
