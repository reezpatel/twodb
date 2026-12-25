// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:provider/provider.dart';

import '../../app_state.dart';
import '../../models.dart';
import '../../widgets.dart';
import '../items/item_details_screen.dart';
import '../items/item_editor.dart';
import 'scan_matcher.dart';

class ScanScreen extends StatefulWidget {
  const ScanScreen({super.key, required this.active});
  final bool active;
  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen> with WidgetsBindingObserver {
  final MobileScannerController _scanner = MobileScannerController(
    detectionSpeed: DetectionSpeed.normal,
    detectionTimeoutMs: 800,
    autoStart: false,
    formats: [BarcodeFormat.ean13, BarcodeFormat.ean8, BarcodeFormat.upcA, BarcodeFormat.upcE, BarcodeFormat.code39, BarcodeFormat.code128, BarcodeFormat.itf14, BarcodeFormat.qrCode],
    returnImage: false,
  );
  final _manual = TextEditingController();
  bool _handling = false;
  bool _paused = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (widget.active) _scanner.start();
  }

  @override
  void didUpdateWidget(ScanScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active) {
      if (widget.active && !_handling && !_paused) _scanner.start();
      if (!widget.active) _scanner.stop();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      _scanner.stop();
    } else if (mounted && widget.active && !_handling && !_paused) {
      _scanner.start();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _manual.dispose();
    _scanner.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Scan'), actions: [
          IconButton(tooltip: _paused ? 'Resume camera' : 'Pause camera', onPressed: _togglePause, icon: Icon(_paused ? Icons.play_arrow : Icons.pause)),
        ]),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(16),
            child: SizedBox(
              height: 300,
              child: Stack(fit: StackFit.expand, children: [
                if (widget.active) MobileScanner(controller: _scanner, onDetect: _detected),
                const IgnorePointer(child: Center(child: Icon(Icons.qr_code_scanner, size: 96, color: Colors.white70))),
                Positioned(left: 12, right: 12, bottom: 12, child: Container(color: Colors.black54, child: const Padding(padding: EdgeInsets.all(8), child: Text('EAN / UPC · Code 39 / 128 · ITF · QR\nCamera frames stay on this device', textAlign: TextAlign.center, style: TextStyle(color: Colors.white))))),
              ]),
            ),
          ),
          const SizedBox(height: 16),
          TextField(controller: _manual, decoration: InputDecoration(labelText: 'Or enter a code', suffixIcon: IconButton(tooltip: 'Find code', onPressed: () => _handle(_manual.text), icon: const Icon(Icons.search))), onSubmitted: _handle),
          const SizedBox(height: 12),
          const Text('Scanning identifies items; it never changes quantity or opens links. Camera permission is requested only here.'),
        ]),
      );

  void _detected(BarcodeCapture capture) {
    if (_handling || _paused || capture.barcodes.isEmpty) return;
    final raw = capture.barcodes.first.rawValue;
    if (raw == null) return;
    _handle(raw);
  }

  Future<void> _handle(String input) async {
    if (_handling) return;
    setState(() => _handling = true);
    await _scanner.stop();
    try {
      final code = normalizeCode(input);
      if (!mounted) return;
      final matches = scanMatches(context.read<InventoryController>().items, code);
      if (matches.length == 1) {
        await _open(matches.first);
      } else if (matches.length > 1) {
        await _choose(matches, code);
      } else {
        await _unknown(code);
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _handling = false);
    }
  }

  Future<void> _open(InventoryItem item) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ItemDetailsScreen(itemId: item.id)));
  }

  Future<void> _choose(List<InventoryItem> matches, String code) async {
    final selected = await showModalBottomSheet<InventoryItem>(context: context, showDragHandle: true, isScrollControlled: true, builder: (context) => SafeArea(child: ListView(shrinkWrap: true, children: [
      const ListTile(title: Text('Several items have this code'), subtitle: Text('Choose an item; scanning does not merge or increment duplicates.')),
      for (final item in matches) ListTile(leading: const Icon(Icons.inventory_2_outlined), title: Text(item.name), subtitle: Text('${item.quantity} ${item.unit}\n${locationPath(item.locationId, context.read<InventoryController>().locations)}'), isThreeLine: true, onTap: () => Navigator.pop(context, item)),
    ])));
    if (selected != null && mounted) await _open(selected);
  }

  Future<void> _unknown(String code) async {
    final action = await showModalBottomSheet<String>(context: context, showDragHandle: true, builder: (context) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
      ListTile(title: const Text('No active item with this code'), subtitle: Text(code, maxLines: 2, overflow: TextOverflow.ellipsis)),
      ListTile(leading: const Icon(Icons.add), title: const Text('New item with this code'), onTap: () => Navigator.pop(context, 'new')),
      ListTile(leading: const Icon(Icons.search), title: const Text('Search all items'), onTap: () => Navigator.pop(context, 'search')),
      ListTile(leading: const Icon(Icons.qr_code_scanner), title: const Text('Scan again'), onTap: () => Navigator.pop(context)),
    ])));
    if (!mounted) return;
    if (action == 'new') {
      final id = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => ItemEditor(initialCode: code)));
      if (id != null && mounted) await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ItemDetailsScreen(itemId: id)));
    } else if (action == 'search') {
      _manual.text = code;
      showError(context, 'Use Items search to find this code. Nothing was created by scanning.');
    }
  }

  Future<void> _togglePause() async {
    if (_paused) {
      await _scanner.start();
    } else {
      await _scanner.stop();
    }
    if (mounted) setState(() => _paused = !_paused);
  }
}
