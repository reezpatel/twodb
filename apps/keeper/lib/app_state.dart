import 'dart:async';

import 'package:flutter/widgets.dart' hide ConnectionState;

import 'data/keeper_repository.dart';
import 'data/native_keeper_repository.dart';
import 'data/preview_keeper_repository.dart';
import 'models.dart';
import 'workspace_session.dart';
import 'native_bridge.dart';

class KeeperController extends ChangeNotifier with WidgetsBindingObserver {
  KeeperController() : _repository = null {
    WidgetsBinding.instance.addObserver(this);
    _initialize();
  }

  @visibleForTesting
  KeeperController.test(KeeperRepository repository, {bool open = true})
    : _repository = repository {
    WidgetsBinding.instance.addObserver(this);
    if (open) {
      _initialize();
    } else {
      summary = repository.summary;
    }
  }

  KeeperRepository? _repository;
  KeeperRepository? get repositoryForStartup => _repository;
  StreamSubscription<void>? _repositoryChanges;
  StreamSubscription<NativeIntake>? _nativeIntake;
  NativeBridge? _bridge;
  bool _disposed = false;
  bool _refreshing = false;
  bool _queuedRefresh = false;
  int _generation = 0;

  bool busy = false;
  Object? error;
  Object? startupError;
  bool needsPairing = false;
  KeeperSnapshot snapshot = const KeeperSnapshot(
    summary: SyncSummary(connection: ConnectionState.connecting),
  );
  SyncSummary summary = const SyncSummary(
    connection: ConnectionState.connecting,
  );
  final _quickAddRequests = StreamController<QuickAddDraft>.broadcast();
  final _signInLinks = StreamController<String>.broadcast();
  Stream<String> get signInLinks => _signInLinks.stream;
  Stream<QuickAddDraft> get quickAddRequests => _quickAddRequests.stream;

  KeeperRepository get repository {
    final repository = _repository;
    if (repository == null)
      throw const NativeFailure(
        'keeper.unavailable',
        'The native Keeper repository is not available.',
      );
    return repository;
  }

  bool get ready =>
      _repository != null &&
      !needsPairing &&
      startupError == null &&
      summary.canEdit;
  bool get isPreview => _repository?.kind == RepositoryKind.preview;

  Future<void> _initialize() async {
    busy = true;
    startupError = null;
    error = null;
    _notify();
    try {
      if (_repository == null) {
        _bridge = NativeBridge();
        _bridge!.onSaveIntake(_persistIntake);
        _nativeIntake = _bridge!.intake.listen(
          _receiveIntake,
          onError: (Object value) {
            error = value;
            _notify();
          },
        );
        _repository = NativeKeeperRepository(_bridge!);
      }
      await _repositoryChanges?.cancel();
      _repositoryChanges = repository.changes.listen((_) => refresh());
      summary = await repository.open();
      needsPairing = summary.connection == ConnectionState.unpaired;
      if (!needsPairing) await refresh();
      if (ready && _bridge != null) {
        _watchNativeChanges();
        final pending = await _bridge!.consumeIntake();
        for (final intake in pending) {
          if (intake.link?.scheme == 'keeper' &&
              intake.link?.host == 'signed-in') {
            await _receiveIntake(intake);
          } else {
            await _persistIntake(intake);
          }
        }
      }
    } on Object catch (value) {
      startupError = value;
      summary = SyncSummary(
        connection: ConnectionState.unavailable,
        message: value.toString(),
      );
    } finally {
      busy = false;
      _notify();
    }
  }

  Future<WorkspaceSession> beginConnection() async {
    if (_bridge == null) {
      await closeRepository();
      _repository = null;
      _bridge = NativeBridge();
      _repository = NativeKeeperRepository(_bridge!);
      // Opening the real client creates no demo or paired workspace by itself.
      summary = await repository.open();
      needsPairing = summary.connection == ConnectionState.unpaired;
    }
    return WorkspaceSession(_bridge!);
  }

  Future<void> finishConnection() async {
    needsPairing = false;
    startupError = null;
    await retryConnection();
  }

  Future<WorkspaceSession> workspaceSession() async {
    if (_repository is! NativeKeeperRepository || _bridge == null) {
      throw const NativeFailure(
        'keeper.native_required',
        'Workspace controls are available only in the native app.',
      );
    }
    return WorkspaceSession(_bridge!);
  }

  Future<void> selectWorkspace(String id) async {
    final session = await workspaceSession();
    final selected = await session.openWorkspace(id);
    summary = selected;
    needsPairing = false;
    startupError = null;
    await retryConnection();
  }

  Future<void> signOut() async {
    final session = await workspaceSession();
    // Rust rejects this while edits, uploads or encrypted share drafts are
    // pending. No UI confirmation may override that safeguard.
    await session.signOut();
    await retryConnection();
  }

