import io
t=io.open('src/client.js',encoding='utf-8').read()
A=[
"      const rowStyleOf = (key) => {",
"          pulse ? E(PulseGlow, { state: pulse }, typeof ui.StateDot === 'function' ? E(ui.StateDot, { state: pulse, size: 10 }) : null) : null,",
"      const iconEl = iconOf(iconMode, expanded)",
"      const iconEl = iconOf(iconMode, sessionsOpen)",
]
for a in A: print(t.count(a), repr(a[:60]))
i=t.index('const rowStyleOf = (key) => {')
print(repr(t[i-200:i+100]))
