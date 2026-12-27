// Synthetic tests. No live accessibility checks, input events, browser or Zwift process.
import Foundation

let tmp = URL(fileURLWithPath: CommandLine.arguments[1])
let resources = URL(fileURLWithPath: CommandLine.arguments[2])
let settings = LaunchSettings(data: tmp, resources: resources)
// The server chooses the port (portwahl.mjs); the launcher must not pin one.
precondition(!settings.arguments.contains("--port") && settings.control(port: 8790).port == 8790
    && settings.arguments.contains("--mac-launcher")
    && settings.node.lastPathComponent == "node" && settings.node.deletingLastPathComponent().lastPathComponent == "Helpers")
let config = tmp.appendingPathComponent("einstellungen.json")
let keys = ["openControl", "openLog", "quit", "serverStopped", "startFailed", "timeout",
            "nodeRequired", "pressEnter", "starting"]
for lang in ["en", "de", "fr", "it", "es"] {
    try Data("{\"lang\":\"\(lang)\"}".utf8).write(to: config)
    let bundle = settings.strings(preferred: ["es-ES"])
    precondition(bundle.bundleURL.lastPathComponent == lang + ".lproj")
    for key in keys {
        let value = bundle.localizedString(forKey: key, value: nil, table: nil)
        precondition(!value.isEmpty && value != key, "\(lang): \(key)")
    }
}
try Data("{}".utf8).write(to: config)
precondition(settings.strings(preferred: ["fr-CA"]).bundleURL.lastPathComponent == "fr.lproj")

precondition(Launcher.parseHandshake("ready 8787") == .ready(8787))
precondition(Launcher.parseHandshake("running 8790") == .running(8790))
for bad in ["ready", "ready\n", "ready x", "ready 80", "ready 8787 extra", "Datenordner: /x", "running 70000"] {
    precondition(Launcher.parseHandshake(bad) == nil, bad)
}

precondition(!isGame("ZwiftLauncher-OSX", pid: 42, verify: { _ in fatalError() }))
precondition(!isGame("ZwiftApp", pid: 42, verify: { _ in false }))
precondition(isGame("ZwiftAppSilicon", pid: 42, verify: { $0 == 42 }))
precondition(!signedGame(ProcessInfo.processInfo.processIdentifier))
let pid: pid_t = 42
var active = true, running = true, permitted = false
var requests = [Bool](), events = [String](), delays = [Double]()
var helper = Steering()
helper.window = { foreground in
    if foreground && !active { return nil }
    return GameWindow(pid: pid, rect: CGRect(x: 10, y: 20, width: 200, height: 100),
                      active: { active }, running: { running })
}
helper.cursor = { CGPoint(x: 60, y: 70) }
helper.allowed = { prompt in requests.append(prompt); return permitted }
helper.pause = { delays.append($0) }
helper.prepare = { input in
    let label: String
    switch input {
    case .click(let point):
        precondition(point == CGPoint(x: 60, y: 70))
        label = "click"
    case .key(let key): label = "key\(key)"
    }
    return ({ events.append("\($0) \(label) down") }, { events.append("\($0) \(label) up") })
}
let left = "K 37 75 120", right = "K 39 77 120 0.25 0.5", uturn = "K 40 80 2300"
precondition(helper.handle("P") == "pos:0.250000 0.500000")
precondition(helper.handle("K 99 77 120 prompt") == "error")
precondition(helper.handle(left + " 2 0.5 prompt") == "error")
active = false
precondition(helper.handle(left + " prompt") == "no:")
precondition(requests.isEmpty && events.isEmpty)
active = true
precondition(helper.handle(left) == "permission:")
precondition(helper.handle(left + " prompt") == "permission:")
precondition(requests == [false, true] && events.isEmpty)
permitted = true
precondition(helper.handle(right) == "ok")
precondition(events == ["42 click down", "42 click up", "42 key124 down", "42 key124 up"])
precondition(delays == [0.06, 0.35, 0.12])
events.removeAll()
for loss in [0.06, 0.35] {
    active = true
    helper.pause = { if $0 == loss { active = false } }
    precondition(helper.handle(right) == "no:")
    precondition(events == ["42 click down", "42 click up"])
    events.removeAll()
}
active = true
helper.pause = { precondition($0 == 2.3); active = false }
precondition(helper.handle(uturn) == "no:")
precondition(events == ["42 key125 down", "42 key125 up"])
events.removeAll()
active = true
helper.pause = { _ in running = false }
precondition(helper.handle(left) == "no:")
precondition(events == ["42 key123 down"])
events.removeAll()
running = true
helper.allowed = { _ in active = false; return true }
precondition(helper.handle(right) == "no:" && events.isEmpty)
print("macOS launcher, localization and steering tests passed.")
