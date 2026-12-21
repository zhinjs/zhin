import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    language: "不支持的语言: {language}。支持: {supported}",
    length: "代码长度超过上限 {max} 字符（当前 {length}）",
    request: "API 请求失败: {status} {text}",
    unconfigured: "未配置代码运行后端，请在 code-runner 配置里设置 endpoint（例如自建 Piston 的 http://127.0.0.1:2000/api/v2/execute）",
    notFound: "代码运行后端返回 404，请检查 endpoint 与 provider 配置是否匹配: {status} {text}",
    exit: "进程退出码 {code}",
    signal: "进程被信号终止: {signal}",
    timeout: "请求超时（{seconds}s）",
    unknown: "未知错误",
    empty: "（无输出）",
  },
  en: {
    language: "Unsupported language: {language}. Supported: {supported}",
    length: "Code exceeds the {max}-character limit (currently {length}).",
    request: "API request failed: {status} {text}",
    unconfigured: "No code-runner backend is configured. Set endpoint in the code-runner configuration (e.g. a self-hosted Piston at http://127.0.0.1:2000/api/v2/execute).",
    notFound: "The code-runner backend returned 404; check that endpoint matches provider: {status} {text}",
    exit: "Process exited with code {code}",
    signal: "Process killed by signal: {signal}",
    timeout: "Request timed out after {seconds}s.",
    unknown: "Unknown error",
    empty: "(no output)",
  },
});
