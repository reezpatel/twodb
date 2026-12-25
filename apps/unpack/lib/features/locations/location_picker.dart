// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';

const unlocated = Object();

class LocationPicker extends StatelessWidget {
  const LocationPicker({super.key, required this.title, this.includeUnlocated = true, this.excludeLocationId});
  final String title;
  final bool includeUnlocated;
  final String? excludeLocationId;

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<InventoryController>();
    final all = controller.locations;
    final excluded = excludeLocationId == null ? const <String>{} : locationSubtree(excludeLocationId!, all);
    final locations = all.where((l) => !l.archived && !excluded.contains(l.id) && l.id != excludeLocationId).toList();
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: ListView(children: [
        if (includeUnlocated)
          ListTile(leading: const Icon(Icons.location_off_outlined), title: const Text('Unlocated'), onTap: () => Navigator.pop(context, unlocated)),
        for (final location in locations)
          ListTile(
            leading: const Icon(Icons.place_outlined),
            title: Text(location.name),
            subtitle: Text(locationPath(location.parentId, all)),
            onTap: () => Navigator.pop(context, location.id),
          ),
      ]),
    );
  }
}
