/// "My orchestra": the orchestras in the cloud, joining and creating one, and its members.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';

import '../core/cloud.dart';
import '../core/desk.dart';
import '../core/model.dart';
import '../core/room.dart';
import 'theme.dart';
import 'welcome_page.dart';

class OrchestraPage extends StatefulWidget {
  const OrchestraPage({super.key});
  @override
  State<OrchestraPage> createState() => _OrchestraPageState();
}

class _OrchestraPageState extends State<OrchestraPage> {
  final _name = TextEditingController(), _code = TextEditingController(), _orchestra = TextEditingController();
  final _email = TextEditingController(), _password = TextEditingController();
  String _section = 'violin1';
  String? _error;
  bool _busy = false, _filled = false, _maestro = false, _newAccount = true, _showPassword = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_filled) return;
    _filled = true;
    final desk = DeskScope.of(context);
    _name.text = desk.store.get('myName') ?? desk.store.get('seat')?['name'] ?? '';
    _maestro = desk.entryAsMaestro ?? desk.account.signedIn;
    _newAccount = !desk.entrySignIn;
  }

  @override
  void dispose() {
    for (final field in [_name, _code, _orchestra, _email, _password]) {
      field.dispose();
    }
    super.dispose();
  }

  /// Runs [request]; what went wrong is shown above the button.
  Future<void> _run(Desk desk, Future<void> Function() request) async {
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    String? error;
    try {
      await request();
    } on Refused catch (e) {
      error = desk.t(e.message);
    } on Object {
      error = desk.t('cloudOffline');
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _error = error;
      });
    }
  }

  String _myName(Desk desk) {
    final name = _name.text.trim();
    if (name.isEmpty) throw Refused('needName');
    desk.store.set('myName', name);
    return name;
  }

  Future<void> _join(Desk desk) => _run(desk, () async {
    final entered = await desk.joinOrchestra(_code.text, _myName(desk), _section);
    if (mounted) await desk.openOrchestra(entered);
  });

  Future<void> _create(Desk desk) => _run(desk, () async {
    final name = _myName(desk), orchestra = _orchestra.text.trim();
    if (orchestra.isEmpty) throw Refused('needOrchestraName');
    final entered = await desk.account.create(orchestra, name);
    if (mounted) await desk.openOrchestra(entered);
  });

  Future<void> _signIn(Desk desk) => _run(desk, () async {
    _newAccount
        ? await desk.account.signUp(_email.text, _password.text, desk.device)
        : await desk.account.signIn(_email.text, _password.text);
    TextInput.finishAutofillContext();
    _password.clear();
  });

  Future<void> _deleteAccount(Desk desk) async {
    final password = await askPassword(context, title: desk.t('deleteAccount'), text: desk.t('deleteAccountConfirm'), yes: desk.t('deleteAccount'));
    if (password == null || !mounted) return;
    await _run(desk, () async {
      await desk.account.deleteAccount(password);
      desk.toast(desk.t('accountDeleted'));
    });
  }

  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    Widget label(String key) => Padding(
      padding: const EdgeInsets.only(top: 14, bottom: 6),
      child: Text(desk.t(key), style: const TextStyle(fontWeight: FontWeight.w500)),
    );
    Widget hint(String key) => Text(desk.t(key), style: TextStyle(color: muted));
    final error = _error == null
        ? const SizedBox(height: 16)
        : Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Semantics(liveRegion: true, child: Text(_error!, style: TextStyle(color: dangerText))),
          );
    Widget button(String key, VoidCallback run) => FilledButton(
      style: FilledButton.styleFrom(minimumSize: const Size(0, 50)),
      onPressed: _busy ? null : run,
      child: _busy ? const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2.5)) : Text(desk.t(key)),
    );
    Widget nameField() => TextField(
      controller: _name, maxLength: 60, textCapitalization: TextCapitalization.words, //
      autofillHints: const [AutofillHints.name], decoration: const InputDecoration(counterText: ''),
    );

    final member = [
      hint('memberHint'),
      label('yourName'),
      nameField(),
      label('inviteCode'),
      TextField(
        controller: _code, textDirection: TextDirection.ltr, autocorrect: false, enableSuggestions: false, //
        textCapitalization: TextCapitalization.characters,
        decoration: InputDecoration(
          suffixIcon: TextButton.icon(
            icon: const Icon(Icons.content_paste, size: 18),
            label: Text(desk.t('paste')),
            onPressed: () async {
              final code = Cloud.cleanCode((await Clipboard.getData(Clipboard.kTextPlain))?.text ?? ''); // also out of the whole message
              if (!mounted) return;
              code.length == 8 ? _code.text = groupedCode(code) : desk.toast(desk.t('nothingToPaste'));
            },
          ),
        ),
      ),
      label('section'),
      Choose(value: _section, options: sections, label: desk.t, onChanged: (s) => setState(() => _section = s)),
      error,
      button('join', () => _join(desk)),
    ];

    final signIn = [
      hint('maestroHint'),
      AutofillGroup(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            label('email'),
            TextField(
              controller: _email, textDirection: TextDirection.ltr, keyboardType: TextInputType.emailAddress, autocorrect: false, //
              autofillHints: const [AutofillHints.email], textInputAction: TextInputAction.next,
            ),
            label(_newAccount ? 'newPassword' : 'password'),
            TextField(
              controller: _password, textDirection: TextDirection.ltr, obscureText: !_showPassword, autocorrect: false, enableSuggestions: false, //
              autofillHints: [_newAccount ? AutofillHints.newPassword : AutofillHints.password],
              onSubmitted: (_) => _busy ? null : _signIn(desk),
              decoration: InputDecoration(
                suffixIcon: IconButton(
                  tooltip: desk.t('showPassword'),
                  icon: Icon(_showPassword ? Icons.visibility_off_outlined : Icons.visibility_outlined),
                  onPressed: () => setState(() => _showPassword = !_showPassword),
                ),
              ),
            ),
          ],
        ),
      ),
      error,
      button(_newAccount ? 'signUp' : 'signIn', () => _signIn(desk)),
      const SizedBox(height: 4),
      TextButton(
        onPressed: _busy
            ? null
            : () => setState(() {
                _newAccount = !_newAccount;
                _error = null;
              }),
        child: Text(desk.t(_newAccount ? 'haveAccount' : 'noAccount')),
      ),
      if (!_newAccount)
        TextButton(
          onPressed: _busy
              ? null
              : () => _run(desk, () async {
                  await desk.account.resetPassword(_email.text, desk.language);
                  desk.toast(desk.t('resetSent', {'email': _email.text.trim()}));
                }),
          child: Text(desk.t('forgotPassword')),
        ),
    ];

    final create = [
      Text(desk.t('createOrchestra'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
      const SizedBox(height: 6),
      hint('createHint'),
      label('yourName'),
      nameField(),
      label('orchestraName'),
      TextField(controller: _orchestra, maxLength: 80, decoration: const InputDecoration(counterText: '')),
      error,
      button('createOrchestra', () => _create(desk)),
      const Divider(height: 36),
      hint('signedInAs'),
      Text(desk.account.email ?? '', textDirection: TextDirection.ltr, style: const TextStyle(fontWeight: FontWeight.w600)),
      const SizedBox(height: 6),
      OutlinedButton(
        onPressed: _busy
            ? null
            : () async {
                if (await askYes(context, desk.t('signOutConfirm'), desk.t('signOut')) && mounted) {
                  setState(() {
                    desk.account.signOut();
                    _newAccount = false;
                    _error = null;
                  });
                }
              },
        child: Text(desk.t('signOut')),
      ),
      TextButton(
        style: TextButton.styleFrom(foregroundColor: dangerText),
        onPressed: _busy ? null : () => _deleteAccount(desk),
        child: Text(desk.t('deleteAccount')),
      ),
    ];

    return Scaffold(
      body: DecoratedBox(
        decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [ink, ink2])),
        child: SafeArea(
          child: Align(
            alignment: Alignment.topCenter,
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(16),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 560),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        IconButton(tooltip: desk.t(desk.unlocked ? 'myScores' : 'back'), color: Colors.white, onPressed: _busy ? null : desk.openMyScores, icon: const Icon(Icons.arrow_back)),
                        const SizedBox(width: 6),
                        Expanded(child: Text(desk.t('myOrchestra'), style: const TextStyle(color: Colors.white, fontSize: 25, fontWeight: FontWeight.w700))),
                        TextButton(
                          style: TextButton.styleFrom(foregroundColor: Colors.white),
                          onPressed: () => desk.setLanguage(desk.isArabic ? 'en' : 'ar'),
                          child: Text(desk.isArabic ? 'English' : 'العربية'),
                        ),
                      ],
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Text(desk.t('orchestraIntro'), style: const TextStyle(color: Colors.white70)),
                    ),
                    for (final orchestra in desk.orchestras)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Material(
                          borderRadius: BorderRadius.circular(14),
                          child: ListTile(
                            leading: Icon(Icons.groups_outlined, color: violet),
                            title: Text(orchestra.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                            trailing: FilledButton(onPressed: _busy ? null : () => desk.openOrchestra(orchestra), child: Text(desk.t('openOrchestra'))),
                          ),
                        ),
                      ),
                    Material(
                      borderRadius: BorderRadius.circular(16),
                      child: Padding(
                        padding: const EdgeInsets.all(20),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            SegmentedButton<bool>(
                              showSelectedIcon: false,
                              segments: [
                                ButtonSegment(value: false, label: Text(desk.t('iAmMember'))),
                                ButtonSegment(value: true, label: Text(desk.t('iAmMaestro'))),
                              ],
                              selected: {_maestro},
                              onSelectionChanged: _busy
                                  ? null
                                  : (now) => setState(() {
                                      _maestro = now.single;
                                      _error = null;
                                    }),
                            ),
                            const SizedBox(height: 16),
                            ...!_maestro ? member : desk.account.signedIn ? create : signIn,
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                    const PrivacyLink(),
                    const Align(child: Toasts()),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

String groupedCode(String code) => code.length == 8 ? '${code.substring(0, 4)}-${code.substring(4)}' : code;

/// Sends a piece of "My scores" to an orchestra; asks which if there are several.
Future<void> shareWithOrchestra(BuildContext context, Piece piece) async {
  final desk = DeskScope.of(context);
  if (desk.locked('shareToOrchestra')) return;
  final mine = desk.orchestras;
  if (mine.isEmpty) return desk.openOrchestras();
  final orchestra = mine.length == 1
      ? mine.single
      : await showDialog<Orchestra>(
          context: context,
          builder: (context) => SimpleDialog(
            title: Text(desk.t('shareToOrchestra')),
            children: [
              for (final o in mine) SimpleDialogOption(onPressed: () => Navigator.pop(context, o), child: Text(o.name)),
            ],
          ),
        );
  if (orchestra == null || !context.mounted) return;
  var marks = desk.marksOn(piece);
  if (marks.isNotEmpty) {
    final too = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        content: Text(desk.t('shareMarksToo', {'n': marks.length})),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: Text(desk.t('cancel'))),
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(desk.t('withoutMarks'))),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(desk.t('withMarks'))),
        ],
      ),
    );
    if (too == null) return;
    if (!too) marks = const [];
  }
  await desk.sharePiece(piece, orchestra, marks: marks);
}

