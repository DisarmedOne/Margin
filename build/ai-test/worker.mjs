// A throwaway test server. Run only on this computer with "wrangler dev"; never deploy it.
// It lends the test script Cloudflare's AI: no key is written anywhere.
const MODEL = '@cf/google/gemma-4-26b-a4b-it';
// --oss in run.mjs: a stronger model that does not need a paid plan; its reasoning can only be lowered
const OSS = '@cf/openai/gpt-oss-120b';

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const body = await request.json();
    try {
      if (new URL(request.url).pathname === '/text') {
        const bytes = Uint8Array.from(atob(body.base64), (c) => c.charCodeAt(0));
        const [out] = await env.AI.toMarkdown([{ name: body.name, blob: new Blob([bytes], { type: body.mime }) }]);
        return Response.json(out);
      }
      const out = await env.AI.run(body.oss ? OSS : MODEL, {
        messages: body.messages,
        ...(body.oss ? { max_tokens: 16000, reasoning_effort: body.think === true ? 'high' : 'low' } : { max_completion_tokens: 16000, chat_template_kwargs: { enable_thinking: body.think === true } }),
        response_format: { type: 'json_schema', json_schema: body.schema },
      });
      return Response.json(out);
    } catch (e) {
      return Response.json({ error: String(e?.message ?? e) }, { status: 500 });
    }
  },
};
