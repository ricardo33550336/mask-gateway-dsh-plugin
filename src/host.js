/**
 * mask-gateway — DeepSeek Harness 插件（Host 半部）
 *
 * 用法：这是 cordis_define 的 code.host 函数体（`return { ... }`）。
 * 在 DSH 会话中调用 cordis_define 时，把本文件内容原样粘贴到 code.host。
 * 对应原 Go 项目 protect.go + store.go + main.go 的转发/存储逻辑。
 */
return {
  async apply(ctx) {
    // ---- 规则数据模型（与 mask-gateway 的 Rule 一致）----
    const VALID_SCOPES = ['system', 'developer', 'user', 'assistant', 'tool'];
    const STORE_FILE = 'mask-gateway-rules.json';

    let rules = [];
    let nextId = 1;
    let enabled = true; // 总开关
    let activeRules = []; // 启用的规则快照（热路径缓存）
    let fsSvc = null;
    let fsTarget = null;
    let persistWarned = false;

    const regexCache = new Map();

    function rebuildActive() {
      activeRules = rules.filter((r) => r && r.enabled && r.pattern);
    }
    rebuildActive();

    // ---- 正则编译缓存（含失败缓存，同 Go 版 regexCache）----
    // JS RegExp 原生支持 lookahead/lookbehind；regexp2 的行内 flag (?i) 等转成 JS flags。
    function compilePattern(pattern) {
      const cached = regexCache.get(pattern);
      if (cached) return cached;
      let entry;
      try {
        entry = { re: new RegExp(pattern), err: null };
      } catch (e) {
        const m = /^\(\?([a-zA-Z]+)\)(.*)$/.exec(pattern);
        if (m) {
          const flags = m[1].replace(/[^imsugy]/g, '');
          try { entry = { re: new RegExp(m[2], flags), err: null }; }
          catch (e2) { entry = { re: null, err: e2 }; }
        } else {
          entry = { re: null, err: e };
        }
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

    // ---- 校验（对应 protect.go 的 validateRule / validatePatternAction）----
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

    // 空 scopes = 应用到所有角色（对应 ruleAppliesToRole）
    function ruleAppliesToRole(scopes, role) {
      if (!Array.isArray(scopes) || scopes.length === 0) return true;
      const r = String(role || '').toLowerCase();
      return scopes.indexOf(r) !== -1;
    }

    // ---- 消息脱敏核心（对应 protect.go 的 applyRuleToMessage）----
    // content 兼容两种格式：纯字符串 / ContentBlock 数组（只改 text/reasoning 块）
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

    // 规则按 ID 升序叠加；第一个 reject 命中立即拦截（对应 protectMessages）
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

    // 全请求 reject 兜底：system 文本 + 所有角色消息（llm/stream 只读检查）
    function findRejectForRequest(options) {
      for (const rule of activeRules) {
        if (rule.action !== 'reject') continue;
        if (typeof options.system === 'string' && options.system && ruleAppliesToRole(rule.scopes, 'system') && matchPattern(rule.pattern, options.system)) return rule;
        const msgs = Array.isArray(options.messages) ? options.messages : [];
        for (const msg of msgs) {
          if (!ruleAppliesToRole(rule.scopes, msg.role)) continue;
          const content = msg.content;
          if (typeof content === 'string') {
            if (matchPattern(rule.pattern, content)) return rule;
          } else if (Array.isArray(content)) {
            const hit = content.some((b) => b && (b.type === 'text' || b.type === 'reasoning') && typeof b.text === 'string' && matchPattern(rule.pattern, b.text));
            if (hit) return rule;
          }
        }
      }
      return null;
    }

    // 拦截流：只产出一个 error finish chunk（等效 mask-gateway 的 400）
    function rejectedStream(rule) {
      return (async function* () {
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: {
              message: 'request blocked by prompt protection policy (rule: ' + rule.name + ')',
              code: 'PROMPT_PROTECTION_REJECTED'
            }
          }
        };
      })();
    }

    // ---- 拦截点 1：agent/pre-step —— 消息进入会话前 mask / reject ----
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next();
      if (!enabled || !decision || decision.kind !== 'enter') return decision;
      if (activeRules.length === 0) return decision;
      try {
        const { messages, rejected } = protectMessages(decision.messages, activeRules);
        if (rejected) return { kind: 'reject' };
        if (messages === decision.messages) return decision;
        return { kind: 'enter', messages };
      } catch (e) {
        console.log('mask-gateway: pre-step protect failed, passing through', e);
        return decision;
      }
    });

    // ---- 拦截点 2：llm/stream —— 完整模型请求的 reject 兜底（只读，不改写）----
    ctx.on('llm/stream', (options, next) => {
      if (!enabled || activeRules.length === 0) return next();
      try {
        const rule = findRejectForRequest(options);
        return rule ? rejectedStream(rule) : next();
      } catch (e) {
        console.log('mask-gateway: llm/stream check failed, passing through', e);
        return next();
      }
    });

    // ---- 持久化（对应 store.go：单 JSON 文件）----
    async function persist() {
      if (!fsTarget || !fsSvc) return;
      try {
        await fsSvc.writeText(fsTarget, JSON.stringify({ enabled, rules }, null, 2));
      } catch (e) {
        if (!persistWarned) { persistWarned = true; console.log('mask-gateway: rules persist failed', e); }
      }
    }

    async function initPersistence() {
      fsSvc = ctx.get('fs');
      if (!fsSvc) return;
      const sandboxPolicy = ctx.get('sandboxPolicy');
      const cwd = sandboxPolicy && sandboxPolicy.workspaceRoot;
      try {
        fsTarget = await fsSvc.resolve(STORE_FILE, cwd ? { cwd } : undefined);
      } catch {
        try { fsTarget = await fsSvc.resolve(STORE_FILE); } catch { fsTarget = null; }
      }
      if (!fsTarget) return;
      try {
        const text = await fsSvc.readText(fsTarget);
        const data = JSON.parse(text);
        if (Array.isArray(data.rules)) {
          rules = data.rules.filter((r) => r && typeof r.id === 'number' && validateRule(r) === null);
          nextId = rules.reduce((m, r) => Math.max(m, r.id + 1), 1);
          if (typeof data.enabled === 'boolean') enabled = data.enabled;
          rebuildActive();
        }
      } catch (e) {
        console.log('mask-gateway: no stored rules (starting empty):', e && e.message ? e.message : e);
      }
    }

    // ---- 规则导入（兼容两种格式：纯数组 / {enabled, rules}）----
    function normalizeImported(data) {
      if (Array.isArray(data)) return { rules: data, enabled: undefined };
      if (data && typeof data === 'object' && Array.isArray(data.rules)) {
        return { rules: data.rules, enabled: typeof data.enabled === 'boolean' ? data.enabled : undefined };
      }
      return null;
    }

    // ---- RPC（供设置页调用，对应管理 API）----
    harness.handle('mgw.getState', async () => ({
      enabled,
      rules: rules.map((r) => ({ ...r, scopes: Array.isArray(r.scopes) ? r.scopes.slice() : [] })),
      validScopes: VALID_SCOPES
    }));

    harness.handle('mgw.setEnabled', async (args) => {
      enabled = !!(args && args.enabled);
      await persist();
      return { enabled };
    });

    harness.handle('mgw.createRule', async (args) => {
      const input = (args && args.rule) || {};
      const err = validateRule(input);
      if (err) return { error: err };
      const rule = {
        id: nextId++,
        name: String(input.name).trim(),
        description: typeof input.description === 'string' ? input.description : '',
        pattern: String(input.pattern).trim(),
        enabled: !!input.enabled,
        action: input.action,
        replacement: input.action === 'mask' ? String(input.replacement || '') : '',
        scopes: Array.isArray(input.scopes) ? input.scopes.slice() : []
      };
      rules.push(rule);
      rebuildActive();
      await persist();
      return { rule };
    });

    harness.handle('mgw.updateRule', async (args) => {
      const id = args && args.id;
      const input = (args && args.rule) || {};
      const index = rules.findIndex((r) => r.id === id);
      if (index === -1) return { error: 'rule not found' };
      const err = validateRule(input);
      if (err) return { error: err };
      const rule = {
        id,
        name: String(input.name).trim(),
        description: typeof input.description === 'string' ? input.description : '',
        pattern: String(input.pattern).trim(),
        enabled: !!input.enabled,
        action: input.action,
        replacement: input.action === 'mask' ? String(input.replacement || '') : '',
        scopes: Array.isArray(input.scopes) ? input.scopes.slice() : []
      };
      rules[index] = rule;
      rebuildActive();
      await persist();
      return { rule };
    });

    harness.handle('mgw.deleteRule', async (args) => {
      const id = args && args.id;
      const index = rules.findIndex((r) => r.id === id);
      if (index === -1) return { error: 'rule not found' };
      rules.splice(index, 1);
      rebuildActive();
      await persist();
      return { ok: true };
    });

    harness.handle('mgw.preview', async (args) => {
      const pattern = args && args.pattern ? String(args.pattern) : '';
      const testText = args && typeof args.testText === 'string' ? args.testText : '';
      const action = args && args.action === 'reject' ? 'reject' : 'mask';
      const replacement = args && typeof args.replacement === 'string' ? args.replacement : '';
      const err = validateRule({ name: 'preview', pattern, action, replacement, scopes: [] });
      if (err) return { error: err };
      const hasMatch = matchPattern(pattern, testText);
      let result = testText;
      if (hasMatch) result = action === 'mask' ? replacePattern(pattern, testText, replacement) : 'reject';
      return { hasMatch, result };
    });

    harness.handle('mgw.importRules', async (args) => {
      let data = args && args.data;
      if (typeof data === 'string') {
        try { data = JSON.parse(data); }
        catch (e) { return { error: 'invalid JSON: ' + (e && e.message ? e.message : e) }; }
      }
      const normalized = normalizeImported(data);
      if (!normalized) return { error: 'unsupported format: expected a rules array or { enabled, rules }' };
      const imported = [];
      const skipped = [];
      for (const r of normalized.rules) {
        const err = validateRule(r);
        if (err) { skipped.push({ name: r && typeof r.name === 'string' ? r.name : '(unnamed)', error: err }); continue; }
        imported.push(r);
      }
      if (imported.length === 0) return { error: 'no valid rules to import', imported: 0, skipped };
      const seen = new Set();
      const next = [];
      for (const r of imported) {
        let id = typeof r.id === 'number' && !seen.has(r.id) ? r.id : nextId++;
        while (seen.has(id)) id = nextId++;
        if (id >= nextId) nextId = id + 1;
        seen.add(id);
        next.push({
          id,
          name: String(r.name).trim(),
          description: typeof r.description === 'string' ? r.description : '',
          pattern: String(r.pattern).trim(),
          enabled: !!r.enabled,
          action: r.action,
          replacement: r.action === 'mask' ? String(r.replacement || '') : '',
          scopes: Array.isArray(r.scopes) ? r.scopes.slice() : []
        });
      }
      rules = next;
      if (normalized.enabled !== undefined) enabled = normalized.enabled;
      rebuildActive();
      await persist();
      return { imported: rules.length, skipped };
    });

    await initPersistence();
  }
};
