import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function asar(files){let off=0;const entries={},parts=[];for(const [name,text] of Object.entries(files)){const b=Buffer.from(text);entries[name]={size:b.length,offset:String(off),integrity:{algorithm:'SHA256',hash:sha(b),blockSize:4194304,blocks:[sha(b)]}};parts.push(b);off+=b.length;}return {entries,body:Buffer.concat(parts)};}
function pack(tree,body){const json=Buffer.from(JSON.stringify(tree)),al=(json.length+3)&~3,head=Buffer.alloc(16+al);head.writeUInt32LE(4,0);head.writeUInt32LE(al+8,4);head.writeUInt32LE(al+4,8);head.writeUInt32LE(json.length,12);json.copy(head,16);return {file:Buffer.concat([head,body]),header:json};}
test('webview.asar is folded into app.asar with offsets, integrity and the executable hash updated',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dots-merge-'));
  try{
    const app=asar({'main.js':'console.log(1)'}),web=asar({'index.html':'<html></html>','app.js':'let x=1'});
    const appPack=pack({files:{'main.js':app.entries['main.js']}},app.body);
    const webPack=pack({files:{webview:{files:{'index.html':web.entries['index.html'],'app.js':web.entries['app.js']}}}},web.body);
    fs.mkdirSync(path.join(dir,'resources'));
    fs.writeFileSync(path.join(dir,'resources/app.asar'),appPack.file);fs.writeFileSync(path.join(dir,'resources/webview.asar'),webPack.file);
    fs.writeFileSync(path.join(dir,'ChatGPT.exe'),Buffer.from('MZ....'+sha(appPack.header)+'....'));
    fs.writeFileSync(path.join(dir,'renewal.json'),'{}');
    execFileSync(process.execPath,[path.resolve('scripts/merge-webview-asar.cjs'),dir]);
    assert.equal(fs.existsSync(path.join(dir,'resources/webview.asar')),false);
    const a=fs.readFileSync(path.join(dir,'resources/app.asar')),hdr=a.subarray(16,16+a.readUInt32LE(12)),meta=JSON.parse(hdr),base=8+a.readUInt32LE(4);
    for(const [p,text] of [['main.js','console.log(1)'],['webview/index.html','<html></html>'],['webview/app.js','let x=1']]){
      let n=meta;for(const part of p.split('/'))n=n.files[part];
      const data=a.subarray(base+Number(n.offset),base+Number(n.offset)+n.size);assert.equal(data.toString(),text);assert.equal(sha(data),n.integrity.hash);
    }
    const exe=fs.readFileSync(path.join(dir,'ChatGPT.exe')).toString('latin1');
    assert.ok(exe.includes(sha(hdr)));assert.ok(!exe.includes(sha(appPack.header)));
    // Without a separate webview archive the script leaves everything unchanged.
    const before=fs.readFileSync(path.join(dir,'resources/app.asar'));execFileSync(process.execPath,[path.resolve('scripts/merge-webview-asar.cjs'),dir]);
    assert.deepEqual(fs.readFileSync(path.join(dir,'resources/app.asar')),before);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