/// Everyone in the orchestra. The maestro gives the chairs here.
class MembersPanel extends StatelessWidget {
  const MembersPanel({super.key});
  @override
  Widget build(BuildContext context) {
    final desk = DeskScope.of(context);
    final room = desk.cloudRoom!;
    final maestro = desk.who.isConductor;
    int order(Who who) => who.isConductor ? -1 : sections.indexOf(who.section) * 2 + (who.chair == 'leader' ? 0 : 1);
    final members = room.members
      ..sort((a, b) {
        final byChair = order(a.who).compareTo(order(b.who));
        return byChair != 0 ? byChair : a.who.name.compareTo(b.who.name);
      });
    final acks = desk.state.call?.acks ?? const [];
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Text(room.title, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700)),
        Text(desk.t('membersCount', {'n': members.length, 'online': members.where((m) => m.online).length}), style: TextStyle(color: muted)),
        const SizedBox(height: 6),
        for (final member in members)
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Semantics(
              label: member.online ? desk.t('onlineNow', {'n': 1}) : null,
              child: CircleAvatar(
                backgroundColor: violetSoft,
                child: Icon(member.who.isConductor ? Icons.star_outline : Icons.person_outline, color: member.online ? goText : muted),
              ),
            ),
            title: Text(
              [member.who.name, if (member.who.id == desk.who.id) '(${desk.t('you')})'].join(' '),
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            subtitle: Text([desk.roleText(member.who), if (member.founder) desk.t('founder')].join(' · ')),
            trailing: acks.contains(member.who.id)
                ? Text('✓ ${desk.t('gotIt')}', style: TextStyle(color: goText, fontWeight: FontWeight.w600))
                : _canEdit(desk, member)
                ? Icon(Icons.edit_outlined, color: muted)
                : null,
            onTap: _canEdit(desk, member) ? () => _editMember(context, desk, member) : null,
          ),
        const Divider(),
        Text(desk.t('inviteCode'), style: const TextStyle(fontWeight: FontWeight.w600)),
        Text(desk.t('inviteHint'), style: TextStyle(color: muted, fontSize: 13)),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          icon: const Icon(Icons.copy),
          onPressed: () {
            Clipboard.setData(ClipboardData(text: room.code));
            desk.toast(desk.t('copied'));
          },
          label: Text(groupedCode(room.code), textDirection: TextDirection.ltr, style: const TextStyle(fontSize: 20, letterSpacing: 2, fontWeight: FontWeight.w700)),
        ),
        const SizedBox(height: 8),
        Builder(
          builder: (button) => FilledButton.icon(
            icon: const Icon(Icons.person_add_alt),
            onPressed: () {
              final box = button.findRenderObject()! as RenderBox;
              SharePlus.instance.share(
                ShareParams(
                  text: desk.t('inviteText', {'name': room.title, 'code': groupedCode(room.code)}),
                  sharePositionOrigin: box.localToGlobal(Offset.zero) & box.size,
                ),
              );
            },
            label: Text(desk.t('invite')),
          ),
        ),
        if (maestro)
          TextButton(
            onPressed: () async {
              if (await askYes(context, desk.t('renewCodeConfirm'), desk.t('renewCode'))) await desk.renewCode();
            },
            child: Text(desk.t('renewCode')),
          ),
        const Divider(),
        TextButton(
          style: TextButton.styleFrom(foregroundColor: dangerText),
          onPressed: () async {
            final what = room.isFounder ? 'deleteOrchestra' : 'leaveOrchestra';
            if (await askYes(context, desk.t('${what}Confirm', {'name': room.title}), desk.t(what))) await desk.leaveOrchestra();
          },
          child: Text(desk.t(room.isFounder ? 'deleteOrchestra' : 'leaveOrchestra')),
        ),
      ],
    );
  }

  /// The maestro seats everyone; a member changes the own name and section.
  static bool _canEdit(Desk desk, Member member) => desk.who.isConductor && !member.founder || member.who.id == desk.who.id;
}

