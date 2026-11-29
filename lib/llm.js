// The AI steps can run two ways:
//  - "api": the server sends the prompt to Claude (needs ANTHROPIC_API_KEY or an `ant auth login` profile);
//  - "manual": the chat shows the prompt, the user pastes it into a free chat and pastes the answer back.
// Both return plain text, which lib/util.js extractJson() turns into the JSON object.
import { existsSync, readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';

export const MODEL = 'claude-opus-5-5';

export const apiAvailable = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

let client;

const MEDIA = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

// images: optional list of local files (product photos) so Claude can read the labels.
export async function runClaude(prompt, images = []) {
  client ??= new Anthropic();
  const content = [];
  for (const file of images) {
    const ext = file.split('.').pop().toLowerCase();
    if (!MEDIA[ext] || !existsSync(file)) continue;
    const data = readFileSync(file);
    if (data.length > 4.5 * 1024 * 1024) continue; // the API limit is 5 MB per image
    content.push({ type: 'image', source: { type: 'base64', media_type: MEDIA[ext], data: data.toString('base64') } });
  }
  content.push({ type: 'text', text: prompt });

  try {
    // Streaming, so a long answer does not hit the HTTP timeout. "fallbacks: default" lets the API retry on
    // another model if a safety classifier declines the request.
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high' },
      messages: [{ role: 'user', content }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new Error('Claude declined this request. Try the copy-and-paste way.');
    if (msg.stop_reason === 'max_tokens') throw new Error('The answer was cut off (max_tokens). Try again.');
    const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    return { text, usage: msg.usage, model: msg.model };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error('The API key was not accepted. Check ANTHROPIC_API_KEY in .env.');
    if (err instanceof Anthropic.RateLimitError) throw new Error('Rate limit reached. Wait a minute and try again.');
    if (err instanceof Anthropic.APIError) throw new Error(`Claude API error ${err.status}: ${err.message}`);
    throw err;
  }
}