  Future<void> retryConnection() async {
    _generation++;
    final native = _repository is NativeKeeperRepository;
    // A refreshed repository normally closes its native service. WorkspaceSession
    // is different: Rust has just paired/switched the same service, so closing it
    // would erase the selection before the repository can read its snapshot.
    if (!native && _repository?.kind == RepositoryKind.native) {
      await closeRepository();
      _repository = null;
    }
    await _initialize();
  }

  Future<void> startPreview() async {
    // Explicit user action only. A native error never silently becomes demo data.
    await closeRepository();
    _repository = PreviewKeeperRepository();
    startupError = null;
    needsPairing = false;
    await _initialize();
  }

  Future<void> _persistIntake(NativeIntake intake) async {
    if (intake.link?.scheme == 'keeper' && intake.link?.host == 'signed-in') {
      _signInLinks.add(intake.link.toString());
      return;
    }
    if (_repository == null || isPreview) {
      throw const NativeFailure(
        'keeper.intake_pending',
        'Keeper is not ready to save this share.',
      );
    }
    await repository.saveIntake(intake);
    await refresh();
  }

  Future<void> _receiveIntake(NativeIntake intake) async {
    try {
      final link = intake.link;
      if (link != null && link.scheme == 'keeper' && link.host == 'signed-in') {
        _signInLinks.add(link.toString());
        return;
      }
      if (_repository == null || !ready) {
        throw const NativeFailure(
          'keeper.intake_pending',
          'Keeper is still opening. Your share has not been acknowledged.',
        );
      }
      final draft = draftFromIntake(intake);
      if (intake.text == null && intake.link == null) {
        _quickAddRequests.add(draft);
        return;
      }
      if (!_quickAddRequests.hasListener) {
        await repository.saveDraft(draft);
      } else {
        _quickAddRequests.add(draft);
      }
    } on Object catch (value) {
      error = value;
      _notify();
    }
  }

  void _watchNativeChanges() {
    unawaited(_watchNativeChangesOnce());
  }

  Future<void> _watchNativeChangesOnce() async {
    final bridge = _bridge;
    final generation = _generation;
    if (bridge == null) return;
    try {
      await bridge.call('waitForChange');
      if (_disposed || generation != _generation || _bridge != bridge) return;
      await refresh();
      _watchNativeChanges();
    } on Object {
      if (_disposed || generation != _generation || _bridge != bridge) return;
      // A later foreground sync retries the watcher after a closed repository.
    }
  }

  Future<void> refresh() async {
    if (_disposed ||
        _repository == null ||
        needsPairing ||
        startupError != null)
      return;
    if (_refreshing) {
      _queuedRefresh = true;
      return;
    }
    _refreshing = true;
    final generation = _generation;
    try {
      final next = await repository.snapshot();
      if (_disposed || generation != _generation) return;
      snapshot = next;
      summary = next.summary;
      error = null;
      _notify();
    } on Object catch (value) {
      if (!_disposed && generation == _generation) {
        error = value;
        _notify();
      }
    } finally {
      _refreshing = false;
      if (_queuedRefresh && !_disposed) {
        _queuedRefresh = false;
        unawaited(refresh());
      }
    }
  }

  Future<T> action<T>(
    Future<T> Function(KeeperRepository repository) operation,
  ) async {
    try {
      final result = await operation(repository);
      await refresh();
      _notify();
      return result;
    } on Object catch (value) {
      error = value;
      _notify();
      rethrow;
    }
  }

  Future<String> quickAdd(QuickAddDraft draft) => action((repository) {
    if (draft.destination == QuickDestination.pin)
      return repository.createPin(draft);
    return repository.createBookmark(draft);
  });

  Future<void> requestQuickAdd([
    QuickAddDraft draft = const QuickAddDraft(),
  ]) async {
    _quickAddRequests.add(draft);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (_repository == null || _bridge == null) return;
    unawaited(
      _bridge!
          .call('setInFront', {'inFront': state == AppLifecycleState.resumed})
          .catchError((_) {}),
    );
    if (state == AppLifecycleState.resumed && ready) unawaited(refresh());
  }

  Future<void> closeRepository() async {
    _generation++;
    await _repositoryChanges?.cancel();
    _repositoryChanges = null;
    await _nativeIntake?.cancel();
    _nativeIntake = null;
    final repository = _repository;
    _repository = null;
    if (repository != null) {
      try {
        await repository.close();
      } on Object {
        // Closing the UI and stream must still complete when native close fails.
      }
    }
    final bridge = _bridge;
    _bridge = null;
    if (bridge != null) {
      try {
        await bridge.close();
      } on Object {
        // The next connection creates a fresh MethodChannel and native service.
      }
    }
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    unawaited(closeRepository());
    unawaited(_quickAddRequests.close());
    unawaited(_signInLinks.close());
    super.dispose();
  }
}
