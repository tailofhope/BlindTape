import WebKit

@MainActor
final class ReviewBridge: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    private let page: URL
    private var clickedAt: TimeInterval?
    private var busy = false

    init(page: URL) {
        self.page = page
    }

    func install(in controller: WKUserContentController) {
        // Capture real mouse, keyboard and accessibility clicks before React's handler.
        // The document cannot post to the private handler in the isolated content world.
        controller.add(self, contentWorld: .defaultClient, name: "reviewClick")
        controller.addUserScript(WKUserScript(source: """
            document.addEventListener('click', event => {
              if (event.isTrusted && event.target.closest?.('button[data-blind-ai]')) {
                window.webkit.messageHandlers.reviewClick.postMessage(true);
              }
            }, true);
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "blindAI")
    }

    private func trusted(_ message: WKScriptMessage) -> Bool {
        message.frameInfo.isMainFrame && message.webView?.url?.absoluteURL == page
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if trusted(message) && message.name == "reviewClick" {
            clickedAt = ProcessInfo.processInfo.systemUptime
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        let click = clickedAt
        clickedAt = nil
        guard trusted(message), message.name == "blindAI", let click,
              ProcessInfo.processInfo.systemUptime - click < 3 else {
            replyHandler(nil, "请点击复盘按钮发起请求。")
            return
        }
        guard !busy else {
            replyHandler(nil, "上一次复盘尚未结束，请稍后再试。")
            return
        }
        guard let request = Review.request(message.body) else {
            replyHandler(nil, "复盘参数无效，请检查模型名称和密钥。")
            return
        }
        busy = true
        Task {
            defer { busy = false }
            do {
                let text = try await Review.fetch(request)
                replyHandler(text, nil)
            } catch let failure as Review.Failure {
                replyHandler(nil, failure.message)
            } catch {
                replyHandler(nil, "无法连接模型服务，请检查网络后重试。")
            }
        }
    }
}
