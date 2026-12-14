#!/usr/bin/env node
'use strict';

// Regenerates the free-llm-apis skill's reference files (and the provider list
// in SKILL.md) from data.json, so the skill never drifts from the README.
//
// Usage:
//   node scripts/generate-skill.js           write the generated files
//   node scripts/generate-skill.js --check   write nothing; exit 1 if any file is out of date (for CI)

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKILL_DIR = path.join(ROOT, 'free-llm-apis');
const REF_DIR = path.join(SKILL_DIR, 'references');
const CHECK = process.argv.includes('--check');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8'));
const footnotes = data.footnotes || [];

// Per-provider setup details that data.json does not carry. `openaiBaseUrl`
// overrides baseUrl when the native API is not OpenAI-compatible. Env var names
// match scripts/verify-providers.js.
const SETUP = require('./provider-setup');

const CATEGORIES = {
  provider_api: {
    file: 'provider-apis.md',
    title: 'Provider APIs - Setup Guides',
    intro: 'APIs run by the companies that train or fine-tune the models themselves.',
    label: '**Provider APIs** -- run by the companies that train the models:',
  },
  inference_provider: {
    file: 'inference-providers.md',
    title: 'Inference Providers - Setup Guides',
    intro: 'Third-party platforms that host open-weight models from various sources.',
    label: '**Inference providers** -- third-party platforms hosting open-weight models:',
  },
};

// Fail loudly instead of silently dropping providers.
const problems = [];
for (const p of data.providers) {
  if (!CATEGORIES[p.category]) problems.push(`"${p.name}" has unknown category "${p.category}"`);
  if (!p.baseUrl) problems.push(`"${p.name}" has no baseUrl`);
  (p.models || []).forEach((m, i) => {
    if (!m.id && !m.name) problems.push(`"${p.name}" model #${i + 1} has neither id nor name`);
  });
  if (p.footnoteRef != null && !footnotes.some(f => f.id === p.footnoteRef)) {
    problems.push(`"${p.name}" references missing footnote ${p.footnoteRef}`);
  }
}
if (problems.length) {
  console.error('data.json problems:\n  ' + problems.join('\n  '));
  process.exit(1);
}

const setupCache = new Map();
function setupFor(provider) {
  if (setupCache.has(provider.name)) return setupCache.get(provider.name);
  let s = SETUP[provider.name.toLowerCase()];
  if (!s) {
    // A provider added to data.json without a SETUP entry still gets a guide, with a key env var named after it.
    const base = provider.name.toUpperCase().replace(/\(.*?\)/g, '').replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const env = `${base || 'PROVIDER'}_API_KEY`;
    console.warn(`No SETUP entry for "${provider.name}" in scripts/provider-setup.js, using ${env}.`);
    s = { env };
  }
  setupCache.set(provider.name, s);
  return s;
}

function exampleModel(provider) {
  const m = (provider.models || []).find(m => m.id && !m.id.startsWith('+') && !m.id.includes(' '));
  return m ? m.id : 'MODEL_ID';
}

