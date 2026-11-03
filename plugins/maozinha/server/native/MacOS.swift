import AppKit
import ApplicationServices
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

struct DesktopError: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

final class CompletionBox<T> {
    let lock = NSLock()
    var result: Result<T, Error>?
}

func awaitCompletion<T>(_ start: (@escaping (T?, Error?) -> Void) -> Void) throws -> T {
    let box = CompletionBox<T>()
    start { value, error in
        box.lock.lock()
        defer { box.lock.unlock() }
        if let error { box.result = .failure(error) }
        else if let value { box.result = .success(value) }
        else { box.result = .failure(DesktopError("Operação não retornou resultado.")) }
    }
    let deadline = Date().addingTimeInterval(8)
    while Date() < deadline {
        box.lock.lock()
        let result = box.result
        box.lock.unlock()
        if let result { return try result.get() }
        RunLoop.current.run(until: Date().addingTimeInterval(0.01))
    }
    throw DesktopError("Operação demorou demais; observe o estado antes de repetir.")
}

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}

func axElement(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func point(_ element: AXUIElement) -> CGPoint? {
    guard let raw = attribute(element, kAXPositionAttribute), CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
    let value = raw as! AXValue
    guard AXValueGetType(value) == .cgPoint else { return nil }
    var result = CGPoint.zero
    return AXValueGetValue(value, .cgPoint, &result) ? result : nil
}

func size(_ element: AXUIElement) -> CGSize? {
    guard let raw = attribute(element, kAXSizeAttribute), CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
    let value = raw as! AXValue
    guard AXValueGetType(value) == .cgSize else { return nil }
    var result = CGSize.zero
    return AXValueGetValue(value, .cgSize, &result) ? result : nil
}

func boundsJSON(_ bounds: CGRect) -> [String: Any] {
    ["x": bounds.origin.x, "y": bounds.origin.y, "width": bounds.width, "height": bounds.height]
}

func screenInfo() -> [[String: Any]] {
    NSScreen.screens.enumerated().compactMap { index, screen in
        guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return nil }
        let display = CGDirectDisplayID(number.uint32Value)
        return ["index": index, "displayId": display, "name": screen.localizedName,
                "bounds": boundsJSON(CGDisplayBounds(display)), "backingScale": screen.backingScaleFactor]
    }
}

final class Desktop {
    struct Reference {
        let element: AXUIElement
        let pid: pid_t
        let created: Date
    }
    var references: [String: Reference] = [:]
    let source = CGEventSource(stateID: .hidSystemState)

    func requireAccessibility() throws {
        guard AXIsProcessTrusted() else {
            throw DesktopError("Acessibilidade não autorizada. Use desktop_request_permission e habilite o processo nos Ajustes do Sistema > Privacidade e Segurança > Acessibilidade.")
        }
    }

    func checkForeground(_ params: [String: Any]) throws {
        try requireAccessibility()
        guard let expected = params["expectedPid"] as? Int,
              NSWorkspace.shared.frontmostApplication?.processIdentifier == pid_t(expected) else {
            throw DesktopError("O aplicativo em primeiro plano mudou. Consulte desktop_apps e obtenha um novo snapshot antes de agir.")
        }
    }

