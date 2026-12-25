// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';

class LocationPicker extends StatelessWidget {
  const LocationPicker({super.key, required this.title, this.includeUnlocated = true, this.excludeLocationId});
  final String title;
  final bool includeUnlocated;
  final String? excludeLocationId;

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<InventoryController>();
    final locations = controller.locations.where((l) => !l.archived && (excludeLocationId == null || (l.id != excludeLocationId && canMoveLocation(excludeLocationId!, l.id, controller.locations)))).toList();
    final allowed = {for (final l in locations) l.id};
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: ListView(children: [
        if (includeUnlocated)
          ListTile(leading: const Icon(Icons.location_off_outlined), title: const Text('Unlocated'), onTap: () => Navigator.pop(context, unlocated)),
        for (final location in locations)
          ListTile(
            leading: Padding(padding: EdgeInsets.only(left: locationPath(location.parentId, controller.locations).split(' / ').length.clamp(0, 5) * 8.0), child: Icon(_icon(location.kind))),
            title: Text(location.name),
            subtitle: Text(locationPath(location.parentId, controller.locations)),
            enabled: allowed.contains(location.id),
            onTap: () => Navigator.pop(context, location.id),
          ),
      ]),
    );
  }
}

const unlocated = Object();


class LocationsScreen extends StatelessWidget {
  const LocationsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<InventoryController>();
    final locations = controller.locations.where((l) => !l.archived).toList();
    final roots = locations.where((l) => l.parentId == null || !locations.any((p) => p.id == l.parentId)).toList()
      ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
    return Scaffold(
      appBar: AppBar(title: const Text('Locations'), actions: [IconButton(tooltip: 'Add root location', onPressed: () => _editLocation(context), icon: const Icon(Icons.create_new_folder_outlined))]),
      body: locations.isEmpty
          ? EmptyInventory(icon: Icons.place_outlined, title: 'No locations yet', message: 'Add rooms, shelves, boxes or bags to build a local tree.', action: FilledButton.icon(onPressed: () => _editLocation(context), icon: const Icon(Icons.add), label: const Text('Add location')))
          : ListView(padding: const EdgeInsets.fromLTRB(12, 8, 12, 96), children: [for (final root in roots) LocationNode(location: root, all: locations, depth: 0)]),
      floatingActionButton: FloatingActionButton.extended(onPressed: () => _editLocation(context), icon: const Icon(Icons.add), label: const Text('Add location')),
    );
  }
}

class LocationNode extends StatefulWidget {
  const LocationNode({super.key, required this.location, required this.all, required this.depth});
  final InventoryLocation location;
  final List<InventoryLocation> all;
  final int depth;
  @override
  State<LocationNode> createState() => _LocationNodeState();
}

class _LocationNodeState extends State<LocationNode> {
  bool _expanded = false;
  @override
  Widget build(BuildContext context) {
    if (widget.depth >= 32) return const ListTile(leading: Icon(Icons.error_outline), title: Text('Location depth limit reached'));
    final children = widget.all.where((l) => l.parentId == widget.location.id).toList()..sort((a, b) => a.name.compareTo(b.name));
    final direct = context.read<InventoryController>().items.where((i) => i.locationId == widget.location.id).length;
    return Column(children: [
      ListTile(
        contentPadding: EdgeInsets.only(left: 8 + widget.depth * 16, right: 4),
        leading: children.isEmpty
            ? Icon(_icon(widget.location.kind))
            : IconButton(tooltip: _expanded ? 'Collapse ${widget.location.name}' : 'Expand ${widget.location.name}', onPressed: () => setState(() => _expanded = !_expanded), icon: Icon(_expanded ? Icons.expand_more : Icons.chevron_right)),
        title: Text(widget.location.name),
        subtitle: Text('${widget.location.kind} · $direct item${direct == 1 ? '' : 's'} here'),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => _details(context),
      ),
      if (_expanded) for (final child in children) LocationNode(location: child, all: widget.all, depth: widget.depth + 1),
    ]);
  }

