import AppKit

final class Delegate: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    var count = 0
    let status = NSTextField(labelWithString: "Status: 0")
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        let menu = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Encerrar ensaio", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        menu.addItem(appItem)
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Editar")
        editMenu.addItem(withTitle: "Selecionar tudo", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenu.addItem(withTitle: "Copiar", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editItem.submenu = editMenu
        menu.addItem(editItem)
        NSApp.mainMenu = menu
        window = NSWindow(contentRect: NSRect(x: 150, y: 150, width: 500, height: 420),
                          styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "Mãozinha — ensaio descartável"
        let input = NSTextField(frame: NSRect(x: 30, y: 345, width: 440, height: 28))
        input.stringValue = "inicial"
        input.setAccessibilityIdentifier("fixture-input")
        let secure = NSSecureTextField(frame: NSRect(x: 30, y: 305, width: 220, height: 28))
        secure.stringValue = "fixture-secret-value"
        secure.setAccessibilityIdentifier("fixture-secure")
        let button = NSButton(title: "Confirmar teste", target: self, action: #selector(confirm))
        button.frame = NSRect(x: 30, y: 255, width: 180, height: 34)
        button.setAccessibilityIdentifier("fixture-button")
        status.frame = NSRect(x: 240, y: 260, width: 200, height: 28)
        status.setAccessibilityIdentifier("fixture-status")
        let scroll = NSScrollView(frame: NSRect(x: 30, y: 30, width: 440, height: 205))
        scroll.hasVerticalScroller = true
        let text = NSTextView(frame: NSRect(x: 0, y: 0, width: 420, height: 3000))
        text.string = (0..<150).map { "Linha \($0) do ensaio" }.joined(separator: "\n")
        text.isEditable = false
        text.setAccessibilityIdentifier("fixture-scroll-text")
        scroll.documentView = text
        for view in [input, secure, button, status, scroll] { window.contentView!.addSubview(view) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
    @objc func confirm() { count += 1; status.stringValue = "Status: \(count)" }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
app.run()
