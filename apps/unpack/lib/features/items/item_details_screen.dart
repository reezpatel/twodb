// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import '../photos/photo_gallery.dart';
import 'item_editor.dart';

class ItemDetailsScreen extends StatefulWidget {
  const ItemDetailsScreen({super.key, required this.itemId});
  final String itemId;
  @override
  State<ItemDetailsScreen> createState() => _ItemDetailsScreenState();
}

class _ItemDetailsScreenState extends State<ItemDetailsScreen> {
  late Future<List<ItemPhoto>> _photos;
  @override
  void initState() {
    super.initState();
    _photos = context.read<InventoryController>().repository.photos(widget.itemId);
  }

  Future<void> _reload() async {
    await context.read<InventoryController>().refresh();
    if (!mounted) return;
    setState(() {
      _photos = context.read<InventoryController>().repository.photos(widget.itemId);
    });
  }

  @visibleForTesting
  void testReload() => _reload();

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<InventoryController>();
    final item = [...controller.items, ...controller.archivedItems].cast<InventoryItem?>().firstWhere((i) => i?.id == widget.itemId, orElse: () => null);
    final allLocations = [...controller.locations, ...controller.archivedLocations];
    if (item == null) return const Scaffold(body: EmptyInventory(icon: Icons.search_off, title: 'Item not found', message: 'It may have been archived.'));
    return Scaffold(
      appBar: AppBar(title: Text(item.name), actions: [
        IconButton(tooltip: 'Edit item', onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ItemEditor(item: item))).then((_) => _reload()), icon: const Icon(Icons.edit_outlined)),
        PopupMenuButton<String>(itemBuilder: (_) => [PopupMenuItem(value: 'archive', child: Text(item.archived ? 'Restore item' : 'Archive item'))], onSelected: (_) => _archive(item)),
      ]),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        PhotoGallery(item: item, photos: _photos, onChanged: _reload),
        const SizedBox(height: 20),
        Row(children: [
          Expanded(child: Text('${item.quantity} ${item.unit}', style: Theme.of(context).textTheme.headlineMedium)),
          IconButton.filledTonal(tooltip: 'Decrease quantity of ${item.name}', onPressed: () => _adjust(-1), icon: const Icon(Icons.remove)),
          const SizedBox(width: 8),
          IconButton.filled(tooltip: 'Increase quantity of ${item.name}', onPressed: () => _adjust(1), icon: const Icon(Icons.add)),
        ]),
        const SizedBox(height: 16),
        _Detail(icon: Icons.place_outlined, label: 'Location', text: locationPath(item.locationId, allLocations)),
        if (item.code != null) _Detail(icon: Icons.qr_code, label: 'Code (inert text)', text: item.code!),
        if (item.description.isNotEmpty) _Detail(icon: Icons.description_outlined, label: 'Description', text: item.description),
        if (item.note.isNotEmpty) _Detail(icon: Icons.notes, label: 'Note', text: item.note),
        if (item.archived) const Card(child: ListTile(leading: Icon(Icons.archive_outlined), title: Text('Archived item'), subtitle: Text('Restore it from this screen to include it in searches and scans.'))),
      ]),
    );
  }

  Future<void> _adjust(int delta) async {
    try {
      final controller = context.read<InventoryController>();
      await controller.action(() => controller.repository.adjustQuantity(widget.itemId, delta));
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _archive(InventoryItem item) async {
    final controller = context.read<InventoryController>();
    if (!item.archived) {
      final confirmed = await showDialog<bool>(context: context, builder: (context) => AlertDialog(title: const Text('Archive item?'), content: const Text('The item and its photos stay available in Archived. You can restore it there.'), actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Archive'))]));
      if (confirmed != true) return;
    }
    try {
      await controller.action(() => controller.repository.archiveItem(item, !item.archived));
      if (mounted) await _reload();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }
}

class _Detail extends StatelessWidget {
  const _Detail({required this.icon, required this.label, required this.text});
  final IconData icon;
  final String label;
  final String text;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Icon(icon), const SizedBox(width: 16), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(label, style: Theme.of(context).textTheme.labelLarge), const SizedBox(height: 4), SelectableText(text)]))]));
}
