import io
t=io.open('src/client.js',encoding='utf-8').read()
A=[
"    const parseCssColor = (css) => {",
"      const title = node.leaf || node.title\n",
"      const setChannel = (index, raw) => {",
"        strokeColor: typeof src.strokeColor === 'string' && src.strokeColor !== '' ? src.strokeColor : DEFAULT_APPEARANCE.strokeColor,\n",
"      const strokeColor = appearance.strokeColor\n",
"        allowIcon ? E('div', { className: 'bw-field' },\n          t('custom.icon'),",
"            allowIcon ? E('span', { className: 'bw-preview-icon' }, iconOf(iconMode, true)) : null,",
"          stroke: draft.stroke,\n          strokeWidth: draft.strokeWidth,\n",
"      const rowStyleOf = (key) => {",
"      const iconEl = iconOf(iconMode, expanded)\n",
"      const iconEl = iconOf(iconMode, sessionsOpen)\n",
"        E('span', { className: cls('bw-chevron', expanded && 'bw-chevron-open') }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),\n        // Session groups have no icon slot",
"        leadingMarker\n          ? E('span', { className: 'bw-row-icon', title: primary ? primary.label : undefined }, leadingMarker)\n          : leadingSpacer\n            ? E('span', { className: 'bw-row-icon', 'aria-hidden': true })\n            : null,",
"      const SWATCHES = ",
"const SWATCHES = [",
]
for a in A: print(t.count(a), repr(a[:70]))
