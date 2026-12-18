# Update README reference from old tools path to package root
from pathlib import Path
p=Path('dsh-workspace-fusion/README.md'); s=p.read_text(encoding='utf-8'); s=s.replace('`tools/` / `_work/planner/` | 构建脚本 `build-client.py`','`build-client.py` | 构建脚本（ROOT 相对本包，只读 `../../..` 的 `_ref`? 见脚本）；重新生成 `src/client.js`'); p.write_text(s,encoding='utf-8')
# fix build-client.py ROOT: was parents[2] when in _work/planner; now package root -> parents[1] gives the parent workspace directory (now Plugins)
b=Path('dsh-workspace-fusion/build-client.py'); t=b.read_text(encoding='utf-8'); t=t.replace('ROOT = Path(__file__).resolve().parents[2]','ROOT = Path(__file__).resolve().parent.parent'); t=t.replace('ROOT = Path(__file__).resolve().parent.parent','ROOT = Path(__file__).resolve().parent.parent'); b.write_text(t,encoding='utf-8'); print('done')
