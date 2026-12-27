import AppKit
import Foundation

struct LaunchSettings {
    // The server picks the port itself (8787, the saved one, or the next free one if another program has it)
    // and reports it on stdout; the control panel opens on exactly that port.
    func control(port: Int) -> URL { URL(string: "http://127.0.0.1:\(port)/steuerung")! }
    var node: URL { resources.deletingLastPathComponent().appendingPathComponent("Helpers/node") }
    let data: URL
    let resources: URL

    var arguments: [String] {
        [resources.appendingPathComponent("app/src/server.mjs").path,
         "--daten", data.path, "--ohne-fenster", "--mac-launcher"]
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
    private var port: Int?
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
                // Short delay so a "running <port>" line still in the pipe is handled first.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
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
            // Only this child can signal a successful bind, even if another program owns the port.
            // "ready <port>": this server is listening. "running <port>": ZIDEKICK already runs there,
            // so open its control panel and quit this second copy.
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let reply = Launcher.handshake(signal.fileHandleForReading)
                DispatchQueue.main.async { [weak self] in
                    guard let self, !self.quitting, let reply else { return }
                    switch reply {
                    case .ready(let port):
                        guard self.server?.isRunning == true else { return }
                        self.port = port
                        self.ready = true
                        self.openControl()
                    case .running(let port):
                        self.quitting = true
                        NSWorkspace.shared.open(self.settings.control(port: port))
                        NSApp.terminate(nil)
                    }
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in
                if let self, !self.ready && !self.quitting { self.fail("timeout") }
            }
        } catch {
            fail("startFailed", detail: error.localizedDescription)
        }
    }

    enum Handshake: Equatable { case ready(Int), running(Int) }

    // Read stdout line by line until the server reports its state; nil at end of output.
    static func handshake(_ handle: FileHandle) -> Handshake? {
        var buffer = Data()
        while true {
            let chunk = handle.availableData
            if chunk.isEmpty { return nil }
            buffer.append(chunk)
            while let newline = buffer.firstIndex(of: 0x0A) {
                let line = String(decoding: buffer[buffer.startIndex..<newline], as: UTF8.self)
                buffer.removeSubrange(buffer.startIndex...newline)
                if let reply = parseHandshake(line) { return reply }
            }
            if buffer.count > 4096 { buffer.removeAll() }
        }
    }

    static func parseHandshake(_ line: String) -> Handshake? {
        let parts = line.split(separator: " ")
        guard parts.count == 2, let port = Int(parts[1]), (1024...65535).contains(port) else { return nil }
        switch parts[0] {
        case "ready": return .ready(port)
        case "running": return .running(port)
        default: return nil
        }
    }

    @objc private func openControl() {
        guard ready, let port, server?.isRunning == true, !quitting else { return }
        NSWorkspace.shared.open(settings.control(port: port))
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
