import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:video_player/video_player.dart';

import '../../app_state.dart';
import '../../models.dart';

@visibleForTesting
PinAttachment? keeperPreviewAttachment(List<PinAttachment> files) {
  // The native snapshot preserves the synced place order. A video always wins.
  for (final row in files) {
    if (row.kind.toLowerCase().startsWith('video/')) return row;
  }
  for (final row in files) {
    if (row.kind.toLowerCase().startsWith('image/')) return row;
  }
  return null;
}

class PinMediaPreview extends StatelessWidget {
  const PinMediaPreview({super.key, required this.pinId});
  final String pinId;

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<KeeperController>();
    final attachment = keeperPreviewAttachment(
      controller.snapshot.attachments
          .where((row) => row.pinId == pinId)
          .toList(),
    );
    if (attachment == null) return const SizedBox.shrink();
    return _AttachmentPreview(
      key: ValueKey(attachment.id),
      attachment: attachment,
      read: () => controller.repository.readPinAttachment(
        attachment.boardId,
        attachment.pinId,
        attachment.id,
      ),
    );
  }
}

class _AttachmentPreview extends StatefulWidget {
  const _AttachmentPreview({
    super.key,
    required this.attachment,
    required this.read,
  });
  final PinAttachment attachment;
  final Future<Uint8List> Function() read;

  @override
  State<_AttachmentPreview> createState() => _AttachmentPreviewState();
}

class _AttachmentPreviewState extends State<_AttachmentPreview> {
  Uint8List? _bytes;
  VideoPlayerController? _video;
  ImageStream? _image;
  ImageStreamListener? _imageListener;
  Directory? _temporary;
  bool _portrait = false;
  bool _failed = false;
  bool _loaded = false;

  void _videoChanged() {
    if (mounted) setState(() {});
  }

  bool get _isVideo =>
      widget.attachment.kind.toLowerCase().startsWith('video/');

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final bytes = await widget.read();
      if (!mounted) return;
      if (_isVideo) {
        _temporary = await Directory.systemTemp.createTemp('keeper-preview-');
        final name = widget.attachment.name.replaceAll(
          RegExp(r'[^a-zA-Z0-9._-]'),
          '_',
        );
        final file = File('${_temporary!.path}/$name');
        await file.writeAsBytes(bytes, flush: true);
        final video = VideoPlayerController.file(file);
        await video.initialize();
        if (!mounted) {
          await video.dispose();
          return;
        }
        video.addListener(_videoChanged);
        _video = video;
        _portrait = video.value.size.height > video.value.size.width;
        setState(() {
          _loaded = true;
        });
      } else {
        _bytes = bytes;
        _image = MemoryImage(
          bytes,
        ).resolve(createLocalImageConfiguration(context));
        _imageListener = ImageStreamListener(
          (image, synchronous) {
            if (!mounted) return;
            setState(() {
              _portrait = image.image.height > image.image.width;
              _loaded = true;
            });
          },
          onError: (_, _) {
            if (mounted) setState(() => _failed = true);
          },
        );
        _image!.addListener(_imageListener!);
        setState(() {});
      }
    } on Object {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  void dispose() {
    if (_image != null && _imageListener != null)
      _image!.removeListener(_imageListener!);
    _video?.removeListener(_videoChanged);
    unawaited(_video?.dispose());
    final directory = _temporary;
    if (directory != null)
      unawaited(directory.delete(recursive: true).catchError((_) => directory));
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_failed || !_loaded) return const SizedBox.shrink();
    final video = _video;
    return Padding(
      padding: const EdgeInsets.only(bottom: 24),
      child: Semantics(
        label: widget.attachment.name,
        container: true,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 400, maxWidth: 534),
            child: AspectRatio(
              aspectRatio: _portrait ? 3 / 4 : 4 / 3,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: ColoredBox(
                  color: Theme.of(context).colorScheme.surfaceContainerHighest,
                  child: video == null
                      ? Image.memory(_bytes!, fit: BoxFit.contain)
                      : Stack(
                          children: [
                            Positioned.fill(
                              child: FittedBox(
                                fit: BoxFit.contain,
                                child: SizedBox(
                                  width: video.value.size.width,
                                  height: video.value.size.height,
                                  child: VideoPlayer(video),
                                ),
                              ),
                            ),
                            Positioned(
                              left: 16,
                              right: 16,
                              bottom: 16,
                              child: Center(
                                child: FilledButton.icon(
                                  onPressed: () => setState(() {
                                    video.value.isPlaying
                                        ? video.pause()
                                        : video.play();
                                  }),
                                  icon: Icon(
                                    video.value.isPlaying
                                        ? Icons.pause
                                        : Icons.play_arrow,
                                  ),
                                  label: Text(
                                    video.value.isPlaying ? 'Pause' : 'Play',
                                  ),
                                ),
                              ),
                            ),
                          ],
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
