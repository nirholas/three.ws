import Foundation
import Security

/// Keeps the pairing token in the watch's keychain, on this device only.
enum Vault {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "watch-agent",
        kSecAttrAccount as String: "token",
    ]

    static var token: String? {
        get {
            var result: CFTypeRef?
            let find = query.merging([kSecReturnData as String: true]) { _, new in new }
            guard SecItemCopyMatching(find as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        }
        set {
            SecItemDelete(query as CFDictionary)
            guard let newValue else { return }
            let item = query.merging([
                kSecValueData as String: Data(newValue.utf8),
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            ]) { _, new in new }
            SecItemAdd(item as CFDictionary, nil)
        }
    }
}
