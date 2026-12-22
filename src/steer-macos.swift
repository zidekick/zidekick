// macOS steering helper. The worker serializes stdin commands, leaving the main
// run loop free to update NSWorkspace while waiting for input or holding a key.
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import Security

// The game may be a standalone executable without an NSBundle. Check its live
// code signature, including Zwift's Developer ID, before accepting a target.
func signedGame(_ pid: pid_t) -> Bool {
    let flags = SecCSFlags()
    var code: SecCode?
    var requirement: SecRequirement?
    let attributes = [kSecGuestAttributePid as String: NSNumber(value: pid)] as CFDictionary
    let rule = #"anchor apple generic and identifier "com.zwift.zwiftgame" and certificate leaf[subject.OU] = "C2GM8Y9VFM""#
    guard SecCodeCopyGuestWithAttributes(nil, attributes, flags, &code) == errSecSuccess, let code,
          SecRequirementCreateWithString(rule as CFString, flags, &requirement) == errSecSuccess,
          let requirement else { return false }
    return SecCodeCheckValidity(code, flags, requirement) == errSecSuccess
}

func isGame(_ executable: String?, pid: pid_t, verify: (pid_t) -> Bool = signedGame) -> Bool {
    ["ZwiftApp", "ZwiftAppSilicon"].contains(executable ?? "") && verify(pid)
}

struct GameWindow {
    let pid: pid_t
    let rect: CGRect
    let active: () -> Bool
    let running: () -> Bool
}

func gameWindow(_ requireForeground: Bool) -> GameWindow? {
    DispatchQueue.main.sync {
        let workspace = NSWorkspace.shared
        // Only calibration can look for a window behind the control panel.
        let candidates = requireForeground ? [workspace.frontmostApplication].compactMap { $0 } : workspace.runningApplications
        guard let app = candidates.first(where: { isGame($0.executableURL?.lastPathComponent, pid: $0.processIdentifier) }),
              let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
        else { return nil }
        let pid = app.processIdentifier
        for window in windows {
            guard (window[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
                  (window[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
                  let bounds = window[kCGWindowBounds as String] as? [String: Any],
                  let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
                  rect.width > 100, rect.height > 100 else { continue }
            return GameWindow(pid: pid, rect: rect,
                active: { DispatchQueue.main.sync { !app.isTerminated && workspace.frontmostApplication == app } },
                running: { DispatchQueue.main.sync { !app.isTerminated } })
        }
        return nil
    }
}

func permission(_ prompt: Bool) -> Bool {
    if !AXIsProcessTrusted() {
        if prompt {
            let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
            _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
        }
        return false
    }
    if !CGPreflightPostEventAccess() {
        if prompt { _ = CGRequestPostEventAccess() }
        return false
    }
    return true
}

enum Input {
    case click(CGPoint)
    case key(CGKeyCode)

    func event(down: Bool) -> CGEvent? {
        switch self {
        case .click(let point):
            return CGEvent(mouseEventSource: nil, mouseType: down ? .leftMouseDown : .leftMouseUp,
                           mouseCursorPosition: point, mouseButton: .left)
        case .key(let code):
            return CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
        }
    }
}

typealias Post = (pid_t) -> Void

struct Steering {
    var window: (Bool) -> GameWindow? = gameWindow
    var allowed: (Bool) -> Bool = permission
    var cursor: () -> CGPoint? = { CGEvent(source: nil)?.location }
    var pause: (TimeInterval) -> Void = Thread.sleep(forTimeInterval:)
    var prepare: (Input) -> (down: Post, up: Post)? = { input in
        guard let down = input.event(down: true), let up = input.event(down: false) else { return nil }
        return ({ down.postToPid($0) }, { up.postToPid($0) })
    }

    // Always release a held key/button in the original game, even on focus loss.
    // Process-targeted events cannot turn into clicks or keystrokes in another app.
    func press(_ input: Input, in game: GameWindow, duration: TimeInterval) -> String {
        guard let events = prepare(input) else { return "error" }
        guard game.active() else { return "no:" }
        events.down(game.pid)
        pause(duration)
        guard game.running() else { return "no:" }
        events.up(game.pid)
        return game.active() ? "ok" : "no:"
    }

    func handle(_ line: String) -> String {
        var args = line.split(separator: " ")
        if args == ["P"] {
            guard let game = window(false) else { return "no:" }
            guard let point = cursor() else { return "error" }
            let r = game.rect
            return String(format: "pos:%.6f %.6f", (point.x - r.minX) / r.width, (point.y - r.minY) / r.height)
        }
        let prompt = args.last == "prompt"
        if prompt { args.removeLast() }
        guard (args.count == 4 || args.count == 6), args[0] == "K",
              let vk = Int(args[1]), let duration = Double(args[3]), duration > 0, duration <= 3000,
              let code = [37: UInt16(123), 39: UInt16(124), 40: UInt16(125)][vk]
        else { return "error" }
        guard let game = window(true) else { return "no:" }
        var click: CGPoint?
        if args.count == 6 {
            guard let x = Double(args[4]), let y = Double(args[5]), (0...1).contains(x), (0...1).contains(y)
            else { return "error" }
            let r = game.rect
            click = CGPoint(x: r.minX + x * r.width, y: r.minY + y * r.height)
        }
        guard allowed(prompt) else { return "permission:" }
        if let point = click {
            let result = press(.click(point), in: game, duration: 0.06)
            guard result == "ok" else { return result }
            pause(0.35)
        }
        return press(.key(code), in: game, duration: duration / 1000)
    }
}

#if !STEERING_TEST
let keepAlive = Port()
RunLoop.main.add(keepAlive, forMode: .default)
DispatchQueue.global(qos: .userInitiated).async {
    let steering = Steering()
    print("ready")
    fflush(stdout)
    while let line = readLine() {
        print(steering.handle(line))
        fflush(stdout)
    }
    exit(0)
}
RunLoop.main.run()
#endif
