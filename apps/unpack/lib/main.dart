// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'app_state.dart';
import 'features/items/items_screen.dart';
import 'features/locations/locations_screen.dart';
import 'features/scan/scan_screen.dart';
import 'features/settings_screen.dart';
import 'widgets.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(ChangeNotifierProvider(create: (_) => InventoryController(), child: const UnpackApp()));
}

class UnpackApp extends StatelessWidget {
  const UnpackApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Unpack',
        debugShowCheckedModeBanner: false,
        theme: unpackTheme(Brightness.light),
        darkTheme: unpackTheme(Brightness.dark),
        home: const UnpackHome(),
        routes: {'/settings': (_) => const SettingsScreen()},
      );
}

class UnpackHome extends StatefulWidget {
  const UnpackHome({super.key});
  @override
  State<UnpackHome> createState() => _UnpackHomeState();
}

class _UnpackHomeState extends State<UnpackHome> {
  int _index = 0;
  final _scanKey = GlobalKey();

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<InventoryController>();
    if (controller.busy) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (controller.ready) return _inventory(controller);
    if (controller.needsSignIn) return const SignInScreen();
    return StartupScreen(error: controller.error, onDemo: controller.startDemo);
  }

  Widget _inventory(InventoryController controller) => PopScope(
        canPop: _index == 0,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop && _index != 0) setState(() => _index = 0);
        },
        child: Scaffold(
          body: Column(children: [
            if (controller.isDemo) const SafeArea(bottom: false, child: DemoBanner()),
            Expanded(child: IndexedStack(index: _index, children: [const ItemsScreen(), const LocationsScreen(), ScanScreen(key: _scanKey, active: _index == 2)])),
          ]),
          bottomNavigationBar: NavigationBar(
            selectedIndex: _index,
            onDestinationSelected: (index) => setState(() => _index = index),
            destinations: const [
              NavigationDestination(icon: Icon(Icons.inventory_2_outlined), selectedIcon: Icon(Icons.inventory_2), label: 'Items'),
              NavigationDestination(icon: Icon(Icons.place_outlined), selectedIcon: Icon(Icons.place), label: 'Locations'),
              NavigationDestination(icon: Icon(Icons.qr_code_scanner), label: 'Scan'),
            ],
          ),
        ),
      );
}

class StartupScreen extends StatelessWidget {
  const StartupScreen({super.key, required this.error, required this.onDemo});
  final Object? error;
  final VoidCallback onDemo;

  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.all(24), children: [
            const Icon(Icons.inventory_2_outlined, size: 72),
            const SizedBox(height: 20),
            Text('Unpack needs its native contract', style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 12),
            Text(error == null ? 'The Rust client could not start.' : errorMessage(error!)),
            const SizedBox(height: 12),
            const Text('No demo data was substituted. Once contracts/unpack-api is supplied and the native contract feature is enabled, this screen connects to encrypted local inventory and sync.'),
            const SizedBox(height: 24),
            OutlinedButton.icon(onPressed: onDemo, icon: const Icon(Icons.science_outlined), label: const Text('Preview UI with volatile demo data')),
            const SizedBox(height: 8),
            const Text('Demo is opt-in, visibly labelled, and never persists or syncs.', textAlign: TextAlign.center),
          ]),
        ),
      );
}
