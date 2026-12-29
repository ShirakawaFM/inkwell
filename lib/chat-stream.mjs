/** 逐行读取 OpenAI 兼容流。一个 UTF-8 字符或一行都可能横跨多个网络块。 */
export async function readChatStream(body, onDelta) {
  const decoder = new TextDecoder();
  let pending = '';
  let text = '';
  let usage = null;
  let finishReason = null;

  function accept(line) {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') return true;
    if (!payload) return;
    let event;
    try { event = JSON.parse(payload); } catch { return; }
    if (event?.usage) usage = event.usage;
    const choice = event?.choices?.[0];
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    const content = choice?.delta?.content;
    if (typeof content === 'string' && content) {
      text += content;
      onDelta?.(content);
    }
  }

  // 提前返回会关闭流迭代器，无需等待上游主动断开长连接。
  for await (const chunk of body) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (accept(line)) return { text, usage, finishReason };
    }
  }
  // 部分本地服务在最后一个 JSON 后直接关闭连接。
  accept(pending + decoder.decode());
  return { text, usage, finishReason };
}