    func checkPoint(_ x: Double, _ y: Double) throws -> CGPoint {
        let value = CGPoint(x: x, y: y)
        let valid = NSScreen.screens.contains { screen in
            guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return false }
            return CGDisplayBounds(CGDirectDisplayID(number.uint32Value)).contains(value)
        }
        guard valid else { throw DesktopError("Coordenada fora dos monitores conectados.") }
        return value
    }

    func mouse(_ type: CGEventType, at position: CGPoint, button: CGMouseButton = .left, count: Int = 1) throws {
        guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: position, mouseButton: button) else {
            throw DesktopError("Não foi possível criar evento do mouse.")
        }
        event.setIntegerValueField(.mouseEventClickState, value: Int64(count))
        event.post(tap: .cghidEventTap)
    }

    func keyboard(_ code: CGKeyCode, down: Bool, flags: CGEventFlags = []) throws {
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else {
            throw DesktopError("Não foi possível criar evento do teclado.")
        }
        event.flags = flags
        event.post(tap: .cghidEventTap)
    }

    func appInfo(_ app: NSRunningApplication) -> [String: Any] {
        ["pid": app.processIdentifier, "name": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "",
         "frontmost": app.processIdentifier == NSWorkspace.shared.frontmostApplication?.processIdentifier]
    }

    func activate(_ app: NSRunningApplication) throws {
        app.activate(options: [])
        let deadline = Date().addingTimeInterval(1)
        while NSWorkspace.shared.frontmostApplication?.processIdentifier != app.processIdentifier, Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier else {
            throw DesktopError("Não foi possível ativar o aplicativo alvo.")
        }
    }

    func snapshot(_ params: [String: Any]) throws -> [String: Any] {
        try requireAccessibility()
        let target = (params["pid"] as? Int).map { pid_t($0) } ?? NSWorkspace.shared.frontmostApplication?.processIdentifier
        guard let target, let app = NSRunningApplication(processIdentifier: target), !app.isTerminated else {
            throw DesktopError("Aplicativo não encontrado. Consulte desktop_apps.")
        }
        references.removeAll()
        let root = AXUIElementCreateApplication(target)
        AXUIElementSetMessagingTimeout(root, 0.4)
        let maxDepth = params["maxDepth"] as? Int ?? 8
        let maxNodes = params["maxNodes"] as? Int ?? 300
        let prefix = UUID().uuidString.prefix(8)
        var nodes: [[String: Any]] = []
        var visited = Set<AXUIElement>()
        var truncated = false
        let deadline = Date().addingTimeInterval(8)
        func walk(_ element: AXUIElement, depth: Int, parent: String?) {
            guard nodes.count < maxNodes, Date() < deadline else { truncated = true; return }
            guard !visited.contains(element) else { return }
            visited.insert(element)
            let ref = "\(prefix)-e\(nodes.count + 1)"
            let role = attribute(element, kAXRoleAttribute) as? String ?? "unknown"
            let subrole = attribute(element, kAXSubroleAttribute) as? String ?? ""
            let secure = subrole == "AXSecureTextField"
            var node: [String: Any] = ["ref": ref, "role": role, "depth": depth]
            if let parent { node["parent"] = parent }
            if !subrole.isEmpty { node["subrole"] = subrole }
            for name in [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute, kAXIdentifierAttribute] {
                if let value = attribute(element, name) as? String, !value.isEmpty { node[name] = String(value.prefix(1000)) }
            }
            if secure { node["valueRedacted"] = true }
            else if let value = attribute(element, kAXValueAttribute) {
                if let text = value as? String { node["value"] = String(text.prefix(2000)) }
                else if let number = value as? NSNumber { node["value"] = number }
            }
            if let enabled = attribute(element, kAXEnabledAttribute) as? Bool { node["enabled"] = enabled }
            if let position = point(element), let dimensions = size(element) {
                node["bounds"] = boundsJSON(CGRect(origin: position, size: dimensions))
            }
            var actions: CFArray?
            if AXUIElementCopyActionNames(element, &actions) == .success { node["actions"] = actions as? [String] ?? [] }
            nodes.append(node)
            references[ref] = Reference(element: element, pid: target, created: Date())
            let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
            guard depth < maxDepth else { if !children.isEmpty { truncated = true }; return }
            for child in children {
                guard nodes.count < maxNodes, Date() < deadline else { truncated = true; break }
                walk(child, depth: depth + 1, parent: ref)
            }
        }
        walk(root, depth: 0, parent: nil)
        return ["app": appInfo(app), "nodes": nodes, "truncated": truncated, "coordinateSpace": "global-screen-points-top-left",
                "referenceLifetimeSeconds": 60]
    }

    func elementAction(_ params: [String: Any]) throws -> [String: Any] {
        try requireAccessibility()
        guard let ref = params["ref"] as? String, let entry = references[ref], Date().timeIntervalSince(entry.created) < 60 else {
            throw DesktopError("Referência expirada ou desconhecida. Obtenha outro desktop_snapshot.")
        }
        let action = params["action"] as? String ?? ""
        if action == "set_value", params["value"] as? String == nil { throw DesktopError("set_value requer value.") }
        guard let app = NSRunningApplication(processIdentifier: entry.pid), !app.isTerminated else {
            throw DesktopError("O aplicativo foi encerrado. Obtenha outro snapshot.")
        }
        try activate(app)
        references.removeAll()
        let result: AXError
        switch action {
        case "press": result = AXUIElementPerformAction(entry.element, kAXPressAction as CFString)
        case "show_menu": result = AXUIElementPerformAction(entry.element, kAXShowMenuAction as CFString)
        case "focus": result = AXUIElementSetAttributeValue(entry.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        case "set_value": result = AXUIElementSetAttributeValue(entry.element, kAXValueAttribute as CFString, (params["value"] as! String) as CFString)
        default: throw DesktopError("Ação de acessibilidade desconhecida.")
        }
        guard result == .success else { throw DesktopError("Ação retornou AXError \(result.rawValue). O efeito pode ser incerto; observe a interface antes de repetir. Se não houver suporte, use coordenadas de um novo snapshot.") }
        return ["ok": true, "pid": entry.pid, "refreshSnapshot": true]
    }

    func screenshot(_ params: [String: Any]) throws -> [String: Any] {
        guard CGPreflightScreenCaptureAccess() else { throw DesktopError("Gravação de Tela não autorizada. Use desktop_request_permission com screen_capture e habilite nos Ajustes do Sistema.") }
        let index = params["screenIndex"] as? Int ?? 0
        let screens = screenInfo()
        guard index >= 0, index < screens.count else { throw DesktopError("Monitor não encontrado. Consulte desktop_permissions.") }
        let display = screens[index]["displayId"] as! CGDirectDisplayID
        guard #available(macOS 14.0, *) else { throw DesktopError("Capturas exigem macOS 14 ou superior.") }
        let content: SCShareableContent = try awaitCompletion { completion in
            SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true, completionHandler: completion)
        }
        guard let screen = content.displays.first(where: { $0.displayID == display }) else { throw DesktopError("Monitor não disponível para captura.") }
        let maxWidth = params["maxWidth"] as? Int ?? 1440
        let scale = min(1, Double(maxWidth) / Double(screen.width))
        let configuration = SCStreamConfiguration()
        configuration.width = max(1, Int(Double(screen.width) * scale))
        configuration.height = max(1, Int(Double(screen.height) * scale))
        configuration.showsCursor = true
        let filter = SCContentFilter(display: screen, excludingWindows: [])
        let image: CGImage = try awaitCompletion { completion in
            SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration, completionHandler: completion)
        }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
            throw DesktopError("Não foi possível codificar PNG.")
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw DesktopError("Falha na codificação PNG.") }
        let bounds = CGDisplayBounds(display)
        return ["image": (data as Data).base64EncodedString(), "screenIndex": index, "bounds": boundsJSON(bounds),
                "pixelWidth": image.width, "pixelHeight": image.height, "pointsPerPixelX": bounds.width / Double(image.width),
                "pointsPerPixelY": bounds.height / Double(image.height),
                "coordinateFormula": "globalX = bounds.x + imageX * pointsPerPixelX; globalY = bounds.y + imageY * pointsPerPixelY"]
    }

    func handle(_ operation: String, _ p: [String: Any]) throws -> [String: Any] {
        switch operation {
        case "permissions":
            return ["platform": "macos", "accessibility": AXIsProcessTrusted(), "screenCapture": CGPreflightScreenCaptureAccess(),
                    "executable": Bundle.main.executablePath ?? CommandLine.arguments[0], "screens": screenInfo()]
        case "request_permission":
            references.removeAll()
            switch p["permission"] as? String {
            case "accessibility":
                let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
                return ["granted": AXIsProcessTrustedWithOptions([key: true] as CFDictionary), "requiresUserAction": true]
            case "screen_capture": return ["granted": CGRequestScreenCaptureAccess(), "requiresUserAction": true]
            default: throw DesktopError("Permissão desconhecida.")
            }
        case "apps":
            return ["apps": NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map(appInfo)]
        case "open_app":
            guard let id = p["bundleId"] as? String else { throw DesktopError("Bundle ID ausente.") }
            references.removeAll()
            if let running = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == id && !$0.isTerminated }) {
                try activate(running)
                return appInfo(running)
            }
            guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else {
                throw DesktopError("Aplicativo não encontrado pelo bundle ID.")
            }
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = true
            let app: NSRunningApplication = try awaitCompletion { completion in
                NSWorkspace.shared.openApplication(at: url, configuration: configuration, completionHandler: completion)
            }
            try activate(app)
            return appInfo(app)
        case "snapshot": return try snapshot(p)
        case "element_action": return try elementAction(p)
        case "screenshot": return try screenshot(p)
        default: break
        }
        try checkForeground(p)
        references.removeAll()
        switch operation {
        case "click":
            let at = try checkPoint(p["x"] as! Double, p["y"] as! Double)
            let right = p["button"] as? String == "right"
            let button: CGMouseButton = right ? .right : .left
            for count in 1...(p["count"] as? Int ?? 1) {
                try mouse(right ? .rightMouseDown : .leftMouseDown, at: at, button: button, count: count)
                usleep(20_000)
                try mouse(right ? .rightMouseUp : .leftMouseUp, at: at, button: button, count: count)
                usleep(30_000)
            }
        case "type_text":
            let text = p["text"] as! String
            var chunks: [[UniChar]] = [[]]
            for scalar in text.unicodeScalars {
                let units = Array(String(scalar).utf16)
                if chunks[chunks.count - 1].count + units.count > 20 { chunks.append([]) }
                chunks[chunks.count - 1].append(contentsOf: units)
            }
            for utf16 in chunks where !utf16.isEmpty {
                try checkForeground(p)
                for down in [true, false] {
                    guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down) else { throw DesktopError("Falha ao criar evento Unicode.") }
                    event.flags = []
                    utf16.withUnsafeBufferPointer { event.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: $0.baseAddress) }
                    event.post(tap: .cghidEventTap)
                }
                usleep(1000)
            }
        case "key":
            let codes: [String: CGKeyCode] = [
                "a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,
                "1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,
                "]":30,"o":31,"u":32,"[":33,"i":34,"p":35,"enter":36,"l":37,"j":38,"'":39,"k":40,";":41,"\\":42,",":43,"/":44,"n":45,"m":46,".":47,
                "tab":48,"space":49,"`":50,"backspace":51,"escape":53,"f1":122,"f2":120,"f3":99,"f4":118,"f5":96,"f6":97,"f7":98,"f8":100,"f9":101,"f10":109,"f11":103,"f12":111,
                "home":115,"pageup":116,"delete":117,"end":119,"pagedown":121,"left":123,"right":124,"down":125,"up":126]
            guard let name = p["key"] as? String, let code = codes[name.lowercased()] else { throw DesktopError("Tecla desconhecida. Use desktop_type_text para texto livre.") }
            var flags: CGEventFlags = []
            for modifier in p["modifiers"] as? [String] ?? [] {
                switch modifier {
                case "command": flags.insert(.maskCommand)
                case "shift": flags.insert(.maskShift)
                case "option": flags.insert(.maskAlternate)
                case "control": flags.insert(.maskControl)
                default: throw DesktopError("Modificador desconhecido.")
                }
            }
            try keyboard(code, down: true, flags: flags)
            try keyboard(code, down: false, flags: [])
        case "scroll":
            let at = try checkPoint(p["x"] as! Double, p["y"] as! Double)
            try mouse(.mouseMoved, at: at)
            guard let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2,
                                      wheel1: Int32(p["dy"] as! Int), wheel2: Int32(p["dx"] as? Int ?? 0), wheel3: 0) else {
                throw DesktopError("Falha ao criar evento de rolagem.")
            }
            event.location = at
            event.post(tap: .cghidEventTap)
        case "drag":
            let from = try checkPoint(p["fromX"] as! Double, p["fromY"] as! Double)
            let to = try checkPoint(p["toX"] as! Double, p["toY"] as! Double)
            let duration = p["durationMs"] as? Int ?? 500
            try mouse(.leftMouseDown, at: from)
            defer { try? mouse(.leftMouseUp, at: to) }
            for step in 1...30 {
                let fraction = Double(step) / 30
                let at = CGPoint(x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction)
                try mouse(.leftMouseDragged, at: at)
                usleep(useconds_t(duration * 1000 / 30))
            }
        default: throw DesktopError("Operação desconhecida: \(operation)")
        }
        return ["ok": true, "refreshSnapshot": true]
    }
}

let desktop = Desktop()
while let line = readLine() {
    autoreleasepool {
        var id: Any = NSNull()
        var response: [String: Any]
        do {
            guard let data = line.data(using: .utf8), let request = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let operation = request["operation"] as? String else { throw DesktopError("Requisição inválida.") }
            id = request["id"] ?? NSNull()
            let result = try desktop.handle(operation, request["parameters"] as? [String: Any] ?? [:])
            response = ["id": id, "result": result]
        } catch { response = ["id": id, "error": String(describing: error)] }
        do {
            let bytes = try JSONSerialization.data(withJSONObject: response, options: [.sortedKeys])
            FileHandle.standardOutput.write(bytes)
            FileHandle.standardOutput.write(Data([10]))
        } catch {
            FileHandle.standardError.write(Data("Falha ao serializar resposta: \(error)\n".utf8))
        }
    }
}