function escapeCell(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

function renderProvider(p) {
  const s = setupFor(p);
  const baseUrl = s.openaiBaseUrl || p.baseUrl;
  // Python string expression for a URL (an f-string when it needs the Cloudflare account id).
  // The SDK base_url keeps its trailing slash as written; a path suffix is joined without doubling it.
  const pyUrl = suffix => {
    const url = suffix ? baseUrl.replace(/\/$/, '') + suffix : baseUrl;
    return url.includes('{account_id}')
      ? `f"${url.replace('{account_id}', "{os.environ['CF_ACCOUNT_ID']}")}"`
      : `"${url}"`;
  };
  const shBaseUrl = baseUrl.replace('{account_id}', '$CF_ACCOUNT_ID').replace(/\/$/, '');
  const model = exampleModel(p);
  const footnote = p.footnoteRef != null ? footnotes.find(f => f.id === p.footnoteRef) : null;
  const apiKeyExpr = s.keyless ? `os.environ.get("${s.env}", "${s.anonymousKey || 'none'}")` : `os.environ["${s.env}"]`;

  const lines = [];
  lines.push(`## ${p.name} ${p.flag || ''}`.trimEnd(), '');
  if (p.description) lines.push(p.description, '');
  if (footnote) lines.push(`**Notes:** ${footnote.text}`, '');
  lines.push(`**Get a key:** ${p.url}${s.keyless ? ' (optional: free models work without a key)' : ''}`, '');
  lines.push(`**OpenAI-compatible base URL:** \`${s.openaiBaseUrl || p.baseUrl}\``);
  if (s.openaiBaseUrl) lines.push(`(native API: \`${p.baseUrl}\`)`);
  lines.push('');

  lines.push('### Models', '');
  lines.push('| Model ID | Context | Modality | Rate limit |');
  lines.push('| --- | --- | --- | --- |');
  for (const m of p.models || []) {
    const id = m.id || m.name;
    const idCell = id.startsWith('+') ? escapeCell(id) : `\`${escapeCell(id)}\``;
    lines.push(`| ${idCell} | ${escapeCell(m.context)} | ${escapeCell(m.modality)} | ${escapeCell(m.rateLimit)} |`);
  }
  lines.push('');

  lines.push('### Environment variable', '', '```bash');
  lines.push(`export ${s.env}="your-key-here"`);
  for (const [k, v] of Object.entries(s.extraEnv || {})) lines.push(`export ${k}="${v}"`);
  lines.push('```', '');

  lines.push('### Usage example', '', '```python');
  if (s.noBearer) {
    lines.push('import os');
    lines.push('import requests', '');
    lines.push('# Without a key, send no Authorization header: the anonymous tier rejects any Bearer value.');
    lines.push(`key = os.environ.get("${s.env}")`);
    lines.push('headers = {"Authorization": f"Bearer {key}"} if key else {}', '');
    lines.push('response = requests.post(');
    lines.push(`    ${pyUrl('/chat/completions')},`);
    lines.push('    headers=headers,');
    lines.push(`    json={"model": "${model}", "messages": [{"role": "user", "content": "Say hello in one sentence."}]},`);
    lines.push(')');
    lines.push('print(response.json()["choices"][0]["message"]["content"])');
    lines.push('```', '');
    lines.push('With a key, the OpenAI SDK works as for any other provider.', '');
  } else {
    lines.push('import os');
    lines.push('from openai import OpenAI', '');
    lines.push('client = OpenAI(');
    lines.push(`    api_key=${apiKeyExpr},`);
    lines.push(`    base_url=${pyUrl('')},`);
    lines.push(')', '');
    lines.push('response = client.chat.completions.create(');
    lines.push(`    model="${model}",`);
    lines.push('    messages=[{"role": "user", "content": "Say hello in one sentence."}],');
    lines.push(')');
    lines.push('print(response.choices[0].message.content)');
    lines.push('```', '');
  }

  lines.push('### Quick test', '', '```bash');
  lines.push(`curl -s ${shBaseUrl}/chat/completions \\`);
  if (!s.keyless) lines.push(`  -H "Authorization: Bearer $${s.env}" \\`);
  else if (s.anonymousKey) lines.push(`  -H "Authorization: Bearer \${${s.env}:-${s.anonymousKey}}" \\`);
  else lines.push(`  \${${s.env}:+-H "Authorization: Bearer $${s.env}"} \\`);
  lines.push('  -H "Content-Type: application/json" \\');
  lines.push(`  -d '{"model": "${model.replace(/'/g, "'\\''")}", "messages": [{"role": "user", "content": "Say hello"}]}'`);
  lines.push('```', '');

  return lines.join('\n');
}

function renderReference(category, providers) {
  const c = CATEGORIES[category];
  const header = [
    `# ${c.title}`,
    '',
    c.intro,
    '',
    `<!-- Generated from data.json by scripts/generate-skill.js (data last updated ${data.lastUpdated}). Do not edit by hand. -->`,
    '',
    '',
  ].join('\n');
  return header + providers.map(renderProvider).join('\n---\n\n');
}

function renderSkillProviderList() {
  const out = [];
  for (const [category, c] of Object.entries(CATEGORIES)) {
    const names = data.providers.filter(p => p.category === category).map(p => {
      const s = setupFor(p);
      return s.keyless ? `${p.name} (no key needed)` : p.name;
    });
    out.push(c.label, `- ${names.join(', ')}`, `- See [references/${c.file}](references/${c.file}) for setup instructions.`, '');
  }
  return out.join('\n').trimEnd();
}

const stale = [];
function emit(file, content) {
  const rel = path.relative(ROOT, file);
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (current === content) return;
  if (CHECK) stale.push(rel);
  else { fs.writeFileSync(file, content); console.log(`updated ${rel}`); }
}

if (!CHECK) fs.mkdirSync(REF_DIR, { recursive: true });
for (const [category, c] of Object.entries(CATEGORIES)) {
  const providers = data.providers.filter(p => p.category === category);
  emit(path.join(REF_DIR, c.file), renderReference(category, providers));
}

const skillPath = path.join(SKILL_DIR, 'SKILL.md');
const skill = fs.readFileSync(skillPath, 'utf8');
const START = '<!-- providers:start -->';
const END = '<!-- providers:end -->';
const i = skill.indexOf(START);
const j = skill.indexOf(END);
if (i === -1 || j === -1 || j < i) throw new Error(`SKILL.md must contain ${START} followed by ${END}`);
emit(skillPath, skill.slice(0, i + START.length) + '\n' + renderSkillProviderList() + '\n' + skill.slice(j));

if (CHECK) {
  if (stale.length) {
    console.error('Out of date (run node scripts/generate-skill.js):\n  ' + stale.join('\n  '));
    process.exit(1);
  }
  console.log('Skill references are up to date.');
} else {
  console.log('Skill references generated successfully.');
}
