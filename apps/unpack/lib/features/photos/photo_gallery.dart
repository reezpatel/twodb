import 'dart:io';

// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../data/inventory_repository.dart';
import '../../models.dart';
import '../../widgets.dart';

class PhotoGallery extends StatelessWidget {
  const PhotoGallery({super.key, required this.item, required this.photos, required this.onChanged});
  final InventoryItem item;
  final Future<List<ItemPhoto>> photos;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text('Photos', style: Theme.of(context).textTheme.titleLarge)),
          IconButton.filledTonal(tooltip: 'Add photo of ${item.name} from gallery', onPressed: () => _add(context, ImageSource.gallery), icon: const Icon(Icons.photo_library_outlined)),
          const SizedBox(width: 8),
          IconButton.filled(tooltip: 'Take photo of ${item.name}', onPressed: () => _add(context, ImageSource.camera), icon: const Icon(Icons.camera_alt_outlined)),
        ]),
        const SizedBox(height: 8),
        FutureBuilder<List<ItemPhoto>>(
          future: photos,
          builder: (context, snapshot) {
            if (snapshot.hasError) return Text('Photos unavailable: ${errorMessage(snapshot.error!)}');
            if (!snapshot.hasData) return const LinearProgressIndicator();
            if (snapshot.data!.isEmpty) return const Text('No photos yet. Camera and gallery are available offline.');
            return GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 2, crossAxisSpacing: 8, mainAxisSpacing: 8),
              itemCount: snapshot.data!.length,
              itemBuilder: (context, index) => PhotoTile(item: item, photo: snapshot.data![index], onChanged: onChanged),
            );
          },
        ),
      ]);

  Future<void> _add(BuildContext context, ImageSource source) async {
    try {
      final picked = await ImagePicker().pickImage(source: source, requestFullMetadata: false);
      if (picked == null || !context.mounted) return;
      final bytes = await picked.readAsBytes();
      if (bytes.isEmpty) throw const FormatException('The selected photo is empty.');
      // A bounded decode/re-encode runs in a separate isolate; no metadata is retained.
      final image = await normalizePhoto(bytes, picked.name);
      if (!context.mounted) return;
      final controller = context.read<InventoryController>();
      await controller.action(() => controller.repository.addPhoto(item.id, image));
      onChanged();
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(controller.isDemo ? 'Photo added to volatile demo' : 'Photo saved offline; upload will continue automatically')));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }
}

class PhotoTile extends StatefulWidget {
  const PhotoTile({super.key, required this.item, required this.photo, required this.onChanged});
  final InventoryItem item;
  final ItemPhoto photo;
  final VoidCallback onChanged;
  @override
  State<PhotoTile> createState() => _PhotoTileState();
}

class _PhotoTileState extends State<PhotoTile> {
  late Future<PhotoSource> _source;
  @override
  void initState() {
    super.initState();
    _source = context.read<InventoryController>().repository.openPhoto(widget.photo, version: 'large');
  }

  @override
  Widget build(BuildContext context) => Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _open(context),
          child: Stack(fit: StackFit.expand, children: [
            FutureBuilder<PhotoSource>(future: _source, builder: (context, snapshot) {
              final source = snapshot.data;
              if (source?.path != null) return Image.file(File(source!.path!), fit: BoxFit.cover, semanticLabel: 'Photo of ${widget.item.name}', errorBuilder: (_, _, _) => const Center(child: Icon(Icons.broken_image_outlined)));
              if (source?.bytes != null) return Image.memory(source!.bytes!, fit: BoxFit.cover, semanticLabel: 'Photo of ${widget.item.name}');
              if (snapshot.hasError) return const Center(child: Padding(padding: EdgeInsets.all(8), child: Text('Photo not on this device', textAlign: TextAlign.center)));
              return const Center(child: CircularProgressIndicator());
            }),
            if (widget.photo.state != PhotoState.ready)
              Align(alignment: Alignment.topCenter, child: Container(width: double.infinity, color: Colors.black54, padding: const EdgeInsets.all(6), child: Row(mainAxisSize: MainAxisSize.min, children: [const Icon(Icons.cloud_upload_outlined, color: Colors.white, size: 16), const SizedBox(width: 4), Flexible(child: Text(_stateLabel(widget.photo.state), style: const TextStyle(color: Colors.white)))]))),
          ]),
        ),
      );

  Future<void> _open(BuildContext context) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => PhotoViewer(item: widget.item, photo: widget.photo, source: _source)));
    widget.onChanged();
  }
}

String _stateLabel(PhotoState state) => switch (state) {
      PhotoState.waiting => 'Waiting to upload',
      PhotoState.uploading => 'Uploading',
      PhotoState.noSpace => 'No space · tap for actions',
      PhotoState.failed => 'Upload failed · tap for actions',
      PhotoState.ready => '',
    };

class PhotoViewer extends StatelessWidget {
  const PhotoViewer({super.key, required this.item, required this.photo, required this.source});
  final InventoryItem item;
  final ItemPhoto photo;
  final Future<PhotoSource> source;

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(backgroundColor: Colors.black, foregroundColor: Colors.white, title: Text(item.name), actions: [
          if (photo.state == PhotoState.failed || photo.state == PhotoState.noSpace)
            IconButton(tooltip: 'Retry photo upload', onPressed: () => _retry(context), icon: const Icon(Icons.refresh)),
          IconButton(tooltip: 'Remove photo', onPressed: () => _remove(context), icon: const Icon(Icons.delete_outline)),
        ]),
        body: Column(children: [
          if (photo.state != PhotoState.ready) Material(color: Colors.black, child: Padding(padding: const EdgeInsets.all(12), child: Text('${_stateLabel(photo.state)}${photo.error == null ? '' : '\n${photo.error!}'}', style: const TextStyle(color: Colors.white)))),
          Expanded(child: FutureBuilder<PhotoSource>(future: source, builder: (context, snapshot) {
            final value = snapshot.data;
            if (value?.path != null) return InteractiveViewer(child: Center(child: Image.file(File(value!.path!), semanticLabel: 'Full photo of ${item.name}')));
            if (value?.bytes != null) return InteractiveViewer(child: Center(child: Image.memory(value!.bytes!, semanticLabel: 'Full photo of ${item.name}')));
            if (snapshot.hasError) return const Center(child: Text('Photo not on this device', style: TextStyle(color: Colors.white)));
            return const Center(child: CircularProgressIndicator());
          })),
        ]),
      );

  Future<void> _retry(BuildContext context) async {
    try {
      final controller = context.read<InventoryController>();
      await controller.action(() => controller.repository.retryPhoto(photo));
      if (context.mounted) Navigator.pop(context);
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _remove(BuildContext context) async {
    final confirmed = await showDialog<bool>(context: context, builder: (context) => AlertDialog(title: const Text('Remove photo?'), content: const Text('This removes the photo row and its pending or cached bytes. The item is kept.'), actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Remove'))]));
    if (confirmed != true || !context.mounted) return;
    try {
      final controller = context.read<InventoryController>();
      await controller.action(() => controller.repository.removePhoto(photo));
      if (context.mounted) Navigator.pop(context);
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }
}
