import 'dart:async';

import 'package:flutter/material.dart' hide ConnectionState;
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import '../../workspace_session.dart';
import '../quick_add/quick_add_screen.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final summary = controller.summary;
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            const PageHeading(
              title: 'Settings',
              subtitle:
                  'Connection, local delivery, cache, and recovery—without hiding the difference between them.',
            ),
            const SizedBox(height: 24),
            SettingsCard(
              children: [
                const SectionLabel('Workspace and connection'),
                const SizedBox(height: 16),
                _InfoRow(
                  label: 'Status',
                  value: _connectionLabel(summary.connection),
                  icon: summary.connection == ConnectionState.connected
                      ? Icons.cloud_done_outlined
                      : summary.connection == ConnectionState.preview
                      ? Icons.science_outlined
                      : Icons.cloud_off_outlined,
                ),
                _InfoRow(
                  label: 'Server',
                  value: summary.server ?? 'Not configured',
                  icon: Icons.dns_outlined,
                ),
                _InfoRow(
                  label: 'Workspace',
                  value: summary.workspace ?? 'Not paired',
                  icon: Icons.workspaces_outlined,
                ),
                _InfoRow(
                  label: 'Last sync',
                  value: formatRelative(summary.lastSync),
                  icon: Icons.schedule_outlined,
                ),
                _InfoRow(
                  label: 'Contract',
                  value: summary.contractVersion,
                  icon: Icons.verified_outlined,
                ),
                if (summary.message != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(
                      summary.message!,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: [
                    FilledButton.tonalIcon(
                      onPressed: summary.connection == ConnectionState.preview
                          ? null
                          : () => runKeeperAction(
                              context,
                              controller,
                              (c) => c.action((r) => r.syncNow()),
                              success:
                                  'Native sync finished. Pending and metadata states remain separate.',
                            ),
                      icon: const Icon(Icons.sync),
                      label: const Text('Sync now'),
                    ),
                    if (summary.connection != ConnectionState.preview) ...[
                      OutlinedButton.icon(
                        onPressed: () => showDialog<void>(
                          context: context,
                          builder: (_) => ChangeNotifierProvider.value(
                            value: controller,
                            child: const _WorkspacesDialog(),
                          ),
                        ),
                        icon: const Icon(Icons.workspaces_outlined),
                        label: const Text('Saved workspaces'),
                      ),
                      OutlinedButton.icon(
                        onPressed: () async {
                          final confirmed = await confirmKeeperAction(
                            context,
                            title: 'Sign out of this workspace?',
                            message:
                                'Keeper checks for unsent edits, uploads, and shared drafts first. If any remain, sign-out is refused and nothing is removed. A synced local library is deleted from this device.',
                            confirmLabel: 'Check and sign out',
                            destructive: true,
                          );
                          if (confirmed && context.mounted) {
                            await runKeeperAction(
                              context,
                              controller,
                              (c) => c.signOut(),
                            );
                          }
                        },
                        icon: const Icon(Icons.logout),
                        label: const Text('Sign out'),
                      ),
                    ],
                  ],
                ),
              ],
            ),
            const SizedBox(height: 20),
            _PendingCard(summary: summary),
            const SizedBox(height: 20),
            SettingsCard(
              children: [
                const SectionLabel('Asset cache'),
                const SizedBox(height: 10),
                Text(
                  '${formatBytes(summary.cacheBytes)} used for fetched favicons and Open Graph images.',
                  style: Theme.of(context).textTheme.bodyLarge,
                ),
                const SizedBox(height: 8),
                Text(
                  'Remote assets are fetched on demand. Clearing cached bytes never deletes bookmark titles, notes, tags, boards, or pins. Unsent content is not evicted.',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: 16),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      final confirmed = await confirmKeeperAction(
                        context,
                        title: 'Clear remote asset cache?',
                        message:
                            'Only cached remote image bytes are removed. Your library and unsent changes stay intact.',
                        confirmLabel: 'Clear cache',
                      );
                      if (confirmed && context.mounted)
                        runKeeperAction(
                          context,
                          controller,
                          (c) => c.action((r) => r.clearAssetCache()),
                          success:
                              'Remote asset cache cleared. Text and unsent changes were retained.',
                        );
                    },
                    icon: const Icon(Icons.cleaning_services_outlined),
                    label: const Text('Clear cached assets'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 20),
            SettingsCard(
              children: [
                const SectionLabel('Offline and privacy'),
                const SizedBox(height: 16),
                const _InfoRow(
                  label: 'Library',
                  value:
                      'Private bookmarks and all metadata stay local in the native encrypted replica.',
                  icon: Icons.lock_outline,
                ),
                const _InfoRow(
                  label: 'Boards',
                  value:
                      'Only visible board rows are kept; access revocation removes their local content.',
                  icon: Icons.group_outlined,
                ),
                const _InfoRow(
                  label: 'Metadata',
                  value:
                      'Link resolution and asset state are independent from synced row delivery.',
                  icon: Icons.manage_search,
                ),
                const _InfoRow(
                  label: 'Import/export',
                  value:
                      'Use the Keeper web app for portable Netscape HTML and Keeper JSON. Native settings do not claim a local file was exported.',
                  icon: Icons.import_export,
                ),
                if (summary.connection == ConnectionState.preview)
                  const _InfoRow(
                    label: 'Preview',
                    value:
                        'The opt-in preview repository is volatile and never communicates with a hub.',
                    icon: Icons.science_outlined,
                  ),
              ],
            ),
            if (controller.error != null) ...[
              const SizedBox(height: 20),
              Card(
                color: Theme.of(context).colorScheme.errorContainer,
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Latest error',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      const SizedBox(height: 8),
                      Text(errorMessage(controller.error!)),
                      const SizedBox(height: 12),
                      Text(
                        'Network errors do not sign you out. Authorization denials do not erase your local session or data.',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  String _connectionLabel(ConnectionState state) => switch (state) {
    ConnectionState.connecting => 'Connecting',
    ConnectionState.connected => 'Connected',
    ConnectionState.offline => 'Offline · local edits available',
    ConnectionState.unpaired => 'Pairing required',
    ConnectionState.unavailable => 'Native client unavailable',
    ConnectionState.incompatible => 'Update needed · unsent edits retained',
    ConnectionState.preview => 'Volatile UI preview',
  };
}

class _WorkspacesDialog extends StatefulWidget {
  const _WorkspacesDialog();
  @override
  State<_WorkspacesDialog> createState() => _WorkspacesDialogState();
}

class _WorkspacesDialogState extends State<_WorkspacesDialog> {
  Future<(WorkspaceSession, List<SavedWorkspace>)>? _load;
  String? _switching;

  @override
  void initState() {
    super.initState();
    _load = _read();
  }

  Future<(WorkspaceSession, List<SavedWorkspace>)> _read() async {
    final session = await context.read<KeeperController>().workspaceSession();
    return (session, await session.listWorkspaces());
  }

  Future<void> _open(SavedWorkspace workspace) async {
    setState(() => _switching = workspace.id);
    try {
      await context.read<KeeperController>().selectWorkspace(workspace.id);
      if (mounted) Navigator.pop(context);
    } on Object catch (error) {
      if (mounted) showError(context, error);
    } finally {
      if (mounted) setState(() => _switching = null);
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Saved workspaces'),
    content: SizedBox(
      width: 500,
      child: FutureBuilder<(WorkspaceSession, List<SavedWorkspace>)>(
        future: _load,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return Text(
              errorMessage(snapshot.error!),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            );
          }
          if (!snapshot.hasData) {
            return const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            );
          }
          final workspaces = snapshot.data!.$2;
          if (workspaces.isEmpty) {
            return const Text(
              'No saved workspaces. Pair this device from the connection screen.',
            );
          }
          return SingleChildScrollView(
            child: RadioGroup<String>(
              groupValue: workspaces.where((row) => row.active).firstOrNull?.id,
              onChanged: (id) {
                if (id == null || _switching != null) return;
                final workspace = workspaces.firstWhere((row) => row.id == id);
                if (!workspace.active) unawaited(_open(workspace));
              },
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  for (final workspace in workspaces)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: RadioListTile<String>(
                        value: workspace.id,
                        enabled: _switching == null,
                        title: Text(workspace.workspace),
                        subtitle: Text(
                          '${workspace.server}\n${workspace.active ? 'Open now' : 'Available on this device'}',
                        ),
                        secondary: _switching == workspace.id
                            ? const SizedBox.square(
                                dimension: 22,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : null,
                      ),
                    ),
                ],
              ),
            ),
          );
        },
      ),
    ),
    actions: [
      TextButton(
        onPressed: _switching == null ? () => Navigator.pop(context) : null,
        child: const Text('Close'),
      ),
    ],
  );
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({
    required this.label,
    required this.value,
    required this.icon,
  });
  final String label;
  final String value;
  final IconData icon;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(
          icon,
          size: 21,
          color: Theme.of(context).colorScheme.onSurfaceVariant,
        ),
        const SizedBox(width: 12),
        SizedBox(
          width: 88,
          child: Text(
            label,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
        ),
        Expanded(
          child: Text(value, style: Theme.of(context).textTheme.bodyMedium),
        ),
      ],
    ),
  );
}

