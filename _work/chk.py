import io
p='_ref/better-workspace/src/client.locales.js'
t=io.open(p,encoding='utf-8').read()
A=["'custom.color': '\u989c\u8272',","'custom.color': 'Color',","'custom.preview': '\u5b9e\u65f6\u9884\u89c8',","'custom.preview': 'Live preview',"]
for a in A: print(t.count(a), a)
