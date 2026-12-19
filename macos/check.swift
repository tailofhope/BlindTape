import Foundation

@main struct Check {
    static func main() throws {
        let placeholder = UUID().uuidString
        var rows = 0
        while let prompt = readLine() {
            let deep = rows.isMultiple(of: 2)
            var input = ["apiKey": placeholder, "model": deep ? "deepseek-flash" : "glm-5.3-flash",
                         "provider": deep ? "deepseek" : "glm", "prompt": prompt]
            guard let request = Review.request(input), let data = request.httpBody,
                  let body = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                fatalError("Unrecognized summary at row \(rows)")
            }
            precondition(request.url?.host == (deep ? "api.deepseek.com" : "open.bigmodel.cn"))
            precondition((body["thinking"] != nil) == deep)
            precondition(!String(decoding: data, as: UTF8.self).contains(placeholder))
            rows += 1
            if rows == 1 {
                input["provider"] = "unknown"
                precondition(Review.request(input) == nil)
                input["provider"] = "deepseek"
                input["prompt"] = prompt.replacingOccurrences(of: "\"metrics\":{", with: "\"metrics\":{\"note\":\"invalid\",")
                precondition(Review.request(input) == nil)
            }
        }
        precondition(rows > 0)
        let response = Data(#"{"choices":[{"message":{"content":" 正文 ","reasoning_content":"other"}}]}"#.utf8)
        let answer = try Review.answer(status: 200, data: response)
        precondition(answer == "正文")
        for status in [301, 401, 429, 500] {
            precondition((try? Review.answer(status: status, data: response)) == nil)
        }
        print("Checked \(rows) summary payloads and mocked responses offline.")
    }
}
