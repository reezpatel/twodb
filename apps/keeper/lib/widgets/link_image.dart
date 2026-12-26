import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../app_state.dart';

/// Displays only bytes from the native, workspace-bound encrypted cache.
/// Signed URLs and arbitrary remote image URLs never enter the widget tree.
class KeeperLinkImage extends StatefulWidget {
  const KeeperLinkImage({
    super.key,
    required this.targetId,
    this.image = false,
    this.available = true,
    this.compact = false,
  });
  final String targetId;
  final bool image;
  final bool available;
  final bool compact;

  @override
  State<KeeperLinkImage> createState() => _KeeperLinkImageState();
}

class _KeeperLinkImageState extends State<KeeperLinkImage> {
  Uint8List? _bytes;
  Object? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    unawaited(_load(online: false));
  }

  @override
  void didUpdateWidget(covariant KeeperLinkImage old) {
    super.didUpdateWidget(old);
    if (old.targetId != widget.targetId ||
        old.image != widget.image ||
        old.available != widget.available) {
      unawaited(_load(online: false));
    }
  }

  Future<void> _load({required bool online}) async {
    if (!widget.available) {
      setState(() {
        _bytes = null;
        _error = null;
        _loading = false;
      });
      return;
    }
    setState(() {
      _error = null;
      _loading = true;
    });
    try {
      final repository = context.read<KeeperController>().repository;
      final cached = await repository.asset(
        widget.targetId,
        image: widget.image,
      );
      if (!mounted) return;
      if (cached != null) {
        setState(() {
          _bytes = cached;
          _loading = false;
        });
        return;
      }
      if (!online) {
        setState(() {
          _loading = false;
        });
        return;
      }
      final fetched = await repository.asset(
        widget.targetId,
        image: widget.image,
        online: true,
      );
      if (!mounted) return;
      setState(() {
        _bytes = fetched;
        _loading = false;
      });
    } on Object catch (error) {
      if (mounted)
        setState(() {
          _error = error;
          _loading = false;
        });
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final height = widget.compact ? 40.0 : 180.0;
    final width = widget.compact ? 40.0 : double.infinity;
    return SizedBox(
      width: width,
      height: height,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(widget.compact ? 10 : 12),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: theme.colorScheme.surfaceContainerLow,
            border: Border.all(color: theme.colorScheme.outlineVariant),
            borderRadius: BorderRadius.circular(widget.compact ? 10 : 12),
          ),
          child: _loading
              ? const Center(
                  child: SizedBox.square(
                    dimension: 22,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                )
              : _bytes != null
              ? Image.memory(
                  _bytes!,
                  fit: widget.compact ? BoxFit.contain : BoxFit.cover,
                  gaplessPlayback: true,
                  cacheWidth: widget.compact ? 80 : 1200,
                  errorBuilder: (_, _, _) => _fallback(theme, invalid: true),
                )
              : _error != null
              ? _fallback(theme, retry: true)
              : _fallback(theme),
        ),
      ),
    );
  }

  Widget _fallback(
    ThemeData theme, {
    bool retry = false,
    bool invalid = false,
  }) {
    if (!widget.available) {
      return Center(
        child: Icon(
          widget.image ? Icons.image_outlined : Icons.link,
          color: theme.colorScheme.onSurfaceVariant,
        ),
      );
    }
    if (retry || invalid) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.broken_image_outlined,
                color: theme.colorScheme.onSurfaceVariant,
              ),
              const SizedBox(height: 6),
              Text(
                invalid
                    ? 'Unsupported or damaged image'
                    : 'Image could not be loaded',
                style: theme.textTheme.bodySmall,
                textAlign: TextAlign.center,
              ),
              if (!invalid)
                TextButton.icon(
                  onPressed: () => _load(online: true),
                  icon: const Icon(Icons.refresh),
                  label: const Text('Try again'),
                ),
            ],
          ),
        ),
      );
    }
    return Center(
      child: widget.compact
          ? Icon(Icons.link, color: theme.colorScheme.onSurfaceVariant)
          : Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.image_outlined,
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    widget.image
                        ? 'Load the saved page preview'
                        : 'Load the saved site icon',
                    style: theme.textTheme.bodyMedium,
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Only this link’s authorized image is fetched.',
                    style: theme.textTheme.bodySmall,
                    textAlign: TextAlign.center,
                  ),
                  TextButton.icon(
                    onPressed: () => _load(online: true),
                    icon: const Icon(Icons.download_outlined),
                    label: const Text('Load image'),
                  ),
                ],
              ),
            ),
    );
  }
}
