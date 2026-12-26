import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../widgets.dart';
import '../../workspace_session.dart';

Future<void> showWorkspaceConnection(BuildContext context) async {
  await showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => ChangeNotifierProvider.value(
      value: context.read<KeeperController>(),
      child: const _ConnectionDialog(),
    ),
  );
}

class _ConnectionDialog extends StatefulWidget {
  const _ConnectionDialog();
  @override
  State<_ConnectionDialog> createState() => _ConnectionDialogState();
}

class _ConnectionDialogState extends State<_ConnectionDialog> {
  final _server = TextEditingController(text: 'https://app.twodb.io');
  final _device = TextEditingController();
  WorkspaceSession? _session;
  bool _busy = false;
  String? _error;
  String? _code;
  Timer? _polling;
  StreamSubscription<String>? _signInSubscription;
  bool _closing = false;

  @override
  void initState() {
    super.initState();
    _signInSubscription = context.read<KeeperController>().signInLinks.listen((
      link,
    ) async {
      if (_closing || _session == null || _code != null) return;
      setState(() {
        _busy = true;
        _error = null;
      });
      try {
        await _session!.finishSignIn(link);
        if (mounted) await context.read<KeeperController>().finishConnection();
        if (mounted) Navigator.pop(context);
      } on Object catch (error) {
        if (mounted) setState(() => _error = errorMessage(error));
      } finally {
        if (mounted) setState(() => _busy = false);
      }
    });
  }

  @override
  void dispose() {
    _closing = true;
    _polling?.cancel();
    unawaited(_signInSubscription?.cancel());
    final session = _session;
    if (session != null) {
      unawaited(session.cancelPairing().catchError((_) {}));
    }
    _server.dispose();
    _device.dispose();
    super.dispose();
  }

  Future<void> _prepare() async {
    final controller = context.read<KeeperController>();
    _session ??= await controller.beginConnection();
    if (_device.text.trim().isEmpty) {
      _device.text = defaultTargetPlatform == TargetPlatform.macOS
          ? 'Keeper for Mac'
          : 'Keeper for Android';
    }
  }

  Future<void> _signIn() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _prepare();
      await _session!.startSignIn(_server.text, _device.text);
      if (!mounted) return;
      if (mounted)
        setState(
          () => _error =
              'Approve Keeper in your browser. This dialog completes automatically when the signed-in link returns.',
        );
    } on Object catch (error) {
      if (mounted) setState(() => _error = errorMessage(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pair() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _prepare();
      final code = await _session!.startPairing(_server.text, _device.text);
      if (!mounted) return;
      setState(() => _code = code);
      _polling?.cancel();
      _pollPairing();
    } on Object catch (error) {
      if (mounted) setState(() => _error = errorMessage(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _pollPairing() {
    _polling?.cancel();
    _polling = Timer.periodic(const Duration(seconds: 2), (_) {
      if (!mounted || _busy || _closing || _code == null) return;
      unawaited(_check());
    });
    unawaited(_check());
  }

  Future<void> _check() async {
    final code = _code;
    if (code == null || _busy || _closing) return;
    try {
      final done = await _session!.waitForPairing(code);
      if (done == null || !mounted) {
        setState(() => _busy = false);
        return;
      }
      _polling?.cancel();

      if (mounted) await context.read<KeeperController>().finishConnection();
      if (mounted) Navigator.pop(context);
    } on Object catch (error) {
      _polling?.cancel();

      if (mounted) setState(() => _error = errorMessage(error));
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Connect Keeper to your workspace'),
    content: SizedBox(
      width: 500,
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Use the same TwoDB account as your web library. Your first sync needs a connection; afterwards bookmarks and boards open offline.',
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 20),
            TextField(
              controller: _server,
              enabled: _code == null,
              keyboardType: TextInputType.url,
              decoration: const InputDecoration(
                labelText: 'Hub address',
                hintText: 'https://app.twodb.io',
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _device,
              enabled: _code == null,
              decoration: const InputDecoration(labelText: 'This device'),
            ),
            if (_code != null) ...[
              const SizedBox(height: 20),
              Text(
                'Approve this device in TwoDB',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 10),
              SelectableText(
                _code!,
                textAlign: TextAlign.center,
                style: Theme.of(
                  context,
                ).textTheme.headlineMedium?.copyWith(letterSpacing: 5),
              ),
              const SizedBox(height: 10),
              const Text(
                'Open your hub → account → devices, check this code, and approve Keeper. The app checks automatically.',
              ),
              const SizedBox(height: 8),
              const Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                  SizedBox(width: 10),
                  Text('Waiting for approval…'),
                ],
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 16),
              Text(
                _error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ],
            const SizedBox(height: 20),
            if (_code == null) ...[
              FilledButton.icon(
                onPressed: _busy ? null : _signIn,
                icon: const Icon(Icons.open_in_browser),
                label: const Text('Sign in with browser'),
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _busy ? null : _pair,
                icon: const Icon(Icons.phonelink_lock_outlined),
                label: const Text('Pair with a short code'),
              ),
            ],
          ],
        ),
      ),
    ),
    actions: [
      TextButton(
        onPressed: _busy
            ? null
            : () {
                _polling?.cancel();
                Navigator.pop(context);
              },
        child: const Text('Not now'),
      ),
    ],
  );
}
