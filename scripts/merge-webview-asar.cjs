'use strict';
// Codex 26.1123.13983 moved the renderer into resources/webview.asar. The main process falls back to app.asar/webview
// when that file is absent, so folding it into app.asar keeps every renderer patch working on one archive.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=fs.realpathSync(process.argv[2]||'');
if(root.toLowerCase().includes('windowsapps'))throw Error('Only patch a private staged copy');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const appFile=path.join(root,'resources/app.asar'),webFile=path.join(root,'resources/webview.asar');
if(!fs.existsSync(webFile)){console.log('No separate webview archive; nothing to merge.');process.exit(0);}
const split=a=>{const header=a.subarray(16,16+a.readUInt32LE(12));return {header,meta:JSON.parse(header),body:a.subarray(8+a.readUInt32LE(4))};};
const app=split(fs.readFileSync(appFile)),web=split(fs.readFileSync(webFile));
if(app.meta.files.webview)throw Error('app.asar already contains a webview tree');
if(!web.meta.files.webview)throw Error('webview.asar has no webview tree');
const shift=BigInt(app.body.length);
(function move(n){for(const v of Object.values(n.files||{})){if(v.files){move(v);continue;}if(v.unpacked)throw Error('Unpacked webview entries are not supported');v.offset=String(BigInt(v.offset)+shift);}})(web.meta.files.webview);
app.meta.files.webview=web.meta.files.webview;
const json=Buffer.from(JSON.stringify(app.meta)),aligned=(json.length+3)&~3,head=Buffer.alloc(16+aligned);
head.writeUInt32LE(4,0);head.writeUInt32LE(aligned+8,4);head.writeUInt32LE(aligned+4,8);head.writeUInt32LE(json.length,12);json.copy(head,16);
const result=Buffer.concat([head,app.body,web.body]);
const oldHash=sha(app.header),newHash=sha(json);
let exe=fs.readFileSync(path.join(root,'ChatGPT.exe'));
const exeText=exe.toString('latin1');if(exeText.split(oldHash).length!==2)throw Error('Executable archive hash anchor changed');
exe=Buffer.from(exeText.replace(oldHash,newHash),'latin1');
fs.writeFileSync(appFile,result);fs.writeFileSync(path.join(root,'ChatGPT.exe'),exe);fs.rmSync(webFile);
const recFile=path.join(root,'renewal.json'),rec=JSON.parse(fs.readFileSync(recFile,'utf8'));
Object.assign(rec,{headerHash:newHash,exeHash:sha(exe),archiveHash:sha(result),webviewMerged:1});fs.writeFileSync(recFile,JSON.stringify(rec,null,2));
console.log('Merged webview.asar into app.asar; executable integrity updated.');