class _PendingCard extends StatelessWidget {
  const _PendingCard({required this.summary});
  final SyncSummary summary;
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final pending = controller.snapshot.pending;
    return SettingsCard(
      children: [
        SectionLabel(
          'Pending changes and recovery',
          trailing: StatusPill(
            label:
                '${pending.length} ${pending.length == 1 ? 'item' : 'items'}',
            icon: Icons.schedule_outlined,
          ),
        ),
        const SizedBox(height: 10),
        Text(
          'Local pending means the native encrypted row and ordinary TwoDB outbox are durable. It does not mean the hub, link resolver, or Chrome has accepted it.',
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        ),
        if (summary.connection == ConnectionState.preview) ...[
          const SizedBox(height: 12),
          Text(
            'Preview entries demonstrate presentation only; they are not real durable outbox rows.',
            style: Theme.of(context).textTheme.labelMedium,
          ),
        ],
        if (pending.isNotEmpty) ...[
          const SizedBox(height: 12),
          for (final item in pending) ...[
            const Divider(),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              item.title,
                              style: Theme.of(context).textTheme.titleSmall,
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${_kindLabel(item.kind)} · ${formatRelative(item.createdAt)}${item.attempts > 0 ? ' · ${item.attempts} attempts' : ''}',
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  if (item.error != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      item.error!,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ],
                  if (!item.workspaceBound) ...[
                    const SizedBox(height: 8),
                    const StatusPill(
                      label: 'Unpaired draft · not bound to a workspace',
                      icon: Icons.link_off,
                    ),
                  ],
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      if (item.draft case final draft?)
                        FilledButton.tonalIcon(
                          onPressed: () => showQuickAdd(context, draft: draft),
                          icon: const Icon(Icons.rate_review_outlined),
                          label: const Text('Review and save'),
                        )
                      else if (!item.canDismiss)
                        OutlinedButton.icon(
                          onPressed: () => runKeeperAction(
                            context,
                            controller,
                            (c) => c.action((r) => r.retryPending(item.id)),
                            success: 'The encrypted outbox was asked to sync.',
                          ),
                          icon: const Icon(Icons.sync),
                          label: const Text('Sync now'),
                        ),
                      if (item.draft != null || item.canDismiss)
                        TextButton.icon(
                          onPressed: () async {
                            final draft = item.draft;
                            final confirmed = await confirmKeeperAction(
                              context,
                              title: draft != null
                                  ? 'Discard this shared draft?'
                                  : 'Dismiss this refused edit?',
                              message: draft != null
                                  ? 'The encrypted shared draft is deleted. It has not created a bookmark or pin yet.'
                                  : 'The hub already refused and undid this edit. Dismissing its diagnostic does not delete synced content or other pending changes.',
                              confirmLabel: draft != null
                                  ? 'Discard draft'
                                  : 'Dismiss diagnostic',
                              destructive: true,
                            );
                            if (confirmed && context.mounted) {
                              await runKeeperAction(
                                context,
                                controller,
                                (c) => c.action(
                                  (r) => draft != null
                                      ? r.discardIntake(draft.id)
                                      : r.discardPending(item.id),
                                ),
                                success: draft != null
                                    ? 'Shared draft discarded.'
                                    : 'Refused edit dismissed.',
                              );
                            }
                          },
                          icon: const Icon(Icons.delete_outline),
                          label: Text(
                            item.draft != null ? 'Discard draft' : 'Dismiss',
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ] else ...[
          const SizedBox(height: 16),
          const StatusPill(
            label: 'No pending changes or recovery items',
            icon: Icons.check_circle_outline,
          ),
        ],
      ],
    );
  }

  String _kindLabel(PendingKind kind) => switch (kind) {
    PendingKind.bookmark => 'Bookmark',
    PendingKind.pin => 'Board pin',
    PendingKind.edit => 'Edit',
    PendingKind.shareDraft => 'Shared draft',
    PendingKind.browser => 'Browser change',
  };
}
