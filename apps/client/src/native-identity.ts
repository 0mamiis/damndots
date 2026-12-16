import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
export interface NativeIdentity{accountId:string;userId:string;accountUserId:string;plan:string;structure?:string;}
/** Project only account/bootstrap metadata onto the real signed-in desktop identity.
 * The local backend continues to use its own local enrollment token.
 */
export function extractAccountIdentities(body:unknown):Map<string,NativeIdentity>{
 const out=new Map<string,NativeIdentity>();
 if(!body||typeof body!=="object")return out;
 const accounts=(body as any).accounts;
 const add=(acct:any)=>{
  if(!acct||typeof acct!=="object")return;
  const accountId=acct.account_id||acct.id;
  const accountUserId=acct.account_user_id;
  if(typeof accountId!=="string"||!accountId||accountId==="acct_local_orbit"||typeof accountUserId!=="string"||!accountUserId||accountUserId==="user_local_orbit")return;
  const userId=accountUserId.includes("__")?accountUserId.split("__")[0]:accountUserId;
  out.set(accountId,{accountId,userId,accountUserId,plan:typeof acct.plan_type==="string"?acct.plan_type:"free",structure:typeof acct.structure==="string"?acct.structure:undefined});
 };
 if(Array.isArray(accounts)){for(const item of accounts)add(item);}
 else if(accounts&&typeof accounts==="object"){for(const entry of Object.values(accounts))add((entry as any)?.account||entry);}
 return out;
}
export function readIdentityFromToken(token:unknown,accountHeader?:unknown):NativeIdentity|undefined{
 try{
  if(typeof token!=='string')return;
  const raw=token.startsWith('Bearer ')||token.startsWith('bearer ')?token.slice(7).trim():token.trim();
  const parts=raw.split('.');if(parts.length<2)return;
  const body=JSON.parse(Buffer.from(parts[1],'base64url').toString());
  const a=body['https://api.openai.com/auth']||{};
  const headerAccount=typeof accountHeader==='string'&&accountHeader.trim()&&accountHeader.trim()!=='acct_local_orbit'?accountHeader.trim():undefined;
  const tokenAccount=a.chatgpt_account_id;
  const accountId=headerAccount||tokenAccount,userId=a.user_id||a.chatgpt_user_id;
  if(typeof accountId!=='string'||typeof userId!=='string'||accountId==='acct_local_orbit')return;
  const accountUserId=(headerAccount&&headerAccount!==tokenAccount)?userId+'__'+headerAccount:(a.chatgpt_account_user_id||userId+'__'+accountId);
  const plan=a.chatgpt_plan_type||'free';return {accountId,userId,accountUserId,plan,structure:['free','go','plus','pro','prolite','promax'].includes(plan)?'personal':undefined};
 }catch{return;}
}
export async function readNativeIdentity(home:string):Promise<NativeIdentity|undefined>{
 try{
  const auth=JSON.parse(await readFile(join(home,'auth.json'),'utf8'));
  const token=auth.tokens?.access_token;if(typeof token!=='string')return;
  const body=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
  const a=body['https://api.openai.com/auth']||{};
  const accountId=auth.tokens.account_id||a.chatgpt_account_id,userId=a.user_id||a.chatgpt_user_id;
  if(typeof accountId!=='string'||typeof userId!=='string'||accountId==='acct_local_orbit')return;
  return {accountId,userId,accountUserId:a.chatgpt_account_user_id||userId,plan:a.chatgpt_plan_type||'free'};
 }catch{return;}
}
export function nativeIdentityRoute(path:string){
 return path==='/backend-api/me'||path==='/backend-api/wham/accounts/check'||path.startsWith('/backend-api/accounts/check/')||path==='/backend-api/wham/statsig/bootstrap';
}
export function messagingIdentityRoute(path:string){
 return /^\/backend-api\/messaging\/rooms(\/[^/]+(\/messages)?)?$/.test(path);
}
const MESSAGING_IDENTITY_KEYS=new Set(['account_user_id','user_id','account_id']);
export function projectMessagingIdentity(value:unknown,identity:NativeIdentity,key=''):unknown{
 if(typeof value==='string'){
  if(!MESSAGING_IDENTITY_KEYS.has(key))return value;
  if(value==='acct_local_orbit')return identity.accountId;
  if(value==='user_local_orbit')return key==='account_user_id'?(identity.structure==='personal'?identity.userId:identity.accountUserId):identity.userId;
  return value;
 }
 if(Array.isArray(value))return value.map(item=>projectMessagingIdentity(item,identity,key));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,projectMessagingIdentity(v,identity,k)]));
 return value;
}
export function projectNativeIdentity(value:unknown,identity:NativeIdentity,key=''):unknown{
 if(typeof value==='string'){
  if(value==='acct_local_orbit')return identity.accountId;
  if(value==='user_local_orbit')return key==='account_user_id'?identity.accountUserId:identity.userId;
  if((key==='plan_type'||key==='chatgpt_plan_type')&&value==='pro')return identity.plan;
  // statsigPayload is an encoded JSON document, never a model/user message.
  if(key==='statsigPayload'){try{return JSON.stringify(projectNativeIdentity(JSON.parse(value),identity));}catch{}}
  return value;
 }
 if(Array.isArray(value))return value.map(item=>projectNativeIdentity(item,identity,key));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k==='acct_local_orbit'?identity.accountId:k,projectNativeIdentity(v,identity,k)]));
 return value;
}
