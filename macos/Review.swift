import Foundation

enum Review {
    struct Failure: Error {
        let message: String
        init(_ text: String) { message = text }
    }

    private static let system = "你是盘感训练教练。仅基于匿名指标，分“判断时的证据”“事后验证”“下次练习”三段简短复盘，解释一个反证，指出置信度是否有依据。区分当时可见和未来数据，不虚构行情，不给交易建议。只输出中文纯文本，限 300 字。"
    private static let tags = Set(["均线趋势", "量价关系", "支撑压力", "K 线形态", "突破回踩", "技术指标"])
    private static let ranges = Set([
        "收盘突破此前 20 日高点", "收盘跌破此前 20 日低点", "盘中越过此前 20 日高低点，收盘回到区间内",
        "盘中冲过此前 20 日高点，收盘回落至区间内", "盘中跌破此前 20 日低点，收盘回到区间内", "全天仍在此前 20 日高低点之间"
    ])
    private static let percentKeys = Set([
        "判断日涨跌幅", "近5日涨跌幅", "收盘相对MA5", "收盘相对MA20", "MA5日变动", "上证近5日涨跌幅", "深成近5日涨跌幅",
        "收盘相对此前20日最高", "收盘相对此前20日最低", "期末涨跌幅", "期间最高相对判断日收盘", "期间最低相对判断日收盘"
    ])

    // Re-encode accepted fields only. The bridge never passes arbitrary prompt text through.
    private struct Summary: Codable {
        let task: String
        let horizon: Int
        let direction: String
        let tags: [String]
        let confidence: Int
        let metrics: [String: String]

        var allowed: Bool {
            guard task == "review", [1, 3, 5, 10].contains(horizon), ["up", "down"].contains(direction),
                  (50...100).contains(confidence), confidence.isMultiple(of: 5), tags.count <= Review.tags.count,
                  tags.allSatisfy(Review.tags.contains), !metrics.isEmpty else { return false }
            return metrics.allSatisfy { key, value in
                switch key {
                case "复盘重点": return Review.tags.contains(value)
                case "区间表现": return ranges.contains(value)
                case "RSI14": return value.matches(#"([0-9]{1,2}\.[0-9]|100\.0)"#)
                case "MACD柱": return ["为正", "为负", "为零"].contains(value)
                case "阴阳": return ["开收持平", "收阳", "收阴"].contains(value)
                case "验证周期": return value == "\(horizon) 个交易日"
                case "最高首次出现日", "最低首次出现日": return (1...horizon).contains { value == "第 \($0) 日" }
                case "验证期收盘高于判断价", "验证期收盘低于判断价": return (0...horizon).contains { value == "\($0) 日" }
                case "实体占比", "上影占比", "下影占比": return value == "无振幅" || value.matches(#"[0-9]{1,3}%"#)
                case "判断日量相对此前5日均量", "大盘量相对此前5日均量":
                    return value == "无法比较" || value.matches(#"[0-9]{1,5}\.[0-9]{2} 倍"#)
                default: return percentKeys.contains(key) && (value.matches(#"[+-]?[0-9]{1,4}\.[0-9]{2}%"#)
                    || ["微涨（不足 0.01%）", "微跌（不足 0.01%）"].contains(value))
                }
            }
        }
    }

    static func request(_ payload: Any) -> URLRequest? {
        guard let fields = payload as? [String: String], fields.count == 4,
              let provider = fields["provider"], let model = fields["model"],
              model.matches(#"[a-zA-Z0-9_.-]{1,64}"#),
              let key = fields["apiKey"], key.matches(#"[!-~]{1,512}"#),
              let input = fields["prompt"], input.utf8.count <= 4096,
              let summary = try? JSONDecoder().decode(Summary.self, from: Data(input.utf8)), summary.allowed,
              let clean = try? JSONEncoder().encode(summary) else { return nil }
        var body: [String: Any] = [
            "model": model, "stream": false,
            "messages": [
                ["role": "system", "content": system],
                ["role": "user", "content": String(decoding: clean, as: UTF8.self)]
            ]
        ]
        let endpoint: String
        switch provider {
        case "deepseek":
            endpoint = "https://api.deepseek.com/chat/completions"
            body["thinking"] = ["type": "disabled"]
        case "glm":
            endpoint = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
        default: return nil
        }
        var request = URLRequest(url: URL(string: endpoint)!, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        return request
    }

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                        completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    static func fetch(_ request: URLRequest) async throws -> String {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 90
        config.timeoutIntervalForResource = 120
        let session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse, http.url == request.url else {
                throw Failure("复盘服务响应异常，请稍后重试。")
            }
            return try answer(status: http.statusCode, data: data)
        } catch URLError.timedOut {
            throw Failure("复盘超时，请稍后重试。")
        }
    }

    static func answer(status: Int, data: Data) throws -> String {
        switch status {
        case 200...299: break
        case 300...399: throw Failure("模型服务返回重定向，请求已停止。")
        case 400, 404, 422: throw Failure("模型或请求参数无效，请核对模型名称。")
        case 401, 403: throw Failure("授权失败，请检查密钥和模型权限。")
        case 402: throw Failure("当前账户可用额度不足。")
        case 429: throw Failure("模型请求受限，请检查额度或稍后重试。")
        default: throw Failure("模型服务暂时不可用，请稍后重试。")
        }
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = json["choices"] as? [[String: Any]], let choice = choices.first,
              choice["finish_reason"] as? String != "length",
              let message = choice["message"] as? [String: Any],
              let content = message["content"] as? String,
              !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw Failure("未收到完整的复盘正文，请重试。")
        }
        return String(content.trimmingCharacters(in: .whitespacesAndNewlines).prefix(4000))
    }
}

private extension String {
    func matches(_ expression: String) -> Bool {
        range(of: "\\A\(expression)\\z", options: .regularExpression) != nil
    }
}
