// 从插件 Host 代码中提取的核心逻辑（与 mask-1/pkg-1 一致），用 Go 测试用例验证
const VALID_SCOPES = ['system', 'developer', 'user', 'assistant', 'tool'];
const regexCache = new Map();
function compilePattern(pattern) {
  const cached = regexCache.get(pattern);
  if (cached) return cached;
  let entry;
  try { entry = { re: new RegExp(pattern), err: null }; }
  catch (e) {
    const m = /^\(\?([a-zA-Z]+)\)(.*)$/.exec(pattern);
    if (m) {
      const flags = m[1].replace(/[^imsugy]/g, '');
      try { entry = { re: new RegExp(m[2], flags), err: null }; }
      catch (e2) { entry = { re: null, err: e2 }; }
    } else entry = { re: null, err: e };
  }
  regexCache.set(pattern, entry);
  return entry;
}
function matchPattern(pattern, text) {
  if (typeof text !== 'string') return false;
  const { re, err } = compilePattern(pattern);
  if (err || !re) return false;
  try { re.lastIndex = 0; return re.test(text); } catch { return false; }
}
function replacePattern(pattern, text, replacement) {
  if (typeof text !== 'string') return text;
  const { re, err } = compilePattern(pattern);
  if (err || !re) return text;
  try {
    const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
    return text.replace(new RegExp(re.source, flags), replacement);
  } catch { return text; }
}
function validateRule(rule) {
  if (!rule || typeof rule !== 'object') return 'rule is required';
  if (typeof rule.name !== 'string' || rule.name.trim() === '') return 'name is required';
  if (typeof rule.pattern !== 'string' || rule.pattern.trim() === '') return 'pattern is required';
  const { err } = compilePattern(rule.pattern);
  if (err) return 'invalid regex pattern: ' + err.message;
  if (rule.action !== 'mask' && rule.action !== 'reject') return 'invalid action: ' + rule.action;
  if (rule.action === 'mask' && (typeof rule.replacement !== 'string' || rule.replacement === '')) return 'replacement is required for mask action';
  const scopes = Array.isArray(rule.scopes) ? rule.scopes : [];
  for (const s of scopes) if (VALID_SCOPES.indexOf(s) === -1) return 'invalid scope: ' + s;
  return null;
}
function ruleAppliesToRole(scopes, role) {
  if (!Array.isArray(scopes) || scopes.length === 0) return true;
  const r = String(role || '').toLowerCase();
  return scopes.indexOf(r) !== -1;
}
function applyRuleToMessage(msg, rule) {
  const content = msg.content;
  if (typeof content === 'string') {
    if (!matchPattern(rule.pattern, content)) return {};
    if (rule.action === 'reject') return { rejected: true };
    const masked = replacePattern(rule.pattern, content, rule.replacement);
    return masked === content ? {} : { message: { ...msg, content: masked } };
  }
  if (!Array.isArray(content)) return {};
  if (rule.action === 'reject') {
    const hit = content.some((b) => b && (b.type === 'text' || b.type === 'reasoning') && typeof b.text === 'string' && matchPattern(rule.pattern, b.text));
    return hit ? { rejected: true } : {};
  }
  let changed = false;
  const blocks = content.map((b) => {
    if (!b || (b.type !== 'text' && b.type !== 'reasoning') || typeof b.text !== 'string') return b;
    if (!matchPattern(rule.pattern, b.text)) return b;
    changed = true;
    return { ...b, text: replacePattern(rule.pattern, b.text, rule.replacement) };
  });
  return changed ? { message: { ...msg, content: blocks } } : {};
}
function protectMessages(msgs, active) {
  const list = Array.isArray(msgs) ? msgs : [];
  const out = [];
  for (const msg of list) {
    let current = msg;
    for (const rule of active) {
      if (!ruleAppliesToRole(rule.scopes, current.role)) continue;
      const res = applyRuleToMessage(current, rule);
      if (res.rejected) return { messages: list, rejected: rule };
      if (res.message) current = res.message;
    }
    out.push(current);
  }
  const changed = out.some((m, i) => m !== list[i]);
  return { messages: changed ? out : list, rejected: null };
}
// protectBody 等价：非 JSON / 无 messages 原样返回
function protectBody(body, rules) {
  let doc;
  try { doc = JSON.parse(body); } catch { return { out: body, rejected: false, changed: false }; }
  if (!doc || !Array.isArray(doc.messages)) return { out: body, rejected: false, changed: false };
  const orig = JSON.stringify(doc.messages);
  const active = rules.filter((r) => r && r.enabled && r.pattern);
  const { messages, rejected } = protectMessages(doc.messages, active);
  if (rejected) return { out: body, rejected: true, changed: false };
  const newB = JSON.stringify(messages);
  if (newB === orig) return { out: body, rejected: false, changed: false };
  doc.messages = messages;
  return { out: JSON.stringify(doc), rejected: false, changed: true };
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, detail !== undefined ? JSON.stringify(detail) : ''); }
}

