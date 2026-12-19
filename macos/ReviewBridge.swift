import WebKit

@MainActor
final class ReviewBridge: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    private let page: URL
    private var lastClick: (time: TimeInterval, action: Review.Action)?
    private var active: (id: UUID, action: Review.Action, task: Task<Void, Never>)?

    init(page: URL) {
        self.page = page
    }

    func install(in controller: WKUserContentController) {
        // Capture real mouse, keyboard and accessibility clicks before React's handler.
        // The document cannot post to the private handler in the isolated content world.
        controller.add(self, contentWorld: .defaultClient, name: "reviewClick")
        controller.addUserScript(WKUserScript(source: """
            document.addEventListener('click', event => {
              if (!event.isTrusted) return;
              const button = event.target.closest?.('button[data-blind-ai],button[data-blind-predict],button[data-blind-growth]');
              if (!button || button.disabled) return;
              const mode = button.getAttribute('data-blind-predict');
              const action = button.hasAttribute('data-blind-growth') ? 'growth'
                : mode === null ? 'review' : mode === 'skill' ? 'skill' : 'predict';
              window.webkit.messageHandlers.reviewClick.postMessage(action);
            }, true);
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "blindAI")
        controller.add(self, contentWorld: .page, name: "blindCancel")
    }

    private func trusted(_ message: WKScriptMessage) -> Bool {
        message.frameInfo.isMainFrame && message.webView?.url?.absoluteURL == page
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard trusted(message) else { return }
        if message.name == "blindCancel", message.body as? Bool == true, let current = active, current.action != .review {
            current.task.cancel()
            active = nil
        } else if message.name == "reviewClick", let raw = message.body as? String,
           let action = Review.Action(rawValue: raw) {
            lastClick = (ProcessInfo.processInfo.systemUptime, action)
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        let click = lastClick
        lastClick = nil
        guard trusted(message), message.name == "blindAI", let click,
              ProcessInfo.processInfo.systemUptime - click.time < 3 else {
            replyHandler(nil, "请点击预测或复盘按钮发起请求。")
            return
        }
        guard active == nil else {
            replyHandler(nil, "上一次 AI 请求尚未结束，请稍后再试。")
            return
        }
        guard let request = Review.request(message.body, action: click.action) else {
            replyHandler(nil, "AI 请求参数无效，请检查模型、密钥和 Skill。")
            return
        }
        let id = UUID()
        let task = Task {
            // Cancellation permits an immediate retry. Never unlock the replacement task.
            defer { if active?.id == id { active = nil } }
            do {
                try Task.checkCancellation()
                let text = try await Review.fetch(request)
                try Task.checkCancellation()
                replyHandler(text, nil)
            } catch let failure as Review.Failure {
                replyHandler(nil, failure.message)
            } catch where Task.isCancelled {
                replyHandler(nil, click.action == .growth ? "复盘已取消。" : "预测已取消。")
            } catch {
                replyHandler(nil, request.url?.host == "127.0.0.1"
                    ? "无法连接本机模型，请检查本地服务和端口 1234。"
                    : "无法连接模型服务，请检查网络后重试。")
            }
        }
        active = (id, click.action, task)
    }
}
