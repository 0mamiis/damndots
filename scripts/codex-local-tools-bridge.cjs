
'use strict';
const fs=require('fs'),path=require('path'),net=require('net'),http=require('http'),https=require('https'),crypto=require('crypto'),{spawn}=require('child_process'),{homedir}=require('os');
const dir=process.env.DOTS_LOCAL_BRIDGE_DIR||path.join(homedir(),'.codex','dots-local-bridge');
const config=JSON.parse(fs.readFileSync(path.join(dir,'config.json'),'utf8').replace(/^\uFEFF/,''));
const token=fs.readFileSync(path.join(dir,'token.txt'),'utf8').trim();
const localPort=Number(config.localPort||9915),remotePort=Number(config.remotePort||9914);
if([localPort,remotePort].some(p=>!Number.isInteger(p)||p<1||p>65535))throw new Error('Invalid bridge port');
if(!config.localOnly&&(typeof config.sshHost!=='string'||!config.sshHost||config.sshHost.startsWith('-')||/[\s\r\n]/.test(config.sshHost)))throw new Error('Configure an existing SSH host alias');
if(token.length<32)throw new Error('Bridge token is too short');
const gatewayUrl=new URL(config.nativeGateway);
if(gatewayUrl.protocol!=='https:'||!['localhost','127.0.0.1','[::1]'].includes(gatewayUrl.hostname)||gatewayUrl.username||gatewayUrl.password)throw new Error('Native gateway must use local HTTPS');
function managedAppRoot(){try{const current=JSON.parse(fs.readFileSync(path.join(dir,'config.json'),'utf8').replace(/^\uFEFF/,''));return current.composerAppRoot||path.join(homedir(),'CodexPatched','app');}catch{return config.composerAppRoot||path.join(homedir(),'CodexPatched','app');}}
const allowed=new Set(['list_projects','list_threads','read_thread','create_thread','send_message_to_thread','wait_threads']);
const log=text=>{try{const f=path.join(dir,'bridge.log');if(fs.existsSync(f)&&fs.statSync(f).size>262144)fs.writeFileSync(f,'');fs.appendFileSync(f,new Date().toISOString()+' '+text+'\n');}catch{}};
let pipe=config.pipePath;
async function senderThread(sender){
 if(typeof sender?.dotId!=='string'||typeof sender?.threadId!=='string')throw new Error('Dot sender identity is required');
 if(!config.nativeGateway||!config.certificate)throw new Error('Dot sender verification is not configured');
 const dot=await new Promise((resolve,reject)=>{
  const ca=fs.readFileSync(config.certificate);
  const req=https.get(config.nativeGateway+'/backend-api/tbo/by-thread/'+encodeURIComponent(sender.threadId),{ca},res=>{
   let text='';res.on('data',data=>text+=data);
   res.on('end',()=>{if(res.statusCode!==200){reject(new Error('Dot sender thread could not be verified'));return;}try{resolve(JSON.parse(text));}catch(e){reject(e);}});
  });
  req.on('error',reject);req.setTimeout(8000,()=>req.destroy(new Error('Dot sender verification timed out')));
 });
 if(dot.id!==sender.dotId)throw new Error('Sender thread belongs to a different Dot');
 return sender.threadId;
}
function requestPipe(pipePath,method,params){
 return new Promise((resolve,reject)=>{
  const socket=net.connect(pipePath);let data=Buffer.alloc(0);const timer=setTimeout(()=>finish(new Error('The Codex app did not respond')),method==='tools/list'?1500:70000);
  const finish=(error,value)=>{clearTimeout(timer);socket.destroy();error?reject(error):resolve(value);};
  socket.on('error',e=>finish(e));
  socket.on('connect',()=>{const p=Buffer.from(JSON.stringify({id:1,jsonrpc:'2.0',method,params}));const h=Buffer.alloc(4);h.writeUInt32LE(p.length);socket.write(Buffer.concat([h,p]));});
  socket.on('data',chunk=>{data=Buffer.concat([data,chunk]);if(data.length<4)return;const n=data.readUInt32LE();if(n>8*1024*1024){finish(new Error('The response is too large'));return;}if(data.length<n+4)return;try{const m=JSON.parse(data.subarray(4,n+4));m.error?finish(new Error(m.error.message)):finish(null,m.result);}catch(e){finish(e);}});
 });
}
async function resolvePipe(){
 if(pipe){try{await requestPipe(pipe,'tools/list',{threadStartKind:'all'});return pipe;}catch{pipe=null;}}
 const names=fs.readdirSync('\\\\.\\pipe\\').filter(n=>n.startsWith('codex-app-tools-')||n.startsWith('codex-browser-use-')).sort((a,b)=>Number(b.startsWith('codex-app-tools-'))-Number(a.startsWith('codex-app-tools-')));
 for(const name of names){
  try{const candidate='\\\\.\\pipe\\'+name;
   const result=await requestPipe(candidate,'tools/list',{threadStartKind:'all'});
   if(result.tools?.some(t=>t.name==='list_threads'&&t.namespace==='codex_app')){pipe=candidate;return pipe;}
  }catch{}
 }
 throw new Error('The local Codex app is closed or its chat connection is not ready.');
}
let active=0;
const server=http.createServer(async(req,res)=>{
 const respond=(status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));};
 const digest=x=>crypto.createHash('sha256').update(x).digest();
 const given=(req.headers.authorization||'').replace(/^Bearer /,'');
 if(!given||!crypto.timingSafeEqual(digest(given),digest(token)))return respond(401,{error:'Unauthorized'});
 if(req.url==='/composer-prediction-models'&&req.method==='GET'){
  try{return respond(200,await require('./composer-prediction-models.cjs').load());}
  catch{return respond(503,{error:'OpenCodex is offline or its active model catalog is unavailable.'});}
 }
 if(req.url==='/orchestrator/models'&&req.method==='GET'){
  try{return respond(200,await require('./composer-prediction-models.cjs').load());}catch{return respond(503,{error:'OpenCodex model catalog is unavailable'});}
 }
 if(req.url==='/orchestrator'){
  const preferences=require('./orchestrator-settings.cjs'),appRoot=managedAppRoot();
  if(req.method==='GET')return respond(200,preferences.read(dir,appRoot));
  if(req.method!=='PATCH')return respond(405,{error:'Method not allowed'});
  try{let value='';for await(const chunk of req){value+=chunk.toString();if(value.length>1024)return respond(413,{error:'Settings body is too large'});}preferences.write(dir,JSON.parse(value));return respond(200,preferences.read(dir,appRoot));}catch{return respond(400,{error:'Invalid orchestrator preferences'});}
 }
 if(req.url==='/token-speed'){
  const preferences=require('./token-speed-settings.cjs'),appRoot=managedAppRoot();
  if(req.method==='GET')return respond(200,preferences.read(dir,appRoot));
  if(req.method!=='PATCH')return respond(405,{error:'Method not allowed'});
  try{let value='';for await(const chunk of req){value+=chunk.toString();if(value.length>1024)return respond(413,{error:'Settings body is too large'});}preferences.write(dir,JSON.parse(value));return respond(200,preferences.read(dir,appRoot));}
  catch{return respond(400,{error:'Invalid token speed preferences'});}
 }
 if(req.url==='/scroll-controls'){
  const preferences=require('./scroll-controls-settings.cjs'),appRoot=managedAppRoot();
  if(req.method==='GET')return respond(200,preferences.read(dir,appRoot));
  if(req.method!=='PATCH')return respond(405,{error:'Method not allowed'});
  try{let value='';for await(const chunk of req){value+=chunk.toString();if(value.length>1024)return respond(413,{error:'Settings body is too large'});}preferences.write(dir,JSON.parse(value));return respond(200,preferences.read(dir,appRoot));}
  catch{return respond(400,{error:'Invalid scroll control preferences'});}
 }
 if(req.url==='/composer-predictions'){
  const preferences=require('./composer-prediction-settings.cjs'),appRoot=managedAppRoot();
  if(!path.isAbsolute(appRoot))return respond(500,{error:'The Codex application path must be absolute'});
  if(req.method==='GET')return respond(200,preferences.read(dir,appRoot));
  if(req.method!=='PATCH')return respond(405,{error:'Method not allowed'});
  try{let value='';for await(const chunk of req){value+=chunk.toString();if(value.length>1024)return respond(413,{error:'Settings body is too large'});}preferences.write(dir,JSON.parse(value));return respond(200,preferences.read(dir,appRoot));}
  catch{return respond(400,{error:'Expected only {enabled:boolean}'});}
 }
 if(req.method!=='POST'||req.url!=='/call')return respond(404,{error:'Not found'});
 if(active>=8)return respond(429,{error:'Too many requests'});
 active++;let text='';
 try{
  for await(const chunk of req){text+=chunk.toString();if(text.length>256000)throw new Error('The request is too large');}
  const body=JSON.parse(text);
  if(!allowed.has(body.tool))return respond(403,{error:'Tool not allowed'});
  const args=body.arguments||{};
  const callerThreadId=await senderThread(body.sender);
  // Local access may never redirect work to a different host/cloud through this bridge.
  if(args.hostId&&args.hostId!=='local')return respond(403,{error:'Only local chats are allowed here'});
  if(body.tool==='wait_threads'&&(!Array.isArray(args.targets)||args.targets.some(t=>t.hostId!=='local')))return respond(403,{error:'Only local chats are allowed here'});
  if(body.tool==='create_thread'&&(args.target?.type!=='project'||args.target.environment?.type!=='local'))return respond(403,{error:'Only existing local projects are allowed'});
  if(body.tool==='create_thread'){
   const p=await requestPipe(await resolvePipe(),'tools/call',{arguments:{},callerSource:'codex',callId:'dots-check-'+crypto.randomUUID(),hostId:'local',namespace:'codex_app',threadId:callerThreadId,turnId:'dots-'+crypto.randomUUID(),tool:'list_projects'});
   const content=p.contentItems?.find(x=>x.type==='inputText')?.text;
   const projects=JSON.parse(content||'{}').projects||[];
   if(!projects.some(p=>p.projectId===args.target.projectId&&p.hostId==='local'))return respond(403,{error:'Project is not on the local PC'});
  }
  const result=await requestPipe(await resolvePipe(),'tools/call',{arguments:args,callerSource:'codex',callId:'dots-local-'+crypto.randomUUID(),hostId:'local',namespace:'codex_app',threadId:callerThreadId,turnId:'dots-'+crypto.randomUUID(),tool:body.tool});
  respond(200,result);
 }catch(e){respond(502,{error:String(e.message).slice(0,400)});}finally{active--;}
});
server.headersTimeout=5000;server.requestTimeout=10000;
server.on('error',e=>{log(e.message);process.exit(1)});
let ssh,closing=false,retry;
const extraForwards=(Array.isArray(config.extraReverseForwards)?config.extraReverseForwards:[]).filter(spec=>typeof spec==='string'&&/^127\.0\.0\.1:\d{1,5}:127\.0\.0\.1:\d{1,5}$/.test(spec));
function connectTunnel(){
 if(closing)return;
 const args=['-N','-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ExitOnForwardFailure=yes','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=3','-R','127.0.0.1:'+remotePort+':127.0.0.1:'+localPort];
 for(const spec of extraForwards)args.push('-R',spec);
 args.push(config.sshHost);
 ssh=spawn(config.sshExecutable||'ssh',args,{windowsHide:true,stdio:['ignore','ignore','pipe']});
 ssh.stderr.on('data',d=>log(String(d).trim().slice(0,300)));
 ssh.on('error',e=>log(e.message));ssh.on('close',()=>{if(!closing)retry=setTimeout(connectTunnel,10000);});
}
server.listen(localPort,'127.0.0.1',()=>{log('Local bridge listening on 127.0.0.1:'+localPort);if(!config.localOnly)connectTunnel();});
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{closing=true;clearTimeout(retry);ssh?.kill();server.close();process.exit(0)});
