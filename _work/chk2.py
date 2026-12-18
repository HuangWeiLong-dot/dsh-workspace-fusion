import io
t=io.open('src/client.js',encoding='utf-8').read()
A=[
"    const colorToRgb = (hex) => {",
"dragEvents, custStyle, iconMode, pulse, active, dataRowKey, t })",
"subLabel, gitIcon, t, ot,",
"E('span', { className: cls('bw-row-icon', 'bw-folder-cell', active && !pulse && 'bw-folder-active') }, iconChild),",
"E('span', { className: cls('bw-row-icon', 'bw-folder-cell', currentInside && !pulse && 'bw-folder-active') }, iconChild),",
"dragActive, custStyle, breathing,",
"        leadingMarker\n          ? E('span', { className: 'bw-row-icon', title: primary ? primary.label : undefined }, leadingMarker)\n          : leadingSpacer\n            ? E('span', { className: 'bw-row-icon', 'aria-hidden': true })\n            : null,",
"dragEvents, custStyle, pulse, dataRowKey, t })",
"        E('span', { className: cls('bw-chevron', expanded && 'bw-chevron-open') }, E('span', { className: 'bw-arrow' }, icon('IconTriangleRightFill14', 14))),\n        // Session groups have no icon slot",
"          stroke: draft.stroke,\n          strokeWidth: draft.strokeWidth,\n",
"      const rowStyleOf = (key) => {",
"const DEFAULT_APPEARANCE = { color: '', glow: 0, weight: 0, shadow: false, stroke: false, strokeWidth: 1, strokeColor: '#808080' }",
"const APPEARANCE_FIELDS = ['color', 'glow', 'weight', 'shadow', 'stroke', 'strokeWidth', 'strokeColor']",
"        color: typeof src.color === 'string' ? src.color : '',",
"      const strokeColor = appearance.strokeColor\n",
"          E('div', { className: 'bw-rgb-row' },\n            ['R', 'G', 'B'].map((label, index) => E('label', { key: label, className: 'bw-rgb-label' },",
"            allowIcon ? E('span', { className: 'bw-preview-icon' }, iconOf(iconMode, true)) : null,",
"custStyle: rowStyleOf('group:' + group.id),",
"custStyle: rowStyleOf('session:' + session.id),",
"custStyle: rowStyleOf('workspace:' + workspace.workspaceId),",
"custStyle: rowStyleOf('group:' + idPath),",
"            custStyle: wtCustStyle,\n",
"prefs: { sessionLimit: 0, sessionAgeDays: 0, appearance: { color: '', glow: 0, weight: 0, shadow: false, stroke: false, strokeWidth: 1, strokeColor: '#808080' } }",
"      const setChannel = (index, raw) => {",
]
for a in A: print(t.count(a), repr(a[:70]))
