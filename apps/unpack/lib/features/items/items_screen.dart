import 'dart:io';
import 'dart:async';

// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import 'item_details_screen.dart';
import 'item_editor.dart';
import '../settings_screen.dart';
import '../locations/location_picker.dart';

class ItemsScreen extends StatefulWidget {
  const ItemsScreen({super.key});
  @override
  State<ItemsScreen> createState() => _ItemsScreenState();
}

class _ItemsScreenState extends State<ItemsScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  String _query = '';
  String? _location;
  bool _subtree = true;
  _Sort _sort = _Sort.name;

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<InventoryController>();
    final allLocations = controller.locations;
    final locationIds = _location == null ? null : locationSubtree(_location!, allLocations);
    final query = _query.toLowerCase().trim();
    final filtered = controller.items.where((item) {
      if (query.isNotEmpty && ![item.name, item.description, item.note, item.code ?? ''].any((v) => v.toLowerCase().contains(query))) return false;
      if (_location != null && (_subtree ? !(locationIds?.contains(item.locationId) ?? false) : item.locationId != _location)) return false;
      return true;
    }).toList();
    filtered.sort(switch (_sort) {
      _Sort.name => (a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()),
      _Sort.edited => (a, b) => b.editedAt.compareTo(a.editedAt),
      _Sort.quantity => (a, b) => a.quantity.compareTo(b.quantity),
    });
    return Scaffold(
      appBar: AppBar(
        title: const Text('Items'),
        actions: [
          IconButton(tooltip: 'Sync now', onPressed: () => _sync(context), icon: const Icon(Icons.sync)),
          IconButton(tooltip: 'Settings and archived', onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SettingsScreen())), icon: const Icon(Icons.settings_outlined)),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            child: SearchBar(
              controller: _search,
              hintText: 'Search items or codes',
              leading: const Icon(Icons.search),
              trailing: [
                if (_search.text.isNotEmpty) IconButton(tooltip: 'Clear search', onPressed: () { _search.clear(); _query = ''; setState(() {}); }, icon: const Icon(Icons.clear)),
              ],
              onChanged: (value) {
                _debounce?.cancel();
                _debounce = Timer(const Duration(milliseconds: 250), () { if (mounted) setState(() => _query = value); });
              },
            ),
          ),
          SizedBox(
            height: 48,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              children: [
                Padding(padding: const EdgeInsets.only(right: 8), child: FilterChip(label: const Text('All locations'), selected: _location == null, onSelected: (_) => setState(() => _location = null))),
                Padding(padding: const EdgeInsets.only(right: 8), child: ActionChip(avatar: const Icon(Icons.place_outlined, size: 18), label: Text(_location == null ? 'Filter location' : locationPath(_location, allLocations)), onPressed: () => _chooseLocation(context))),
                if (_location != null) Padding(padding: const EdgeInsets.only(right: 8), child: FilterChip(label: const Text('Include below'), selected: _subtree, onSelected: (v) => setState(() => _subtree = v))),
                PopupMenuButton<_Sort>(
                  tooltip: 'Sort items',
                  onSelected: (v) => setState(() => _sort = v),
                  itemBuilder: (_) => const [
                    PopupMenuItem(value: _Sort.name, child: Text('Sort by name')),
                    PopupMenuItem(value: _Sort.edited, child: Text('Recently edited')),
                    PopupMenuItem(value: _Sort.quantity, child: Text('Sort by quantity')),
                  ],
                  child: const Chip(avatar: Icon(Icons.sort, size: 18), label: Text('Sort')),
                ),
              ],
            ),
          ),
          if (controller.summary.unsent || controller.summary.filesWaiting > 0)
            const Padding(padding: EdgeInsets.symmetric(horizontal: 16, vertical: 4), child: Row(children: [Icon(Icons.cloud_upload_outlined, size: 18), SizedBox(width: 8), Text('Some changes are waiting to sync')])),
          Expanded(
            child: filtered.isEmpty
                ? EmptyInventory(icon: Icons.inventory_2_outlined, title: query.isEmpty ? 'Your inventory is ready' : 'No matching items', message: query.isEmpty ? 'Add the first item, or scan a code.' : 'Try a different search or add a new item.', action: FilledButton.icon(onPressed: () => _newItem(context), icon: const Icon(Icons.add), label: const Text('Add item')))
                : RefreshIndicator(
                    onRefresh: () => _sync(context),
                    child: ListView.separated(
                      padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                      itemCount: filtered.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 8),
                      itemBuilder: (_, index) => ItemCard(item: filtered[index], locations: allLocations, onChanged: () => controller.refresh()),
                    ),
                  ),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(onPressed: () => _newItem(context), icon: const Icon(Icons.add), label: const Text('Add item')),
    );
  }

  Future<void> _sync(BuildContext context) async {
    try {
      await context.read<InventoryController>().action(() => context.read<InventoryController>().repository.syncNow());
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Sync complete')));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _newItem(BuildContext context) async {
    final id = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const ItemEditor()));
    if (id != null && context.mounted) await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ItemDetailsScreen(itemId: id)));
  }

  Future<void> _chooseLocation(BuildContext context) async {
    final id = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const LocationPicker(title: 'Filter by location', includeUnlocated: false)));
    if (id != null) setState(() => _location = id);
  }
}

