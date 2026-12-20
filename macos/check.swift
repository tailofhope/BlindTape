import Foundation

@main struct Check {
    static let placeholder = UUID().uuidString

    static func main() throws {
        let decoder = JSONDecoder()
        let systems = try decoder.decode([String: String].self, from: Data(readLine()!.utf8))
        let growth = try decoder.decode([String].self, from: Data(readLine()!.utf8))
        var checkedGrowth = Set<String>()
        let hosts = ["deepseek": "api.deepseek.com", "glm": "open.bigmodel.cn", "local": "127.0.0.1"]
        var rows = 0
        while let row = readLine() {
            let parts = try decoder.decode([String].self, from: Data(row.utf8))
            let provider = parts[0]
            let local = provider == "local"
            let prediction: Review.Action = parts[3].isEmpty ? .predict : .skill
            var checks = [(Review.Action.review, parts[1]), (prediction, parts[2])]
            if checkedGrowth.insert(provider).inserted {
                checks += growth.map { (.growth, $0) }
            }
            for (action, prompt) in checks {
                let payload = ["apiKey": local ? "" : placeholder, "model": local ? "test/model:1" : "test-model",
                               "provider": provider, "prompt": prompt]
                guard let request = Review.request(payload, action: action), let data = request.httpBody,
                      let body = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let messages = body["messages"] as? [[String: String]], messages.count == 2,
                      let user = messages.last?["content"] else {
                    fatalError("Unrecognized \(action) at row \(rows)")
                }
                precondition(request.url?.host == hosts[provider])
                precondition((request.value(forHTTPHeaderField: "Authorization") == nil) == local)
                precondition((body["thinking"] != nil) == (provider == "deepseek"))
                precondition(body["tools"] == nil && body["functions"] == nil)
                precondition((body["tool_choice"] as? String) == (provider == "deepseek" ? "none" : nil))
                precondition(messages[0] == ["role": "system", "content": systems[action.task]!])
                precondition(messages[1]["role"] == "user")
                let original = try JSONSerialization.jsonObject(with: Data(prompt.utf8)) as! NSDictionary
                let encoded = try JSONSerialization.jsonObject(with: Data(user.utf8)) as! NSDictionary
                precondition(original == encoded)
                precondition(!String(decoding: data, as: UTF8.self).contains(placeholder))
                precondition((encoded["skill"] as? String) == (action == .skill ? parts[3] : nil))
                if rows == 0 {
                    precondition(Review.request(payload, action: action == .review ? .predict : .review) == nil)
                    if action != .growth { precondition(Review.request(payload, action: .growth) == nil) }
                }
            }
            rows += 1
        }
        precondition(rows > 0 && checkedGrowth == Set(hosts.keys))
        try checkGrowthRestrictions(growth)
        try checkRestrictions()
        try checkAnswers()
        print("Checked \(rows) review / prediction pairs, \(growth.count) growth reports, prompt parity, Skill selection and mocked replies offline.")
    }

    private static func checkGrowthRestrictions(_ prompts: [String]) throws {
        precondition(prompts.count == 4)
        for (index, prompt) in prompts.enumerated() {
            let original = try JSONSerialization.jsonObject(with: Data(prompt.utf8)) as! [String: Any]
            let current = original["current"] as! [String: Any]
            let prediction = original["mode"] as? String == "predict"
            // In each mode the week fixture has no prior week. The last-question fixture has a pair.
            let week = index.isMultiple(of: 2)
            precondition((original["firstOnly"] as? Bool) == week && (original["previous"] == nil) == week)
            precondition(original["period"] as? String == (week ? "week" : "last"))
            func rejected(_ patch: [String: Any]) -> Bool {
                let modified = original.merging(patch) { _, new in new }
                let data = try! JSONSerialization.data(withJSONObject: modified)
                return Review.request(["provider": "local", "model": "test", "apiKey": "",
                                       "prompt": String(decoding: data, as: UTF8.self)], action: .growth) == nil
            }
            for field in ["skill", "metrics", "note", "day", "tags", "symbol", "tools"] {
                precondition(rejected([field: "private"]))
            }
            precondition(rejected(["task": "predict"]) && rejected(["firstOnly": 1]))
            precondition(rejected(["period": "private"]))
            precondition(rejected(["mode": prediction ? "walk" : "predict"]))
            precondition(rejected(["previous": NSNull()]))
            for group in ["current", "previous"] {
                precondition(rejected([group: ["题数": 1]]))
                for key in ["note", "private有效", prediction ? "止损" : "答对"] {
                    precondition(rejected([group: current.merging([key: 1]) { _, new in new }]))
                }
                for value in [0, -1, 1.5, 1_000_001, true, "1"] as [Any] {
                    precondition(rejected([group: current.merging(["题数": value]) { _, new in new }]))
                }
            }
        }
    }

