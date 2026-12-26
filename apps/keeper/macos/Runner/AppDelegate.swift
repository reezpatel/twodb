import Cocoa
import FlutterMacOS

@main
class AppDelegate: FlutterAppDelegate {
  private let rustHost = KeeperRustHost()
  private var nativeChannel: FlutterMethodChannel?
  private var statusItem: NSStatusItem?
  private var quickAddShortcut: GlobalShortcut?

  override func applicationDidFinishLaunching(_ notification: Notification) {
    super.applicationDidFinishLaunching(notification)
    guard let controller = NSApplication.shared.windows.compactMap({ $0.contentViewController as? FlutterViewController }).first else { return }
    nativeChannel = FlutterMethodChannel(name: "io.twodb.keeper/native", binaryMessenger: controller.engine.binaryMessenger)
    nativeChannel?.setMethodCallHandler { [weak self] call, result in
      guard let self else { return }
      if call.method == "takeIntake" {
        result(KeeperRustHost.envelope([]))
        return
      }
      let arguments = call.arguments as? [String: Any] ?? [:]
      self.rustHost.dispatch(call.method, arguments: arguments, result: result)
    }
    configureMenuAndShortcut()
    // Registers keeper:// deep links with LaunchServices through Info.plist.
    NSAppleEventManager.shared().setEventHandler(self, andSelector: #selector(handleURL(_:withReply:)), forEventClass: AEEventClass(kInternetEventClass), andEventID: AEEventID(kAEGetURL))
  }

  override func application(_ application: NSApplication, open urls: [URL]) {
    for url in urls { forward(url) }
  }

  @objc private func handleURL(_ event: NSAppleEventDescriptor, withReply reply: NSAppleEventDescriptor) {
    guard let value = event.paramDescriptor(forKeyword: AEKeyword(keyDirectObject))?.stringValue, let url = URL(string: value) else { return }
    forward(url)
  }

  private func forward(_ url: URL) {
    guard url.scheme == "keeper", (url.absoluteString.utf8.count <= 8192) else { return }
    NSApplication.shared.activate(ignoringOtherApps: true)
    nativeChannel?.invokeMethod("intake", arguments: ["kind": "deepLink", "url": url.absoluteString], result: { response in
      if let error = response as? FlutterError {
        // Do not acknowledge malformed/unhandled links. No save or success UI follows.
        NSLog("Keeper deep link was not accepted (%@).", error.code)
      }
    })
  }

  private func configureMenuAndShortcut() {
    let quickItem = NSMenuItem(title: "Quick Add to Keeper", action: #selector(openQuickAdd), keyEquivalent: "k")
    quickItem.keyEquivalentModifierMask = [.command, .shift]
    quickItem.target = self
    if let main = NSApplication.shared.mainMenu {
      let menu = NSMenu(title: "Keeper")
      menu.addItem(quickItem)
      let item = NSMenuItem(title: "Keeper", action: nil, keyEquivalent: "")
      item.submenu = menu
      main.insertItem(item, at: min(1, main.numberOfItems))
    }
    quickAddShortcut = GlobalShortcut { [weak self] in self?.openQuickAdd() }
    quickAddShortcut?.register()
    let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    status.button?.image = NSImage(systemSymbolName: "bookmark", accessibilityDescription: "Keeper")
    status.button?.toolTip = "Keeper"
    let menu = NSMenu()
    let quick = NSMenuItem(title: "Quick Add", action: #selector(openQuickAdd), keyEquivalent: "k")
    quick.keyEquivalentModifierMask = [.command, .shift]
    quick.target = self
    menu.addItem(quick)
    let open = NSMenuItem(title: "Open Keeper", action: #selector(openKeeper), keyEquivalent: "")
    open.target = self
    menu.addItem(open)
    menu.addItem(.separator())
    menu.addItem(NSMenuItem(title: "Quit Keeper", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
    status.menu = menu
    statusItem = status
  }

  @objc private func openQuickAdd() {
    NSApplication.shared.activate(ignoringOtherApps: true)
    if NSApplication.shared.windows.isEmpty { NSApplication.shared.unhide(self) }
    // Flutter always shows confirmation. Clipboard/deep-link prefill never saves.
    nativeChannel?.invokeMethod("quickAdd", arguments: nil)
  }

  @objc private func openKeeper() {
    NSApplication.shared.activate(ignoringOtherApps: true)
    NSApplication.shared.unhide(self)
  }

  override func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    if !hasVisibleWindows {
      for window in sender.windows { window.makeKeyAndOrderFront(self) }
    }
    return true
  }

  override func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    // Keep the tray/global quick-add available. Native writes finish on their serial queue.
    return false
  }

  override func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
    return true
  }

  override func applicationWillTerminate(_ notification: Notification) {
    quickAddShortcut?.unregister()
    nativeChannel?.setMethodCallHandler(nil)
    rustHost.close()
    super.applicationWillTerminate(notification)
  }
}

/** Carbon global hotkey, isolated to the Mac host. ⌘⇧K is the initial scaffold value. */
final class GlobalShortcut {
  private var reference: EventHotKeyRef?
  private var handler: EventHandlerRef?
  private let action: () -> Void

  init(action: @escaping () -> Void) { self.action = action }

  func register() {
    var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    let selfPointer = Unmanaged.passUnretained(self).toOpaque()
    InstallEventHandler(GetApplicationEventTarget(), { _, _, userData in
      guard let userData else { return noErr }
      let shortcut = Unmanaged<GlobalShortcut>.fromOpaque(userData).takeUnretainedValue()
      DispatchQueue.main.async { shortcut.action() }
      return noErr
    }, 1, &eventType, selfPointer, &handler)
    let id = EventHotKeyID(signature: OSType(0x4b505200), id: 1) // 'KPR\0'
    RegisterEventHotKey(UInt32(kVK_ANSI_K), UInt32(cmdKey | shiftKey), id, GetApplicationEventTarget(), 0, &reference)
  }

  func unregister() {
    if let reference { UnregisterEventHotKey(reference) }
    if let handler { RemoveEventHandler(handler) }
    reference = nil
    handler = nil
  }

  deinit { unregister() }
}
