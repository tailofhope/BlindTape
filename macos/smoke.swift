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
            await expect("walk starts on an anonymous daily chart", """
                document.querySelector('.day-plan')
                  && (window.smokeWalkID = JSON.parse(localStorage.getItem('blind-tape.v1'))?.training.id)
                """)
            await expectPlan(completed: 0)
            await expect("one, five and ten day choices before intraday playback", """
                ['1 日', '5 日', '10 日'].every(label => Array.from(document.querySelectorAll('.day-plan button'))
                    .some(b => b.textContent.trim() === label))
                """)
            await expect("historical market turnover and float", """
                document.querySelector('.market-strip')?.textContent.includes('流通市值')
                  && document.querySelector('.market-strip')?.textContent.includes('亿元')
                """)
            await click(".practice-switch button:nth-child(2)")
            await expect("three anonymous candidates at the same close", """
                document.querySelectorAll('.cmp-stock').length === 3 && !document.querySelector('.cmp-opening')
                  && document.querySelectorAll('.cmp-cap b').length === 6
                """)
            await click(".cmp-buttons button:first-child")
            await click(".cmp-reason button:first-of-type")
            await click(".cmp-submit button")
            await expect("opening prices without outcomes", """
                document.querySelectorAll('.cmp-opening .cmp-gap').length === 3 && !document.querySelector('.cmp-outcome')
                  && !document.querySelector('.cmp-rank,.cmp-path')
                """)
            await click(".cmp-buttons button:last-child")
            await click(".cmp-reason button:first-of-type")
            await click(".cmp-submit button")
            await expect("three outcomes after second selection", """
                document.querySelectorAll('.cmp-path [data-day]').length === 9 && document.querySelectorAll('.cmp-rank').length === 3
                """)
            await click(".practice-switch button:first-child")
            await expectPlan(completed: 0)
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
                let openingLots = [0, 3, 1, 0, 0][i - 1]
                await expectPlan(completed: i - 1, holding: openingLots > 0)
                await click(".day-plan .primary")
                await expect("opening print on the same tape on day \(i)", """
                    document.querySelector('.live-time')?.textContent === '09:30'
                      && document.querySelector('.live-chart[data-interval="1"] .live-line')?.points.numberOfItems === 1
                      && document.querySelector('.live-transport select')?.value === '1'
                      && JSON.parse(localStorage.getItem('blind-tape.v1')).training.walk.live?.interval === 1
                      && Number(document.querySelector('.live-price')?.textContent) > 0
                      && document.querySelector('.live-price').parentElement.textContent.includes('元')
                      && document.querySelector('.live-lots input')?.value === '1'
                      && document.querySelector('.live-max-sell b')?.textContent === '\(openingLots)'
                      && !document.querySelector('.day-plan,.live-volume-bar,.date-line,.feedback-open-mark')
                      && document.querySelectorAll('.chart-card .candle:not([data-forming])').length === \(59 + i)
                      && document.querySelectorAll('.chart-card .candle').length === \(60 + i)
                      && JSON.parse(localStorage.getItem('blind-tape.v1')).training.id === window.smokeWalkID
                    """)
                await expect("forming candle and auction volume at the day \(i) open", liveChartSynced)
                if i == 1 {
                    await expect("first day's opening volume is already available at 09:30", """
                        (window.openingVolume = parseFloat(document.querySelector('.live-volume').parentElement.title.replaceAll(',', ''))) > 0
                        """)
                    await stepLive(to: "09:31")
                    await expect("first minute with cumulative lots and estimated turnover", """
                        document.querySelector('.live-time')?.textContent === '09:31'
                          && document.querySelectorAll('.live-volume-bar').length === 1
                          && document.querySelector('.live-volume-bar title')?.textContent.startsWith('09:31 ')
                          && document.querySelector('.live-volume')?.textContent.endsWith('手')
                          && /^[0-9]+[.][0-9]{2}%$/.test(document.querySelector('.live-turnover')?.textContent)
                          && document.querySelectorAll('.chart-card .candle').length === 61
                          && (window.firstVolume = parseFloat(document.querySelector('.live-volume').parentElement.title.replaceAll(',', ''))) > window.openingVolume
                        """)
                    await click(".live-lots [aria-label=\"增加一手\"]")
                    await trade("buy", tick: 1, lots: 2, holding: 2, sellable: 0)
                    await stepLive(to: "09:32")
                    await click(".live-lots [aria-label=\"减少一手\"]")
                    await expect("first purchase remains locked after advancing", """
                        document.querySelector('.live-time')?.textContent === '09:32'
                          && document.querySelectorAll('.live-volume-bar').length === 2
                          && parseFloat(document.querySelector('.live-volume').parentElement.title.replaceAll(',', '')) > window.firstVolume
                          && document.querySelector('.live-sell').disabled
                        """)
                    await trade("buy", tick: 2, lots: 1, holding: 3, sellable: 0)
                }
                if i == 2 {
                    await trade("sell", tick: 0, lots: 1, holding: 2, sellable: 2)
                    await stepLive(to: "09:31")
                    await trade("buy", tick: 1, lots: 1, holding: 3, sellable: 2)
                    await expect("one T marker for the two trades before the daily candle closes", """
                        document.querySelectorAll('.chart-card .candle').length === 62
                          && document.querySelectorAll('.chart-card [data-trade][data-day="2"]').length === 1
                          && document.querySelector('.chart-card [data-trade=both][data-day="2"][data-code=T] text')?.textContent === 'T'
                        """)
                    await stepLive(to: "09:32")
                    await click(".live-max-sell")
                    await trade("sell", tick: 2, lots: 2, holding: 1, sellable: 0)
                    await stepLive(to: "09:33")
                    await click(".live-lots [aria-label=\"减少一手\"]")
                    await expect("only the new lot remains and cannot be sold today", """
                        document.querySelector('.live-time')?.textContent === '09:33'
                          && document.querySelector('.live-lots input')?.value === '1'
                          && document.querySelector('.live-max-sell').disabled
                          && document.querySelector('.live-sell').disabled
                          && !document.querySelector('.live-buy').disabled
                        """)
                }
                if i == 3 {
                    await trade("sell", tick: 0, lots: 1, holding: 0, sellable: 0)
                }
                await click(".live-transport button:last-child")
                await expect("close day \(i) without exposing the next open", """
                    document.querySelector('.live-time')?.textContent === '15:00'
                      && document.querySelectorAll('.live-volume-bar').length === 240
                      && document.querySelector('.live-line')?.points.numberOfItems === 241
                      && document.querySelectorAll('.live-volume-bar title')[119]?.textContent.startsWith('11:30 ')
                      && document.querySelectorAll('.live-volume-bar title')[120]?.textContent.startsWith('13:01 ')
                      && document.querySelectorAll('.live-panel [data-live-trade]').length === \([2, 3, 1, 0, 0][i - 1])
                      && document.querySelectorAll('.chart-card .candle').length === \(60 + i)
                      && document.querySelectorAll('.chart-card [data-trade]').length === \(min(i, 3))
                      && [['buy', 'B'], ['both', 'T'], ['sell', 'S']].slice(0, \(i)).every(([action, code], index) => {
                        const badge = document.querySelector('.chart-card [data-trade][data-day="' + (index + 1) + '"]')
                        return badge?.dataset.trade === action && badge.dataset.code === code
                          && badge.querySelector('text')?.textContent === code
                      })
                      && !document.querySelector('.feedback-open-mark,.date-line')
                      && document.querySelector('.live-order .primary')?.textContent.trim() === '\(i == 5 ? "查看复盘" : "下一交易日")'
                      && JSON.parse(localStorage.getItem('blind-tape.v1')).training.id === window.smokeWalkID
                    """)
                await expect("the forming candle settles in place on day \(i)", liveChartSynced)
                await click(".live-order .primary")
            }
            await expect("walk review counted once", """
                JSON.parse(localStorage.getItem('blind-tape.v1'))?.walks.length === 1
                  && JSON.parse(localStorage.getItem('blind-tape.v1')).walks[0].caseId === window.smokeWalkID
                  && JSON.parse(localStorage.getItem('blind-tape.v1')).walks[0].decisions.every(d => d.interval === 1)
                  && document.querySelectorAll('.walk-result .walk-journal li').length === 5
                  && !document.querySelector('.walk-result .live-journal .live-chart')
                  && document.querySelector('.walk-result .walk-account h3')?.textContent === '已离场'
                  && document.querySelectorAll('.walk-result .walk-lot-trade').length === 6
                  && document.querySelectorAll('.walk-result .walk-lot-trade .walk-profit').length === 3
                  && Array.from(document.querySelectorAll('.walk-result .walk-lot-trade')).every((row, index) =>
                    row.textContent.includes(['买入 2 手', '买入 1 手', '卖出 1 手', '买入 1 手', '卖出 2 手', '卖出 1 手'][index])
                      && row.textContent.includes(['09:31', '09:32', '09:30', '09:31', '09:32', '09:30'][index])
                      && row.textContent.includes('元/股'))
                """)
            await click(".walk-result .live-journal summary")
            await expect("expanded journal replays 240 minutes with the original two buy times", """
                document.querySelectorAll('.walk-result .live-journal .live-chart').length === 1
                  && document.querySelectorAll('.walk-result .live-chart[data-interval="1"] .live-volume-bar').length === 240
                  && ['09:31', '09:32'].every((time, i) =>
                    document.querySelectorAll('.walk-result [data-live-trade=buy]')[i]?.getAttribute('aria-label')?.startsWith(time))
                """)
            await click("nav button:last-child")
            await click(".review-actions .secondary")
            await expect("save a walk report offline", """
                document.querySelector('.report-body table')?.textContent.includes('完成轮数')
                """)
            await click("nav button:first-child")
            await click(".walk-result>.primary")
            await click(".walk-length button:first-child")
            await click(".walk-bearish")
            await expect("bearish verdict at the next close without a fill", """
                (() => {
                  const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
                  const round = p.walks[0]
                  return p.walks.length === 2 && round.bearishFrom === 0 && round.total === 1
                    && round.decisions.length === 1 && round.decisions[0].fills.length === 0
                    && document.querySelector('.bearish-result h3')?.textContent.includes('看空')
                    && document.querySelectorAll('.chart-card .candle').length === 61
                    && !document.querySelector('.live-panel,[data-trade]')
                })()
                """)
            await click(".walk-result>.primary")
            await click(".walk-length button:nth-child(2)")
            await expect("new tape starts with a decision before the opening", """
                document.querySelectorAll('.practice-switch button').length === 3
                  && document.querySelector('.day-plan')
                  && JSON.parse(localStorage.getItem('blind-tape.v1')).training.id !== window.smokeWalkID
                  && (window.smokeWalkID = JSON.parse(localStorage.getItem('blind-tape.v1')).training.id)
                """)
            await expectPlan(completed: 0)
            await click(".day-plan .secondary")
            await expect("watch a day without placing a trade", """
                document.querySelectorAll('.chart-card .candle').length === 61
                  && !document.querySelector('.feedback-open-mark,[data-trade],[data-live-trade]')
                  && JSON.parse(localStorage.getItem('blind-tape.v1')).training.id === window.smokeWalkID
                """)
            if (try? await view.evaluateJavaScript("!!document.querySelector('.live-order .primary')")) as? Bool == true {
                await click(".live-order .primary")
            }
            await expectPlan(completed: 1)
            await click(".day-plan .primary")
            await expect("intraday after a day on the sidelines", """
                document.querySelector('.live-time')?.textContent === '09:30'
                  && !document.querySelector('.feedback-open-mark')
                  && document.querySelectorAll('.chart-card .candle:not([data-forming])').length === 61
                  && document.querySelectorAll('.chart-card .candle').length === 62
                  && JSON.parse(localStorage.getItem('blind-tape.v1')).training.id === window.smokeWalkID
                """)
            await expect("forming candle after skipping a day", liveChartSynced)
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

    private let liveChartSynced = """
        (() => {
          const chart = document.querySelector('.chart-card')
          const price = Number(document.querySelector('.live-price')?.textContent)
          if (!chart || !Number.isFinite(price) || price <= 0 || chart.querySelector('.hair,.cursor-controls,.feedback-open-mark')) return false
          if (Number(chart.querySelector('.quote-close strong')?.textContent) !== price
              || Number(chart.querySelector('.last-price')?.textContent) !== price
              || /折算价|首日收盘\\s*=\\s*100/.test(chart.textContent)) return false

          const time = document.querySelector('.live-time')?.textContent
          const candles = chart.querySelectorAll('.candle')
          const forming = chart.querySelectorAll('.candle[data-forming]')
          const volumeBars = chart.querySelectorAll('[data-forming-volume]')
          if (candles.length !== window.closedCount + 1) return false
          if (time === '15:00') return !forming.length && !volumeBars.length
          if (forming.length !== 1 || forming[0] !== candles[candles.length - 1]) return false
          const market = Array.from(chart.querySelectorAll('.market-strip b'), b => b.textContent).join('|')
          if (market !== window.closedMarket) return false

          // The tooltip retains the exact lot count even when the label uses 万手.
          const volume = document.querySelector('.live-volume')
          if (volume?.textContent === '—') return time === '09:30' && !volumeBars.length
          const lots = parseFloat(volume?.parentElement.title.replaceAll(',', ''))
          return lots > 0 && volumeBars.length === 1 && Math.abs(Number(volumeBars[0].dataset.volume) - lots) < 0.005
        })()
        """

    private func stepLive(to time: String) async {
        await click(".live-transport [aria-label=\"快进 1 分钟\"]")
        await expect("forming candle, cumulative volume and prior market data at \(time)", """
            document.querySelector('.live-time')?.textContent === '\(time)' && \(liveChartSynced)
            """)
    }

    private func trade(_ action: String, tick: Int, lots: Int, holding: Int, sellable: Int) async {
        let position = holding == 0 ? "空仓" : "持仓 \(holding) 手"
        await expect("ready to \(action) \(lots) lots at tick \(tick)", """
            document.querySelector('.live-lots input')?.value === '\(lots)'
              && !document.querySelector('.live-\(action)').disabled
            """)
        await click(".live-\(action)")
        await expect("\(action) recorded, \(holding) held and \(sellable) available", """
            (() => {
              const walk = JSON.parse(localStorage.getItem('blind-tape.v1')).training.walk
              const fill = walk.live?.fills.at(-1)
              const badge = document.querySelector('.chart-card [data-trade][data-day="' + (walk.decisions.length + 1) + '"]')
              const quote = document.querySelector('.live-price').textContent
              const time = document.querySelector('.live-time').textContent
              return fill?.tick === \(tick) && fill.action === '\(action)' && fill.lots === \(lots)
                && walk.live.interval === 1 && badge?.getAttribute('aria-label')?.includes(time)
                && badge?.getAttribute('aria-label')?.includes('\(lots) 手 ' + quote + ' 元/股')
                && document.querySelector('.live-panel [data-live-trade=\(action)][data-tick="\(tick)"]')?.getAttribute('aria-label')?.startsWith(time)
                && document.querySelector('.live-summary strong')?.textContent.startsWith('\(position)')
                && document.querySelector('.live-max-sell b')?.textContent === '\(sellable)'
                && /^(0|[+-][0-9,]+)[.][0-9]{2} 元$/.test(document.querySelector('.live-summary .live-profit b')?.textContent)
                && document.querySelector('.live-buy').disabled && document.querySelector('.live-sell').disabled
            })()
            """)
        await expect("forming candle after \(action) at tick \(tick)", liveChartSynced)
    }

    private func expectPlan(completed: Int, holding: Bool = false) async {
        await expect("daily decision after \(completed) sessions on the same tape", """
            document.querySelector('.chart-name h2')?.textContent === '匿名行情'
              && document.querySelectorAll('.chart-card .candle').length === \(60 + completed)
              && !document.querySelector('.date-line,.live-panel,.live-chart,.live-time,.feedback-open-mark,.opening-context,.walk-size,.candle[data-forming],[data-forming-volume]')
              && document.querySelector('.day-plan .primary')?.textContent.includes('进入次日分时')
              && document.querySelector('.day-plan .secondary')?.textContent.includes('\(holding ? "持有一天" : "观望一天")')
              && !!document.querySelector('.day-plan .walk-bearish') === \(!holding)
              && JSON.parse(localStorage.getItem('blind-tape.v1')).training.id === window.smokeWalkID
              && (window.closedCount = \(60 + completed))
              && (window.closedMarket = Array.from(document.querySelectorAll('.chart-card .market-strip b'), b => b.textContent).join('|'))
            """)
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
