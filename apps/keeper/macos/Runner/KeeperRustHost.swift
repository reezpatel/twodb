import Cocoa
import FlutterMacOS

private typealias NewService = @convention(c) () -> UnsafeMutablePointer<CChar>?
private typealias CallService = @convention(c) (UnsafePointer<CChar>?, UnsafePointer<CChar>?, UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar>?
private typealias OpenMac = @convention(c) (UnsafePointer<CChar>?, UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar>?
private typealias CloseService = @convention(c) (UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar>?
private typealias FreeString = @convention(c) (UnsafeMutablePointer<CChar>?) -> Void

/** Same operation names and JSON envelope as the Android JNI host. */
final class KeeperRustHost {
  enum HostError: Error { case libraryUnavailable, invalidResponse }

  private var library: UnsafeMutableRawPointer?
  private var service: String?
  private var newService: NewService?
  private var callService: CallService?
  private var openMac: OpenMac?
  private var closeService: CloseService?
  private var freeString: FreeString?
  private let queue = DispatchQueue(label: "io.twodb.keeper.rust", qos: .userInitiated)

  func dispatch(_ method: String, arguments: [String: Any], result: @escaping FlutterResult) {
    queue.async { [self] in
      do {
        let response = try call(method, arguments: arguments)
        DispatchQueue.main.async { result(response) }
      } catch HostError.libraryUnavailable {
        DispatchQueue.main.async {
          result(Self.errorEnvelope(code: "bridge.unavailable", message: "libkeeper_client.dylib is not bundled with this Mac build. Keeper cannot open encrypted storage or save anything."))
        }
      } catch {
        DispatchQueue.main.async {
          // Never include native arguments/results in logs or errors: they may contain private URLs.
          result(Self.errorEnvelope(code: "native.host", message: "The Keeper native host could not complete this operation. No success is assumed.", retriable: true))
        }
      }
    }
  }

  private func load() throws {
    if library != nil { return }
    let candidates = [
      Bundle.main.privateFrameworksURL?.appendingPathComponent("libkeeper_client.dylib").path,
      Bundle.main.bundleURL.appendingPathComponent("Contents/Frameworks/libkeeper_client.dylib").path,
      Bundle.main.resourceURL?.appendingPathComponent("libkeeper_client.dylib").path,
    ].compactMap { $0 }
    guard let path = candidates.first(where: { FileManager.default.fileExists(atPath: $0) }),
          let handle = dlopen(path, RTLD_NOW | RTLD_LOCAL) else {
      throw HostError.libraryUnavailable
    }
    library = handle
    newService = try symbol("keeper_new_service", as: NewService.self)
    callService = try symbol("keeper_call", as: CallService.self)
    openMac = try symbol("keeper_open_macos", as: OpenMac.self)
    closeService = try symbol("keeper_close_service", as: CloseService.self)
    // The shared ABI must export keeper_free_string for every returned string.
    freeString = try symbol("keeper_free_string", as: FreeString.self)
  }

  private func symbol<T>(_ name: String, as: T.Type) throws -> T {
    guard let library, let pointer = dlsym(library, name) else { throw HostError.libraryUnavailable }
    return unsafeBitCast(pointer, to: T.self)
  }

  private func call(_ method: String, arguments: [String: Any]) throws -> String {
    if method == "deviceName" { return Host.current().localizedName ?? "Mac" }
    try load()
    let data = try JSONSerialization.data(withJSONObject: arguments)
    let json = String(data: data, encoding: .utf8) ?? "{}"
    if method == "open" {
      if service == nil {
        guard let newService else { throw HostError.libraryUnavailable }
        let created = try takeString(newService())
        let decoded = try JSONSerialization.jsonObject(with: Data(created.utf8)) as? [String: Any]
        service = decoded?["value"] as? String
      }
      guard let service, let openMac else { throw HostError.invalidResponse }
      return try takeString(service.withCString { handle in json.withCString { body in openMac(handle, body) } })
    }
    if method == "close" {
      guard let service, let closeService else { return Self.envelope(NSNull()) }
      defer { self.service = nil }
      return try takeString(service.withCString { closeService($0) })
    }
    if service == nil {
      guard let newService else { throw HostError.libraryUnavailable }
      service = try takeString(newService())
      let decoded = try JSONSerialization.jsonObject(with: Data((service ?? "").utf8)) as? [String: Any]
      service = decoded?["value"] as? String
    }
    guard let service, let callService else { throw HostError.invalidResponse }
    return try takeString(service.withCString { handle in method.withCString { name in json.withCString { body in callService(handle, name, body) } } })
  }

  private func takeString(_ pointer: UnsafeMutablePointer<CChar>?) throws -> String {
    guard let pointer else { throw HostError.invalidResponse }
    defer { freeString?(pointer) }
    return String(cString: pointer)
  }

  func close() {
    queue.sync {
      if let service, let closeService {
        _ = try? takeString(service.withCString { closeService($0) })
      }
      service = nil
      if let library { dlclose(library) }
      library = nil
    }
  }

  static func envelope(_ value: Any) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: ["ok": true, "value": value]) else { return #"{"ok":false,"error":{"code":"bridge.invalid","message":"Invalid native response."}}"# }
    return String(data: data, encoding: .utf8) ?? "{}"
  }

  static func errorEnvelope(code: String, message: String, retriable: Bool = false) -> String {
    envelopeError(code: code, message: message, retriable: retriable)
  }

  private static func envelopeError(code: String, message: String, retriable: Bool) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: ["ok": false, "error": ["code": code, "message": message, "retriable": retriable, "offline": false]]) else { return "{}" }
    return String(data: data, encoding: .utf8) ?? "{}"
  }
}