  Future<void> _details(BuildContext context) async {
    await showModalBottomSheet<void>(context: context, isScrollControlled: true, showDragHandle: true, builder: (context) {
      final controller = context.read<InventoryController>();
      final subtree = locationSubtree(widget.location.id, widget.all);
      final direct = controller.items.where((i) => i.locationId == widget.location.id).toList();
      final below = controller.items.where((i) => i.locationId != null && subtree.contains(i.locationId)).toList();
      return SafeArea(child: Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(widget.location.name, style: Theme.of(context).textTheme.headlineSmall),
        Text(locationPath(widget.location.id, controller.locations)),
        const SizedBox(height: 16),
        Text('${direct.length} items here · ${below.length} including below'),
        if (widget.location.note.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: Text(widget.location.note)),
        const SizedBox(height: 16),
        Wrap(spacing: 8, runSpacing: 8, children: [
          FilledButton.icon(onPressed: () { Navigator.pop(context); _editLocation(context, parent: widget.location.id); }, icon: const Icon(Icons.create_new_folder_outlined), label: const Text('Add child')),
          OutlinedButton.icon(onPressed: () { Navigator.pop(context); _move(context); }, icon: const Icon(Icons.drive_file_move_outline), label: const Text('Move')),
          OutlinedButton.icon(onPressed: () { Navigator.pop(context); _archive(context, direct.isNotEmpty || widget.all.any((l) => l.parentId == widget.location.id)); }, icon: const Icon(Icons.archive_outlined), label: const Text('Archive')),
        ]),
      ])));
    });
  }

  Future<void> _move(BuildContext context) async {
    final destination = await Navigator.of(context).push<Object?>(MaterialPageRoute(builder: (_) => LocationPicker(title: 'Move ${widget.location.name}', includeUnlocated: true, excludeLocationId: widget.location.id)));
    if (!context.mounted || destination == null) return;
    try {
      final controller = context.read<InventoryController>();
      await controller.action(() => controller.repository.moveLocation(widget.location.id, identical(destination, unlocated) ? null : destination as String));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _archive(BuildContext context, bool nonEmpty) async {
    if (nonEmpty) {
      showError(context, 'Move active direct items and child locations first. Unpack never recursively archives a location.');
      return;
    }
    try {
      final controller = context.read<InventoryController>();
      await controller.action(() => controller.repository.archiveLocation(widget.location, true));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }
}

Future<void> _editLocation(BuildContext context, {String? parent}) async {
  final name = TextEditingController();
  final note = TextEditingController();
  String kind = 'room';
  final result = await showDialog<(String, String, String)>(context: context, builder: (context) => StatefulBuilder(builder: (context, setState) => AlertDialog(
    title: Text(parent == null ? 'Add root location' : 'Add child location'),
    content: Column(mainAxisSize: MainAxisSize.min, children: [
      TextField(controller: name, autofocus: true, maxLength: 200, decoration: const InputDecoration(labelText: 'Name *')),
      DropdownButtonFormField<String>(initialValue: kind, decoration: const InputDecoration(labelText: 'Kind'), items: const ['room', 'shelf', 'rack', 'box', 'bag', 'other'].map((v) => DropdownMenuItem(value: v, child: Text(v))).toList(), onChanged: (v) => setState(() => kind = v ?? 'other')),
      TextField(controller: note, maxLines: 2, decoration: const InputDecoration(labelText: 'Note')),
    ]),
    actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(context, (name.text, kind, note.text)), child: const Text('Save'))],
  )));
  name.dispose();
  note.dispose();
  if (result == null || !context.mounted) return;
  try {
    final controller = context.read<InventoryController>();
    await controller.action(() => controller.repository.createLocation(name: result.$1, parentId: parent, kind: result.$2, note: result.$3));
  } catch (e) {
    if (context.mounted) showError(context, e);
  }
}

IconData _icon(String kind) => switch (kind) {
      'room' => Icons.room_outlined,
      'shelf' => Icons.shelves,
      'rack' => Icons.view_column_outlined,
      'box' => Icons.inventory_2_outlined,
      'bag' => Icons.shopping_bag_outlined,
      _ => Icons.place_outlined,
    };
