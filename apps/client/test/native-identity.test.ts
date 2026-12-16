import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createServer} from 'node:http';import https from 'node:https';
import {NativeGateway} from '../src/gateway.js';
const jwt=(body:unknown)=>'header.'+Buffer.from(JSON.stringify(body)).toString('base64url')+'.signature';
test('original desktop identity is consistent while enrollment and refresh leave primary auth/config untouched',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dots-native-identity-')),home=join(dir,'main'),data=join(dir,'gateway');await mkdir(home);
 const auth=JSON.stringify({tokens:{access_token:jwt({'https://api.openai.com/auth':{chatgpt_account_id:'actual-account',user_id:'actual-user',chatgpt_account_user_id:'actual-membership',chatgpt_plan_type:'plus'}}),account_id:'actual-account'}}),config='openai_base_url = "http://127.0.0.1:10100/v1"\n';
 await writeFile(join(home,'auth.json'),auth);await writeFile(join(home,'config.toml'),config);
 const server=createServer((req,res)=>{res.setHeader('content-type','application/json');
  if(req.url==='/client/enroll')return res.end(JSON.stringify({clientId:'local-client',tokens:{access_token:jwt({exp:Math.floor(Date.now()/1000)+3600}),refresh_token:'local-refresh',id_token:'local-id'}}));
  if(req.url==='/auth/oauth/token')return res.end(JSON.stringify({access_token:jwt({exp:Math.floor(Date.now()/1000)+3600}),refresh_token:'new-local-refresh',id_token:'new-id'}));
  if(req.url==='/backend-api/wham/accounts/check')return res.end(JSON.stringify({accounts:[{id:'acct_local_orbit',account_user_id:'user_local_orbit',plan_type:'pro'}],default_account_id:'acct_local_orbit'}));
  if(req.url==='/backend-api/wham/statsig/bootstrap')return res.end(JSON.stringify({statsigPayload:JSON.stringify({user:{userID:'user_local_orbit',customIDs:{account_id:'acct_local_orbit'},custom:{plan_type:'pro'}},feature_gates:{gate:{value:true}}})}));
  if(req.url==='/backend-api/messaging/rooms/room-1')return res.end(JSON.stringify({id:'room-1',members:[{id:'member_user_1',account_user_id:'user_local_orbit',name:'You'},{id:'member_aeon_1',account_user_id:'aeonuser_1',name:'Null'}],member_profile_snapshots:[{account_user_id:'user_local_orbit',name:'You'}],latest_messages:[{id:'m1',room_id:'room-1',account_user_id:'user_local_orbit',content:{text:'user_local_orbit',attachments:[]}}]}));
  if(req.url==='/backend-api/messaging/rooms/room-1/messages')return res.end(JSON.stringify(req.method==='POST'?{id:'m2',room_id:'room-1',account_user_id:'user_local_orbit',content:{text:'acct_local_orbit',attachments:[]}}:{items:[{id:'m1',room_id:'room-1',account_user_id:'user_local_orbit',content:{text:'user_local_orbit',attachments:[]}}]}));
  return res.end(JSON.stringify({text:'User message retains acct_local_orbit and user_local_orbit.'}));
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+(server.address() as any).port;
 const gateway=new NativeGateway({server:base,dataDir:data,writeCodexProfile:false,identityHome:home,enrollment:'private-token',port:0});
 try{
  await gateway.enroll();await gateway.refresh();
  assert.equal(await readFile(join(home,'auth.json'),'utf8'),auth);assert.equal(await readFile(join(home,'config.toml'),'utf8'),config);
  // A random free port keeps this test separate from user services.
  (gateway.options as any).port=18000+Math.floor(Math.random()*10000);
  await gateway.start();const ca=await readFile(join(data,'certs/ca.pem'));
  const get=(path:string)=>new Promise<any>((resolve,reject)=>{https.get('https://localhost:'+gateway.options.port+path,{ca},r=>{let text='';r.on('data',b=>text+=b);r.on('end',()=>resolve(JSON.parse(text)));}).on('error',reject);});
  const post=(path:string)=>new Promise<any>((resolve,reject)=>{const req=https.request('https://localhost:'+gateway.options.port+path,{method:'POST',ca,headers:{'content-type':'application/json'}},r=>{let text='';r.on('data',b=>text+=b);r.on('end',()=>resolve(JSON.parse(text)));});req.on('error',reject);req.end(JSON.stringify({content:{text:'hi'}}));});
  const accounts=await get('/backend-api/wham/accounts/check');assert.equal(accounts.accounts[0].id,'actual-account');assert.equal(accounts.accounts[0].account_user_id,'actual-membership');assert.equal(accounts.accounts[0].plan_type,'plus');assert.equal(accounts.default_account_id,'actual-account');
  const bootstrap=JSON.parse((await get('/backend-api/wham/statsig/bootstrap')).statsigPayload);assert.equal(bootstrap.user.userID,'actual-user');assert.equal(bootstrap.user.custom.plan_type,'plus');assert.equal(bootstrap.feature_gates.gate.value,true);
  const room=await get('/backend-api/messaging/rooms/room-1');assert.equal(room.members[0].account_user_id,'actual-membership');assert.equal(room.members[1].account_user_id,'aeonuser_1');assert.equal(room.member_profile_snapshots[0].account_user_id,'actual-membership');assert.equal(room.latest_messages[0].account_user_id,'actual-membership');assert.equal(room.latest_messages[0].content.text,'user_local_orbit');
  const list=await get('/backend-api/messaging/rooms/room-1/messages');assert.equal(list.items[0].account_user_id,'actual-membership');assert.equal(list.items[0].content.text,'user_local_orbit');
  const sent=await post('/backend-api/messaging/rooms/room-1/messages');assert.equal(sent.account_user_id,'actual-membership');assert.equal(sent.content.text,'acct_local_orbit');
  assert.equal((await get('/backend-api/tbo/one/messages')).text,'User message retains acct_local_orbit and user_local_orbit.');
 }finally{await gateway.close();await new Promise<void>(r=>server.close(()=>r()));await rm(dir,{recursive:true,force:true});}
});
test('messaging identity projection prefers live request token and chatgpt-account-id over stale auth.json',async()=>{
 const {readIdentityFromToken}=await import('../src/native-identity.js');
 const tok='Bearer '+jwt({'https://api.openai.com/auth':{chatgpt_account_id:'acct-token',user_id:'user-live',chatgpt_account_user_id:'user-live__acct-token',chatgpt_plan_type:'plus'}});
 const same=readIdentityFromToken(tok,'acct-token');
 assert.deepEqual(same,{accountId:'acct-token',userId:'user-live',accountUserId:'user-live__acct-token',plan:'plus',structure:'personal'});
 const switched=readIdentityFromToken(tok,'acct-workspace');
 assert.deepEqual(switched,{accountId:'acct-workspace',userId:'user-live',accountUserId:'user-live__acct-workspace',plan:'plus',structure:'personal'});
});
test('personal accounts project messaging account_user_id to bare userId while workspace accounts keep full accountUserId',async()=>{
 const {extractAccountIdentities,projectMessagingIdentity}=await import('../src/native-identity.js');
 const map=extractAccountIdentities({accounts:{a1:{account:{account_id:'a1',account_user_id:'u1__a1',structure:'personal',plan_type:'free'}},a2:{account:{account_id:'a2',account_user_id:'u1__a2',structure:'workspace',plan_type:'team'}}}});
 const msg={id:'m1',account_user_id:'user_local_orbit',content:{text:'hi'}};
 assert.equal((projectMessagingIdentity(msg,map.get('a1')!) as any).account_user_id,'u1');
 assert.equal((projectMessagingIdentity(msg,map.get('a2')!) as any).account_user_id,'u1__a2');
});
