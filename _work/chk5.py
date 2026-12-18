import io
t=io.open('src/client.js',encoding='utf-8').read()
for a in ["      useAutoThemeDark()\n","const autoDarkTheme = useAutoThemeDark()","      const iconMode = value && value.icon ? value.icon : 'solid'\n","const SWATCHES = ["]:
    print(t.count(a), repr(a))
i=t.index("      useAutoThemeDark()\n")
print(repr(t[i-300:i+120]))