Future<void> _editMember(BuildContext context, Desk desk, Member member) async {
  final me = member.who.id == desk.who.id;
  final seats = desk.who.isConductor && !member.founder; // may give the chair
  final name = TextEditingController(text: member.who.name);
  var chair = member.who.chair;
  var section = sections.contains(member.who.section) ? member.who.section : sections.first;
  await showDialog<void>(
    context: context,
    builder: (context) => StatefulBuilder(
      builder: (context, setState) {
        Widget label(String key) => Padding(
          padding: const EdgeInsets.only(top: 14, bottom: 6),
          child: Text(desk.t(key), style: const TextStyle(fontWeight: FontWeight.w500)),
        );
        return AlertDialog(
          title: Text(member.who.name),
          insetPadding: const EdgeInsets.all(16),
          content: SizedBox(
            width: 460,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (me) ...[label('yourName'), TextField(controller: name, maxLength: 60, decoration: const InputDecoration(counterText: ''))],
                  if (seats) ...[
                    label('chair'),
                    Choose(value: chair, options: const ['conductor', 'leader', 'player'], label: desk.t, onChanged: (c) => setState(() => chair = c)),
                  ],
                  if (chair != 'conductor' && (seats || chair == 'player')) ...[
                    label('section'),
                    Choose(value: section, options: sections, label: desk.t, onChanged: (s) => setState(() => section = s)),
                  ],
                  if (seats && !me) ...[
                    const SizedBox(height: 18),
                    TextButton(
                      style: TextButton.styleFrom(foregroundColor: dangerText),
                      onPressed: () async {
                        if (!await askYes(context, desk.t('removeMemberConfirm', {'name': member.who.name}), desk.t('remove'))) return;
                        if (context.mounted) Navigator.pop(context);
                        await desk.removeMember(member.who.id);
                      },
                      child: Text(desk.t('removeMember')),
                    ),
                  ],
                ],
              ),
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context), child: Text(desk.t('cancel'))),
            FilledButton(
              onPressed: () async {
                final text = name.text.trim();
                if (text.isEmpty) return;
                Navigator.pop(context);
                await desk.setMember(
                  member.who.id,
                  name: text == member.who.name ? null : text,
                  chair: chair == member.who.chair ? null : chair,
                  section: chair == 'conductor' || section == member.who.section ? null : section,
                );
              },
              child: Text(desk.t('save')),
            ),
          ],
        );
      },
    ),
  );
}
