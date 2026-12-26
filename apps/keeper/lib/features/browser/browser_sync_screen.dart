import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';

class BrowserSyncScreen extends StatelessWidget {
  const BrowserSyncScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final profiles = controller.snapshot.profiles;
    final issueCount = profiles.fold<int>(
      0,
      (sum, profile) => sum + profile.issues.length,
    );
    return Scaffold(
      appBar: AppBar(title: const Text('Browser sync')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            PageHeading(
              title: 'Browser sync',
              subtitle:
                  'Pair Chrome profiles, review selected roots, and resolve reconciliation issues without losing either version.',
            ),
            const SizedBox(height: 24),
            SettingsCard(
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(
                      Icons.desktop_windows_outlined,
                      color: Theme.of(context).colorScheme.primary,
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Chrome sync is managed by the desktop extension',
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          const SizedBox(height: 6),
                          Text(
                            'This app shows the same synced library and profile diagnostics. Pair, select roots, reconcile, or revoke in the extension itself—never with a second token or a duplicated browser sync engine.',
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(
                                  color: Theme.of(
                                    context,
                                  ).colorScheme.onSurfaceVariant,
                                ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 24),
            if (issueCount > 0) ...[
              StatusPill(
                label:
                    '$issueCount ${issueCount == 1 ? 'issue needs' : 'issues need'} attention',
                icon: Icons.warning_amber_outlined,
                color: Theme.of(context).colorScheme.error,
              ),
              const SizedBox(height: 16),
            ],
            if (profiles.isEmpty)
              const KeeperEmptyState(
                icon: Icons.sync_outlined,
                title: 'No browser profiles',
                message:
                    'Open the Keeper extension in desktop Chrome and choose Set up Keeper. Approve its limited device key in your TwoDB hub, then select roots for two-way sync.',
              )
            else
              for (final profile in profiles) ...[
                _ProfileCard(profile: profile),
                const SizedBox(height: 16),
              ],
          ],
        ),
      ),
    );
  }
}

class _ProfileCard extends StatelessWidget {
  const _ProfileCard({required this.profile});
  final BrowserProfile profile;
  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CircleAvatar(
                  backgroundColor: Theme.of(
                    context,
                  ).colorScheme.primaryContainer,
                  child: Icon(
                    profile.paired ? Icons.language : Icons.link_off,
                    color: Theme.of(context).colorScheme.onPrimaryContainer,
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        profile.name,
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                      const SizedBox(height: 6),
                      Text(
                        profile.paired
                            ? 'Paired · ${profile.trackedNodes} tracked nodes'
                            : 'Pairing incomplete or revoked',
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: Theme.of(context).colorScheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Tooltip(
                  message: 'Manage this profile in the Keeper Chrome extension',
                  child: Icon(
                    Icons.open_in_new,
                    size: 20,
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 20),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                StatusPill(
                  label: 'Last sync ${formatRelative(profile.lastSync)}',
                  icon: Icons.schedule_outlined,
                ),
                StatusPill(
                  label: '${profile.pending} pending',
                  icon: Icons.cloud_upload_outlined,
                ),
                StatusPill(
                  label: '${profile.issues.length} issues',
                  icon: profile.issues.isEmpty
                      ? Icons.check_circle_outline
                      : Icons.warning_amber_outlined,
                  color: profile.issues.isEmpty
                      ? null
                      : Theme.of(context).colorScheme.error,
                ),
              ],
            ),
            const SizedBox(height: 20),
            Text(
              'Selected roots',
              style: Theme.of(context).textTheme.labelLarge,
            ),
            const SizedBox(height: 10),
            if (profile.roots.isEmpty)
              const Text('No roots selected.')
            else
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final root in profile.roots)
                    Chip(
                      avatar: const Icon(Icons.folder_outlined, size: 18),
                      label: Text(root),
                    ),
                ],
              ),
            if (profile.lastError != null) ...[
              const SizedBox(height: 16),
              Text(
                profile.lastError!,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: Theme.of(context).colorScheme.error,
                ),
              ),
            ],
            for (final issue in profile.issues) ...[
              const Divider(height: 32),
              _Issue(issue: issue),
            ],
          ],
        ),
      ),
    );
  }
}

class _Issue extends StatelessWidget {
  const _Issue({required this.issue});
  final BrowserIssue issue;
  @override
  Widget build(BuildContext context) {
    final controller = context.read<KeeperController>();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              Icons.warning_amber_outlined,
              color: Theme.of(context).colorScheme.error,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    issue.title,
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 6),
                  Text(
                    issue.message,
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
                ],
              ),
            ),
          ],
        ),
        if (issue.conflict &&
            issue.localVersion != null &&
            issue.browserVersion != null) ...[
          const SizedBox(height: 16),
          LayoutBuilder(
            builder: (context, constraints) {
              if (constraints.maxWidth < 520) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _VersionCard(
                      title: 'Keeper version',
                      value: issue.localVersion!,
                      icon: Icons.bookmark_outline,
                    ),
                    const SizedBox(height: 12),
                    _VersionCard(
                      title: 'Chrome version',
                      value: issue.browserVersion!,
                      icon: Icons.language,
                    ),
                  ],
                );
              }
              return Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: _VersionCard(
                      title: 'Keeper version',
                      value: issue.localVersion!,
                      icon: Icons.bookmark_outline,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _VersionCard(
                      title: 'Chrome version',
                      value: issue.browserVersion!,
                      icon: Icons.language,
                    ),
                  ),
                ],
              );
            },
          ),
          const SizedBox(height: 12),
          Text(
            'Review both retained versions in the Keeper Chrome extension before choosing a destructive reconciliation action. Mobile does not apply browser conflict choices.',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
          if (!controller.isPreview) ...[
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton.icon(
                onPressed: () => runKeeperAction(
                  context,
                  context.read<KeeperController>(),
                  (c) => c.action((r) => r.retryBrowserIssue(issue.id)),
                  success:
                      'The browser issue was requeued for reconciliation in Chrome.',
                ),
                icon: const Icon(Icons.refresh),
                label: const Text('Retry in Chrome'),
              ),
            ),
          ],
        ],
      ],
    );
  }
}

class _VersionCard extends StatelessWidget {
  const _VersionCard({
    required this.title,
    required this.value,
    required this.icon,
  });
  final String title;
  final String value;
  final IconData icon;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: Theme.of(context).colorScheme.surfaceContainerLow,
      borderRadius: BorderRadius.circular(12),
      border: Border.all(color: Theme.of(context).colorScheme.outlineVariant),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(icon, size: 18),
            const SizedBox(width: 8),
            Expanded(
              child: Text(title, style: Theme.of(context).textTheme.labelLarge),
            ),
          ],
        ),
        const SizedBox(height: 8),
        SelectableText(value),
      ],
    ),
  );
}
