/**
 * mask-gateway — DeepSeek Harness 插件（Client 半部）
 *
 * 用法：这是 cordis_define 的 code.client 函数体（`return { ... }`）。
 * 在 DSH 会话中调用 cordis_define 时，把本文件内容原样粘贴到 code.client。
 * 对应原 Go 项目 static/ 管理界面：规则管理设置页（settings.section）。
 */
return {
  apply(ctx) {
    const slots = ctx.get('slots');
    if (slots === undefined) return;
    const h = React.createElement;

    const css = `
.mgw-root { color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 22px; }
.mgw-head { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
.mgw-title { font-size: 16px; font-weight: 600; flex: 1; min-width: 140px; }
.mgw-badge { font-size: 12px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); }
.mgw-switch { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.mgw-error { color: var(--dsw-alias-state-error-primary); font-size: 13px; margin: 8px 0; white-space: pre-wrap; }
.mgw-notice { color: var(--dsw-alias-state-success-primary); font-size: 13px; margin: 8px 0; }
.mgw-card { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 14px; margin-bottom: 14px; }
.mgw-card-title { font-size: 14px; font-weight: 600; margin-bottom: 10px; }
.mgw-row { display: flex; align-items: center; gap: 10px; padding: 8px 4px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.mgw-row:last-child { border-bottom: none; }
.mgw-row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mgw-row-pattern { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--dsw-alias-label-secondary); max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mgw-tag { font-size: 11px; padding: 1px 7px; border-radius: 999px; }
.mgw-tag-mask { color: var(--dsw-alias-state-success-primary); border: 1px solid var(--dsw-alias-state-success-primary); }
.mgw-tag-reject { color: var(--dsw-alias-state-error-primary); border: 1px solid var(--dsw-alias-state-error-primary); }
.mgw-btn { cursor: pointer; background: transparent; border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 4px 10px; font-size: 13px; font-family: inherit; }
.mgw-btn:hover { border-color: var(--dsw-alias-brand-primary); }
.mgw-btn-primary { border-color: var(--dsw-alias-brand-primary); font-weight: 600; }
.mgw-btn-primary:hover { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
.mgw-btn-danger:hover { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.mgw-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
.mgw-field-label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.mgw-input { background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 6px 10px; font-size: 13px; font-family: inherit; }
.mgw-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary); }
.mgw-input-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.mgw-form-row { display: flex; gap: 12px; }
.mgw-form-row > .mgw-field { flex: 1; }
.mgw-scopes { display: flex; flex-wrap: wrap; gap: 10px; }
.mgw-scope { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.mgw-check { accent-color: var(--dsw-alias-brand-primary); }
.mgw-preview-result { margin-top: 8px; font-size: 13px; }
.mgw-preview-out { background: var(--dsw-alias-bg-layer-2); border-radius: 8px; padding: 8px 10px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; margin-top: 4px; white-space: pre-wrap; word-break: break-all; }
.mgw-empty { color: var(--dsw-alias-label-secondary); font-size: 13px; padding: 10px 4px; }
.mgw-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; margin-top: 6px; }
`;
    styles.insert(css);

    const VALID_SCOPES = ['system', 'developer', 'user', 'assistant', 'tool'];
    const EMPTY_FORM = { name: '', description: '', pattern: '', action: 'mask', replacement: '[REDACTED]', scopes: [], enabled: true };

    function Section() {
      const [state, setState] = React.useState({ enabled: true, rules: [] });
      const [loading, setLoading] = React.useState(true);
      const [error, setError] = React.useState(null);
      const [notice, setNotice] = React.useState(null);
      const [editing, setEditing] = React.useState(null);
      const [preview, setPreview] = React.useState({ pattern: '', testText: '', action: 'mask', replacement: '[REDACTED]' });
      const [previewResult, setPreviewResult] = React.useState(null);

      const call = async (method, args) => {
        const res = await host.call(method, args);
        if (res && res.error) throw new Error(res.error);
        return res;
      };

      const refresh = async () => {
        try {
          const res = await call('mgw.getState');
          setState({ enabled: res.enabled, rules: res.rules });
          setError(null);
        } catch (e) {
          setError(String((e && e.message) || e));
        } finally {
          setLoading(false);
        }
      };

      React.useEffect(() => { refresh(); }, []);

      const toggleMaster = async (v) => {
        try {
          await call('mgw.setEnabled', { enabled: v });
          setState((s) => ({ ...s, enabled: v }));
        } catch (e) { setError(String((e && e.message) || e)); }
      };

      const toggleRule = async (r, v) => {
        try {
          await call('mgw.updateRule', { id: r.id, rule: { ...r, enabled: v } });
          await refresh();
        } catch (e) { setError(String((e && e.message) || e)); }
      };

      const removeRule = async (r) => {
        try {
          await call('mgw.deleteRule', { id: r.id });
          setNotice('Rule deleted');
          await refresh();
        } catch (e) { setError(String((e && e.message) || e)); }
      };

      const setForm = (patch) => setEditing((e) => ({ ...(e || EMPTY_FORM), ...patch }));

      const toggleScope = (s) => {
        setEditing((e) => {
          const scopes = e.scopes.slice();
          const i = scopes.indexOf(s);
          if (i === -1) scopes.push(s); else scopes.splice(i, 1);
          return { ...e, scopes };
        });
      };

      const submit = async () => {
        try {
          if (editing && typeof editing.id === 'number') {
            await call('mgw.updateRule', { id: editing.id, rule: editing });
            setNotice('Rule updated');
          } else {
            await call('mgw.createRule', { rule: editing });
            setNotice('Rule created');
          }
          setEditing(null);
          await refresh();
        } catch (e) { setError(String((e && e.message) || e)); }
      };

      const runPreview = async () => {
        try {
          const res = await call('mgw.preview', preview);
          setPreviewResult(res);
          setError(null);
        } catch (e) { setError(String((e && e.message) || e)); }
      };

      const setPreviewField = (k, v) => setPreview((p) => ({ ...p, [k]: v }));

      const onImportFile = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = ''; // 允许重复选择同一文件
        if (!file) return;
        if (typeof FileReader === 'undefined') { setError('FileReader is not available in this browser'); return; }
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const res = await call('mgw.importRules', { data: String(reader.result) });
            setNotice('Imported ' + res.imported + ' rule(s)' + (res.skipped && res.skipped.length ? ', skipped ' + res.skipped.length : ''));
            setError(null);
            await refresh();
          } catch (err) {
            setError(String((err && err.message) || err));
          }
        };
        reader.onerror = () => setError('failed to read file');
        reader.readAsText(file);
      };

      const exportRules = async () => {
        try {
          const res = await call('mgw.getState');
          const text = JSON.stringify({ enabled: res.enabled, rules: res.rules }, null, 2);
          if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
            setError('download not supported here');
            return;
          }
          const blob = new Blob([text], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'mask-gateway-rules.json';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          setNotice('Exported to mask-gateway-rules.json');
        } catch (e) { setError(String((e && e.message) || e)); }
      };

      const ruleRows = (state.rules || []).map((r) =>
        h('div', { key: r.id, className: 'mgw-row' },
          h('input', { type: 'checkbox', className: 'mgw-check', checked: !!r.enabled, onChange: (e) => toggleRule(r, e.target.checked) }),
          h('span', { className: 'mgw-row-name', title: r.description || '' }, r.name),
          h('span', { className: 'mgw-row-pattern', title: r.pattern }, r.pattern),
          h('span', { className: 'mgw-tag ' + (r.action === 'reject' ? 'mgw-tag-reject' : 'mgw-tag-mask') }, r.action),
          h('span', { className: 'mgw-tag' }, (r.scopes && r.scopes.length ? r.scopes.join(',') : 'all')),
          h('button', { className: 'mgw-btn', onClick: () => setEditing({ ...r, scopes: r.scopes.slice() }) }, 'Edit'),
          h('button', { className: 'mgw-btn mgw-btn-danger', onClick: () => removeRule(r) }, 'Del')
        )
      );

      const scopeBoxes = VALID_SCOPES.map((s) =>
        h('label', { key: s, className: 'mgw-scope' },
          h('input', { type: 'checkbox', className: 'mgw-check', checked: !!editing && editing.scopes.indexOf(s) !== -1, onChange: () => toggleScope(s) }),
          s
        )
      );

      const formCard = editing === null ? null : h('div', { className: 'mgw-card' },
        h('div', { className: 'mgw-card-title' }, typeof editing.id === 'number' ? 'Edit rule #' + editing.id : 'New rule'),
        h('div', { className: 'mgw-form-row' },
          h('div', { className: 'mgw-field' },
            h('span', { className: 'mgw-field-label' }, 'Name *'),
            h('input', { className: 'mgw-input', value: editing.name, placeholder: 'e.g. mask-api-keys', onChange: (e) => setForm({ name: e.target.value }) })
          ),
          h('div', { className: 'mgw-field' },
            h('span', { className: 'mgw-field-label' }, 'Description'),
            h('input', { className: 'mgw-input', value: editing.description, placeholder: 'optional', onChange: (e) => setForm({ description: e.target.value }) })
          )
        ),
        h('div', { className: 'mgw-field' },
          h('span', { className: 'mgw-field-label' }, 'Pattern * (JS regex, supports lookahead/lookbehind)'),
          h('input', { className: 'mgw-input mgw-input-mono', value: editing.pattern, placeholder: 'sk-[A-Za-z0-9]{20,}', onChange: (e) => setForm({ pattern: e.target.value }) })
        ),
        h('div', { className: 'mgw-form-row' },
          h('div', { className: 'mgw-field' },
            h('span', { className: 'mgw-field-label' }, 'Action'),
            h('select', { className: 'mgw-input', value: editing.action, onChange: (e) => setForm({ action: e.target.value }) },
              h('option', { value: 'mask' }, 'mask'),
              h('option', { value: 'reject' }, 'reject')
            )
          ),
          editing.action === 'mask' ? h('div', { className: 'mgw-field' },
            h('span', { className: 'mgw-field-label' }, 'Replacement *'),
            h('input', { className: 'mgw-input', value: editing.replacement, onChange: (e) => setForm({ replacement: e.target.value }) })
          ) : null
        ),
        h('div', { className: 'mgw-field' },
          h('span', { className: 'mgw-field-label' }, 'Scopes (empty = all roles)'),
          h('div', { className: 'mgw-scopes' }, scopeBoxes)
        ),
        h('div', { className: 'mgw-field' },
          h('label', { className: 'mgw-scope' },
            h('input', { type: 'checkbox', className: 'mgw-check', checked: !!editing.enabled, onChange: (e) => setForm({ enabled: e.target.checked }) }),
            'Enabled'
          )
        ),
        h('div', { style: { display: 'flex', gap: 8 } },
          h('button', { className: 'mgw-btn mgw-btn-primary', onClick: submit }, 'Save'),
          h('button', { className: 'mgw-btn', onClick: () => setEditing(null) }, 'Cancel')
        )
      );

      const previewCard = h('div', { className: 'mgw-card' },
        h('div', { className: 'mgw-card-title' }, 'Preview (不落盘)'),
        h('div', { className: 'mgw-form-row' },
          h('div', { className: 'mgw-field' },
            h('span', { className: 'mgw-field-label' }, 'Pattern'),
            h('input', { className: 'mgw-input mgw-input-mono', value: preview.pattern, onChange: (e) => setPreviewField('pattern', e.target.value) })
          ),
          h('div', { className: 'mgw-field' },
            h('span', { className: 'mgw-field-label' }, 'Action'),
            h('select', { className: 'mgw-input', value: preview.action, onChange: (e) => setPreviewField('action', e.target.value) },
              h('option', { value: 'mask' }, 'mask'),
              h('option', { value: 'reject' }, 'reject')
            )
          ),
          preview.action === 'mask' ? h('div', { className: 'mgw-field' },
            h('span', { className: 'mgw-field-label' }, 'Replacement'),
            h('input', { className: 'mgw-input', value: preview.replacement, onChange: (e) => setPreviewField('replacement', e.target.value) })
          ) : null
        ),
        h('div', { className: 'mgw-field' },
          h('span', { className: 'mgw-field-label' }, 'Test text'),
          h('textarea', { className: 'mgw-input', rows: 3, value: preview.testText, onChange: (e) => setPreviewField('testText', e.target.value) })
        ),
        h('button', { className: 'mgw-btn mgw-btn-primary', onClick: runPreview }, 'Preview'),
        previewResult ? h('div', { className: 'mgw-preview-result' },
          h('div', {}, 'hasMatch: ' + String(previewResult.hasMatch)),
          h('div', { className: 'mgw-preview-out' }, String(previewResult.result))
        ) : null
      );

      return h('div', { className: 'mgw-root' },
        h('div', { className: 'mgw-head' },
          h('span', { className: 'mgw-title' }, 'Mask Gateway 脱敏网关'),
          h('span', { className: 'mgw-badge' }, state.rules.filter((r) => r.enabled).length + '/' + state.rules.length + ' rules active'),
          h('label', { className: 'mgw-switch' },
            h('input', { type: 'checkbox', className: 'mgw-check', checked: !!state.enabled, onChange: (e) => toggleMaster(e.target.checked) }),
            'Protection enabled'
          ),
          h('label', { className: 'mgw-btn mgw-btn-primary', style: { position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6 } },
            'Import JSON',
            h('input', { type: 'file', accept: '.json,application/json', style: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }, onChange: onImportFile })
          ),
          h('button', { className: 'mgw-btn', onClick: exportRules }, 'Export JSON')
        ),
        error ? h('div', { className: 'mgw-error' }, String(error)) : null,
        notice ? h('div', { className: 'mgw-notice' }, String(notice)) : null,
        loading ? h('div', { className: 'mgw-empty' }, 'Loading…') : null,
        h('div', { className: 'mgw-card' },
          h('div', { className: 'mgw-card-title' }, 'Rules'),
          state.rules.length === 0 ? h('div', { className: 'mgw-empty' }, 'No rules yet — add one to start protecting prompts.') : h('div', {}, ruleRows),
          h('div', { style: { marginTop: 10 } },
            h('button', { className: 'mgw-btn mgw-btn-primary', onClick: () => { setEditing({ ...EMPTY_FORM }); setError(null); } }, '+ New rule')
          )
        ),
        formCard,
        previewCard,
        h('div', { className: 'mgw-hint' },
          'mask 规则在消息进入会话前脱敏（会话与模型都只看到脱敏内容）；reject 规则在消息进入时拦截，并在每次完整模型请求（llm/stream）上做兜底检查。规则保存在工作区 ' +
          'mask-gateway-rules.json（等价原项目的 rules.json）。Import 支持原项目 rules.json（纯数组）与本插件导出的 {enabled, rules} 两种格式，导入会替换现有规则。'
        )
      );
    }

    slots.inject('settings.section', () => slots.register(
      { name: 'settings.section', id: 'mask-gateway', order: 30, label: () => 'Mask Gateway 脱敏网关' },
      () => h(Section)
    ));
  }
};