enum _Sort { name, edited, quantity }

class ItemCard extends StatelessWidget {
  const ItemCard({super.key, required this.item, required this.locations, required this.onChanged});
  final InventoryItem item;
  final List<InventoryLocation> locations;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) => Card(
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ItemDetailsScreen(itemId: item.id))).then((_) => onChanged()),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                ItemThumbnail(item: item),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(item.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleMedium),
                    const SizedBox(height: 4),
                    Text('${item.quantity} ${item.unit}', style: Theme.of(context).textTheme.bodyMedium),
                    Text(locationPath(item.locationId, locations), maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodySmall),
                  ]),
                ),
                Column(children: [
                  IconButton.filledTonal(tooltip: 'Increase quantity of ${item.name}', onPressed: () => _adjust(context, 1), icon: const Icon(Icons.add)),
                  const SizedBox(height: 4),
                  IconButton.filledTonal(tooltip: 'Decrease quantity of ${item.name}', onPressed: () => _adjust(context, -1), icon: const Icon(Icons.remove)),
                ]),
              ],
            ),
          ),
        ),
      );

  Future<void> _adjust(BuildContext context, int delta) async {
    try {
      await context.read<InventoryController>().action(() => context.read<InventoryController>().repository.adjustQuantity(item.id, delta));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }
}

class ItemThumbnail extends StatefulWidget {
  const ItemThumbnail({super.key, required this.item, this.size = 64});
  final InventoryItem item;
  final double size;
  @override
  State<ItemThumbnail> createState() => _ItemThumbnailState();
}

class _ItemThumbnailState extends State<ItemThumbnail> {
  late Future<Widget> _image;
  @override
  void initState() {
    super.initState();
    _image = _load();
  }
  Future<Widget> _load() async {
    try {
      final repository = context.read<InventoryController>().repository;
      final photos = await repository.photos(widget.item.id);
      if (photos.isEmpty) return const SizedBox.shrink();
      final source = await repository.openPhoto(photos.first, version: 'small');
      if (source.path != null) return Image.file(File(source.path!), fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox.shrink());
      if (source.bytes != null) return Image.memory(source.bytes!, fit: BoxFit.cover);
    } catch (_) {}
    return const SizedBox.shrink();
  }
  @override
  Widget build(BuildContext context) => ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: Container(
          width: widget.size,
          height: widget.size,
          color: Theme.of(context).colorScheme.surfaceContainerHighest,
          child: FutureBuilder<Widget>(future: _image, builder: (context, snapshot) => snapshot.hasData ? snapshot.data! : Icon(Icons.inventory_2_outlined, semanticLabel: '${widget.item.name} has no available thumbnail')),
        ),
      );
}
