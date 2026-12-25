// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import '../locations/locations_screen.dart' show LocationPicker, unlocated;

class ItemEditor extends StatefulWidget {
  const ItemEditor({super.key, this.item, this.initialCode});
  final InventoryItem? item;
  final String? initialCode;
  @override
  State<ItemEditor> createState() => _ItemEditorState();
}

class _ItemEditorState extends State<ItemEditor> {
  final _form = GlobalKey<FormState>();
  late final TextEditingController _name;
  late final TextEditingController _description;
  late final TextEditingController _quantity;
  late final TextEditingController _unit;
  late final TextEditingController _code;
  late final TextEditingController _note;
  String? _locationId;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final item = widget.item;
    _name = TextEditingController(text: item?.name ?? '');
    _description = TextEditingController(text: item?.description ?? '');
    _quantity = TextEditingController(text: '${item?.quantity ?? 1}');
    _unit = TextEditingController(text: item?.unit ?? 'piece');
    _code = TextEditingController(text: item?.code ?? widget.initialCode ?? '');
    _note = TextEditingController(text: item?.note ?? '');
    _locationId = item?.locationId;
  }

  @override
  void dispose() {
    for (final controller in [_name, _description, _quantity, _unit, _code, _note]) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.item == null ? 'New item' : 'Edit ${widget.item!.name}')),
        body: Form(
          key: _form,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              TextFormField(controller: _name, autofocus: widget.item == null, maxLength: 200, textCapitalization: TextCapitalization.sentences, decoration: const InputDecoration(labelText: 'Name *'), validator: (v) => v == null || v.trim().isEmpty ? 'Enter a name' : null),
              const SizedBox(height: 12),
              Row(children: [
                SizedBox(width: 120, child: TextFormField(controller: _quantity, keyboardType: const TextInputType.numberWithOptions(signed: true), inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'-?\d*'))], decoration: const InputDecoration(labelText: 'Quantity'), validator: (v) => int.tryParse(v ?? '') == null ? 'Whole number' : null)),
                const SizedBox(width: 12),
                Expanded(child: TextFormField(controller: _unit, maxLength: 30, decoration: const InputDecoration(labelText: 'Unit', hintText: 'piece'))),
              ]),
              const SizedBox(height: 12),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.place_outlined),
                title: Text(_locationId == null ? 'Unlocated' : locationPath(_locationId, context.watch<InventoryController>().locations)),
                subtitle: const Text('Location'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () async {
                  final picked = await Navigator.of(context).push<Object?>(MaterialPageRoute(builder: (_) => const LocationPicker(title: 'Choose item location')));
                  if (picked is String) setState(() => _locationId = picked);
                  if (identical(picked, unlocated)) setState(() => _locationId = null);
                },
              ),
              const SizedBox(height: 12),
              TextFormField(controller: _code, maxLines: null, maxLength: 4096, decoration: const InputDecoration(labelText: 'Barcode / QR contents', helperText: 'Stored as inert text; links are never opened')),
              const SizedBox(height: 12),
              TextFormField(controller: _description, maxLines: 3, decoration: const InputDecoration(labelText: 'Description')),
              const SizedBox(height: 12),
              TextFormField(controller: _note, maxLines: 4, decoration: const InputDecoration(labelText: 'Note')),
              const SizedBox(height: 24),
              FilledButton.icon(onPressed: _saving ? null : _save, icon: _saving ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check), label: const Text('Save item')),
            ],
          ),
        ),
      );

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _saving = true);
    try {
      final draft = ItemDraft(
        name: _name.text,
        description: _description.text,
        quantity: int.parse(_quantity.text),
        unit: _unit.text,
        locationId: _locationId,
        code: _code.text.trim().isEmpty ? null : normalizeCode(_code.text),
        note: _note.text,
      );
      final controller = context.read<InventoryController>();
      if (widget.item == null) {
        final id = await controller.action(() => controller.repository.createItem(draft));
        if (mounted) Navigator.of(context).pop(id);
      } else {
        // `before` is the editor's immutable snapshot; only fields changed here are submitted.
        await controller.action(() => controller.repository.updateItem(widget.item!, draft));
        if (mounted) Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }
}
