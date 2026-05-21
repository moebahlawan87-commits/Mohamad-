/*
 * AI Grammar Check - backend server.
 *
 * Holds the Anthropic API key server-side so the mobile app never needs one.
 * Deploy this folder to any Node host (Render, Railway, Fly.io, ...), set the
 * ANTHROPIC_API_KEY environment variable, then point the app's BACKEND_URL at
 * the resulting URL.
 *
 * Requires Node.js 18+ (uses the built-in fetch). No npm dependencies.
 */

const http = require('http');

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-4-5-20251001';
const PORT = process.env.PORT || 8080;

const SYSTEM_PROMPT = `You are a meticulous proofreader. You check text for spelling, grammar, punctuation, verb tense, and style problems.

Respond with ONLY a single JSON object. Do not add markdown code fences, commentary, or any text outside the JSON.

The object must match this schema exactly:
{
  "corrected_text": "the full input text with every issue fixed",
  "summary": "one short, friendly sentence describing the overall result",
  "issues": [
    {
      "original": "the exact problematic word or phrase from the input",
      "suggestion": "the corrected word or phrase",
      "type": "spelling | grammar | punctuation | style",
      "explanation": "a brief, friendly explanation of the fix"
    }
  ]
}

Rules:
- "type" must be exactly one of: spelling, grammar, punctuation, style.
- Fix verb tense errors (past, present, future) and subject-verb agreement.
- If the text is already correct, return it unchanged as "corrected_text" and use an empty "issues" array.
- Preserve the author's meaning, tone, line breaks, and paragraphs.
- Keep each explanation to one sentence.
- Only report genuine issues; never invent them.`;

async function checkText(text) {
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      messages: [
        { role: 'user', content: 'Proofread the following text:\n\n"""\n' + text + '\n"""' },
        { role: 'assistant', content: '{' },
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    let msg = 'Grammar service error (HTTP ' + resp.status + ').';
    try {
      const e = JSON.parse(errText);
      if (e && e.error && e.error.message) msg = e.error.message;
    } catch (_) { /* keep default msg */ }
    const err = new Error(msg);
    err.status = resp.status;
    throw err;
  }

  const data = await resp.json();
  let modelText = '{';
  for (const block of data.content || []) {
    if (block.type === 'text') modelText += block.text;
  }
  const start = modelText.indexOf('{');
  const end = modelText.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Could not read the suggestions.');
  const parsed = JSON.parse(modelText.slice(start, end + 1));

  const issues = Array.isArray(parsed.issues)
    ? parsed.issues.map(function (it) {
        return {
          original: String(it.original || ''),
          suggestion: String(it.suggestion || ''),
          type: String(it.type || 'grammar'),
          explanation: String(it.explanation || ''),
        };
      })
    : [];

  return {
    correctedText: String(parsed.corrected_text || text),
    summary: String(parsed.summary || ''),
    issues: issues,
  };
}

const server = http.createServer(function (req, res) {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('AI Grammar Check backend is running.');
    return;
  }

  if (req.method === 'POST' && req.url === '/check') {
    let body = '';
    let tooBig = false;
    req.on('data', function (chunk) {
      body += chunk;
      if (body.length > 200000) {
        tooBig = true;
        req.destroy();
      }
    });
    req.on('end', async function () {
      res.setHeader('content-type', 'application/json');
      try {
        if (tooBig) throw new Error('Text is too long.');
        if (!ANTHROPIC_API_KEY) {
          throw new Error('Server is missing the ANTHROPIC_API_KEY environment variable.');
        }
        const parsed = JSON.parse(body || '{}');
        const text = (parsed.text || '').toString();
        if (!text.trim()) throw new Error('No text provided.');
        const result = await checkText(text);
        res.writeHead(200);
        res.end(JSON.stringify(result));
      } catch (e) {
        const code = e && e.status >= 400 && e.status < 600 ? e.status : 500;
        res.writeHead(code);
        res.end(JSON.stringify({ error: e && e.message ? e.message : 'Unknown error' }));
      }
    });
    return;
  }

  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
});

server.listen(PORT, function () {
  console.log('AI Grammar Check backend listening on port ' + PORT);
});
