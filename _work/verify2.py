import io,hashlib
t=io.open('src/client.js',encoding='utf-8').read()
print("iconColor:", t.count("iconColor"), "rowIconColorOf:", t.count("rowIconColorOf"))
print("group:worktrees:", t.count("group:worktrees"), "if(false):", t.count("if (false) {"), "IconBranchOutline16:", t.count("IconBranchOutline16"))
print("no-inline-when-unset guards:", t.count("style: iconColor ? { color: iconColor } : undefined"))
i=t.index("function SessionGroupRow")
seg=t[i:i+2200]
print("sgroup wraps pulse only when iconColor:", "pulse ? (iconColor" in seg)
