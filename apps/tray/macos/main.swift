import AppKit

// The controller owns discovery, credentials and actions. AppKit returns only a menu selection.
final class Tray: NSObject {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)

    @objc func selectItem(_ sender: NSMenuItem) {
        guard let token = sender.representedObject as? String else { return }
        FileHandle.standardOutput.write(Data((token + "\n").utf8))
    }

    func menu(_ rows: [[String: Any]]) -> NSMenu {
        let result = NSMenu()
        result.autoenablesItems = false
        for row in rows {
            if row["kind"] as? String == "separator" {
                result.addItem(.separator())
                continue
            }
            let entry = NSMenuItem(title: row["label"] as? String ?? "", action: nil, keyEquivalent: "")
            entry.toolTip = row["detail"] as? String
            entry.isEnabled = row["enabled"] as? Bool == true
            if let children = row["items"] as? [[String: Any]] {
                entry.submenu = menu(children)
            } else if let token = row["token"] as? String {
                entry.target = self
                entry.representedObject = token
                entry.action = #selector(selectItem(_:))
            }
            result.addItem(entry)
        }
        return result
    }

    func render(_ line: String) {
        guard let frame = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
              let rows = frame["items"] as? [[String: Any]] else { return }
        let symbols = ["attention": "bell.fill", "paused": "pause.circle", "offline": "bolt.slash", "active": "globe"]
        let symbol = symbols[frame["badge"] as? String ?? ""] ?? "globe.americas"
        item.button?.image = NSImage(systemSymbolName: symbol, accessibilityDescription: "HansOnHub")
        let count = frame["pendingCount"] as? Int ?? 0
        item.button?.title = count > 0 ? " \(count)" : ""
        item.button?.toolTip = frame["tooltip"] as? String
        item.menu = menu(rows)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let tray = Tray()
DispatchQueue.global().async {
    while let line = readLine() {
        DispatchQueue.main.async { tray.render(line) }
    }
    DispatchQueue.main.async { app.terminate(nil) }
}
app.run()
