import io
t=io.open('src/client.js',encoding='utf-8').read()
A=[
"        allowIcon ? E('div', { className: 'bw-field' },\n          t('custom.icon'),",
"            allowIcon ? E('span', { className: 'bw-preview-icon' }, iconOf(iconMode, true)) : null,",
"        E('span', { className: cls('bw-chevron', expanded && 'bw-chevron-open') }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),\n        // Session groups have no icon slot",
"      const color = resolveColorValue(appearance.color || '')\n      const glow = appearance.glow",
"      const unchanged = APPEARANCE_FIELDS.every((field) => draft[field] === fallback[field])",
]
for a in A: print(t.count(a), repr(a[:60]))
