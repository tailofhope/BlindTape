import AppKit
import UniformTypeIdentifiers
import WebKit

@MainActor
final class Trainer: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow!
    private let page = Bundle.main.url(forResource: "index", withExtension: "html")!.absoluteURL

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = makeMenu()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        ReviewBridge(page: page).install(in: config.userContentController)
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = false

        let style: NSWindow.StyleMask = [.titled, .closable, .resizable, .miniaturizable]
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1360, height: 865)
        let space = NSWindow.contentRect(forFrameRect: screen, styleMask: style)
        let size = NSSize(width: min(1360, space.width), height: min(865, space.height))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: style,
                          backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.title = "BlindTape"
        window.contentMinSize = NSSize(width: min(900, size.width), height: min(650, size.height))
        window.contentView = view
        window.center()
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(view)
        NSApp.activate(ignoringOtherApps: true)
        view.loadFileURL(page, allowingReadAccessTo: page)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame == true, action.request.url?.absoluteURL == page,
              !action.shouldPerformDownload else { return .cancel }
        return .allow
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        guard frame.isMainFrame, webView.url?.absoluteURL == page,
              !parameters.allowsMultipleSelection, !parameters.allowsDirectories else { return nil }
        let picker = NSOpenPanel()
        picker.message = "导入一个本机 Skill 文件"
        picker.allowedContentTypes = ["md", "txt"].compactMap { UTType(filenameExtension: $0) }
        picker.canChooseDirectories = false
        picker.allowsMultipleSelection = false
        guard await picker.beginSheetModal(for: window) == .OK,
              let url = picker.url, url.isFileURL, ["md", "txt"].contains(url.pathExtension.lowercased()),
              let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
              info.isRegularFile == true, info.volumeIsLocal == true else { return nil }
        return [url]
    }

    private func makeMenu() -> NSMenu {
        let bar = NSMenu()
        func menu(_ name: String) -> NSMenu {
            let items = NSMenu(title: name)
            bar.addItem(withTitle: name, action: nil, keyEquivalent: "").submenu = items
            return items
        }
        let app = menu("BlindTape")
        app.addItem(withTitle: "关于 BlindTape", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 BlindTape", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出 BlindTape", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = menu("编辑")
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let windows = menu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windows.addItem(withTitle: "切换全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
            .keyEquivalentModifierMask = [.control, .command]
        return bar
    }
}

let app = NSApplication.shared
let trainer = Trainer()
app.setActivationPolicy(.regular)
app.delegate = trainer
app.run()
