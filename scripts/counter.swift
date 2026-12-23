import AppKit

final class Counter: NSObject, NSApplicationDelegate {
    let count = NSTextField(labelWithString: "0")
    @objc func increment() { count.integerValue += 1 }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

let app = NSApplication.shared
let counter = Counter()
app.delegate = counter
app.setActivationPolicy(.regular)
let menu = NSMenu()
let edit = NSMenu(title: "Edit")
edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
menu.addItem(NSMenuItem())
menu.addItem(NSMenuItem())
menu.items.last!.submenu = edit
app.mainMenu = menu
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 720, height: 320),
                      styleMask: [.titled, .closable, .resizable, .miniaturizable],
                      backing: .buffered, defer: false)
window.title = "Span external test counter"
window.minSize = NSSize(width: 420, height: 260)
let field = NSTextField(string: "replace me")
let button = NSButton(title: "Count", target: counter, action: #selector(Counter.increment))
let stack = NSStackView(views: [field, button, counter.count])
stack.orientation = .vertical
stack.spacing = 22
stack.translatesAutoresizingMaskIntoConstraints = false
window.contentView!.addSubview(stack)
for control in [field, button, counter.count] as [NSControl] { control.font = .systemFont(ofSize: 24) }
NSLayoutConstraint.activate([
    stack.leadingAnchor.constraint(equalTo: window.contentView!.leadingAnchor, constant: 20),
    stack.trailingAnchor.constraint(equalTo: window.contentView!.trailingAnchor, constant: -20),
    stack.centerYAnchor.constraint(equalTo: window.contentView!.centerYAnchor),
    field.widthAnchor.constraint(equalTo: stack.widthAnchor)
])
window.center()
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
if CommandLine.arguments.contains("--check") {
    button.performClick(nil)
    precondition(counter.count.integerValue == 1)
} else { app.run() }
