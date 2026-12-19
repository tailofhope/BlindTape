import AppKit
import WebKit

// Exercise the bundled file in WebKit without a window, native network bridge or persistent store.
@main @MainActor
final class Smoke: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private let page = URL(fileURLWithPath: CommandLine.arguments[1]).absoluteURL
    private var view: WKWebView!
    private var reloading = false

    static func main() {
        let app = NSApplication.shared
        let test = Smoke()
        app.setActivationPolicy(.prohibited)
        app.delegate = test
        withExtendedLifetime(test) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        view = WKWebView(frame: NSRect(x: 0, y: 0, width: 1360, height: 865), configuration: config)
        view.navigationDelegate = self
        view.loadFileURL(page, allowingReadAccessTo: page)
        Task {
            try? await Task.sleep(for: .seconds(30))
            fail("WebKit timeout")
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame == true, action.request.url?.absoluteURL == page,
              !action.shouldPerformDownload else { return .cancel }
        return .allow
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Task {
            let saved = """
                (() => {
                  const profile = JSON.parse(localStorage.getItem('blind-tape.v1'))
                  return profile?.entries.length === 1 && profile.entries[0].direction === 'up'
                    && profile.entries[0].tags.length === 1
                    && profile.training.resultId === profile.entries[0].id
                    && !!document.querySelector('.result-heading h2')?.textContent
                    && !!document.querySelector('.date-line')
                })()
                """
            if reloading {
                await expect("restored result after reload", saved)
                exit(EXIT_SUCCESS)
            }
            await expect("anonymous question and chart", """
                document.querySelector('.chart-name h2')?.textContent === '匿名行情'
                  && document.querySelectorAll('.chart-card svg rect').length >= 60
                  && !document.querySelector('.date-line')
                  && !!document.querySelector('.question-card .bull')
                """)
            await expect("numeric quote and simultaneous MACD, RSI, volume and market legends", """
                (() => {
                  const quote = document.querySelector('.quote-strip')?.textContent?.trim()
                  return !!quote && /[0-9]/.test(quote)
                    && ['MACD', 'RSI', 'VOL', 'MARKET'].every(study =>
                      document.querySelector('.sub-legend[data-study="' + study + '"]'))
                })()
                """)
            await expect("empty isolated local storage", "JSON.parse(localStorage.getItem('blind-tape.v1'))?.entries.length === 0")
            await click(".question-card .bull")
            await expect("bullish selection", "document.querySelector('.bull').getAttribute('aria-pressed') === 'true'")
            await click(".reasons button")
            await expect("reason selection", "document.querySelector('.reasons button').getAttribute('aria-pressed') === 'true'")
            await click(".question-card .submit button")
            await expect("revealed result and local storage entry", saved)
            reloading = true
            view.reload()
        }
    }

    private func click(_ selector: String) async {
        do { _ = try await view.evaluateJavaScript("document.querySelector('\(selector)').click()") }
        catch { fail("click \(selector)") }
    }

    private func expect(_ step: String, _ expression: String) async {
        for _ in 0..<60 {
            do {
                if try await view.evaluateJavaScript("Boolean(\(expression))") as? Bool == true {
                    print("PASS \(step)")
                    return
                }
                try await Task.sleep(for: .milliseconds(75))
            } catch { fail("JavaScript exception during \(step)") }
        }
        fail(step)
    }

    private func fail(_ step: String) -> Never {
        print("FAIL \(step)")
        exit(EXIT_FAILURE)
    }
}
