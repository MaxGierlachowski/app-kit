import ExpoModulesCore
import StoreKit

/// Facts about this copy of the app; src/updates.ts decides what they mean. Reads local facts only: a receipt refresh or
/// AppTransaction may ask for the password of the Apple Account.
public final class MxgiAppKitModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MxgiAppKit")
    Events("onDownloaded")

    AsyncFunction("installed") { () async -> [String: Any] in
      [
        "id": Bundle.main.bundleIdentifier ?? "",
        "version": Self.info("CFBundleShortVersionString"),
        "build": Self.info("CFBundleVersion"),
        "origin": Self.origin,
        "country": await Self.country(),
        "tv": Self.isTV,
      ]
    }
  }

  private static func info(_ key: String) -> String {
    Bundle.main.object(forInfoDictionaryKey: key) as? String ?? ""
  }

  private static var isTV: Bool {
    #if os(tvOS)
    return true
    #else
    return false
    #endif
  }

  /// "sandboxReceipt" in TestFlight, "receipt" from the App Store, "development" for the simulator, Xcode, ad hoc and
  /// enterprise installs: the provisioning profile of those names devices, store builds have none or one without.
  private static let origin: String = {
    #if targetEnvironment(simulator)
    return "development"
    #else
    if let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
      let profile = try? Data(contentsOf: url),
      ["ProvisionedDevices", "ProvisionsAllDevices"].contains(where: { profile.range(of: Data($0.utf8)) != nil })
    {
      return "development"
    }
    return Bundle.main.appStoreReceiptURL?.lastPathComponent ?? ""
    #endif
  }()

  /// Country of the App Store account, else of the settings. StoreKit answers "DEU", Apple's lookup wants "DE".
  private static func country() async -> String {
    if let code = await Storefront.current?.countryCode,
      let region = Locale(identifier: "und_\(code)").region?.identifier, region.count == 2
    {
      return region
    }
    return Locale.current.region?.identifier ?? ""
  }
}
