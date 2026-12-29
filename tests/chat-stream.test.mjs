import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readChatStream } from '../lib/chat-stream.mjs';

test('split UTF-8, CRLF, malformed frames and unterminated final event', async () => {
  const input = Buffer.from(': ping\r\ndata: bad\r\ndata: {"choices":[{"delta":{"content":"课件"}}]}\r\n' +
    'data: {"choices":[{"finish_reason":"stop"}],"usage":{"total_tokens":5}}');
  const deltas = [];
  const result = await readChatStream(Array.from(input, b => Uint8Array.of(b)), s => deltas.push(s));
  assert.deepEqual(deltas, ['课件']);
  assert.deepEqual(result, { text: '课件', finishReason: 'stop', usage: { total_tokens: 5 } });
});

test('DONE cancels a still-open response and ignores trailing events', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(c) { c.enqueue(Buffer.from('data: [DONE]\n\ndata: {"choices":[{"delta":{"content":"x"}}]}\n')); },
    cancel() { cancelled = true; },
  });
  assert.equal((await readChatStream(body)).text, '');
  assert.equal(cancelled, true);
});

test('a final delta without a newline reaches both consumers', async () => {
  const deltas = [];
  const result = await readChatStream([Buffer.from('data: {"choices":[{"delta":{"content":"结尾"}}]}')], x => deltas.push(x));
  assert.deepEqual(deltas, ['结尾']);
  assert.equal(result.text, '结尾');
});