    private static func checkRestrictions() throws {
        func request(_ extra: [String: Any] = [:], provider: String = "glm", model: String = "test",
                     action: Review.Action = .predict) -> URLRequest? {
            var input: [String: Any] = ["task": action.task, "horizon": 1, "metrics": ["RSI14": "55.0"]]
            if action == .review {
                input["direction"] = "up"
                input["confidence"] = 70
                input["tags"] = ["均线趋势"]
            }
            input.merge(extra) { _, new in new }
            let prompt = String(decoding: try! JSONSerialization.data(withJSONObject: input), as: UTF8.self)
            return Review.request(["provider": provider, "apiKey": provider == "local" ? "" : placeholder,
                                   "model": model, "prompt": prompt], action: action)
        }
        precondition(request() != nil && request(provider: "unknown") == nil)
        for amount in ["6870 亿元", "3.45 万亿元", "—"] {
            precondition(request(["metrics": ["沪深成交额": amount, "大盘成交额相对此前5日均值": "0.94 倍"]]) != nil)
        }
        for invalid in ["2.00 亿手", "3.45 万亿元 其他信息", "3x45 万亿元"] {
            precondition(request(["metrics": ["沪深成交额": invalid]]) == nil)
        }
        for name in ["web-Search", "online", "model:cloud", "m-CLOUD", "sonar"] {
            precondition(request(provider: "local", model: name) == nil)
        }
        for field in ["direction", "tags", "confidence", "note", "symbol", "name", "tools"] {
            precondition(request([field: "up"]) == nil)
            precondition(request([field: "up", "skill": "示例"], action: .skill) == nil)
        }
        for (key, value) in ["note": "invalid", "复盘重点": "均线趋势", "验证周期": "1 个交易日",
                             "期末涨跌幅": "+1.00%", "期间最高相对判断日收盘": "+1.00%",
                             "期间最低相对判断日收盘": "-1.00%", "最高首次出现日": "第 1 日",
                             "最低首次出现日": "第 1 日", "验证期收盘高于判断价": "1 日",
                             "验证期收盘低于判断价": "0 日"] {
            precondition(request(["metrics": [key: value]]) == nil)
            precondition(request(["metrics": [key: value], "skill": "示例"], action: .skill) == nil)
        }
        precondition(request(["focus": ["均线趋势"]]) == nil)
        precondition(request(["skill": "示例", "focus": ["均线趋势"]], action: .skill) == nil)
        let limit = String(repeating: "价\"\n\\", count: 10922) + "量a"
        precondition(limit.utf8.count == 65536)
        for provider in ["deepseek", "glm", "local"] {
            precondition(request(provider: provider) != nil)
            precondition(request(provider: provider, action: .review) != nil)
            precondition(request(provider: provider, action: .skill) == nil)
            precondition(request(["skill": "示例"], provider: provider) == nil)
            precondition(request(["skill": "示例"], provider: provider, action: .review) == nil)
            precondition(request(["skill": " \n"], provider: provider, action: .skill) == nil)
            precondition(request(["skill": limit + "x"], provider: provider, action: .skill) == nil)
            let valid = request(["skill": limit], provider: provider, action: .skill)!
            let data = try JSONSerialization.jsonObject(with: valid.httpBody!) as! [String: Any]
            let messages = data["messages"] as! [[String: String]]
            let content = try JSONSerialization.jsonObject(with: Data(messages[1]["content"]!.utf8)) as! [String: Any]
            precondition(content["skill"] as? String == limit)
            if provider == "local" {
                precondition(valid.url?.absoluteString == "http://127.0.0.1:1234/v1/chat/completions")
            }
        }
    }

    private static func checkAnswers() throws {
        let response = Data(#"{"choices":[{"finish_reason":"stop","message":{"content":" 正文 ","reasoning_content":"other","tool_calls":[]}}]}"#.utf8)
        let answer = try Review.answer(status: 200, data: response)
        precondition(answer == "正文")
        for status in [301, 401, 429, 500] {
            precondition((try? Review.answer(status: status, data: response)) == nil)
        }
        for text in [
            #"{"choices":[{"finish_reason":"length","message":{"content":"text"}}]}"#,
            #"{"choices":[{"finish_reason":"tool_calls","message":{"content":"text"}}]}"#,
            #"{"choices":[{"message":{"content":"text","tool_calls":[{}]}}]}"#,
            #"{"choices":[{"message":{"content":"text","server_tool_calls":[{}]}}]}"#,
            #"{"choices":[{"message":{"content":"text"}}],"usage":{"server_tool_use":{"search":1}}}"#,
            #"{"choices":[{"message":{"content":"text","function_call":{}}}]}"#,
            #"{"choices":[{"message":{"content":"text","annotations":[{}]}}]}"#,
            #"{"choices":[{"message":{"content":"text"},"citations":["source"]}]}"#,
            #"{"choices":[{"message":{"content":"text"}}],"web_search":[{}]}"#,
            #"{"choices":[{"message":{"content":"text"}}],"search_results":[{}]}"#
        ] {
            precondition((try? Review.answer(status: 200, data: Data(text.utf8))) == nil)
        }
    }
}
