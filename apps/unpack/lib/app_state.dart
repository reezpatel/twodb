import 'dart:async';

import 'package:app_links/app_links.dart';
import 'package:flutter/foundation.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'data/demo_inventory_repository.dart';
import 'data/inventory_repository.dart';
import 'data/native_inventory_repository.dart';
import 'models.dart';
import 'native_bridge.dart';

class InventoryController extends ChangeNotifier with WidgetsBindingObserver {
  InventoryController() {
    WidgetsBinding.instance.addObserver(this);
    _initialize();
  }

  @visibleForTesting
  InventoryController.test(InventoryRepository repository)
      : _repository = repository,
        summary = const SyncSummary(contractVersion: 'demo', server: 'Demo only · no server') {
    WidgetsBinding.instance.addObserver(this);
    startingDemo = repository.isDemo;
    needsSignIn = !repository.isDemo;
    _changes = repository.changes.listen((_) => refresh());
    refresh();
  }

  InventoryRepository? _repository;
  StreamSubscription<void>? _changes;
  StreamSubscription<Uri>? _links;
  bool _disposed = false;
  bool busy = false;
  bool startingDemo = false;
  bool needsSignIn = false;
  Object? error;
  List<InventoryItem> items = const [];
  List<InventoryItem> archivedItems = const [];
  List<InventoryLocation> locations = const [];
  List<InventoryLocation> archivedLocations = const [];
  SyncSummary summary = const SyncSummary(contractConfigured: false, contractVersion: 'not-open');

  InventoryRepository get repository {
    final repository = _repository;
    if (repository == null) throw StateError('Inventory is not open');
    return repository;
  }
  bool get ready => _repository != null && !needsSignIn;
  bool get isDemo => _repository?.isDemo ?? false;

  Future<void> _initialize() async {
    busy = true;
    notifyListeners();
    final native = NativeInventoryRepository(NativeBridge());
    _repository = native;
    try {
      // Assigned only after open succeeds; a failed real backend must not block explicit demo.
      try {
        _links = AppLinks().uriLinkStream.listen((link) {
          _onSignInLink(link).catchError((e) {
            error = e;
            _notify();
          });
        });
      } on Object {
        // Tests and non-Android hosts may not provide the deep-link plugin.
      }
      await native.open(_onSignInLink);
      _repository = native;
      needsSignIn = (await native.status()).server == null;
      if (!needsSignIn) await refresh();
    } on NativeFailure catch (e) {
      error = e;
      needsSignIn = e.code == 'workspace.required';
      if (needsSignIn) error = null;
      if (!needsSignIn) {
        await native.close().catchError((_) {});
        _repository = null;
      }
    } on Object catch (e) {
      error = e is NativeFailure ? e : NativeFailure('bridge.unavailable', e.toString());
      await native.close().catchError((_) {});
      _repository = null;
    } finally {
      if (!identical(_repository, native)) await native.close().catchError((_) {});
      busy = false;
      _notify();
    }
  }

  Future<void> _onSignInLink(Uri link) async {
    if (link.scheme != 'unpack' || link.host != 'signed-in') return;
    await repository.finishSignIn(link);
    needsSignIn = false;
    await refresh();
  }

  void startDemo() {
    if (_repository != null) return;
    _use(DemoInventoryRepository());
    startingDemo = true;
    error = null;
    needsSignIn = false;
    _notify();
    refresh();
  }

  void _use(InventoryRepository repository) {
    _changes?.cancel();
    _repository = repository;
    _changes = repository.changes.listen((_) => refresh());
  }

  bool _refreshing = false;
  Future<void> refresh() async {
    if (_disposed || _refreshing || _repository == null || needsSignIn) return;
    _refreshing = true;
    try {
      final previousItems = items;
      final previousLocations = locations;
      final nextItems = await repository.items();
      final nextLocations = await repository.locations();
      final nextSummary = await repository.status();
      if (_disposed) return;
      items = nextItems;
      archivedItems = await repository.items(archived: true);
      locations = nextLocations;
      archivedLocations = await repository.locations(archived: true);
      summary = nextSummary;
      error = null;
      if (!listEquals(previousItems, nextItems) || !listEquals(previousLocations, nextLocations)) _notify();
      _notify();
    } on Object catch (e) {
      error = e;
      _notify();
    } finally {
      _refreshing = false;
    }
  }

  Future<T> action<T>(Future<T> Function() run) async {
    try {
      final result = await run();
      error = null;
      await refresh();
      _notify();
      return result;
    } on Object catch (e) {
      error = e;
      _notify();
      rethrow;
    }
  }

  Future<void> signIn(String server) => action(() async {
        await repository.cancelPairing();
        final url = await repository.beginSignIn(server);
        await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
      });

  Future<PairingCode> pairWithCode(String server) => repository.beginPairing(server);

  Future<void> waitForPairing(PairingCode pairing) async {
    await repository.waitForPairing(pairing);
    needsSignIn = false;
    error = null;
    await refresh();
  }

  Future<void> cancelPairing() async {
    await repository.cancelPairing();
    error = null;
    _notify();
  }

  Future<void> signOut({bool loseUnsent = false}) => action(() => repository.signOut(loseUnsent: loseUnsent)).then((_) {
        needsSignIn = true;
        items = const [];
        locations = const [];
        _notify();
      });

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _repository?.setInFront(state == AppLifecycleState.resumed);
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    _changes?.cancel();
    _links?.cancel();
    _repository?.close();
    super.dispose();
  }
}
