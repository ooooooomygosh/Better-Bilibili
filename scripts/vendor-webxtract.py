# webxtract's browser build is an ES module; a content script loads classic ones. Same code, handed out as a promise.
import re,sys,pathlib
src=pathlib.Path(sys.argv[1]).read_text(); out=pathlib.Path(sys.argv[2])
m=re.search(r'export\{([^}]*)\};?\s*(//#.*)?\s*$',src)
names=dict(reversed([y.strip() for y in x.split(' as ')]) if ' as ' in x else (x.strip(),x.strip()) for x in m[1].split(','))
body=src[:m.start()]
assert 'import.meta' not in body and not re.search(r'(^|[;}\n])import[\s{"\']',body), 'module syntax left'
head='''/* webxtract 0.0.7 (4f15e2151e48e41b10e586a532bed498c56507b9), https://github.com/taehnkim/webxtract
 * MIT License, Copyright (c) 2026 Tae Kim. Bundled packages keep their own notices: THIRD_PARTY_NOTICES.md.
 * site/webxtract.browser.mjs with its export line turned into a return value (scripts/vendor-webxtract.py). */
'''
out.write_text(head+'globalThis.__BTR_WX__||=(async()=>{'+body+'return{extract:'+names['extract']+',version:'+names['modelVersion']+'}})();\n')
print(out.stat().st_size, names)