// TestMaskSimple
{
  const rules = [{ id: 1, name: 'mask-key', enabled: true, action: 'mask', pattern: 'sk-[a-zA-Z0-9]{20}', replacement: '[REDACTED]' }];
  const inBody = JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'key is sk-abcdefghijklmnopqrst' }] });
  const { out, rejected } = protectBody(inBody, rules);
  const doc = JSON.parse(out);
  check('MaskSimple: not rejected', !rejected);
  check('MaskSimple: content masked', doc.messages[0].content === 'key is [REDACTED]', doc.messages[0].content);
  check('MaskSimple: model survives', doc.model === 'gpt-4o', doc.model);
}

// TestMaskNoMatchKeepsOriginalBytes
{
  const rules = [{ id: 1, name: 'mask-key', enabled: true, action: 'mask', pattern: 'sk-[a-zA-Z0-9]{20}', replacement: '[REDACTED]' }];
  const inBody = JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] });
  const { out, rejected, changed } = protectBody(inBody, rules);
  check('NoMatch: not rejected', !rejected);
  check('NoMatch: bytes unchanged', !changed && out === inBody, out);
}

// TestReject (信用卡)
{
  const rules = [{ id: 1, name: 'reject-cc', enabled: true, action: 'reject', pattern: '\\b(?:\\d{4}[-\\s]?){3}\\d{4}\\b' }];
  const inBody = JSON.stringify({ messages: [{ role: 'user', content: 'card 4111-1111-1111-1111' }] });
  const { rejected } = protectBody(inBody, rules);
  check('Reject: card blocked', rejected === true);
}

// TestDisabledRuleIgnored
{
  const rules = [{ id: 1, name: 'r', enabled: false, action: 'reject', pattern: 'sk-.*' }];
  const inBody = JSON.stringify({ messages: [{ role: 'user', content: 'sk-abcdef' }] });
  const { out, rejected, changed } = protectBody(inBody, rules);
  check('Disabled: not rejected', !rejected);
  check('Disabled: unchanged', !changed && out === inBody);
}

// TestScopeFilter
{
  const rules = [{ id: 1, name: 'user-only', enabled: true, action: 'mask', pattern: 'secret', replacement: '***', scopes: ['user'] }];
  const inBody = JSON.stringify({ messages: [{ role: 'system', content: 'system has secret' }, { role: 'user', content: 'user has secret' }] });
  const { out, rejected } = protectBody(inBody, rules);
  const doc = JSON.parse(out);
  check('Scope: not rejected', !rejected);
  check('Scope: system untouched', doc.messages[0].content === 'system has secret', doc.messages[0].content);
  check('Scope: user masked', doc.messages[1].content === 'user has ***', doc.messages[1].content);
}

// TestMultipleContentParts (DSH 版: content 是 blocks 数组)
{
  const rules = [{ id: 1, name: 'r', enabled: true, action: 'mask', pattern: 'secret', replacement: '***' }];
  const msgs = [{ role: 'user', content: [{ type: 'text', text: 'contains secret here' }, { type: 'image', attachment: { url: 'http://x/y.png' } }] }];
  const { messages, rejected } = protectMessages(msgs, rules);
  check('Parts: not rejected', !rejected);
  check('Parts: text part masked', messages[0].content[0].text === 'contains *** here', messages[0].content[0].text);
  check('Parts: image part survives', messages[0].content[1].type === 'image', messages[0].content[1]);
}

// TestValidateRule
{
  const cases = [
    [{ name: 'a', pattern: 'sk-.*', action: 'mask', replacement: 'x' }, true],
    [{ name: '', pattern: 'x', action: 'mask', replacement: 'x' }, false],
    [{ name: 'a', pattern: '(', action: 'mask', replacement: 'x' }, false],
    [{ name: 'a', pattern: 'x', action: 'blow', replacement: 'x' }, false],
    [{ name: 'a', pattern: 'x', action: 'mask', replacement: '' }, false],
    [{ name: 'a', pattern: 'x', action: 'reject', replacement: '' }, true],
    [{ name: 'a', pattern: 'x', action: 'mask', replacement: 'x', scopes: ['bogus'] }, false],
  ];
  cases.forEach(([rule, ok], i) => {
    const err = validateRule(rule);
    check('Validate case ' + i, (err === null) === ok, err);
  });
}

// TestLookbehindSupported
check('Lookbehind', matchPattern('(?<=key[:=]\\s*)sk-\\w+', 'key: sk-abc123'));

// 叠加规则 + 多规则顺序 (protectMessages 叠加语义)
{
  const rules = [
    { id: 1, name: 'a', enabled: true, action: 'mask', pattern: 'secret', replacement: '***' },
    { id: 2, name: 'b', enabled: true, action: 'mask', pattern: '\\*\\*\\*', replacement: 'REDACTED' },
  ];
  const msgs = [{ role: 'user', content: 'has secret' }];
  const { messages } = protectMessages(msgs, rules);
  check('Stacking: sequential masks', messages[0].content === 'has REDACTED', messages[0].content);
}

// 空 scopes = 全部角色
{
  const rules = [{ id: 1, name: 'all', enabled: true, action: 'mask', pattern: 'x', replacement: 'y', scopes: [] }];
  const msgs = [{ role: 'assistant', content: 'axb' }];
  const { messages } = protectMessages(msgs, rules);
  check('Empty scopes = all roles', messages[0].content === 'ayb', messages[0].content);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
