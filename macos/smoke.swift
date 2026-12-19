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
                await expect("restored judgment year", """
                    document.querySelector('.range-trigger span')?.textContent === '2026 年'
                      && document.querySelector('.date-line')?.textContent.includes('判断日 2026-')
                    """)
                await checkBlindPrediction()
                exit(EXIT_SUCCESS)
            }
            await expect("walk is the default practice", """
                document.querySelector('.walk-panel') && document.querySelectorAll('.chart-card .candle').length === 60
                """)
            await click(".guide-toggle")
            await expect("pattern illustration beside the anonymous chart", """
                document.querySelector('.chart-guide figure svg') && !document.querySelector('.date-line')
                  && getComputedStyle(document.querySelector('.walk-panel')).display === 'none'
                """)
            await click(".guide-drill button")
            await expect("practice drawing from the guide", """
                document.querySelector('.drawing-bar [aria-pressed=true]') && document.querySelector('.draw-layer')
                """)
            await click(".drawing-bar button:last-child")
            await click(".sub-legend[data-study=MACD] button")
            await expect("linked indicator reading", """
                document.querySelector('.study-reading')?.textContent.includes('DIF')
                """)
            await click(".guide-top button")
            for i in 1...5 {
                await click(".walk-actions button:first-child")
                await click(".walk-submit button")
                await expect("reveal one trading day", "document.querySelectorAll('.chart-card .candle').length === \(60 + i)")
                if i < 5 {
                    await expect("anonymous walk", """
                        document.querySelector('.chart-name h2')?.textContent === '匿名行情'
                          && !document.querySelector('.date-line')
                        """)
                }
            }
            await expect("walk review counted once", """
                JSON.parse(localStorage.getItem('blind-tape.v1'))?.walks.length === 1
                  && document.querySelectorAll('.walk-result .walk-journal li').length === 5
                """)
            await click("nav button:last-child")
            await click(".review-actions .secondary")
            await expect("save a walk report offline", """
                document.querySelector('.report-body table')?.textContent.includes('完成轮数')
                """)
            await click("nav button:first-child")
            await click(".practice-switch button:last-child")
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
            await click(".range-trigger")
            await expect("2026 available in practice settings", """
                Array.from(document.querySelectorAll('.year-options button')).some(b => b.textContent === '2026 年')
                """)
            do {
                _ = try await view.evaluateJavaScript("""
                    Array.from(document.querySelectorAll('.year-options button')).find(b => b.textContent === '2026 年').click()
                    """)
            } catch { fail("choose 2026") }
            await expect("matching 2026 date boundaries", """
                Array.from(document.querySelectorAll('.range-inputs input'), input => input.value).join('/') === '2026-01-01/2026-12-31'
                """)
            await click(".date-settings button[type=submit]")
            await expect("anonymous practice in 2026", """
                document.querySelector('.range-trigger span')?.textContent === '2026 年' && !document.querySelector('.date-line')
                """)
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

    // The production bridge requires a real click. Use a local fixture for the WebKit UI;
    // check.swift separately validates the requests constructed by the native bridge.
    private func checkBlindPrediction() async {
        await click(".result-card>.primary")
        await click(".prediction-choice button:last-child")
        await expect("in-memory Skill selection", """
            (() => {
              const picker = document.querySelector('input[type=file]')
              const files = new DataTransfer()
              files.items.add(new File(['# 盘面验证\\n先看量价。'], 'SKILL.md', {type: 'text/markdown'}))
              picker.files = files.files
              return picker.dispatchEvent(new Event('change', { bubbles: true }))
            })()
            """)
        await expect("Skill imported in WebKit", "document.querySelector('.skill-item strong')?.textContent === '盘面验证'")
        await click(".ai-tabs button:first-child")
        await click("dialog .option-row button:last-child")
        await expect("mock local model", """
            (() => {
              window.fetch = async (url, request) => {
                const body = JSON.parse(request.body)
                const prompt = JSON.parse(body.messages[1].content)
                if (prompt.task === 'growth') {
                  if (prompt.mode !== 'predict' || !prompt.current?.题数 || prompt.skill || prompt.metrics) throw Error()
                  return new Response(JSON.stringify({ choices: [{ message: {content: '本期表现：复盘测试'} }] }))
                }
                if (prompt.task !== 'predict' || !prompt.skill?.includes('先看量价') || prompt.direction || prompt.dateRange ||
                    prompt.metrics['期末涨跌幅'] || document.querySelector('.date-line')) throw Error()
                const content = JSON.stringify({direction: 'up', confidence: 62, reason: '量能放大，但均线承压。'})
                return new Response(JSON.stringify({ choices: [{ message: {content} }] }))
              }
              const model = document.querySelector('dialog label input')
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(model, 'test-model')
              return model.dispatchEvent(new Event('input', { bubbles: true }))
            })()
            """)
        await click("dialog .primary")
        await click(".question-card .bear")
        await click(".reasons button")
        await expect("choose imported Skill", """
            (() => {
              const selector = document.querySelector('.prediction-choice select')
              selector.selectedIndex = 2
              return selector.dispatchEvent(new Event('change', { bubbles: true }))
            })()
            """)
        await click("[data-blind-predict]")
        await expect("paired blind prediction and separate reasons", """
            (() => {
              const rows = JSON.parse(localStorage.getItem('blind-tape.v1')).entries
              return rows.length === 2 && rows[0].prediction?.skill?.name === '盘面验证'
                && rows[0].prediction.direction === 'up' && rows[0].direction === 'down'
                && document.querySelector('.prediction-result')?.textContent.includes('量能放大')
            })()
            """)
        await click("nav button:last-child")
        await click("[data-blind-growth]")
        await expect("growth commentary and report table", """
            document.querySelector('.report-commentary')?.textContent.includes('复盘测试')
              && document.querySelector('.report-body table')?.textContent.includes('判断正确率')
            """)
        await click(".practice-switch button:first-child")
        await click(".growth-review button[aria-label=历史报告]")
        await click("dialog .report-item")
        await expect("walk report restored across reload and separate from AI prediction reports", """
            document.querySelector('dialog .report-body table')?.textContent.includes('完成轮数')
              && !document.querySelector('dialog .report-commentary')
            """)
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
