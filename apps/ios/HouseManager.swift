import SwiftUI
import WebKit
import Security
import UserNotifications
import SQLite3

@main struct HouseManager: App {
    var body: some Scene { WindowGroup { WebApp() } }
}

struct WebApp: UIViewRepresentable {
    func makeCoordinator() -> Bridge { Bridge() }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(context.coordinator, contentWorld: .page, name: "house")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        let root = Bundle.main.resourceURL!.appendingPathComponent("dist")
        view.loadFileURL(root.appendingPathComponent("index.html"), allowingReadAccessTo: root)
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

enum StoreError: Error { case unavailable }

final class Ledger {
    private var db: OpaquePointer?
    init() {
        let url = URL.applicationSupportDirectory
        do {
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            guard sqlite3_open(url.appendingPathComponent("house.db").path, &db) == SQLITE_OK,
                  sqlite3_exec(db, "CREATE TABLE IF NOT EXISTS partitions(account_id TEXT,workspace_id TEXT,kind TEXT,body TEXT,PRIMARY KEY(account_id,workspace_id,kind))", nil,nil,nil) == SQLITE_OK
            else { throw StoreError.unavailable }
        } catch { sqlite3_close(db); db = nil }
    }
    deinit { sqlite3_close(db) }
    func perform(_ action: String, _ key: String, _ value: String) throws -> String {
        if key == "session" || key.hasPrefix("trust_") || key.hasPrefix("vault_") { return try session(action,value,key) }
        let parts = key.split(separator: "_").map(String.init)
        guard let db, parts.count >= 2 else { throw StoreError.unavailable }
        var args = Array(parts.suffix(2)) + [parts.count == 3 ? "backup" : "ledger"]
        let clause = " WHERE account_id=? AND workspace_id=? AND kind=?"
        var sql = "SELECT body FROM partitions" + clause
        if action == "remove" { sql = "DELETE FROM partitions" + clause }
        if action == "set" { sql = "INSERT OR REPLACE INTO partitions VALUES(?,?,?,?)"; args.append(value) }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db,sql,-1,&stmt,nil) == SQLITE_OK else { throw StoreError.unavailable }
        defer { sqlite3_finalize(stmt) }
        for (index,arg) in args.enumerated() {
            sqlite3_bind_text(stmt,Int32(index+1),arg,-1,unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        }
        let code = sqlite3_step(stmt)
        if code == SQLITE_ROW { return String(cString: sqlite3_column_text(stmt,0)) }
        guard code == SQLITE_DONE else { throw StoreError.unavailable }
        return action == "get" ? "" : "ok"
    }
    private func session(_ action: String, _ value: String, _ key: String) throws -> String {
        var query: [String:Any] = [kSecClass as String:kSecClassGenericPassword,
            kSecAttrService as String:"cn.house.manager", kSecAttrAccount as String:key]
        if action == "get" {
            query[kSecReturnData as String] = true
            var data: CFTypeRef?
            let code = SecItemCopyMatching(query as CFDictionary,&data)
            if code == errSecItemNotFound { return "" }
            guard code == errSecSuccess, let bytes = data as? Data else { throw StoreError.unavailable }
            return String(decoding:bytes,as:UTF8.self)
        }
        if action == "remove" {
            let code = SecItemDelete(query as CFDictionary)
            guard code == errSecSuccess || code == errSecItemNotFound else { throw StoreError.unavailable }
        } else {
            let attrs: [String:Any] = [kSecValueData as String:Data(value.utf8),
                kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
            var code = SecItemUpdate(query as CFDictionary,attrs as CFDictionary)
            if code == errSecItemNotFound {
                query.merge(attrs) { _,new in new }
                code = SecItemAdd(query as CFDictionary,nil)
            }
            guard code == errSecSuccess else { throw StoreError.unavailable }
        }
        return "ok"
    }
}

@MainActor final class Bridge: NSObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    let store = Ledger()
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        decisionHandler(url?.isFileURL == true && url?.lastPathComponent == "index.html" ? .allow : .cancel)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.webView?.url?.isFileURL == true,
              let args = message.body as? [String:String], let action = args["action"],
              let key = args["key"], let value = args["value"] else { replyHandler(nil,"无效来源"); return }
        Task { @MainActor in
            do {
                let center = UNUserNotificationCenter.current()
                switch action {
                case "permissions":
                    let granted = try await center.requestAuthorization(options:[.alert,.sound])
                    replyHandler(granted ? "通知已开启" : "请到系统设置开启通知",nil)
                case "schedule":
                    center.removeAllPendingNotificationRequests()
                    let dates = try JSONDecoder().decode([String].self,from:Data(value.utf8))
                    if dates.isEmpty { center.removeAllDeliveredNotifications() }
                    let clock=key.split(separator:":").compactMap { Int($0) }
                    let hour=clock.count == 2 ? clock[0] : 9
                    let minute=clock.count == 2 ? clock[1] : 0
                    for date in dates {
                        let parts = date.split(separator:"-").compactMap { Int($0) }
                        guard parts.count == 3 else { continue }
                        let time = DateComponents(year:parts[0],month:parts[1],day:parts[2],hour:hour,minute:minute)
                        guard let at = Calendar(identifier:.gregorian).date(from:time), at > Date() else { continue }
                        let content = UNMutableNotificationContent()
                        content.title = "房管家"
                        content.body = "有待处理事项，请打开应用查看"
                        content.sound = .default
                        let trigger = UNCalendarNotificationTrigger(dateMatching:time,repeats:false)
                        try await center.add(UNNotificationRequest(identifier:date,content:content,trigger:trigger))
                    }
                    replyHandler("ok",nil)
                case "export":
                    guard let host = message.webView?.window?.rootViewController,
                          !key.contains("/"), key.hasPrefix("house-manager-") else { throw StoreError.unavailable }
                    let file = FileManager.default.temporaryDirectory.appendingPathComponent(key)
                    try Data(value.utf8).write(to:file,options:[.atomic,.completeFileProtection])
                    let share = UIActivityViewController(activityItems:[file],applicationActivities:nil)
                    share.popoverPresentationController?.sourceView = host.view
                    share.completionWithItemsHandler = { _,_,_,_ in try? FileManager.default.removeItem(at:file) }
                    host.present(share,animated:true)
                    replyHandler("ok",nil)
                default: replyHandler(try store.perform(action,key,value),nil)
                }
            } catch { replyHandler(nil,"本机操作失败") }
        }
    }
}
