import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

test('project-authored copy has no em dash in text, HTML entities, or Unicode escapes',()=>{
  const cp=8212,hex=cp.toString(16);
  const forms=[String.fromCodePoint(cp),'&m'+'dash;', '&#0*'+cp+';', '&#x0*'+hex+';', '\\\\u'+hex,'\\\\u\\{'+hex+'\\}'];
  const pattern=new RegExp(forms.join('|'),'i');
  const root=new URL('../../',import.meta.url);
  // Exclude untracked tool output only. Git still lists tracked files in these paths.
  const localOnly=['.agents', '.playwright-mcp', '.telemetry'].map(dir=>`--exclude=/${dir}/`);
  const files=execFileSync('git',['ls-files','-co','--exclude-standard',...localOnly,'-z'],{cwd:root,encoding:'utf8'}).split('\0');
  const authored=files.filter(file=>/\.(?:js|cjs|mjs|html|css|md|txt|py|yml|yaml|ps1|json|sh)$/i.test(file) && !/^(?:libs|dist)\//.test(file));
  const found=authored.filter(file=>pattern.test(readFileSync(new URL(file,root),'utf8')));
  assert.deepEqual(found,[]);
});
