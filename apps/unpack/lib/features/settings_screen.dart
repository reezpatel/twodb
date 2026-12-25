// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import 'items/item_details_screen.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});
  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  List<InventoryItem> _archived = const [];
  List<InventoryLocation> _archivedLocations = const [];
  bool _loading = false;

  Future<void> _loadArchived() async {
    setState(() => _loading = true);
    final repository = context.read<InventoryController>().repository;
    final items = await repository.items(archived: true);
    final locations = await repository.locations(archived: true);
    if (mounted) setState(() { _archived = items; _archivedLocations = locations; _loading = false; });
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<InventoryController>();
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(controller.isDemo ? 'Explicit demo repository' : 'Rust offline workspace', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          Text('Server: ${controller.summary.server ?? 'not signed in'}'),
          Text('Contract: ${controller.summary.contractVersion}'),
          Text(controller.summary.unsent ? 'Edits pending sync' : 'No local edit backlog reported'),
          Text('${controller.summary.filesWaiting} pending files · ${controller.summary.filesFailed} failed'),
          if (controller.summary.problem != null) Text('Sync problem: ${controller.summary.problem}'),
          if (controller.summary.lastSync != null) Text('Last sync: ${DateTime.fromMillisecondsSinceEpoch(controller.summary.lastSync!)}'),
        ]))),
        const SizedBox(height: 12),
        if (!controller.isDemo && controller.summary.homes.length > 1) ...[
          const Text('Workspaces on this phone', style: TextStyle(fontWeight: FontWeight.bold)),
          for (final home in controller.summary.homes) ListTile(leading: const Icon(Icons.workspaces_outlined), title: Text(home['workspace'] as String? ?? 'Workspace'), subtitle: Text(home['server'] as String? ?? ''), onTap: () => _chooseWorkspace(home['id'] as String? ?? '')),
        ],
        const SizedBox(height: 12),
        if (!controller.isDemo) FilledButton.icon(onPressed: controller.summary.running ? null : () => _sync(), icon: const Icon(Icons.sync), label: const Text('Sync now')),
        const SizedBox(height: 12),
        OutlinedButton.icon(onPressed: _loadArchived, icon: const Icon(Icons.archive_outlined), label: const Text('Archived items and locations')),
        if (_loading) const LinearProgressIndicator(),
        for (final item in _archived) ListTile(leading: const Icon(Icons.inventory_2_outlined), title: Text(item.name), subtitle: const Text('Archived item'), trailing: TextButton(onPressed: () => _restore(item), child: const Text('Restore')), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ItemDetailsScreen(itemId: item.id)))),
        for (final location in _archivedLocations) ListTile(leading: const Icon(Icons.place_outlined), title: Text(location.name), subtitle: const Text('Archived location'), trailing: TextButton(onPressed: () => _restoreLocation(location), child: const Text('Restore'))),
        const Divider(height: 32),
        const Text('Storage and privacy', style: TextStyle(fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        Text(controller.isDemo ? 'Demo rows and images disappear when the app closes. Nothing here proves offline persistence.' : 'Inventory, outbox and pending photos are owned by Rust. The database and durable files are encrypted. Device keys use Android Keystore.'),
        const SizedBox(height: 8),
        const Text('Decrypted image cache files are temporary and excluded from backup. Clearing the app cache removes them; they are not the durable photo store.'),
        if (!controller.isDemo) ...[
          const SizedBox(height: 24),
          OutlinedButton.icon(style: OutlinedButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error), onPressed: _signOut, icon: const Icon(Icons.logout), label: const Text('Sign out and remove workspace data')),
        ],
      ]),
    );
  }

  Future<void> _chooseWorkspace(String id) async {
    try {
      final controller = context.read<InventoryController>();
      await controller.action(() => controller.repository.chooseWorkspace(id));
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _sync() async {
    try {
      final controller = context.read<InventoryController>();
      await controller.action(() => controller.repository.syncNow());
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Sync finished')));
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _restore(InventoryItem item) async {
    final controller = context.read<InventoryController>();
    await controller.action(() => controller.repository.archiveItem(item, false));
    await _loadArchived();
  }

  Future<void> _restoreLocation(InventoryLocation location) async {
    final controller = context.read<InventoryController>();
    try {
      await controller.action(() => controller.repository.archiveLocation(location, false));
      await _loadArchived();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _signOut() async {
    final controller = context.read<InventoryController>();
    var loseUnsent = false;
    final confirmed = await showDialog<bool>(context: context, builder: (context) => StatefulBuilder(builder: (context, setState) => AlertDialog(
      title: const Text('Sign out?'),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('This closes watchers and removes local encrypted inventory, files and keys.'),
        if (controller.summary.unsent || controller.summary.filesWaiting > 0) ...[
          const SizedBox(height: 12),
          const Text('There are unsent changes. Keep them unless you deliberately discard them.'),
          CheckboxListTile(value: loseUnsent, onChanged: (v) => setState(() => loseUnsent = v ?? false), title: const Text('Discard unsent edits and pending photos')),
        ],
      ]),
      actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Sign out'))],
    )));
    if (confirmed != true || !mounted) return;
    try {
      await controller.signOut(loseUnsent: loseUnsent);
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }
}

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});
  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _server = TextEditingController(text: 'https://');
  bool _working = false;
  PairingCode? _pairing;
  String? _problem;
  InventoryController? _controller;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _controller = context.read<InventoryController>();
  }

  @override
  void dispose() {
    _controller?.cancelPairing().catchError((_) {});
    _server.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Connect Unpack')),
        body: ListView(padding: const EdgeInsets.all(24), children: [
          const Icon(Icons.inventory_2_outlined, size: 72),
          const SizedBox(height: 20),
          Text('Your inventory, available offline', style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 12),
          const Text('Use the system browser, or approve a short-lived code in your signed-in TwoDB hub. The server decides which workspaces this device may access.'),
          const SizedBox(height: 24),
          TextField(controller: _server, enabled: _pairing == null, keyboardType: TextInputType.url, autocorrect: false, decoration: const InputDecoration(labelText: 'TwoDB server address')),
          const SizedBox(height: 16),
          if (_pairing == null) ...[
            FilledButton.icon(onPressed: _working ? null : _signIn, icon: const Icon(Icons.open_in_browser), label: const Text('Sign in with browser')),
            const SizedBox(height: 8),
            OutlinedButton.icon(onPressed: _working ? null : _pair, icon: const Icon(Icons.pin_outlined), label: const Text('Use a code instead')),
          ] else ...[
            const Text('In your signed-in TwoDB hub, open Account → Sign in a device. Choose the workspace for this phone, then approve:'),
            const SizedBox(height: 16),
            Semantics(label: 'Pairing code ${_pairing!.code}', child: ExcludeSemantics(child: SelectableText(_pairing!.code, textAlign: TextAlign.center, style: Theme.of(context).textTheme.displaySmall?.copyWith(letterSpacing: 3)))),
            const SizedBox(height: 12),
            const Row(children: [SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)), SizedBox(width: 12), Expanded(child: Text('Waiting for approval. Only approve a code shown on your own device.'))]),
            const SizedBox(height: 16),
            OutlinedButton(onPressed: _working ? null : _cancel, child: const Text('Cancel')),
          ],
          if (_problem != null) ...[const SizedBox(height: 16), Text(_problem!, style: TextStyle(color: Theme.of(context).colorScheme.error))],
          if (context.watch<InventoryController>().error != null) ...[const SizedBox(height: 16), Text(errorMessage(context.read<InventoryController>().error!))],
        ]),
      );

  Future<void> _signIn() async {
    setState(() { _working = true; _problem = null; });
    try {
      await context.read<InventoryController>().signIn(_server.text);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  Future<void> _pair() async {
    setState(() { _working = true; _problem = null; });
    try {
      final pairing = await context.read<InventoryController>().pairWithCode(_server.text);
      if (!mounted) return;
      setState(() { _pairing = pairing; _working = false; });
      await context.read<InventoryController>().waitForPairing(pairing);
    } catch (e) {
      if (mounted && context.read<InventoryController>().needsSignIn) setState(() { _problem = errorMessage(e); _pairing = null; });
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  Future<void> _cancel() async {
    setState(() { _working = true; _pairing = null; });
    await context.read<InventoryController>().cancelPairing().catchError((_) {});
    if (mounted) setState(() => _working = false);
  }
}
