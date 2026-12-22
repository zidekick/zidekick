import AppKit
import Foundation

struct LaunchSettings {
    // Keep the server and browser on the same port even if the shell defines PORT.
    let port = 8787
    var control: URL { URL(string: "http://127.0.0.1:\(port)/steuerung")! }
    var node: URL { resources.deletingLastPathComponent().appendingPathComponent("Helpers/node") }
    let data: URL
    let resources: URL

    var arguments: [String] {
        [resources.appendingPathComponent("app/src/server.mjs").path,
         "--daten", data.path, "--port", String(port), "--ohne-fenster", "--mac-launcher"]
    }

    // Re-read the control panel language whenever the menu opens.
    func strings(readSettings: Bool = true, preferred: [String] = Locale.preferredLanguages) -> Bundle {
        let file = data.appendingPathComponent("einstellungen.json")
        let config = readSettings ? (try? JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]) : nil
        let saved = config?["lang"] as? String
        let languages = ["de", "en", "es", "fr", "it"]
        let fallback = Bundle.preferredLocalizations(from: languages, forPreferences: preferred).first ?? "en"
        let lang = saved.flatMap { languages.contains($0) ? $0 : nil } ?? fallback
        return Bundle(url: resources.appendingPathComponent(lang + ".lproj")) ?? .main
    }
}

final class Launcher: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var server: Process?
    private var item: NSStatusItem?
    private var ready = false
    private var quitting = false
    private let settings = LaunchSettings(
        data: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("ZIDEKICK", isDirectory: true),
        resources: Bundle.main.resourceURL ?? Bundle.main.bundleURL)
    private var data: URL { settings.data }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = item?.button {
            let icon = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
                NSColor.black.setStroke()
                let ring = NSBezierPath(ovalIn: NSRect(x: 2.7, y: 2.7, width: 12.6, height: 12.6))
                ring.lineWidth = 1.6
                ring.stroke()
                let arrow = NSBezierPath()
                arrow.move(to: NSPoint(x: 6.5, y: 6.5))
                arrow.line(to: NSPoint(x: 9.1, y: 12.7))
                arrow.line(to: NSPoint(x: 9.9, y: 9.9))
                arrow.line(to: NSPoint(x: 12.7, y: 9.1))
                arrow.close()
                NSColor.black.setFill()
                arrow.fill()
                return true
            }
            icon.isTemplate = true
            button.image = icon
            button.setAccessibilityLabel("ZIDEKICK")
            button.toolTip = "ZIDEKICK"
        }
        let menu = NSMenu()
        menu.delegate = self
        menuNeedsUpdate(menu)
        item?.menu = menu
        start()
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        let strings = settings.strings(readSettings: ready)
        menu.removeAllItems()
        menu.addItem(withTitle: strings.localizedString(forKey: "openControl", value: nil, table: nil),
                     action: #selector(openControl), keyEquivalent: "")
        menu.addItem(withTitle: strings.localizedString(forKey: "openLog", value: nil, table: nil),
                     action: #selector(openLog), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: strings.localizedString(forKey: "quit", value: nil, table: nil),
                     action: #selector(quit), keyEquivalent: "q")
        for entry in menu.items where !entry.isSeparatorItem { entry.target = self }
    }

    private var logURL: URL { data.appendingPathComponent("protokoll.log") }

    private func start() {
        do {
            let signal = Pipe()
            let resources = settings.resources
            let app = resources.appendingPathComponent("app", isDirectory: true)
            let process = Process()
            process.executableURL = settings.node
            process.currentDirectoryURL = app
            process.arguments = settings.arguments
            process.standardOutput = signal
            process.standardError = FileHandle.nullDevice
            process.terminationHandler = { [weak self] child in
                DispatchQueue.main.async {
                    guard let self = self, !self.quitting else { return }
                    if child.terminationStatus == 0 {
                        self.quitting = true
                        NSApp.terminate(nil)
                    } else {
                        self.fail("serverStopped")
                    }
                }
            }
            server = process
            try process.run()
            // Only this child can signal a successful bind, even if another instance owns the port.
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let message = signal.fileHandleForReading.readData(ofLength: 6)
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.server?.isRunning == true, !self.quitting,
                          message == Data("ready\n".utf8) else { return }
                    self.ready = true
                    self.openControl()
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in
                if let self, !self.ready && !self.quitting { self.fail("timeout") }
            }
        } catch {
            fail("startFailed", detail: error.localizedDescription)
        }
    }

    @objc private func openControl() {
        guard ready, server?.isRunning == true, !quitting else { return }
        NSWorkspace.shared.open(settings.control)
    }

    @objc private func openLog() {
        guard (try? data.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) == false,
              (try? logURL.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { return }
        NSWorkspace.shared.open(logURL)
    }
    @objc private func quit() {
        quitting = true
        if server?.isRunning == true { server?.terminate() }
        NSApp.terminate(nil)
    }

    private func fail(_ key: String, detail: String = "") {
        guard !quitting else { return }
        quitting = true
        if server?.isRunning == true { server?.terminate() }
        let alert = NSAlert()
        let strings = settings.strings(readSettings: ready)
        alert.messageText = strings.localizedString(forKey: key, value: nil, table: nil)
        alert.informativeText = detail
        alert.addButton(withTitle: strings.localizedString(forKey: "openLog", value: nil, table: nil))
        alert.addButton(withTitle: strings.localizedString(forKey: "quit", value: nil, table: nil))
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertFirstButtonReturn { openLog() }
        NSApp.terminate(nil)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openControl()
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        if server?.isRunning == true { server?.terminate() }
    }
}
